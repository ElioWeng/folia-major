import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

// test/unit/onlineMusic/kkboxServerless.test.ts
// Vercel KKBOX 入口（api-ts/kkbox.ts）的中间层行为：路由、入参校验、Token 缓存与过期、单飞刷新、
// 401 重取重试一次、上游错误映射。
// 这里断言的是「中间层做了什么」，不是 KKBOX 上游行为 —— 上游一律用替身代替，绝不发真实请求，
// 也没有真实 KKBOX 密钥；凭据用测试专用的假值，响应里绝不能出现它们。
// expires_in 的语义未确认（Phase 0 U3：Python SDK 说是 unix 时间戳，Go SDK 当作秒数），
// 测试只覆盖实现里写明的三向解释，不把任一语义硬编码成事实；限流数字同样不编。

import {
    DEFAULT_KKBOX_TIMEOUT_MS,
    KKBOX_API_BASE_URL,
    KKBOX_DEFAULT_TERRITORY,
    KKBOX_MAX_LIMIT,
    KKBOX_PATHS,
    KKBOX_TERRITORIES,
    KKBOX_TOKEN_URL,
    config,
    createKkboxHandler,
    resolveTokenExpiryMs,
} from '../../../api-ts/kkbox';
import type { KkboxFetch, KkboxFetchResponse, KkboxHttpRequest, KkboxHttpResponse } from '../../../api-ts/kkbox';

const repoRoot = path.resolve(__dirname, '../../..');

const FAKE_CLIENT_ID = 'fake-client-id';
const FAKE_CLIENT_SECRET = 'fake-client-secret';
const FAKE_TOKEN = 'fake-access-token';
const FAKE_TOKEN_2 = 'fake-access-token-2';

const createResponse = (): KkboxHttpResponse & { statusCode: number; headers: Record<string, string | string[]>; bodyText: string } => {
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

const jsonResponse = (status: number, data: unknown, retryAfter: string | null = null): KkboxFetchResponse => ({
    status,
    headers: { get: (name: string) => (name.toLowerCase() === 'retry-after' ? retryAfter : null) },
    json: async () => data,
});

const tokenResponse = (accessToken: string, expiresIn: unknown): KkboxFetchResponse => (
    jsonResponse(200, { access_token: accessToken, expires_in: expiresIn, token_type: 'Bearer' })
);

interface FakeUpstream {
    fetchImpl: KkboxFetch;
    tokenCalls: Array<{ url: string; init: Parameters<KkboxFetch>[1] }>;
    apiCalls: Array<{ url: string; init: Parameters<KkboxFetch>[1] }>;
}

/**
 * 可控的上游替身：Token 端点与数据接口分开记调用；数据接口的行为由 `apiBehavior` 决定，
 * 默认每次都回 200。Token 响应默认 `expires_in: 3600`（秒数解释下足够缓存整场测试）。
 */
const createFakeUpstream = (options: {
    apiBehavior?: (callIndex: number, url: string) => KkboxFetchResponse | Promise<KkboxFetchResponse>;
    tokenExpiresIn?: unknown;
    tokenBehavior?: (callIndex: number) => KkboxFetchResponse | Promise<KkboxFetchResponse>;
} = {}): FakeUpstream => {
    const tokenCalls: FakeUpstream['tokenCalls'] = [];
    const apiCalls: FakeUpstream['apiCalls'] = [];
    let apiCallIndex = 0;
    let tokenCallIndex = 0;
    const fetchImpl: KkboxFetch = async (url, init) => {
        if (url === KKBOX_TOKEN_URL) {
            tokenCalls.push({ url, init });
            tokenCallIndex += 1;
            if (options.tokenBehavior) return options.tokenBehavior(tokenCallIndex);
            return tokenResponse(tokenCallIndex === 1 ? FAKE_TOKEN : FAKE_TOKEN_2, options.tokenExpiresIn ?? 3600);
        }
        apiCalls.push({ url, init });
        apiCallIndex += 1;
        if (options.apiBehavior) return options.apiBehavior(apiCallIndex, url);
        return jsonResponse(200, { data: [{ id: 'track-1' }] });
    };
    return { fetchImpl, tokenCalls, apiCalls };
};

const setFakeCredentials = (): void => {
    vi.stubEnv('KKBOX_CLIENT_ID', FAKE_CLIENT_ID);
    vi.stubEnv('KKBOX_CLIENT_SECRET', FAKE_CLIENT_SECRET);
};

afterEach(() => {
    vi.unstubAllEnvs();
});

const run = async (
    fake: FakeUpstream,
    req: KkboxHttpRequest,
    options: { timeoutMs?: number } = {},
): Promise<{ res: ReturnType<typeof createResponse>; body: any }> => {
    const res = createResponse();
    await createKkboxHandler({ fetchImpl: fake.fetchImpl, timeoutMs: options.timeoutMs })(req, res);
    return { res, body: bodyOf(res) };
};

const searchReq = (query = 'q=%E6%B5%B7%E9%98%94%E5%A4%A9%E7%A9%BA'): KkboxHttpRequest => ({
    method: 'GET',
    url: `/api/kkbox?path=/search&${query}`,
});

describe('KKBOX Vercel wrapper', () => {
    it('declares the Node runtime', () => {
        expect(config).toEqual({ runtime: 'nodejs' });
    });

    it('exposes exactly the Phase 1 design endpoints, and never /recommendations', () => {
        expect(KKBOX_PATHS).toEqual([
            '/search',
            '/tracks/:id',
            '/artists/:id',
            '/artists/:id/albums',
            '/artists/:id/top-tracks',
            '/artists/:id/related-artists',
            '/albums/:id',
            '/albums/:id/tracks',
            '/charts',
            '/charts/:id/tracks',
            '/featured-playlists',
            '/featured-playlist-categories',
            '/new-hits-playlists',
            '/new-release-categories',
            '/shared-playlists/:id/tracks',
            '/genre-stations',
            '/mood-stations',
        ]);
        expect(KKBOX_PATHS.some((entry) => entry.includes('recommendation'))).toBe(false);
    });

    it('allows only TW/HK/SG/MY/JP, defaults to TW, and never CN', () => {
        expect([...KKBOX_TERRITORIES]).toEqual(['TW', 'HK', 'SG', 'MY', 'JP']);
        expect(KKBOX_TERRITORIES).not.toContain('CN');
        expect(KKBOX_DEFAULT_TERRITORY).toBe('TW');
    });

    it('rebuilds the backend path from the rewrite parameter and drops it from the params', async () => {
        setFakeCredentials();
        const fake = createFakeUpstream();
        const { res, body } = await run(fake, searchReq('q=hello&type=track&territory=HK&limit=10&offset=5&unknown=drop-me'));

        expect(res.statusCode).toBe(200);
        expect(body).toEqual({ status: 200, body: { data: [{ id: 'track-1' }] } });
        expect(fake.apiCalls).toHaveLength(1);
        const apiUrl = new URL(fake.apiCalls[0].url);
        expect(apiUrl.origin + apiUrl.pathname).toBe(`${KKBOX_API_BASE_URL}/search`);
        expect(apiUrl.searchParams.get('q')).toBe('hello');
        expect(apiUrl.searchParams.get('type')).toBe('track');
        expect(apiUrl.searchParams.get('territory')).toBe('HK');
        expect(apiUrl.searchParams.get('limit')).toBe('10');
        expect(apiUrl.searchParams.get('offset')).toBe('5');
        expect(apiUrl.searchParams.has('unknown')).toBe(false);
        expect(apiUrl.searchParams.has('path')).toBe(false);
        expect(fake.apiCalls[0].init?.headers?.Authorization).toBe(`Bearer ${FAKE_TOKEN}`);
    });

    it('falls back to the bare path when the rewrite parameter is absent, and defaults territory to TW', async () => {
        setFakeCredentials();
        const fake = createFakeUpstream();
        await run(fake, { method: 'GET', url: '/api/kkbox/tracks/abc123' });

        expect(fake.apiCalls).toHaveLength(1);
        const apiUrl = new URL(fake.apiCalls[0].url);
        expect(apiUrl.pathname).toBe('/v1.1/tracks/abc123');
        expect(apiUrl.searchParams.get('territory')).toBe('TW');
    });

    it('exchanges the token with client credentials over HTTP Basic Auth', async () => {
        setFakeCredentials();
        const fake = createFakeUpstream();
        await run(fake, searchReq());

        expect(fake.tokenCalls).toHaveLength(1);
        const tokenCall = fake.tokenCalls[0];
        expect(tokenCall.url).toBe(KKBOX_TOKEN_URL);
        expect(tokenCall.init?.method).toBe('POST');
        expect(tokenCall.init?.headers?.['Content-Type']).toBe('application/x-www-form-urlencoded');
        expect(tokenCall.init?.body).toBe('grant_type=client_credentials');
        const basic = tokenCall.init?.headers?.Authorization ?? '';
        expect(basic.startsWith('Basic ')).toBe(true);
        expect(Buffer.from(basic.slice('Basic '.length), 'base64').toString('utf8')).toBe(
            `${FAKE_CLIENT_ID}:${FAKE_CLIENT_SECRET}`,
        );
    });

    it('caches the token in memory: two requests cost one token exchange', async () => {
        setFakeCredentials();
        const fake = createFakeUpstream();
        const handler = createKkboxHandler({ fetchImpl: fake.fetchImpl });
        const first = createResponse();
        await handler(searchReq(), first);
        const second = createResponse();
        await handler(searchReq(), second);

        expect(fake.tokenCalls).toHaveLength(1);
        expect(fake.apiCalls).toHaveLength(2);
        expect(bodyOf(first).status).toBe(200);
        expect(bodyOf(second).status).toBe(200);
    });

    it('treats a short seconds-style expires_in as expired (margin covers it) and re-exchanges', async () => {
        // expires_in=1 秒：扣掉 60 秒安全余量后已过期，下次请求必须重新换 Token。
        // 这只验证“余量让短寿命 Token 不被缓存”，不断言官方 expires_in 的真实取值。
        setFakeCredentials();
        const fake = createFakeUpstream({ tokenExpiresIn: 1 });
        const handler = createKkboxHandler({ fetchImpl: fake.fetchImpl });
        await handler(searchReq(), createResponse());
        await handler(searchReq(), createResponse());

        expect(fake.tokenCalls).toHaveLength(2);
    });

    it('accepts a unix-timestamp-style expires_in as a real expiry and caches the token', () => {
        // 三向解释的秒时间戳一支：数值大到像 unix 秒时间戳时当绝对时刻；这里只验证换算函数本身。
        const now = Date.now();
        const futureEpochSeconds = Math.floor(now / 1000) + 3600;
        const expiry = resolveTokenExpiryMs(futureEpochSeconds, now);
        expect(expiry).toBe(futureEpochSeconds * 1000);
        expect(resolveTokenExpiryMs(3600, now)).toBe(now + 3600 * 1000);
        expect(resolveTokenExpiryMs(undefined, now)).toBeUndefined();
        expect(resolveTokenExpiryMs('not-a-number', now)).toBeUndefined();
        expect(resolveTokenExpiryMs(0, now)).toBeUndefined();
    });

    it('treats a millisecond-timestamp-style expires_in as an absolute millisecond expiry', () => {
        // 三向解释的第三支：数值大到像 unix 毫秒时间戳（>= 1e12）时已是毫秒，不再乘 1000；
        // 否则 1.7e12 会被算到约 5 万年后，Token 近乎永久缓存。
        const now = Date.now();
        const futureEpochMs = now + 3600 * 1000;
        expect(resolveTokenExpiryMs(futureEpochMs, now)).toBe(futureEpochMs);
        expect(resolveTokenExpiryMs(String(futureEpochMs), now)).toBe(futureEpochMs);
    });

    it('refreshes only once for concurrent requests (single-flight)', async () => {
        setFakeCredentials();
        let releaseToken!: (value: KkboxFetchResponse) => void;
        const tokenGate = new Promise<KkboxFetchResponse>((resolve) => {
            releaseToken = resolve;
        });
        const fake = createFakeUpstream({
            tokenBehavior: () => tokenGate,
        });
        const handler = createKkboxHandler({ fetchImpl: fake.fetchImpl });
        const first = handler(searchReq(), createResponse());
        const second = handler(searchReq(), createResponse());
        // 两个请求都卡在同一次换 Token 上：先放行，两个都应共用这一枚 Token。
        await Promise.resolve();
        expect(fake.tokenCalls).toHaveLength(1);
        releaseToken(tokenResponse(FAKE_TOKEN, 3600));
        await Promise.all([first, second]);

        expect(fake.tokenCalls).toHaveLength(1);
        expect(fake.apiCalls).toHaveLength(2);
    });

    it('retries once after a 401 with a fresh token, then succeeds', async () => {
        setFakeCredentials();
        const fake = createFakeUpstream({
            apiBehavior: (callIndex) => (
                callIndex === 1
                    ? jsonResponse(401, { error: { message: 'token expired' } })
                    : jsonResponse(200, { data: [{ id: 'track-1' }] })
            ),
        });
        const { res, body } = await run(fake, searchReq());

        expect(res.statusCode).toBe(200);
        expect(body).toEqual({ status: 200, body: { data: [{ id: 'track-1' }] } });
        expect(fake.tokenCalls).toHaveLength(2);
        expect(fake.apiCalls).toHaveLength(2);
        expect(fake.apiCalls[1].init?.headers?.Authorization).toBe(`Bearer ${FAKE_TOKEN_2}`);
    });

    it('gives up after the second 401 instead of retrying forever', async () => {
        setFakeCredentials();
        const fake = createFakeUpstream({
            apiBehavior: () => jsonResponse(401, { error: { message: 'token expired' } }),
        });
        const { res, body } = await run(fake, searchReq());

        expect(res.statusCode).toBe(502);
        expect(body.error.code).toBe('upstream-unauthorized');
        expect(fake.tokenCalls).toHaveLength(2);
        expect(fake.apiCalls).toHaveLength(2);
        expect(res.bodyText).not.toContain(FAKE_TOKEN);
        expect(res.bodyText).not.toContain(FAKE_TOKEN_2);
    });

    it('rejects a search without q instead of forwarding it upstream', async () => {
        setFakeCredentials();
        const fake = createFakeUpstream();
        const { res, body } = await run(fake, searchReq('type=track'));

        expect(res.statusCode).toBe(400);
        expect(body.error.code).toBe('invalid-request');
        expect(fake.tokenCalls).toHaveLength(0);
        expect(fake.apiCalls).toHaveLength(0);
    });

    it('rejects CN and other unlisted territories without forwarding', async () => {
        setFakeCredentials();
        const fake = createFakeUpstream();
        for (const territory of ['CN', 'MO', 'US', 'tw-']) {
            const { res, body } = await run(fake, searchReq(`q=x&territory=${territory}`));
            expect(res.statusCode).toBe(400);
            expect(body.error.code).toBe('invalid-request');
        }
        expect(fake.apiCalls).toHaveLength(0);
    });

    it('accepts a lowercase territory by normalizing it', async () => {
        setFakeCredentials();
        const fake = createFakeUpstream();
        const { res } = await run(fake, searchReq('q=x&territory=hk'));

        expect(res.statusCode).toBe(200);
        expect(new URL(fake.apiCalls[0].url).searchParams.get('territory')).toBe('HK');
    });

    it('rejects a bad search type, limit, and offset without forwarding', async () => {
        setFakeCredentials();
        const fake = createFakeUpstream();
        const badQueries = [
            'q=x&type=video',
            'q=x&type=track,video',
            'q=x&limit=0',
            `q=x&limit=${KKBOX_MAX_LIMIT + 1}`,
            'q=x&limit=abc',
            'q=x&limit=1.5',
            'q=x&offset=-1',
            'q=x&offset=abc',
        ];
        for (const query of badQueries) {
            const { res, body } = await run(fake, searchReq(query));
            expect(res.statusCode).toBe(400);
            expect(body.error.code).toBe('invalid-request');
        }
        expect(fake.apiCalls).toHaveLength(0);
    });

    it('rejects a malformed resource id with 400 instead of forwarding it', async () => {
        setFakeCredentials();
        const fake = createFakeUpstream();
        const { res, body } = await run(fake, { method: 'GET', url: '/api/kkbox?path=/tracks/bad!id' });

        expect(res.statusCode).toBe(400);
        expect(body.error.code).toBe('invalid-request');
        expect(fake.apiCalls).toHaveLength(0);
    });

    it('rejects unlisted operations, including /recommendations, with 404', async () => {
        setFakeCredentials();
        const fake = createFakeUpstream();
        for (const path of ['/recommendations', '/tracks', '/artists/abc/unknown', '/login']) {
            const { res, body } = await run(fake, { method: 'GET', url: `/api/kkbox?path=${path}` });
            expect(res.statusCode).toBe(404);
            expect(body.error.code).toBe('unknown-operation');
        }
        expect(fake.apiCalls).toHaveLength(0);
    });

    it('rejects other methods', async () => {
        setFakeCredentials();
        const fake = createFakeUpstream();
        const { res, body } = await run(fake, { method: 'POST', url: '/api/kkbox?path=/search&q=x' });

        expect(res.statusCode).toBe(405);
        expect(body.error.code).toBe('method-not-allowed');
        expect(fake.apiCalls).toHaveLength(0);
    });

    it('reports missing server credentials as 502 without calling the token endpoint', async () => {
        vi.stubEnv('KKBOX_CLIENT_ID', '');
        vi.stubEnv('KKBOX_CLIENT_SECRET', '');
        const fake = createFakeUpstream();
        const { res, body } = await run(fake, searchReq());

        expect(res.statusCode).toBe(502);
        expect(body.error.code).toBe('kkbox-credentials-missing');
        expect(fake.tokenCalls).toHaveLength(0);
        expect(fake.apiCalls).toHaveLength(0);
        expect(res.bodyText).not.toContain(FAKE_CLIENT_SECRET);
    });

    it('reports a token endpoint 401 or 403 as rejected credentials, not as a generic upstream failure', async () => {
        setFakeCredentials();
        for (const tokenStatus of [401, 403]) {
            const fake = createFakeUpstream({
                tokenBehavior: () => jsonResponse(tokenStatus, { error: 'invalid_client' }),
            });
            const { res, body } = await run(fake, searchReq());

            expect(res.statusCode).toBe(502);
            expect(body.error.code).toBe('kkbox-credentials-rejected');
            expect(fake.tokenCalls).toHaveLength(1);
            expect(fake.apiCalls).toHaveLength(0);
            expect(res.bodyText).not.toContain(FAKE_CLIENT_SECRET);
            expect(res.bodyText).not.toContain(FAKE_CLIENT_ID);
        }
    });

    it('passes an upstream-answered failure through with HTTP 200, like the KuGou wrapper', async () => {
        setFakeCredentials();
        const fake = createFakeUpstream({
            apiBehavior: () => jsonResponse(404, { error: { message: 'not found' } }),
        });
        const { res, body } = await run(fake, { method: 'GET', url: '/api/kkbox?path=/tracks/abc123' });

        expect(res.statusCode).toBe(200);
        expect(body).toEqual({ status: 404, body: { error: { message: 'not found' } } });
    });

    it('maps an upstream 429 to HTTP 429 with the Retry-After the upstream asked for', async () => {
        setFakeCredentials();
        const fake = createFakeUpstream({
            apiBehavior: () => jsonResponse(429, { error: { message: 'slow down' } }, '120'),
        });
        const { res, body } = await run(fake, searchReq());

        expect(res.statusCode).toBe(429);
        expect(res.headers['Retry-After']).toBe('120');
        expect(body.error.code).toBe('upstream-rate-limited');
        expect(body.error.retryAfterMs).toBe(120000);
    });

    it('turns an upstream network failure into a structured 502 without leaking the cause', async () => {
        setFakeCredentials();
        const networkError = new Error('socket hang up');
        const failingFetch: KkboxFetch = async (url) => {
            if (url === KKBOX_TOKEN_URL) return tokenResponse(FAKE_TOKEN, 3600);
            throw networkError;
        };
        const fake: FakeUpstream = { fetchImpl: failingFetch, tokenCalls: [], apiCalls: [] };
        const { res, body } = await run(fake, searchReq());

        expect(res.statusCode).toBe(502);
        expect(body).toEqual({ error: { code: 'upstream-unavailable', message: 'KKBOX did not answer' } });
        expect(res.bodyText).not.toContain('socket hang up');
        expect(res.bodyText).not.toContain(FAKE_TOKEN);
        expect(res.bodyText).not.toContain(FAKE_CLIENT_SECRET);
    });

    it('times out a hung upstream call instead of burning the whole function duration', async () => {
        setFakeCredentials();
        const hangingFetch: KkboxFetch = async (url) => {
            if (url === KKBOX_TOKEN_URL) return tokenResponse(FAKE_TOKEN, 3600);
            return new Promise(() => {});
        };
        const fake: FakeUpstream = { fetchImpl: hangingFetch, tokenCalls: [], apiCalls: [] };
        const { res, body } = await run(fake, searchReq(), { timeoutMs: 10 });

        expect(res.statusCode).toBe(504);
        expect(body).toEqual({ error: { code: 'upstream-timeout', message: 'KKBOX did not answer in time' } });
    });

    it('defaults the timeout to 8 seconds', () => {
        expect(DEFAULT_KKBOX_TIMEOUT_MS).toBe(8000);
    });
});

describe('KKBOX Vercel deployment gates', () => {
    it('keeps the compiled Vercel entry in the repository', () => {
        // `api/` 是入库产物目录，Vercel 部署直接消费它；漏掉这一步 CI 全绿但线上 404。
        expect(existsSync(path.join(repoRoot, 'api/kkbox.js'))).toBe(true);
    });

    it('rewrites /api/kkbox/:path* to the flat entry', () => {
        const vercel = JSON.parse(readFileSync(path.join(repoRoot, 'vercel.json'), 'utf8')) as {
            rewrites?: Array<{ source?: string; destination?: string }>;
        };
        expect(vercel.rewrites).toContainEqual({ source: '/api/kkbox/:path*', destination: '/api/kkbox?path=/:path*' });
    });

    it('keeps the credentials server-only: no VITE_ prefix and no placeholder secret in code', () => {
        const source = readFileSync(path.join(repoRoot, 'api-ts/kkbox.ts'), 'utf8');
        expect(source).not.toMatch(/VITE_KKBOX/);
        expect(source).not.toMatch(/KKBOX_CLIENT_SECRET\s*=/);
        expect(source).not.toMatch(/KKBOX_CLIENT_ID\s*=/);
        expect(source).toContain('process.env.KKBOX_CLIENT_ID');
        expect(source).toContain('process.env.KKBOX_CLIENT_SECRET');
    });
});
