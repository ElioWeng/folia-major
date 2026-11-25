import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';

// test/unit/onlineMusic/bodianServerless.test.ts
// Vercel 波点入口（api-ts/bodian.ts）的包装层行为：路径还原、会话随请求走、扫码单例、
// 超时、错误分类。这里断言的是「包装层做了什么」，不是上游行为 —— 上游契约由
// bodian-music-api 自己的实现守。上游用替身代替；真包只在扫码集成那一组里跑，
// 发请求的那一层换成测试里写好的答复。

import { BODIAN_OPERATIONS as PACKAGE_OPERATIONS } from 'bodian-music-api';
import type { BodianRequestFactory, BodianSession, BodianSessionStore } from 'bodian-music-api';
import { createBodianHandler, config, DEFAULT_AUDIO_TIMEOUT_MS, DEFAULT_BODIAN_TIMEOUT_MS, BODIAN_PATH_TO_OPERATION } from '../../../api-ts/bodian';
import type { BodianHandlerApi, BodianHttpRequest, BodianHttpResponse } from '../../../api-ts/bodian';
import { BODIAN_OPERATIONS } from '../../../src/services/onlineMusic/bodian/bodianTransport';

const repoRoot = path.resolve(__dirname, '../../..');

const createResponse = (): BodianHttpResponse & { statusCode: number; headers: Record<string, string | string[]>; bodyText: string } => {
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

const fakeStore = (initial: BodianSession | null = null): BodianSessionStore & { value: BodianSession | null } => {
    const store = {
        value: initial,
        revision: 0,
        get() { return store.value; },
        set(session: BodianSession) { store.value = session; store.revision += 1; },
        clear() { store.value = null; store.revision += 1; },
    };
    return store;
};

const fakeApi = (request: (...args: any[]) => Promise<any>): BodianHandlerApi => (
    { request: vi.fn(request) } as unknown as BodianHandlerApi
);

const run = async (
    handler: (req: BodianHttpRequest, res: BodianHttpResponse) => Promise<void>,
    req: BodianHttpRequest,
): Promise<{ res: ReturnType<typeof createResponse>; body: any }> => {
    const res = createResponse();
    await handler(req, res);
    return { res, body: bodyOf(res) };
};

const SESSION: BodianSession = { uid: '12345', token: 'token-1', user: { id: '12345', nickname: 'N', avatarUrl: 'https://example.test/a.jpg' } };

const post = (url: string, body: unknown): BodianHttpRequest => ({ method: 'POST', url, body });

describe('Bodian Vercel wrapper', () => {
    it('declares the Node runtime: the package needs node:https and qrcode', () => {
        expect(config).toEqual({ runtime: 'nodejs' });
    });

    it('exposes exactly the operations the provider uses, every path mapped', () => {
        // 整张表逐字断言：只抽查几个值的话，其余映射错一个字也不会被测出来。
        expect(BODIAN_PATH_TO_OPERATION).toEqual({
            '/search': 'search',
            '/song/detail': 'song_detail',
            '/audio': 'audio',
            '/lyrics': 'lyrics',
            '/login/qr/key': 'login_qr_key',
            '/login/qr/create': 'login_qr_create',
            '/login/qr/check': 'login_qr_check',
            '/login/qr/cancel': 'login_qr_cancel',
            '/login/status': 'login_status',
            '/logout': 'logout',
            '/user/playlists': 'user_playlists',
            '/user/albums': 'user_albums',
            '/liked/songs': 'liked_songs',
            '/playlist/detail': 'playlist_detail',
            '/playlist/tracks': 'playlist_tracks',
            '/album/detail': 'album_detail',
            '/album/tracks': 'album_tracks',
            '/artist/detail': 'artist_detail',
            '/artist/songs': 'artist_songs',
            '/artist/albums': 'artist_albums',
            '/recommendations': 'recommendations',
            '/home/module': 'home_module',
            '/ai/playlist/detail': 'ai_playlist_detail',
            '/personal/fm': 'personal_fm',
            '/like/song': 'like_song',
            '/playlist/tracks/add': 'playlist_tracks_add',
            '/playlist/tracks/del': 'playlist_tracks_del',
        });
        // 与 transport 和包三方交叉核对：transport 能发的操作必须全在表里，表里也不得多出
        // transport 不认识的操作；包增减操作时这里会跟着失败。
        expect(new Set(Object.values(BODIAN_PATH_TO_OPERATION))).toEqual(new Set(BODIAN_OPERATIONS));
        expect(new Set(Object.values(BODIAN_PATH_TO_OPERATION))).toEqual(new Set(PACKAGE_OPERATIONS));
    });

    it('rebuilds the backend path from the rewrite parameter and drops it from the params', async () => {
        const api = fakeApi(async () => ({ ok: true, data: { resultList: [], total: 0 } }));
        const handler = createBodianHandler({ apiFactory: () => api, qrApi: api, qrSessions: fakeStore() });
        const { res, body } = await run(handler, post('/api/bodian?path=/search', { params: { query: '海阔天空', limit: 5 } }));

        expect(res.statusCode).toBe(200);
        expect(body.status).toBe(200);
        expect(body.session).toBeNull();
        expect(api.request).toHaveBeenCalledWith('search', { query: '海阔天空', limit: 5 });
    });

    it('falls back to the bare path when the rewrite parameter is absent', async () => {
        const api = fakeApi(async () => ({ ok: true, data: { resultList: [] } }));
        const handler = createBodianHandler({ apiFactory: () => api, qrApi: api, qrSessions: fakeStore() });
        await run(handler, post('/api/bodian/search', { params: { query: 'x' } }));

        expect(api.request).toHaveBeenCalledTimes(1);
        expect(api.request).toHaveBeenCalledWith('search', { query: 'x' });
    });

    it('merges a POST JSON body over the query, and keeps the session out of the params', async () => {
        const api = fakeApi(async () => ({ ok: true, data: {} }));
        const handler = createBodianHandler({ apiFactory: () => api, qrApi: api, qrSessions: fakeStore() });
        await run(handler, post('/api/bodian?path=/search&query=query-side', {
            params: { query: 'body-side', session: 'must-not-reach-the-package' },
            session: SESSION,
        }));

        const params = (api.request as ReturnType<typeof vi.fn>).mock.calls[0][1] as Record<string, unknown>;
        expect(params.query).toBe('body-side');
        expect(params).not.toHaveProperty('session');
        expect(params).not.toHaveProperty('path');
    });

    it('seeds the per-request session from the POST body and echoes it back', async () => {
        let captured: BodianSessionStore | undefined;
        const api = fakeApi(async () => ({ ok: true, data: { resultList: [] } }));
        const handler = createBodianHandler({
            apiFactory: (sessions) => { captured = sessions; return api; },
            qrApi: api, qrSessions: fakeStore(),
        });
        const { body } = await run(handler, post('/api/bodian?path=/search', { params: { query: 'x' }, session: SESSION }));

        expect(captured?.get()).toEqual(SESSION);
        expect(body.session).toEqual(SESSION);
    });

    it('treats an incomplete session as anonymous instead of failing', async () => {
        let captured: BodianSessionStore | undefined;
        const api = fakeApi(async () => ({ ok: true, data: {} }));
        const handler = createBodianHandler({
            apiFactory: (sessions) => { captured = sessions; return api; },
            qrApi: api, qrSessions: fakeStore(),
        });
        const { body } = await run(handler, post('/api/bodian?path=/search', {
            params: { query: 'x' },
            session: { uid: '12345', token: 'token-1' },
        }));

        expect(captured?.get()).toBeNull();
        expect(body.session).toBeNull();
    });

    it('returns a null session when the package drops it on auth-required', async () => {
        let captured: BodianSessionStore | undefined;
        const api = fakeApi(async () => {
            captured?.clear();
            return { ok: false, error: { code: 'auth-required', message: 'Bodian sign-in is required' } };
        });
        const handler = createBodianHandler({
            apiFactory: (sessions) => { captured = sessions; return api; },
            qrApi: api, qrSessions: fakeStore(),
        });
        const { res, body } = await run(handler, post('/api/bodian?path=/user/playlists', { params: {}, session: SESSION }));

        // 包答了话的失败：HTTP 200 透传 code 与包自己的句子，让前端的失败分类跑到。
        expect(res.statusCode).toBe(200);
        expect(body.error).toEqual({ code: 'auth-required', message: 'Bodian sign-in is required' });
        expect(body.session).toBeNull();
    });

    it('passes a package failure through with HTTP 200, so the transport failure mapping still runs', async () => {
        const api = fakeApi(async () => (
            { ok: false, error: { code: 'not-playable', message: 'Bodian requires additional playback rights' } }
        ));
        const handler = createBodianHandler({ apiFactory: () => api, qrApi: api, qrSessions: fakeStore() });
        const { res, body } = await run(handler, post('/api/bodian?path=/audio', { params: { id: '1' } }));

        expect(res.statusCode).toBe(200);
        expect(body.error).toEqual({ code: 'not-playable', message: 'Bodian requires additional playback rights' });
    });

    it('turns a hung upstream call into a structured 504 without leaking the cause', async () => {
        const api = fakeApi(() => new Promise(() => {}));
        const handler = createBodianHandler({ apiFactory: () => api, qrApi: api, qrSessions: fakeStore(), timeoutMs: 10 });
        const { res, body } = await run(handler, post('/api/bodian?path=/search', { params: { query: 'x' } }));

        expect(res.statusCode).toBe(504);
        expect(body).toEqual({ error: { code: 'upstream-timeout', message: 'Bodian did not answer in time' } });
    });

    it('turns a thrown upstream error into a structured 502 without leaking the cause', async () => {
        const api = fakeApi(async () => { throw new Error('boom'); });
        const handler = createBodianHandler({ apiFactory: () => api, qrApi: api, qrSessions: fakeStore() });
        const { res, body } = await run(handler, post('/api/bodian?path=/search', { params: { query: 'x' } }));

        expect(res.statusCode).toBe(502);
        expect(body).toEqual({ error: { code: 'upstream-unavailable', message: 'Bodian did not answer' } });
    });

    it('answers a GET on the bare path, reading the operation from the URL', async () => {
        const api = fakeApi(async () => ({ ok: true, data: { resultList: [] } }));
        const handler = createBodianHandler({ apiFactory: () => api, qrApi: api, qrSessions: fakeStore() });
        const { res } = await run(handler, { method: 'GET', url: '/api/bodian/search?query=x' });

        expect(res.statusCode).toBe(200);
        expect(api.request).toHaveBeenCalledWith('search', { query: 'x' });
    });

    it('drops array and object params instead of sending them to the package', async () => {
        const api = fakeApi(async () => ({ ok: true, data: {} }));
        const handler = createBodianHandler({ apiFactory: () => api, qrApi: api, qrSessions: fakeStore() });
        await run(handler, post('/api/bodian?path=/search', {
            params: { query: 'x', tags: ['a', 'b'], filter: { a: 1 }, limit: 5, flag: true },
        }));

        expect(api.request).toHaveBeenCalledWith('search', { query: 'x', limit: 5, flag: true });
    });

    it('gives audio a longer timeout than other operations: it calls the upstream twice', async () => {
        const api = fakeApi(async () => {
            await new Promise(resolve => setTimeout(resolve, 120));
            return { ok: true, data: {} };
        });
        const handler = createBodianHandler({ apiFactory: () => api, qrApi: api, qrSessions: fakeStore(), timeoutMs: 50 });

        const audio = await run(handler, post('/api/bodian?path=/audio', { params: { id: '1' } }));
        expect(audio.res.statusCode).toBe(200);

        const search = await run(handler, post('/api/bodian?path=/search', { params: { query: 'x' } }));
        expect(search.res.statusCode).toBe(504);
    });

    it('refuses QR operations over GET: the key must not land in an access log URL', async () => {
        const qrApi = fakeApi(async () => ({ ok: true, data: { state: 'waiting' } }));
        const handler = createBodianHandler({ apiFactory: () => qrApi, qrApi, qrSessions: fakeStore() });
        const { res, body } = await run(handler, { method: 'GET', url: '/api/bodian?path=/login/qr/check&key=QR1' });

        expect(res.statusCode).toBe(405);
        expect(body.error.code).toBe('method-not-allowed');
        expect(qrApi.request).not.toHaveBeenCalled();
    });

    it('refuses the other QR operations over GET as well', async () => {
        const qrApi = fakeApi(async () => ({ ok: true, data: {} }));
        const handler = createBodianHandler({ apiFactory: () => qrApi, qrApi, qrSessions: fakeStore() });
        const { res, body } = await run(handler, { method: 'GET', url: '/api/bodian?path=/login/qr/create' });

        expect(res.statusCode).toBe(405);
        expect(body.error.code).toBe('method-not-allowed');
        expect(qrApi.request).not.toHaveBeenCalled();
    });

    it('clears the confirmed session from the container when a QR check times out', async () => {
        const qrSessions = fakeStore(SESSION);
        const qrApi = fakeApi(() => new Promise(() => {}));
        const handler = createBodianHandler({ apiFactory: () => qrApi, qrApi, qrSessions, timeoutMs: 10 });
        const { res } = await run(handler, post('/api/bodian?path=/login/qr/check', { params: { key: 'QR1' } }));

        expect(res.statusCode).toBe(504);
        expect(qrSessions.get()).toBeNull();
    });

    it('clears the confirmed session from the container when a QR check throws', async () => {
        const qrSessions = fakeStore(SESSION);
        const qrApi = fakeApi(async () => { throw new Error('boom'); });
        const handler = createBodianHandler({ apiFactory: () => qrApi, qrApi, qrSessions });
        const { res } = await run(handler, post('/api/bodian?path=/login/qr/check', { params: { key: 'QR1' } }));

        expect(res.statusCode).toBe(502);
        expect(qrSessions.get()).toBeNull();
    });

    it('defaults the timeout to 8 seconds', () => {
        expect(DEFAULT_BODIAN_TIMEOUT_MS).toBe(8000);
    });

    it('defaults the audio timeout to 20 seconds', () => {
        expect(DEFAULT_AUDIO_TIMEOUT_MS).toBe(20000);
    });

    it('rejects an unlisted operation instead of exposing the whole operation list', async () => {
        const api = fakeApi(async () => ({ ok: true, data: {} }));
        const handler = createBodianHandler({ apiFactory: () => api, qrApi: api, qrSessions: fakeStore() });
        const { res, body } = await run(handler, post('/api/bodian?path=/login/cellphone', { params: {} }));

        expect(res.statusCode).toBe(404);
        expect(body).toEqual({ error: { code: 'unknown-operation', message: 'Unknown Bodian operation' } });
        expect(api.request).not.toHaveBeenCalled();
    });

    it('rejects other methods', async () => {
        const api = fakeApi(async () => ({ ok: true, data: {} }));
        const handler = createBodianHandler({ apiFactory: () => api, qrApi: api, qrSessions: fakeStore() });
        const { res, body } = await run(handler, { method: 'DELETE', url: '/api/bodian?path=/search' });

        expect(res.statusCode).toBe(405);
        expect(body.error.code).toBe('method-not-allowed');
    });

    it('routes QR operations to the shared instance and data operations to a fresh one', async () => {
        const dataApi = fakeApi(async () => ({ ok: true, data: {} }));
        const qrApi = fakeApi(async () => ({ ok: true, data: { key: 'QR1' } }));
        const handler = createBodianHandler({ apiFactory: () => dataApi, qrApi, qrSessions: fakeStore() });

        await run(handler, post('/api/bodian?path=/search', { params: { query: 'x' } }));
        await run(handler, post('/api/bodian?path=/login/qr/key', { params: {} }));

        expect(dataApi.request).toHaveBeenCalledTimes(1);
        expect(dataApi.request).toHaveBeenCalledWith('search', { query: 'x' });
        expect(qrApi.request).toHaveBeenCalledTimes(1);
        expect(qrApi.request).toHaveBeenCalledWith('login_qr_key', {});
    });

    it('hands a confirmed QR sign-in back in the envelope and clears it from the container', async () => {
        const qrSessions = fakeStore();
        const qrApi = fakeApi(async () => {
            qrSessions.set(SESSION);
            return { ok: true, data: { state: 'confirmed' } };
        });
        const dataApi = fakeApi(async () => ({ ok: true, data: {} }));
        const handler = createBodianHandler({ apiFactory: () => dataApi, qrApi, qrSessions });

        const { body } = await run(handler, post('/api/bodian?path=/login/qr/check', { params: { key: 'QR1' } }));

        expect(body.body).toEqual({ state: 'confirmed' });
        expect(body.session).toEqual(SESSION);
        expect(qrSessions.get()).toBeNull();
    });

    it('echoes the request session while a QR poll is still waiting, instead of clearing the sign-in', async () => {
        const qrApi = fakeApi(async () => ({ ok: true, data: { state: 'waiting' } }));
        const dataApi = fakeApi(async () => ({ ok: true, data: {} }));
        const handler = createBodianHandler({ apiFactory: () => dataApi, qrApi, qrSessions: fakeStore() });

        const { body } = await run(handler, post('/api/bodian?path=/login/qr/check', { params: { key: 'QR1' }, session: SESSION }));

        expect(body.body).toEqual({ state: 'waiting' });
        expect(body.session).toEqual(SESSION);
    });

    it('answers logout through the package and returns a null session', async () => {
        let captured: BodianSessionStore | undefined;
        const api = fakeApi(async () => {
            captured?.clear();
            return { ok: true, data: null };
        });
        const handler = createBodianHandler({
            apiFactory: (sessions) => { captured = sessions; return api; },
            qrApi: api, qrSessions: fakeStore(),
        });
        const { body } = await run(handler, post('/api/bodian?path=/logout', { params: {}, session: SESSION }));

        expect(api.request).toHaveBeenCalledWith('logout', {});
        expect(body.session).toBeNull();
    });
});

// 真包 + 测试里写好的 HTTP 答复：只走扫码这一条，验证包装器的单例、设备标识与包的
// QR 状态机接得上。其它操作仍用上面的替身，不在这里调真上游。
describe('Bodian QR flow with the real package', () => {
    // 包的 requestFactory 接口：收 url 与 method，返回一个能 setHeader/end/destroy 的请求；
    // onResponse 拿到的是带 statusCode/headers 的 EventEmitter。
    const stubHttp = (routes: Array<{ match: (url: string) => boolean; answer: unknown }>, seen: { devid: string[] }): BodianRequestFactory => {
        const factory = (({ url }: { url: string }, onResponse: (response: any) => void): any => {
            const req: any = new EventEmitter();
            const headers: Record<string, string> = {};
            req.setHeader = (name: string, value: string) => { headers[name] = value; };
            req.end = () => {
                const route = routes.find(entry => entry.match(url));
                const emitter: any = new EventEmitter();
                emitter.statusCode = route ? 200 : 404;
                emitter.headers = {};
                if (headers.devid) seen.devid.push(headers.devid);
                onResponse(emitter);
                const payload = route ? route.answer : { code: 404, msg: 'no route' };
                emitter.emit('data', Buffer.from(JSON.stringify(payload)));
                emitter.emit('end');
            };
            req.destroy = () => {};
            return req;
        }) as unknown as BodianRequestFactory;
        return factory;
    };

    it('issues a QR key, renders its code, and confirms the sign-in on the same instance', async () => {
        const seen = { devid: [] as string[] };
        const handler = createBodianHandler({
            requestFactory: stubHttp([
                {
                    match: url => url.includes('/api/ucenter/login/qrCode') && !url.includes('qrCodeStatus'),
                    answer: { code: 200, data: { qrCode: 'TESTKEY' } },
                },
                {
                    match: url => url.includes('/api/ucenter/login/qrCodeStatus'),
                    answer: { code: 200, data: { status: 3 } },
                },
                {
                    match: url => url.includes('/api/ucenter/users/login'),
                    answer: { code: 200, data: { uid: '12345', token: 'token-1', userInfo: { id: '12345', nickname: 'N', avatarUrl: 'https://example.test/a.jpg' } } },
                },
            ], seen),
            timeoutMs: 5000,
        });

        const keyed = await run(handler, post('/api/bodian?path=/login/qr/key', { params: {} }));
        expect(keyed.res.statusCode).toBe(200);
        expect(keyed.body.body).toEqual({ key: 'TESTKEY' });

        const created = await run(handler, post('/api/bodian?path=/login/qr/create', { params: { key: 'TESTKEY' } }));
        expect(created.res.statusCode).toBe(200);
        expect(created.body.body.imageUrl).toMatch(/^data:image\/png;base64,/);

        const checked = await run(handler, post('/api/bodian?path=/login/qr/check', { params: { key: 'TESTKEY' } }));
        expect(checked.res.statusCode).toBe(200);
        expect(checked.body.body).toEqual({ state: 'confirmed' });
        expect(checked.body.session).toEqual(SESSION);

        // 设备标识：32 位小写 hex，同一个 handler 内两次调用不变。
        expect(seen.devid.length).toBeGreaterThan(0);
        for (const devid of seen.devid) expect(devid).toMatch(/^[a-f0-9]{32}$/);
        expect(new Set(seen.devid).size).toBe(1);
    });

    it('reports a QR key the instance never issued as expired', async () => {
        const handler = createBodianHandler({
            requestFactory: stubHttp([], { devid: [] }),
            timeoutMs: 5000,
        });
        const { res, body } = await run(handler, post('/api/bodian?path=/login/qr/create', { params: { key: 'NOPE' } }));

        expect(res.statusCode).toBe(200);
        expect(body.error).toEqual({ code: 'unavailable', message: 'Bodian QR code expired' });
    });
});

describe('Bodian Vercel deployment gates', () => {
    it('keeps the compiled Vercel entry in the repository', () => {
        // `api/` 是入库产物目录，Vercel 部署直接消费它；漏掉这一步 CI 全绿但线上 404。
        expect(existsSync(path.join(repoRoot, 'api/bodian.js'))).toBe(true);
    });

    it('rewrites /api/bodian/:path* to the flat entry', () => {
        const vercel = JSON.parse(readFileSync(path.join(repoRoot, 'vercel.json'), 'utf8')) as {
            rewrites?: Array<{ source?: string; destination?: string }>;
        };
        expect(vercel.rewrites).toContainEqual({ source: '/api/bodian/:path*', destination: '/api/bodian?path=/:path*' });
    });

    it('documents the same-origin base in .env.example without a real address', () => {
        const example = readFileSync(path.join(repoRoot, '.env.example'), 'utf8');
        expect(example).toContain('VITE_BODIAN_API_BASE=/api/bodian');
        expect(example).not.toMatch(/^VITE_BODIAN_API_BASE=\S/m);
    });

    it('keeps the serverless dependency under the 50MB Vercel limit', () => {
        // bodian-music-api + 它唯一的运行时依赖 qrcode（含其子依赖）；不是整个 node_modules。
        const sizeOf = (dir: string): number => readdirSync(dir, { withFileTypes: true }).reduce((total, entry) => {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) return total + sizeOf(full);
            if (entry.isSymbolicLink()) return total;
            return total + statSync(full).size;
        }, 0);
        const total = sizeOf(path.join(repoRoot, 'node_modules/bodian-music-api'))
            + sizeOf(path.join(repoRoot, 'node_modules/qrcode'));
        expect(total).toBeLessThan(50 * 1024 * 1024);
    });
});
