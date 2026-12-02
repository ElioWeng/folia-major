import { describe, expect, it } from 'vitest';

// test/unit/onlineMusic/deezerServerless.test.ts
// Vercel Deezer 入口（api-ts/deezer.ts）的中间层行为：路由、入参校验、上游错误映射。
// 这里断言的是「中间层做了什么」，不是 Deezer 上游行为 —— 上游一律用替身代替，绝不发真实请求，
// 也没有任何凭据（公开 API 免 key，中间层不持有密钥）。

import {
    DEFAULT_DEEZER_TIMEOUT_MS,
    DEEZER_API_BASE_URL,
    DEEZER_MAX_LIMIT,
    DEEZER_PATHS,
    config,
    createDeezerHandler,
} from '../../../api-ts/deezer';
import type { DeezerFetch, DeezerFetchResponse, DeezerHttpRequest, DeezerHttpResponse } from '../../../api-ts/deezer';

const createResponse = (): DeezerHttpResponse & { statusCode: number; headers: Record<string, string | string[]>; bodyText: string } => {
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

const jsonResponse = (status: number, data: unknown, retryAfter: string | null = null): DeezerFetchResponse => ({
    status,
    headers: { get: (name: string) => (name.toLowerCase() === 'retry-after' ? retryAfter : null) },
    json: async () => data,
});

interface FakeUpstream {
    fetchImpl: DeezerFetch;
    apiCalls: Array<{ url: string; init: Parameters<DeezerFetch>[1] }>;
}

const createFakeUpstream = (options: {
    apiBehavior?: (callIndex: number, url: string) => DeezerFetchResponse | Promise<DeezerFetchResponse>;
} = {}): FakeUpstream => {
    const apiCalls: FakeUpstream['apiCalls'] = [];
    let apiCallIndex = 0;
    const fetchImpl: DeezerFetch = async (url, init) => {
        apiCalls.push({ url, init });
        apiCallIndex += 1;
        if (options.apiBehavior) return options.apiBehavior(apiCallIndex, url);
        return jsonResponse(200, { data: [{ id: 3135556 }], total: 1, next: null });
    };
    return { fetchImpl, apiCalls };
};

const run = async (
    fake: FakeUpstream,
    req: DeezerHttpRequest,
    options: { timeoutMs?: number } = {},
): Promise<{ res: ReturnType<typeof createResponse>; body: any }> => {
    const res = createResponse();
    await createDeezerHandler({ fetchImpl: fake.fetchImpl, timeoutMs: options.timeoutMs })(req, res);
    return { res, body: bodyOf(res) };
};

const searchReq = (query = 'q=Adele'): DeezerHttpRequest => ({
    method: 'GET',
    url: `/api/deezer?path=/search&${query}`,
});

describe('Deezer Vercel wrapper', () => {
    it('is a plain Node handler with no credentials to configure', () => {
        expect(config).toEqual({ runtime: 'nodejs' });
        expect(DEEZER_API_BASE_URL).toBe('https://api.deezer.com');
        expect(DEEZER_PATHS).toContain('/search');
        expect(DEEZER_PATHS).toContain('/track/:id');
        expect(DEEZER_PATHS).toContain('/album/:id/tracks');
        expect(DEFAULT_DEEZER_TIMEOUT_MS).toBe(8000);
        expect(DEEZER_MAX_LIMIT).toBe(50);
    });

    it('forwards a track search to the public API and passes the answer through', async () => {
        const fake = createFakeUpstream();
        const { res, body } = await run(fake, searchReq('q=Adele&limit=20&index=0'));
        expect(res.statusCode).toBe(200);
        expect(body).toEqual({ status: 200, body: { data: [{ id: 3135556 }], total: 1, next: null } });
        expect(fake.apiCalls[0]?.url).toBe('https://api.deezer.com/search?q=Adele&limit=20&index=0');
        expect(fake.apiCalls[0]?.init?.headers).not.toMatchObject({ Authorization: expect.anything() });
    });

    it('routes album search, track detail, album tracks and artist top to their upstream paths', async () => {
        const fake = createFakeUpstream();
        await run(fake, { method: 'GET', url: '/api/deezer?path=/search/albums&q=Adele' });
        expect(fake.apiCalls[0]?.url).toBe('https://api.deezer.com/search/album?q=Adele');
        await run(fake, { method: 'GET', url: '/api/deezer?path=/track/3135556' });
        expect(fake.apiCalls[1]?.url).toBe('https://api.deezer.com/track/3135556');
        await run(fake, { method: 'GET', url: '/api/deezer?path=/album/302127/tracks&limit=10&index=0' });
        expect(fake.apiCalls[2]?.url).toBe('https://api.deezer.com/album/302127/tracks?limit=10&index=0');
        await run(fake, { method: 'GET', url: '/api/deezer?path=/artist/75798/top&limit=5' });
        expect(fake.apiCalls[3]?.url).toBe('https://api.deezer.com/artist/75798/top?limit=5');
    });

    it('passes an answered upstream error through as HTTP 200 + { status, body }', async () => {
        const fake = createFakeUpstream({
            apiBehavior: () => jsonResponse(200, { error: { type: 'DataException', message: 'no data', code: 800 } }),
        });
        const { res, body } = await run(fake, { method: 'GET', url: '/api/deezer?path=/track/0' });
        expect(res.statusCode).toBe(200);
        expect(body).toEqual({ status: 200, body: { error: { type: 'DataException', message: 'no data', code: 800 } } });
    });

    it('answers a 429 directly with Retry-After, and rejects unknown operations', async () => {
        const fake = createFakeUpstream({
            apiBehavior: () => jsonResponse(429, { error: 'rate limited' }, '30'),
        });
        const { res, body } = await run(fake, searchReq());
        expect(res.statusCode).toBe(429);
        expect(body.error.code).toBe('upstream-rate-limited');
        expect(res.headers['Retry-After']).toBe('30');

        const unknown = await run(createFakeUpstream(), { method: 'GET', url: '/api/deezer?path=/charts' });
        expect(unknown.res.statusCode).toBe(404);
        expect(unknown.body.error.code).toBe('unknown-operation');

        // The artist-search route was removed: no caller ever used it, and the
        // transport has no search_artists operation, so it is unknown, not forwarded.
        const deadRoute = await run(createFakeUpstream(), { method: 'GET', url: '/api/deezer?path=/search/artists&q=Adele' });
        expect(deadRoute.res.statusCode).toBe(404);
        expect(deadRoute.body.error.code).toBe('unknown-operation');
    });

    it('rejects a bad id, a missing query, an over-long query and a limit over the cap with 400', async () => {
        const fake = createFakeUpstream();
        const badId = await run(fake, { method: 'GET', url: '/api/deezer?path=/track/abc' });
        expect(badId.res.statusCode).toBe(400);
        const noQuery = await run(fake, { method: 'GET', url: '/api/deezer?path=/search' });
        expect(noQuery.res.statusCode).toBe(400);
        const longQuery = await run(fake, searchReq(`q=${'a'.repeat(201)}`));
        expect(longQuery.res.statusCode).toBe(400);
        const bigLimit = await run(fake, searchReq('q=Adele&limit=51'));
        expect(bigLimit.res.statusCode).toBe(400);
        expect(fake.apiCalls).toHaveLength(0);
    });

    it('refuses non-GET methods, and maps a timeout to 504 and a dropped upstream to 502', async () => {
        const post = await run(createFakeUpstream(), { method: 'POST', url: '/api/deezer?path=/search&q=Adele' });
        expect(post.res.statusCode).toBe(405);

        const hanging: DeezerFetch = () => new Promise(() => undefined);
        const timeoutRes = createResponse();
        await createDeezerHandler({ fetchImpl: hanging, timeoutMs: 5 })(searchReq(), timeoutRes);
        expect(timeoutRes.statusCode).toBe(504);
        expect(bodyOf(timeoutRes).error.code).toBe('upstream-timeout');

        const failing = createFakeUpstream({
            apiBehavior: async () => { throw new Error('connect ECONNREFUSED'); },
        });
        const { res, body } = await run(failing, searchReq());
        expect(res.statusCode).toBe(502);
        expect(body.error.code).toBe('upstream-unavailable');
    });
});
