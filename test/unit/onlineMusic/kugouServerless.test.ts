import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

// test/unit/onlineMusic/kugouServerless.test.ts
// Vercel 酷狗入口（api-ts/kugou.ts）的包装层行为：路径还原、设备注入、超时、错误分类。
// 这里断言的是「包装层做了什么」，不是上游行为 —— 上游契约由 KuGouMusicApi 自己的实现守。
// 上游用替身代替；真的包只在模块加载时被 require 一次（默认导出那行），测试不调它。

import { createKugouHandler, config, DEFAULT_KUGOU_TIMEOUT_MS, KUGOU_PATH_TO_MODULE } from '../../../api-ts/kugou';
import type { KugouApiLike, KugouHttpRequest, KugouHttpResponse } from '../../../api-ts/kugou';
import { KUGOU_OPERATIONS } from '../../../src/services/onlineMusic/kugou/kugouTransport';

const repoRoot = path.resolve(__dirname, '../../..');

const createResponse = (): KugouHttpResponse & { statusCode: number; headers: Record<string, string | string[]>; bodyText: string } => {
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

const okAnswer = (body: unknown, cookie: string[] = []) => ({ status: 200, body, cookie });

const createApi = (overrides: Partial<KugouApiLike> = {}): KugouApiLike => ({
    search: vi.fn(async () => okAnswer({ data: { info: [] } })),
    register_dev: vi.fn(async () => okAnswer({ data: { dfid: 'DFID1' } }, ['dfid=DFID1'])),
    song_url: vi.fn(async () => okAnswer({ data: [{ play_url: 'https://example.test/x.mp3' }] })),
    lyric: vi.fn(async () => okAnswer({ data: { lyric: '[00:01.00]hi' } })),
    playlist_track_all: vi.fn(async () => okAnswer({ data: [] })),
    ...overrides,
});

const run = async (
    api: KugouApiLike,
    req: KugouHttpRequest,
    options: { timeoutMs?: number } = {},
): Promise<{ res: ReturnType<typeof createResponse>; body: any }> => {
    const res = createResponse();
    await createKugouHandler(api, options)(req, res);
    return { res, body: bodyOf(res) };
};

describe('KuGou Vercel wrapper', () => {
    it('declares the Node runtime: the package needs node:fs, require and axios', () => {
        expect(config).toEqual({ runtime: 'nodejs' });
    });

    it('exposes exactly the operations the provider uses, every path mapped', () => {
        // 整张表逐字断言：只抽查几个值的话，其余 31 条映射错一个字也不会被测出来。
        expect(KUGOU_PATH_TO_MODULE).toEqual({
            '/register/dev': 'register_dev',
            '/login/qr/key': 'login_qr_key',
            '/login/qr/create': 'login_qr_create',
            '/login/qr/check': 'login_qr_check',
            '/user/detail': 'user_detail',
            '/user/vip/detail': 'user_vip_detail',
            '/youth/union/vip': 'youth_union_vip',
            '/youth/day/vip': 'youth_day_vip',
            '/youth/day/vip/upgrade': 'youth_day_vip_upgrade',
            '/user/playlist': 'user_playlist',
            '/user/cloud': 'user_cloud',
            '/user/cloud/url': 'user_cloud_url',
            '/user/listen': 'user_listen',
            '/search': 'search',
            '/audio': 'audio',
            '/krm/audio': 'krm_audio',
            '/song/url': 'song_url',
            '/song/url/new': 'song_url_new',
            '/song/climax': 'song_climax',
            '/search/lyric': 'search_lyric',
            '/lyric': 'lyric',
            '/playlist/track/all': 'playlist_track_all',
            '/playlist/detail': 'playlist_detail',
            '/album/detail': 'album_detail',
            '/album/songs': 'album_songs',
            '/artist/detail': 'artist_detail',
            '/artist/albums': 'artist_albums',
            '/artist/audios': 'artist_audios',
            '/everyday/recommend': 'everyday_recommend',
            '/everyday/history': 'everyday_history',
            '/personal/fm': 'personal_fm',
            '/top/card/youth': 'top_card_youth',
            '/playlist/add': 'playlist_add',
            '/playlist/del': 'playlist_del',
            '/playlist/tracks/add': 'playlist_tracks_add',
            '/playlist/tracks/del': 'playlist_tracks_del',
        });
        expect(KUGOU_PATH_TO_MODULE['/logout']).toBeUndefined();
        // 与 transport 交叉核对：transport 能发的操作（除去没有模块的 logout）必须全在表里，
        // 表里也不得多出 transport 不认识的操作；transport 增减操作时这里会跟着失败。
        expect(new Set(Object.values(KUGOU_PATH_TO_MODULE))).toEqual(
            new Set(KUGOU_OPERATIONS.filter((operation) => operation !== 'logout')),
        );
    });

    it('rebuilds the backend path from the rewrite parameter and drops it from the params', async () => {
        const api = createApi();
        const { res, body } = await run(api, {
            method: 'GET',
            url: '/api/kugou?path=/search&keywords=%E6%B5%B7%E9%98%94%E5%A4%A9%E7%A9%BA&timestamp=123',
        });

        expect(res.statusCode).toBe(200);
        expect(body).toEqual({ status: 200, body: { data: { info: [] } }, cookie: [] });
        const params = (api.search as ReturnType<typeof vi.fn>).mock.calls[0][0] as Record<string, unknown>;
        expect(params.keywords).toBe('海阔天空');
        expect(params.timestamp).toBe('123');
        expect(params).not.toHaveProperty('path');
    });

    it('falls back to the bare path when the rewrite parameter is absent', async () => {
        const api = createApi();
        await run(api, { method: 'GET', url: '/api/kugou/search?keywords=x' });

        expect(api.search as ReturnType<typeof vi.fn>).toHaveBeenCalledTimes(1);
    });

    it('injects the device identity server.js injects, and keeps it stable in one container', async () => {
        const api = createApi();
        const { body: first } = await run(api, { method: 'GET', url: '/api/kugou?path=/register/dev' });
        expect(first.body.data.dfid).toBe('DFID1');

        const calls = (api.register_dev as ReturnType<typeof vi.fn>).mock.calls;
        const cookie = calls[0][0].cookie as Record<string, string>;
        expect(cookie.KUGOU_API_GUID).toMatch(/^[0-9a-f]{32}$/);
        expect(cookie.KUGOU_API_MID).toMatch(/^\d+$/);
        expect(cookie.KUGOU_API_DEV).toMatch(/^[0-9A-Z]{10}$/);
        expect(cookie.KUGOU_API_MAC).toBe('02:00:00:00:00:00');
        expect(cookie.KUGOU_API_WEBGL).toMatch(/^\d+$/);

        await run(api, { method: 'GET', url: '/api/kugou?path=/register/dev' });
        expect((calls[1][0].cookie as Record<string, string>).KUGOU_API_GUID).toBe(cookie.KUGOU_API_GUID);
    });

    it('lets caller cookies win over the injected device identity, except for missing keys', async () => {
        const api = createApi();
        await run(api, {
            method: 'GET',
            url: '/api/kugou?path=/search&keywords=x&cookie=token%3Dabc%3Bdfid%3DCLIENTDFID',
        });

        const cookie = ((api.search as ReturnType<typeof vi.fn>).mock.calls[0][0] as Record<string, unknown>).cookie as Record<string, string>;
        expect(cookie.token).toBe('abc');
        expect(cookie.dfid).toBe('CLIENTDFID');
        expect(cookie.KUGOU_API_GUID).toMatch(/^[0-9a-f]{32}$/);
    });

    it('merges a POST JSON body over the query, cookie included', async () => {
        const api = createApi();
        await run(api, {
            method: 'POST',
            url: '/api/kugou?path=/search&keywords=query-side',
            body: { keywords: 'body-side', cookie: 'token=t1' },
        });

        const params = (api.search as ReturnType<typeof vi.fn>).mock.calls[0][0] as Record<string, unknown>;
        expect(params.keywords).toBe('body-side');
        expect((params.cookie as Record<string, string>).token).toBe('t1');
    });

    it('answers logout locally: the upstream has no logout module', async () => {
        const api = createApi();
        const { res, body } = await run(api, { method: 'GET', url: '/api/kugou?path=/logout' });

        expect(res.statusCode).toBe(200);
        expect(body).toEqual({ status: 200, body: { code: 200 }, cookie: [] });
        expect(api.search as ReturnType<typeof vi.fn>).not.toHaveBeenCalled();
    });

    it('rejects an unlisted operation instead of exposing the whole module directory', async () => {
        const api = createApi();
        const { res, body } = await run(api, { method: 'GET', url: '/api/kugou?path=/login/cellphone&mobile=13800000000' });

        expect(res.statusCode).toBe(404);
        expect(body).toEqual({ error: { code: 'unknown-operation', message: 'Unknown KuGou operation' } });
    });

    it('rejects other methods', async () => {
        const api = createApi();
        const { res, body } = await run(api, { method: 'DELETE', url: '/api/kugou?path=/search' });

        expect(res.statusCode).toBe(405);
        expect(body.error.code).toBe('method-not-allowed');
    });

    it('passes a KuGou-answered failure through with HTTP 200, so the transport 20028 retry still runs', async () => {
        const api = createApi({
            search: vi.fn(async () => {
                throw { status: 502, body: { error_code: 20028, error: '本次请求需要验证' }, cookie: [] };
            }),
        });
        const { res, body } = await run(api, { method: 'GET', url: '/api/kugou?path=/search&keywords=x' });

        expect(res.statusCode).toBe(200);
        expect(body.status).toBe(502);
        expect(body.body.error_code).toBe(20028);
    });

    it('turns an upstream network failure into a structured 502 without leaking the cause', async () => {
        const api = createApi({
            search: vi.fn(async () => {
                throw { status: 502, body: { status: 0, msg: new Error('socket hang up') }, cookie: [] };
            }),
        });
        const { res, body } = await run(api, { method: 'GET', url: '/api/kugou?path=/search&keywords=x' });

        expect(res.statusCode).toBe(502);
        expect(body).toEqual({ error: { code: 'upstream-unavailable', message: 'KuGou did not answer' } });
        expect(res.bodyText).not.toContain('socket hang up');
    });

    it('times out a hung upstream call instead of burning the whole function duration', async () => {
        const api = createApi({ search: vi.fn(() => new Promise(() => {})) });
        const { res, body } = await run(api, { method: 'GET', url: '/api/kugou?path=/search&keywords=x' }, { timeoutMs: 10 });

        expect(res.statusCode).toBe(504);
        expect(body).toEqual({ error: { code: 'upstream-timeout', message: 'KuGou did not answer in time' } });
    });

    it('defaults the timeout to 8 seconds', () => {
        expect(DEFAULT_KUGOU_TIMEOUT_MS).toBe(8000);
    });

    it('maps an axios 429 to HTTP 429 with the Retry-After the upstream asked for', async () => {
        const axiosError = new Error('Request failed with status code 429') as Error & { response: unknown };
        axiosError.response = { status: 429, headers: { 'retry-after': '120' } };
        const api = createApi({
            search: vi.fn(async () => {
                throw { status: 502, body: { status: 0, msg: axiosError }, cookie: [] };
            }),
        });
        const { res, body } = await run(api, { method: 'GET', url: '/api/kugou?path=/search&keywords=x' });

        expect(res.statusCode).toBe(429);
        expect(res.headers['Retry-After']).toBe('120');
        expect(body.error.code).toBe('upstream-rate-limited');
        expect(body.error.retryAfterMs).toBe(120000);
    });

    it('does not fall back to playlist_track_all_new when the module is gone', async () => {
        const playlistTrackAllNew = vi.fn(async () => okAnswer({ data: [] }));
        const api = createApi({ playlist_track_all: undefined, playlist_track_all_new: playlistTrackAllNew });
        const { res, body } = await run(api, { method: 'GET', url: '/api/kugou?path=/playlist/track/all&id=1' });

        expect(res.statusCode).toBe(502);
        expect(body.error.code).toBe('operation-unavailable');
        expect(playlistTrackAllNew).not.toHaveBeenCalled();
    });

    it('reports an operation whose module is missing instead of calling undefined', async () => {
        const api = createApi({ search: undefined });
        const { res, body } = await run(api, { method: 'GET', url: '/api/kugou?path=/search&keywords=x' });

        expect(res.statusCode).toBe(502);
        expect(body.error.code).toBe('operation-unavailable');
    });
});

describe('KuGou Vercel deployment gates', () => {
    it('keeps the compiled Vercel entry in the repository', () => {
        // `api/` 是入库产物目录，Vercel 部署直接消费它；漏掉这一步 CI 全绿但线上 404。
        expect(existsSync(path.join(repoRoot, 'api/kugou.js'))).toBe(true);
    });

    it('rewrites /api/kugou/:path* to the flat entry and includes the dynamic modules for nft', () => {
        const vercel = JSON.parse(readFileSync(path.join(repoRoot, 'vercel.json'), 'utf8')) as {
            rewrites?: Array<{ source?: string; destination?: string }>;
            functions?: Record<string, { includeFiles?: string | string[] }>;
        };
        expect(vercel.rewrites).toContainEqual({ source: '/api/kugou/:path*', destination: '/api/kugou?path=/:path*' });
        const includeFiles = vercel.functions?.['api/kugou.js']?.includeFiles;
        const listed = Array.isArray(includeFiles) ? includeFiles : [includeFiles];
        expect(listed).toContain('node_modules/kugoumusicapi/module/**');
    });

    it('never assigns the lite platform: the default android path is the one that answers', () => {
        // 注释里也不写赋值式，只写“不要设成 lite”：门禁按赋值正则查，注释不能成为漏网口。
        const assignment = /process\.env\.platform\s*=/;
        for (const file of ['api-ts/kugou.ts', 'api/kugou.js']) {
            expect(readFileSync(path.join(repoRoot, file), 'utf8')).not.toMatch(assignment);
        }
    });

    it('documents the same-origin base in .env.example without a real address', () => {
        const example = readFileSync(path.join(repoRoot, '.env.example'), 'utf8');
        expect(example).toContain('VITE_KUGOU_API_BASE=/api/kugou');
        expect(example).not.toMatch(/^VITE_KUGOU_API_BASE=\S/m);
    });
});
