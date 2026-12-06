import { describe, expect, it, vi } from 'vitest';

// test/unit/onlineMusic/coverProxy.test.ts
// The cover proxy (`/api/lyric-proxy?coverUrl=`, api-ts/lyric-proxy.ts): fetches a cover image server-side so a
// client that cannot reach the CDN directly still sees the cover. Only cover CDNs are
// allowed (NetEase / QQ / KuGou / KuWo); anything else is refused, and only an image
// answer is proxied. The upstream fetch is replaced by a double — never a real request.

import lyricProxyHandler from '../../../api-ts/lyric-proxy';
import { createCoverHandler, MAX_COVER_PROXY_BYTES } from '../../../api-ts/lyric-proxy';
import type { CoverProxyFetch, CoverProxyFetchResponse, CoverProxyHttpRequest, CoverProxyHttpResponse } from '../../../api-ts/lyric-proxy';

const imageResponse = (body: Uint8Array, contentType = 'image/jpeg', status = 200): CoverProxyFetchResponse => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null) },
    arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
});

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);

type CapturedResponse = {
    status: number;
    headers: Record<string, string | string[]>;
    body: string | Uint8Array | undefined;
};

const run = async (
    handler: ReturnType<typeof createCoverHandler>,
    method: string,
    url: string,
): Promise<CapturedResponse> => {
    const captured: CapturedResponse = { status: 0, headers: {}, body: undefined };
    const req: CoverProxyHttpRequest = { method, url };
    const res: CoverProxyHttpResponse = {
        writeHead: (status, headers) => {
            captured.status = status;
            captured.headers = headers ?? {};
        },
        end: body => {
            captured.body = body;
        },
    };
    await handler(req, res);
    return captured;
};

describe('cover proxy', () => {
    it('proxies an image from an allowed cover host with cache headers', async () => {
        const seen: string[] = [];
        const handler = createCoverHandler({
            fetchImpl: (async (url) => {
                seen.push(url);
                return imageResponse(jpeg);
            }) as CoverProxyFetch,
        });
        const res = await run(handler, 'GET', '/api/lyric-proxy?coverUrl=' + encodeURIComponent('https://p4.music.126.net/abc/123.jpg?param=120y120'));
        expect(res.status).toBe(200);
        expect(res.headers['Content-Type']).toBe('image/jpeg');
        expect(res.headers['Cache-Control']).toContain('immutable');
        expect(seen).toEqual(['https://p4.music.126.net/abc/123.jpg?param=120y120']);
        expect(res.body).toBeInstanceOf(Buffer);
        expect((res.body as Buffer).length).toBe(jpeg.length);
    });

    it('retries without the size query when the sized address does not answer an image', async () => {
        const seen: string[] = [];
        const handler = createCoverHandler({
            fetchImpl: (async (url) => {
                seen.push(url);
                return url.includes('param=')
                    ? imageResponse(new Uint8Array([1]), 'text/html', 200)
                    : imageResponse(jpeg);
            }) as CoverProxyFetch,
        });
        const res = await run(handler, 'GET', '/api/lyric-proxy?coverUrl=' + encodeURIComponent('https://p3.music.126.net/abc/123.jpg?param=120y120'));
        expect(res.status).toBe(200);
        expect(seen).toEqual([
            'https://p3.music.126.net/abc/123.jpg?param=120y120',
            'https://p3.music.126.net/abc/123.jpg',
        ]);
    });

    it('retries the plain original when the sized address answers an oversized image', async () => {
        const big = new Uint8Array(MAX_COVER_PROXY_BYTES + 1);
        const handler = createCoverHandler({
            fetchImpl: (async (url) => (url.includes('param=') ? imageResponse(big) : imageResponse(jpeg))) as CoverProxyFetch,
        });
        const res = await run(handler, 'GET', '/api/lyric-proxy?coverUrl=' + encodeURIComponent('https://p4.music.126.net/abc/123.jpg?param=9999y9999'));
        expect(res.status).toBe(200);
        expect((res.body as Buffer).length).toBe(jpeg.length);
    });

    it('refuses hosts outside the cover allowlist', async () => {
        const handler = createCoverHandler({
            fetchImpl: (async () => imageResponse(jpeg)) as CoverProxyFetch,
        });
        const res = await run(handler, 'GET', '/api/lyric-proxy?coverUrl=' + encodeURIComponent('https://evil.example/x.jpg'));
        expect(res.status).toBe(403);
        expect(JSON.parse(String(res.body)).error).toBe('forbidden_host');
    });

    it('requires a url and only http/https', async () => {
        const handler = createCoverHandler({ fetchImpl: (async () => imageResponse(jpeg)) as CoverProxyFetch });
        expect((await run(handler, 'GET', '/api/lyric-proxy')).status).toBe(400);
        expect((await run(handler, 'GET', '/api/lyric-proxy?coverUrl=' + encodeURIComponent('ftp://p1.music.126.net/x.jpg'))).status).toBe(400);
    });

    it('answers 405 for non-GET', async () => {
        const handler = createCoverHandler({ fetchImpl: (async () => imageResponse(jpeg)) as CoverProxyFetch });
        expect((await run(handler, 'POST', '/api/lyric-proxy?coverUrl=' + encodeURIComponent('https://p1.music.126.net/x.jpg'))).status).toBe(405);
    });

    it('answers 502 when the upstream has no image for either address', async () => {
        const handler = createCoverHandler({
            fetchImpl: (async () => imageResponse(new Uint8Array([1]), 'text/html', 404)) as CoverProxyFetch,
        });
        const res = await run(handler, 'GET', '/api/lyric-proxy?coverUrl=' + encodeURIComponent('https://p1.music.126.net/abc/123.jpg?param=120y120'));
        expect(res.status).toBe(502);
    });

    it('answers 502 when the image is too large to proxy', async () => {
        const big = new Uint8Array(MAX_COVER_PROXY_BYTES + 1);
        const handler = createCoverHandler({
            fetchImpl: (async () => imageResponse(big)) as CoverProxyFetch,
        });
        const res = await run(handler, 'GET', '/api/lyric-proxy?coverUrl=' + encodeURIComponent('https://p1.music.126.net/abc/123.jpg'));
        expect(res.status).toBe(502);
        expect(JSON.parse(String(res.body)).error).toBe('upstream_too_large');
    });

    it('shares one total timeout across both attempts', async () => {
        vi.useFakeTimers();
        try {
            const seen: string[] = [];
            const handler = createCoverHandler({
                timeoutMs: 50,
                fetchImpl: ((url, init) => {
                    seen.push(url);
                    if (url.includes('param=')) {
                        // First attempt answers a non-image after 40ms of the 50ms budget.
                        return new Promise<CoverProxyFetchResponse>((resolve) => {
                            setTimeout(() => resolve(imageResponse(new Uint8Array([1]), 'text/html', 200)), 40);
                        });
                    }
                    // Second attempt never answers; rejects when its abort fires.
                    return new Promise<CoverProxyFetchResponse>((_resolve, reject) => {
                        const error = new Error('aborted');
                        error.name = 'AbortError';
                        init?.signal?.addEventListener('abort', () => reject(error));
                    });
                }) as CoverProxyFetch,
            });
            const pending = run(handler, 'GET', '/api/lyric-proxy?coverUrl=' + encodeURIComponent('https://p1.music.126.net/abc/123.jpg?param=120y120'));
            await vi.advanceTimersByTimeAsync(50);
            const res = await pending;
            expect(res.status).toBe(504);
            expect(seen).toEqual([
                'https://p1.music.126.net/abc/123.jpg?param=120y120',
                'https://p1.music.126.net/abc/123.jpg',
            ]);
        } finally {
            vi.useRealTimers();
        }
    });

    it('answers 504 when the upstream never answers', async () => {
        const handler = createCoverHandler({
            timeoutMs: 20,
            fetchImpl: ((url, init) => new Promise<CoverProxyFetchResponse>((_resolve, reject) => {
                const error = new Error('aborted');
                error.name = 'AbortError';
                init?.signal?.addEventListener('abort', () => reject(error));
            })) as CoverProxyFetch,
        });
        const res = await run(handler, 'GET', '/api/lyric-proxy?coverUrl=' + encodeURIComponent('https://p1.music.126.net/abc/123.jpg'));
        expect(res.status).toBe(504);
    });
});

describe('lyric relay dispatch', () => {
    // The relay's default export sends ?coverUrl= to the cover handler and ?url=
    // to the lyric branch; a cover request must never be forwarded as a lyric one.
    type RelayCaptured = {
        status: number;
        headers: Record<string, string>;
        body: string | Uint8Array | undefined;
        json: unknown;
    };

    const runRelay = async (
        method: string,
        url: string,
        fetchStub: (input: string, init?: { signal?: AbortSignal }) => Promise<unknown>,
    ): Promise<RelayCaptured> => {
        const captured: RelayCaptured = { status: 0, headers: {}, body: undefined, json: undefined };
        const req: Record<string, unknown> = {
            method,
            url,
            query: Object.fromEntries(new URL(url, 'http://localhost').searchParams.entries()),
            headers: {},
        };
        const res: Record<string, unknown> = {
            setHeader: (key: string, value: string) => { captured.headers[key] = value; },
            status: (status: number) => {
                captured.status = status;
                return {
                    end: (body?: unknown) => { captured.body = body as Uint8Array | undefined; },
                    json: (body: unknown) => { captured.json = body; },
                    send: (body: unknown) => { captured.body = body as Uint8Array | undefined; },
                };
            },
            writeHead: (status: number, headers?: Record<string, string>) => {
                captured.status = status;
                Object.assign(captured.headers, headers ?? {});
            },
            end: (body?: string | Uint8Array) => { captured.body = body; },
        };
        vi.stubGlobal('fetch', fetchStub);
        try {
            await lyricProxyHandler(req, res);
        } finally {
            vi.unstubAllGlobals();
        }
        return captured;
    };

    it('routes ?coverUrl= to the cover handler', async () => {
        const out = await runRelay(
            'GET',
            '/api/lyric-proxy?coverUrl=' + encodeURIComponent('https://p4.music.126.net/abc/123.jpg'),
            async () => imageResponse(jpeg),
        );
        expect(out.status).toBe(200);
        expect(out.headers['Content-Type']).toBe('image/jpeg');
        expect(out.body).toBeInstanceOf(Buffer);
    });

    it('routes ?url= to the lyric branch', async () => {
        const out = await runRelay(
            'GET',
            '/api/lyric-proxy?url=' + encodeURIComponent('https://u.y.qq.com/cgi-bin/musicu.fcg'),
            async () => ({
                ok: true,
                status: 200,
                headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
                json: async () => ({ code: 0 }),
                arrayBuffer: async () => new ArrayBuffer(0),
            }),
        );
        expect(out.status).toBe(200);
        expect(out.json).toEqual({ code: 0 });
    });

    it('does not let a coverUrl nested inside the lyric url switch branches', async () => {
        // The ?url= value itself contains an encoded ?coverUrl=; the outer query has no
        // coverUrl, so this must stay on the lyric branch.
        const out = await runRelay(
            'GET',
            '/api/lyric-proxy?url=' + encodeURIComponent('https://u.y.qq.com/x?coverUrl=https%3A%2F%2Fp1.music.126.net%2Fa.jpg'),
            async () => ({
                ok: true,
                status: 200,
                headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
                json: async () => ({ code: 0 }),
                arrayBuffer: async () => new ArrayBuffer(0),
            }),
        );
        expect(out.status).toBe(200);
        expect(out.json).toEqual({ code: 0 });
    });
});
