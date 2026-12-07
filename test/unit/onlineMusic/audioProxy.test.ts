import { describe, expect, it, vi } from 'vitest';

// test/unit/onlineMusic/audioProxy.test.ts
// The trial-audio proxy (`/api/lyric-proxy?audioUrl=`, api-ts/lyric-proxy.ts): fetches a trial clip
// server-side so a client that cannot reach the audio CDN directly still hears it, and answers
// audio/mpeg even when the CDN flips the trial's Content-Type to application/octet-stream. Only
// the audio CDN is allowed; anything else is refused, and only an audio answer is proxied. The
// upstream fetch is replaced by a double — never a real request.

import { createAudioHandler, MAX_AUDIO_PROXY_BYTES } from '../../../api-ts/lyric-proxy';
import type { AudioProxyFetch, AudioProxyFetchResponse, AudioProxyHttpRequest, AudioProxyHttpResponse } from '../../../api-ts/lyric-proxy';

const audioResponse = (
    body: Uint8Array,
    contentType = 'audio/mpeg',
    status = 200,
    extraHeaders: Record<string, string> = {},
    contentLengthOverride?: number,
): AudioProxyFetchResponse => ({
    ok: status >= 200 && status < 300,
    status,
    headers: {
        get: (name: string) => {
            const lower = name.toLowerCase();
            if (lower === 'content-type') return contentType;
            if (lower === 'content-length') return String(contentLengthOverride ?? body.byteLength);
            return extraHeaders[lower] ?? null;
        },
    },
    arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
});

const mp3 = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x00]);

type CapturedResponse = {
    status: number;
    headers: Record<string, string | string[]>;
    body: string | Uint8Array | undefined;
};

const run = async (
    handler: ReturnType<typeof createAudioHandler>,
    method: string,
    url: string,
    headers?: Record<string, string>,
): Promise<CapturedResponse> => {
    const captured: CapturedResponse = { status: 0, headers: {}, body: undefined };
    const req: AudioProxyHttpRequest = { method, url, headers };
    const res: AudioProxyHttpResponse = {
        writeHead: (status, responseHeaders) => {
            captured.status = status;
            captured.headers = responseHeaders ?? {};
        },
        end: body => {
            captured.body = body;
        },
    };
    await handler(req, res);
    return captured;
};

const audioUrl = (target = 'https://m702.music.126.net/abc/123.mp3?vuutv=token'): string =>
    `/api/lyric-proxy?audioUrl=${encodeURIComponent(target)}`;

describe('trial audio proxy', () => {
    it('proxies an audio/mpeg answer from the audio CDN', async () => {
        const seen: string[] = [];
        const handler = createAudioHandler({
            fetchImpl: (async (url) => {
                seen.push(url);
                return audioResponse(mp3);
            }) as AudioProxyFetch,
        });
        const res = await run(handler, 'GET', audioUrl());
        expect(res.status).toBe(200);
        expect(res.headers['Content-Type']).toBe('audio/mpeg');
        expect(res.headers['Cache-Control']).toBe('no-store');
        expect(res.headers['Accept-Ranges']).toBe('bytes');
        expect(res.headers['Access-Control-Allow-Origin']).toBe('*');
        expect(seen).toEqual(['https://m702.music.126.net/abc/123.mp3?vuutv=token']);
        expect(res.body).toBeInstanceOf(Buffer);
        expect((res.body as Buffer).length).toBe(mp3.length);
    });

    it('rewrites an octet-stream answer to audio/mpeg', async () => {
        const handler = createAudioHandler({
            fetchImpl: (async () => audioResponse(mp3, 'application/octet-stream')) as AudioProxyFetch,
        });
        const res = await run(handler, 'GET', audioUrl());
        expect(res.status).toBe(200);
        expect(res.headers['Content-Type']).toBe('audio/mpeg');
        expect((res.body as Buffer).length).toBe(mp3.length);
    });

    it('forwards Range and answers 206 with the upstream Content-Range', async () => {
        const seenInit: unknown[] = [];
        const handler = createAudioHandler({
            fetchImpl: (async (url, init) => {
                seenInit.push(init);
                return audioResponse(mp3, 'audio/mpeg', 206, { 'content-range': 'bytes 0-5/481115' });
            }) as AudioProxyFetch,
        });
        const res = await run(handler, 'GET', audioUrl(), { range: 'bytes=0-5' });
        expect(res.status).toBe(206);
        expect(res.headers['Content-Type']).toBe('audio/mpeg');
        expect(res.headers['Content-Range']).toBe('bytes 0-5/481115');
        expect(res.headers['Content-Length']).toBe(String(mp3.length));
        expect((seenInit[0] as { headers?: Record<string, string> }).headers?.Range).toBe('bytes=0-5');
    });

    it('refuses hosts outside the audio allowlist', async () => {
        const handler = createAudioHandler({
            fetchImpl: (async () => audioResponse(mp3)) as AudioProxyFetch,
        });
        const res = await run(handler, 'GET', audioUrl('https://evil.example/x.mp3'));
        expect(res.status).toBe(403);
        expect(JSON.parse(String(res.body)).error).toBe('forbidden_host');
    });

    it('refuses lookalike hosts that only end like the audio CDN', async () => {
        const handler = createAudioHandler({
            fetchImpl: (async () => audioResponse(mp3)) as AudioProxyFetch,
        });
        expect((await run(handler, 'GET', audioUrl('https://music.126.net.evil.com/x.mp3'))).status).toBe(403);
        expect((await run(handler, 'GET', audioUrl('https://fakemusic.126.net/x.mp3'))).status).toBe(403);
        expect((await run(handler, 'GET', audioUrl('https://m702.music.126.net/x.mp3'))).status).toBe(200);
    });

    it('does not follow a redirect off the allowlisted host', async () => {
        const seenInit: unknown[] = [];
        const handler = createAudioHandler({
            fetchImpl: (async (url, init) => {
                seenInit.push(init);
                return audioResponse(mp3, 'audio/mpeg', 302, { location: 'https://evil.example/x.mp3' });
            }) as AudioProxyFetch,
        });
        const res = await run(handler, 'GET', audioUrl());
        expect(res.status).toBe(502);
        expect((seenInit[0] as { redirect?: string }).redirect).toBe('manual');
    });

    it('requires a url, only http/https, and only .mp3', async () => {
        const handler = createAudioHandler({ fetchImpl: (async () => audioResponse(mp3)) as AudioProxyFetch });
        expect((await run(handler, 'GET', '/api/lyric-proxy')).status).toBe(400);
        expect((await run(handler, 'GET', audioUrl('ftp://m702.music.126.net/x.mp3'))).status).toBe(400);
        expect((await run(handler, 'GET', audioUrl('https://m702.music.126.net/x.flac'))).status).toBe(400);
    });

    it('answers 405 for non-GET', async () => {
        const handler = createAudioHandler({ fetchImpl: (async () => audioResponse(mp3)) as AudioProxyFetch });
        expect((await run(handler, 'POST', audioUrl())).status).toBe(405);
    });

    it('answers 502 when the upstream does not answer audio', async () => {
        const handler = createAudioHandler({
            fetchImpl: (async () => audioResponse(new Uint8Array([1]), 'text/html', 200)) as AudioProxyFetch,
        });
        const res = await run(handler, 'GET', audioUrl());
        expect(res.status).toBe(502);
        expect(JSON.parse(String(res.body)).error).toBe('upstream_not_audio');
    });

    it('answers 502 for audio that is not mpeg, instead of mislabelling it', async () => {
        const handler = createAudioHandler({
            fetchImpl: (async () => audioResponse(mp3, 'audio/flac', 200)) as AudioProxyFetch,
        });
        const res = await run(handler, 'GET', audioUrl());
        expect(res.status).toBe(502);
        expect(JSON.parse(String(res.body)).error).toBe('upstream_not_audio');
    });

    it('answers 502 for a 206 without Content-Range', async () => {
        const handler = createAudioHandler({
            fetchImpl: (async () => audioResponse(mp3, 'audio/mpeg', 206)) as AudioProxyFetch,
        });
        expect((await run(handler, 'GET', audioUrl(), { range: 'bytes=0-5' })).status).toBe(502);
    });

    it('answers 502 from the header pre-check when the clip claims more than a trial', async () => {
        const handler = createAudioHandler({
            fetchImpl: (async () => audioResponse(mp3, 'audio/mpeg', 200, {}, MAX_AUDIO_PROXY_BYTES + 1)) as AudioProxyFetch,
        });
        const res = await run(handler, 'GET', audioUrl());
        expect(res.status).toBe(502);
        expect(JSON.parse(String(res.body)).error).toBe('upstream_too_large');
    });

    it('answers 502 when the upstream has no audio', async () => {
        const handler = createAudioHandler({
            fetchImpl: (async () => audioResponse(new Uint8Array([1]), 'audio/mpeg', 404)) as AudioProxyFetch,
        });
        expect((await run(handler, 'GET', audioUrl())).status).toBe(502);
    });

    it('answers 502 when the clip is larger than a trial', async () => {
        const big = new Uint8Array(MAX_AUDIO_PROXY_BYTES + 1);
        const handler = createAudioHandler({
            fetchImpl: (async () => audioResponse(big)) as AudioProxyFetch,
        });
        const res = await run(handler, 'GET', audioUrl());
        expect(res.status).toBe(502);
        expect(JSON.parse(String(res.body)).error).toBe('upstream_too_large');
    });

    it('answers 502 when the 206 total is larger than a trial', async () => {
        const handler = createAudioHandler({
            fetchImpl: (async () => audioResponse(mp3, 'audio/mpeg', 206, { 'content-range': 'bytes 0-5/10485760' })) as AudioProxyFetch,
        });
        const res = await run(handler, 'GET', audioUrl(), { range: 'bytes=0-5' });
        expect(res.status).toBe(502);
        expect(JSON.parse(String(res.body)).error).toBe('upstream_too_large');
    });

    it('answers 504 when the upstream times out', async () => {
        const handler = createAudioHandler({
            timeoutMs: 1,
            fetchImpl: ((url, init) => new Promise((_resolve, reject) => {
                const error = new Error('aborted');
                error.name = 'AbortError';
                init?.signal?.addEventListener('abort', () => reject(error));
            })) as AudioProxyFetch,
        });
        const res = await run(handler, 'GET', audioUrl());
        expect(res.status).toBe(504);
        expect(JSON.parse(String(res.body)).error).toBe('upstream_timeout');
    });

    it('answers OPTIONS 200', async () => {
        const handler = createAudioHandler({ fetchImpl: (async () => audioResponse(mp3)) as AudioProxyFetch });
        expect((await run(handler, 'OPTIONS', audioUrl())).status).toBe(200);
    });

    it('routes ?audioUrl= through the default handler, not the lyric branch', async () => {
        const { default: lyricProxyHandler } = await import('../../../api-ts/lyric-proxy');
        const body = new Uint8Array([0x49, 0x44, 0x33]);
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/octet-stream' : null) },
            arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
        }));
        const captured: CapturedResponse = { status: 0, headers: {}, body: undefined };
        const req = { method: 'GET', url: audioUrl('https://m702.music.126.net/abc/123.mp3') };
        const res = {
            writeHead: (status: number, headers?: Record<string, string | string[]>) => {
                captured.status = status;
                captured.headers = headers ?? {};
            },
            end: (body?: string | Uint8Array) => {
                captured.body = body;
            },
            setHeader: vi.fn(),
        };
        await lyricProxyHandler(req, res);
        // The audio branch answers the clip as audio/mpeg (the octet-stream
        // rewrite); the lyric branch would have answered a JSON error about the
        // missing lyric url instead.
        expect(captured.status).toBe(200);
        expect(captured.headers['Content-Type']).toBe('audio/mpeg');
        expect((captured.body as Buffer).length).toBe(body.length);
        vi.unstubAllGlobals();
    });

    it('routes an empty ?audioUrl= to the audio branch, not the lyric branch', async () => {
        const { default: lyricProxyHandler } = await import('../../../api-ts/lyric-proxy');
        const captured: CapturedResponse = { status: 0, headers: {}, body: undefined };
        const req = { method: 'GET', url: '/api/lyric-proxy?audioUrl=' };
        const res = {
            writeHead: (status: number, headers?: Record<string, string | string[]>) => {
                captured.status = status;
                captured.headers = headers ?? {};
            },
            end: (body?: string | Uint8Array) => {
                captured.body = body;
            },
            setHeader: vi.fn(),
        };
        await lyricProxyHandler(req, res);
        // The audio branch's 400 ('invalid_request'); the lyric branch would have
        // answered 'Missing url parameter' instead.
        expect(captured.status).toBe(400);
        expect(JSON.parse(String(captured.body)).error).toBe('invalid_request');
    });
});
