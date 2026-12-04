import { describe, expect, it } from 'vitest';

// test/unit/onlineMusic/trackServerless.test.ts
// Vercel 曲目聚合入口（api-ts/track.ts）的中间层行为：路由、入参校验、
// 上游错误映射、试听标注。所有上游一律用替身代替，绝不发真实请求，
// 也不持有任何密钥。

import { createTrackHandler } from '../../../api-ts/track';
import type { TrackFetch, TrackFetchResponse, TrackHttpRequest, TrackHttpResponse } from '../../../api-ts/track';

const createResponse = (): TrackHttpResponse & { statusCode: number; headers: Record<string, string | string[]>; bodyText: string } => {
    const res = {
        statusCode: 0,
        headers: {} as Record<string, string | string[]>,
        bodyText: '',
        writeHead(status: number, headers: Record<string, string | string[]> = {}) {
            res.statusCode = status;
            res.headers = headers;
        },
        end(body = '') {
            res.bodyText = body;
        },
    };
    return res;
};

const bodyOf = (res: { bodyText: string }): any => JSON.parse(res.bodyText);

const jsonResponse = (data: unknown, url = 'http://localhost/'): TrackFetchResponse => ({
    ok: true,
    status: 200,
    url,
    json: async () => data,
    text: async () => JSON.stringify(data),
});

const neteaseDetail = {
    code: 200,
    songs: [{
        id: 123,
        name: 'Test Song',
        ar: [{ name: 'Singer A' }, { name: 'Singer B' }],
        al: { name: 'Album', picUrl: 'https://cover.example/x.jpg' },
        dt: 200000,
    }],
};

const neteaseLyric = {
    code: 200,
    lrc: { lyric: '[00:01.00]line one\n[00:05.00]line two\n' },
    tlyric: { lyric: '[00:01.00]第一行\n[00:05.00]第二行\n' },
};

const createNeteaseFetch = (options: {
    urlEntry?: Record<string, unknown>;
    detail?: unknown;
    lyric?: unknown;
    failUrl?: boolean;
    failLyric?: boolean;
} = {}): TrackFetch => async (url) => {
    if (url.includes('/song/detail')) {
        return jsonResponse(options.detail ?? neteaseDetail);
    }
    if (url.includes('/song/url/v1')) {
        if (options.failUrl) throw new Error('upstream down');
        return jsonResponse({
            code: 200,
            data: [options.urlEntry ?? { url: 'http://audio.example/x.mp3', fee: 0 }],
        });
    }
    if (url.includes('/lyric/new')) {
        if (options.failLyric) throw new Error('upstream down');
        return jsonResponse(options.lyric ?? neteaseLyric);
    }
    throw new Error(`unexpected upstream url: ${url}`);
};

const run = async (
    req: TrackHttpRequest,
    fetchImpl: TrackFetch,
    options: { timeoutMs?: number; neteaseApiBase?: string; qishuiApiBase?: string } = {},
): Promise<{ res: ReturnType<typeof createResponse>; body: any }> => {
    const res = createResponse();
    await createTrackHandler({
        fetchImpl,
        timeoutMs: options.timeoutMs,
        neteaseApiBase: options.neteaseApiBase ?? 'https://netease.example',
        qishuiApiBase: options.qishuiApiBase ?? '',
        now: () => 1700000000000,
    })(req, res);
    return { res, body: bodyOf(res) };
};

describe('track handler routing', () => {
    it('rejects non-GET with 405', async () => {
        const { res, body } = await run(
            { method: 'POST', url: '/api/track?provider=netease&id=123' },
            createNeteaseFetch(),
        );
        expect(res.statusCode).toBe(405);
        expect(body.error).toBe('method_not_allowed');
    });

    it('rejects a request with neither id nor shareUrl with 400', async () => {
        const { res, body } = await run({ method: 'GET', url: '/api/track' }, createNeteaseFetch());
        expect(res.statusCode).toBe(400);
        expect(body.error).toBe('invalid_request');
    });

    it('rejects an unsupported provider with 501, never inventing an upstream', async () => {
        const { res, body } = await run(
            { method: 'GET', url: '/api/track?provider=spotify&id=123' },
            createNeteaseFetch(),
        );
        expect(res.statusCode).toBe(501);
        expect(body.error).toBe('unsupported_provider');
    });

    it('answers Cache-Control: private, max-age=60', async () => {
        const { res } = await run(
            { method: 'GET', url: '/api/track?provider=netease&id=123' },
            createNeteaseFetch(),
        );
        expect(res.statusCode).toBe(200);
        expect(res.headers['Cache-Control']).toBe('private, max-age=60');
    });

    it('maps an upstream timeout to 504', async () => {
        const hangingFetch: TrackFetch = async (_url, init): Promise<TrackFetchResponse> => {
            await new Promise<never>((_resolve, reject) => {
                init?.signal?.addEventListener('abort', () => {
                    const error = new Error('aborted');
                    error.name = 'AbortError';
                    reject(error);
                });
            });
            throw new Error('unreachable');
        };
        const { res, body } = await run(
            { method: 'GET', url: '/api/track?provider=netease&id=123' },
            hangingFetch,
            { timeoutMs: 10 },
        );
        expect(res.statusCode).toBe(504);
        expect(body.error).toBe('upstream_timeout');
    });
});

describe('track handler: NetEase', () => {
    it('aggregates detail + audio URL + raw lyrics into one payload', async () => {
        const { res, body } = await run(
            { method: 'GET', url: '/api/track?provider=netease&id=123' },
            createNeteaseFetch(),
        );
        expect(res.statusCode).toBe(200);
        expect(body.providerId).toBe('netease');
        expect(body.trackId).toBe('123');
        expect(body.title).toBe('Test Song');
        expect(body.artist).toBe('Singer A, Singer B');
        expect(body.album).toBe('Album');
        expect(body.durationMs).toBe(200000);
        // http 上游地址要升成 https。
        expect(body.audioUrl).toBe('https://audio.example/x.mp3');
        expect(body.preview).toBe(false);
        expect(body.lyrics.lrc).toContain('[00:01.00]line one');
        expect(body.lyrics.translation).toContain('[00:01.00]第一行');
        expect(body.fetchedAt).toBe(1700000000000);
    });

    it('flags a freeTrialInfo clip as a preview with its start', async () => {
        const { res, body } = await run(
            { method: 'GET', url: '/api/track?provider=netease&id=123&quality=high' },
            createNeteaseFetch({
                urlEntry: { url: 'https://audio.example/clip.mp3', fee: 1, freeTrialInfo: { start: 30, end: 60 } },
            }),
        );
        expect(res.statusCode).toBe(200);
        expect(body.preview).toBe(true);
        expect(body.clipStartMs).toBe(30000);
        expect(body.audioQuality).toBe('exhigh');
    });

    it('maps a missing song to 404', async () => {
        const { res, body } = await run(
            { method: 'GET', url: '/api/track?provider=netease&id=999' },
            createNeteaseFetch({ detail: { code: 200, songs: [] } }),
        );
        expect(res.statusCode).toBe(404);
        expect(body.error).toBe('track_not_found');
        expect(res.headers['Cache-Control']).toBe('no-store');
    });

    it('maps a mismatched song id to 404 instead of returning another song', async () => {
        const { res, body } = await run(
            { method: 'GET', url: '/api/track?provider=netease&id=123' },
            createNeteaseFetch({
                detail: {
                    code: 200,
                    songs: [{
                        id: 999,
                        name: 'Some Other Song',
                        ar: [{ name: 'Someone Else' }],
                        al: { name: 'Other Album', picUrl: 'https://cover.example/y.jpg' },
                        dt: 100000,
                    }],
                },
            }),
        );
        expect(res.statusCode).toBe(404);
        expect(body.error).toBe('track_not_found');
        expect(body.title).toBeUndefined();
    });

    it('maps a refused detail call to 502 without leaking the upstream base', async () => {
        const { res, body } = await run(
            { method: 'GET', url: '/api/track?provider=netease&id=123' },
            createNeteaseFetch({ detail: { code: 502 } }),
        );
        expect(res.statusCode).toBe(502);
        expect(body.error).toBe('upstream_failed');
        expect(JSON.stringify(body)).not.toContain('netease.example');
    });

    it('still answers when the audio URL or the lyrics fail', async () => {
        const { res, body } = await run(
            { method: 'GET', url: '/api/track?provider=netease&id=123' },
            createNeteaseFetch({ failUrl: true, failLyric: true }),
        );
        expect(res.statusCode).toBe(200);
        expect(body.audioUrl).toBeNull();
        expect(body.lyrics.lrc).toBe('');
    });

    it('rejects a non-numeric NetEase id with 400', async () => {
        const { res, body } = await run(
            { method: 'GET', url: '/api/track?provider=netease&id=abc' },
            createNeteaseFetch(),
        );
        expect(res.statusCode).toBe(400);
        expect(body.error).toBe('invalid_request');
    });
});

describe('track handler: Apple Music', () => {
    const appleFetch: TrackFetch = async (url) => {
        if (url.includes('itunes.apple.com/lookup')) {
            return jsonResponse({
                resultCount: 1,
                results: [{
                    wrapperType: 'track',
                    kind: 'song',
                    trackId: 123,
                    trackName: 'Hello',
                    artistName: 'Adele',
                    collectionName: '25',
                    artworkUrl100: 'https://cover.example/100x100bb.jpg',
                    trackTimeMillis: 295000,
                    previewUrl: 'https://audio.itunes.apple.com/preview.m4a',
                }],
            });
        }
        throw new Error(`unexpected upstream url: ${url}`);
    };

    it('returns metadata + the trial clip, flagged as a preview with no lyrics', async () => {
        const { res, body } = await run(
            { method: 'GET', url: '/api/track?provider=apple&id=123&storefront=us' },
            appleFetch,
        );
        expect(res.statusCode).toBe(200);
        expect(body.providerId).toBe('apple');
        expect(body.title).toBe('Hello');
        expect(body.artist).toBe('Adele');
        expect(body.durationMs).toBe(295000);
        expect(body.audioUrl).toBe('https://audio.itunes.apple.com/preview.m4a');
        expect(body.preview).toBe(true);
        expect(body.lyrics.lrc).toBe('');
    });

    it('maps a missing Apple song to 404', async () => {
        const missingFetch: TrackFetch = async () => jsonResponse({ resultCount: 0, results: [] });
        const { res, body } = await run(
            { method: 'GET', url: '/api/track?provider=apple&id=999' },
            missingFetch,
        );
        expect(res.statusCode).toBe(404);
        expect(body.error).toBe('track_not_found');
    });

    it('resolves an Apple share link to the same payload', async () => {
        const { res, body } = await run(
            { method: 'GET', url: `/api/track?shareUrl=${encodeURIComponent('https://music.apple.com/us/album/hello/1544494115?i=123')}` },
            appleFetch,
        );
        expect(res.statusCode).toBe(200);
        expect(body.title).toBe('Hello');
    });
});
