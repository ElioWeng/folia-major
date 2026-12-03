import { describe, expect, it } from 'vitest';

import {
    createAppleResolveHandler,
    type AppleResolveFetch,
    type AppleResolveFetchResponse,
    type AppleResolveHttpRequest,
    type AppleResolveHttpResponse,
} from '../../../api-ts/apple/resolve';

// test/unit/appleMusic/appleResolve.test.ts
// Vercel 歌曲信息入口（api-ts/apple/resolve.ts）的行为：链接校验、iTunes Lookup
// 调用、响应映射与错误码。情形与参考实现（~/workspace/user/files/apple-music-source.txt）
// 的自测一一对应（4 条有效链接、7 条无效链接、无匹配、上游失败、超时），另加
// 服务端入参校验与方法/路由校验。fetch 一律用替身，绝不发真实请求。

const createResponse = (): AppleResolveHttpResponse & { statusCode: number; headers: Record<string, string | string[]>; bodyText: string } => {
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

const jsonResponse = (status: number, data: unknown): AppleResolveFetchResponse => ({
    status,
    ok: status >= 200 && status < 300,
    headers: { get: () => null },
    json: async () => data,
});

const row = { wrapperType: 'track', kind: 'song', trackId: 123, collectionId: 88, trackName: 'Example', artistName: 'Artist' };
const results = (rows: unknown[]): AppleResolveFetchResponse => jsonResponse(200, { results: rows });

const getReq = (raw: string): AppleResolveHttpRequest => ({
    method: 'GET',
    url: `/api/apple/resolve?${new URLSearchParams({ url: raw })}`,
});

const run = async (
    fetchImpl: AppleResolveFetch,
    req: AppleResolveHttpRequest,
    timeoutMs?: number,
): Promise<{ res: ReturnType<typeof createResponse>; body: any }> => {
    const res = createResponse();
    await createAppleResolveHandler({ fetchImpl, ...(timeoutMs !== undefined ? { timeoutMs } : {}) })(req, res);
    return { res, body: bodyOf(res) };
};

const share = 'https://music.apple.com/us/song/123';

describe('Apple resolve server entry', () => {
    it('resolves the four valid link forms from the reference self-test', async () => {
        let calls = 0;
        let mock: AppleResolveFetch = async (url, init) => {
            calls += 1;
            expect(url).toBe('https://itunes.apple.com/lookup?id=123&country=US');
            expect(init?.redirect).toBe('error');
            return results([{ ...row, kind: 'podcast' }, row]);
        };
        const expected = {
            id: '123', storefront: 'us', title: 'Example', artist: 'Artist', album: null,
            cover: null, durationMs: null, embedUrl: 'https://embed.music.apple.com/us/album/88?i=123',
        };
        for (const raw of [share, 'https://music.apple.com/us/album/example/88?i=123&l=en']) {
            const { res, body } = await run(mock, getReq(raw));
            expect(res.statusCode).toBe(200);
            expect(body).toEqual(expected);
        }
        const extra = { album: 'Album', cover: 'https://example.org/cover.jpg', durationMs: 30000, previewUrl: 'https://example.org/preview.m4a' };
        mock = async () => {
            calls += 1;
            return results([{ ...row, collectionName: extra.album, artworkUrl100: extra.cover, trackTimeMillis: 30000, previewUrl: extra.previewUrl }]);
        };
        for (const raw of ['https://music.apple.com/us/song/a-title/123', 'https://music.apple.com/us/album/88?i=123']) {
            const { res, body } = await run(mock, getReq(raw));
            expect(res.statusCode).toBe(200);
            for (const [key, value] of Object.entries(extra)) expect(body[key]).toBe(value);
            expect(body.id).toBe('123');
            expect(body.embedUrl).toBe('https://embed.music.apple.com/us/album/88?i=123');
        }
        expect(calls).toBe(4);
    });

    it('rejects the seven invalid link forms without calling upstream', async () => {
        let calls = 0;
        const mock: AppleResolveFetch = async () => {
            calls += 1;
            return results([row]);
        };
        const bad = [
            share.replace('https:', 'http:'),
            share.replace('.com', '.com:443'),
            share.replace('music.', 'a@music.'),
            share.replace('.com', '.com.example'),
            share.replace('/song/', '/playlist/'),
            share.replace('/song/', '/album/'),
            `${share}/extra`,
        ];
        for (const raw of bad) {
            const { res, body } = await run(mock, getReq(raw));
            expect(res.statusCode).toBe(400);
            expect(body).toEqual({ error: 'invalid_song_url' });
        }
        expect(calls).toBe(0);
    });

    it('answers 404 when no track row matches the id', async () => {
        const mock: AppleResolveFetch = async () => results([
            { ...row, trackId: 9 },
            { ...row, wrapperType: 'collection' },
            { ...row, kind: 'movie' },
        ]);
        const { res, body } = await run(mock, getReq(share));
        expect(res.statusCode).toBe(404);
        expect(body).toEqual({ error: 'song_not_found' });
    });

    it('answers 502 when upstream fails or answers without a usable track', async () => {
        const failing: AppleResolveFetch = async () => jsonResponse(503, {});
        const { res, body } = await run(failing, getReq(share));
        expect(res.statusCode).toBe(502);
        expect(body).toEqual({ error: 'lookup_failed' });

        const noResults: AppleResolveFetch = async () => jsonResponse(200, {});
        const { res: res2, body: body2 } = await run(noResults, getReq(share));
        expect(res2.statusCode).toBe(502);
        expect(body2).toEqual({ error: 'lookup_failed' });

        const noName: AppleResolveFetch = async () => results([{ ...row, trackName: undefined }]);
        const { res: res3, body: body3 } = await run(noName, getReq(share));
        expect(res3.statusCode).toBe(502);
        expect(body3).toEqual({ error: 'lookup_failed' });
    });

    it('answers 502 lookup_timeout when upstream hangs past the limit', async () => {
        const hanging: AppleResolveFetch = async (_url, init) => new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new Error('aborted')), { once: true });
        });
        const { res, body } = await run(hanging, getReq(share), 50);
        expect(res.statusCode).toBe(502);
        expect(body).toEqual({ error: 'lookup_timeout' });
    });

    it('rejects non-GET with 405 and an Allow header', async () => {
        const mock: AppleResolveFetch = async () => results([row]);
        const res = createResponse();
        await createAppleResolveHandler({ fetchImpl: mock })({ method: 'POST', url: '/api/apple/resolve?url=x' }, res);
        expect(res.statusCode).toBe(405);
        expect(bodyOf(res)).toEqual({ error: 'method_not_allowed' });
        expect(res.headers.Allow).toBe('GET');
    });

    it('rejects a missing or repeated url parameter with 400', async () => {
        const mock: AppleResolveFetch = async () => results([row]);
        const missing = await run(mock, { method: 'GET', url: '/api/apple/resolve' });
        expect(missing.res.statusCode).toBe(400);
        expect(missing.body).toEqual({ error: 'invalid_song_url' });

        const repeated = await run(mock, {
            method: 'GET',
            url: `/api/apple/resolve?url=${encodeURIComponent(share)}&url=${encodeURIComponent(share)}`,
        });
        expect(repeated.res.statusCode).toBe(400);
        expect(repeated.body).toEqual({ error: 'invalid_song_url' });
    });

    it('answers 404 for any other path', async () => {
        const mock: AppleResolveFetch = async () => results([row]);
        const { res, body } = await run(mock, { method: 'GET', url: '/api/apple/other?url=x' });
        expect(res.statusCode).toBe(404);
        expect(body).toEqual({ error: 'route_not_found' });
    });

    it('answers 404 route_not_found for POST to any other path', async () => {
        const mock: AppleResolveFetch = async () => results([row]);
        const { res, body } = await run(mock, { method: 'POST', url: '/api/apple/other?url=x' });
        expect(res.statusCode).toBe(404);
        expect(body).toEqual({ error: 'route_not_found' });
    });
});
