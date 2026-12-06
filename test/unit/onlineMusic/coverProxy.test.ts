import { describe, expect, it, vi } from 'vitest';

// test/unit/onlineMusic/coverProxy.test.ts
// The cover proxy (`/api/cover`, api-ts/cover.ts): fetches a cover image server-side so a
// client that cannot reach the CDN directly still sees the cover. Only cover CDNs are
// allowed (NetEase / QQ / KuGou / KuWo); anything else is refused, and only an image
// answer is proxied. The upstream fetch is replaced by a double — never a real request.

import { createCoverHandler, MAX_COVER_PROXY_BYTES } from '../../../api-ts/cover';
import type { CoverProxyFetch, CoverProxyFetchResponse, CoverProxyHttpRequest, CoverProxyHttpResponse } from '../../../api-ts/cover';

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
        const res = await run(handler, 'GET', '/api/cover?url=' + encodeURIComponent('https://p4.music.126.net/abc/123.jpg?param=120y120'));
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
        const res = await run(handler, 'GET', '/api/cover?url=' + encodeURIComponent('https://p3.music.126.net/abc/123.jpg?param=120y120'));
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
        const res = await run(handler, 'GET', '/api/cover?url=' + encodeURIComponent('https://p4.music.126.net/abc/123.jpg?param=9999y9999'));
        expect(res.status).toBe(200);
        expect((res.body as Buffer).length).toBe(jpeg.length);
    });

    it('refuses hosts outside the cover allowlist', async () => {
        const handler = createCoverHandler({
            fetchImpl: (async () => imageResponse(jpeg)) as CoverProxyFetch,
        });
        const res = await run(handler, 'GET', '/api/cover?url=' + encodeURIComponent('https://evil.example/x.jpg'));
        expect(res.status).toBe(403);
        expect(JSON.parse(String(res.body)).error).toBe('forbidden_host');
    });

    it('requires a url and only http/https', async () => {
        const handler = createCoverHandler({ fetchImpl: (async () => imageResponse(jpeg)) as CoverProxyFetch });
        expect((await run(handler, 'GET', '/api/cover')).status).toBe(400);
        expect((await run(handler, 'GET', '/api/cover?url=' + encodeURIComponent('ftp://p1.music.126.net/x.jpg'))).status).toBe(400);
    });

    it('answers 405 for non-GET', async () => {
        const handler = createCoverHandler({ fetchImpl: (async () => imageResponse(jpeg)) as CoverProxyFetch });
        expect((await run(handler, 'POST', '/api/cover?url=' + encodeURIComponent('https://p1.music.126.net/x.jpg'))).status).toBe(405);
    });

    it('answers 502 when the upstream has no image for either address', async () => {
        const handler = createCoverHandler({
            fetchImpl: (async () => imageResponse(new Uint8Array([1]), 'text/html', 404)) as CoverProxyFetch,
        });
        const res = await run(handler, 'GET', '/api/cover?url=' + encodeURIComponent('https://p1.music.126.net/abc/123.jpg?param=120y120'));
        expect(res.status).toBe(502);
    });

    it('answers 502 when the image is too large to proxy', async () => {
        const big = new Uint8Array(MAX_COVER_PROXY_BYTES + 1);
        const handler = createCoverHandler({
            fetchImpl: (async () => imageResponse(big)) as CoverProxyFetch,
        });
        const res = await run(handler, 'GET', '/api/cover?url=' + encodeURIComponent('https://p1.music.126.net/abc/123.jpg'));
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
            const pending = run(handler, 'GET', '/api/cover?url=' + encodeURIComponent('https://p1.music.126.net/abc/123.jpg?param=120y120'));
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
        const res = await run(handler, 'GET', '/api/cover?url=' + encodeURIComponent('https://p1.music.126.net/abc/123.jpg'));
        expect(res.status).toBe(504);
    });
});
