import { Buffer } from 'node:buffer';

// api-ts/kkbox.ts

/**
 * Vercel 上的 KKBOX Open API 入口：把同源的 `/api/kkbox/<操作>` 转发到 `https://api.kkbox.com/v1.1/`。
 *
 * 扁平入口：`vercel.json` 先把 `/api/kkbox/search` rewrite 成 `/api/kkbox?path=/search`，再由本文件
 * 从 `path` 里还原出后端路径（照抄 `api-ts/qq.ts` / `api-ts/kugou.ts` 的先例）。只暴露 `KKBOX_PATHS`
 * 里登记的操作，不做 `/recommendations`（无官方 SDK 佐证，见 Phase 0 合订本）。
 *
 * Node Runtime：只用全局 `fetch` 与 `node:buffer`，不依赖任何 npm 包；凭据只读服务端环境变量
 * `KKBOX_CLIENT_ID` / `KKBOX_CLIENT_SECRET`（绝不加 `VITE_` 前缀，代码里不写默认值或占位密钥）。
 * Auth 服务器不支持 CORS，浏览器不能直连换 Token，所以换 Token 只能在中间层做。
 *
 * Token：`POST https://account.kkbox.com/oauth2/token`，`grant_type=client_credentials`，
 * HTTP Basic Auth。Token 放本处理器的闭包内存变量里缓存（函数容器内有效，冷启动即丢，不落盘、
 * 不进日志）；`expires_in` 以真实响应为准、不硬编码——但它的语义未确认（Python SDK 说是 unix
 * 时间戳，Go SDK 当作秒数，Phase 0 U3），所以 `resolveTokenExpiryMs` 按数值大小三向解释：
 * 大到像 unix 毫秒时间戳（>= 1e12）已是毫秒、不再换算，大到像 unix 秒时间戳（>= 1e9）就当
 * 绝对过期时刻，否则当作从现在起的秒数；读不到合法值就不缓存，
 * 下次请求重新换。另扣 60 秒安全余量：依据是避免 token 在临近过期时因时钟偏差或在途请求被上游
 * 拒收；401 重取重试是第二道防线。并发只发一次换 Token 请求（单飞）；上游 401 时丢弃缓存 Token、
 * 重取后重试一次，第二次仍 401 就报 502。
 *
 * Territory：只接受 TW / HK / SG / MY / JP，默认 TW，没有 CN；MY 以 JS/Go SDK 的 MY 为准，不用 MA
 *（Python SDK 的 MA 疑似笔误，是否有效须真实响应核实，Phase 0 U9）。
 *
 * 超时：上游调用与换 Token 共用一个时限（默认 8 秒，可用 `KKBOX_API_TIMEOUT_MS` 覆盖），用
 * AbortController 真取消 fetch，超时回 504（仿 kugou.ts 的分类）。
 *
 * 错误：上游答了话（含错误 JSON）时透传 HTTP 200 + `{ status, body }`，与 kugou.ts 的包法一致，
 * 让前端 transport 按上游 status 自行处理；限流 → 429 + Retry-After；没答上话（网络错、超时、
 * 换 Token 失败、凭据未配置）才回结构化非 2xx，不把上游内部细节（Token、Secret、URL、原始错）
 * 泄漏出去。Token 端点回 401/403 说明凭据被拒，单独回 502 分类的凭据被拒错。
 * 入参不合法直接 400，不转发上游。
 */

export const config = { runtime: 'nodejs' };

/** 默认的上游调用时限（毫秒）：留在平台默认函数时长之内。 */
export const DEFAULT_KKBOX_TIMEOUT_MS = 8000;

/** KKBOX Open API 基地址（v1.1，Phase 0 复核 2026-11-25 仍是现行版）。 */
export const KKBOX_API_BASE_URL = 'https://api.kkbox.com/v1.1';

/** KKBOX 换 Token 地址（Client Credentials 授权）。 */
export const KKBOX_TOKEN_URL = 'https://account.kkbox.com/oauth2/token';

/** 允许的 territory：TW / HK / SG / MY / JP，没有 CN；MY 以 JS/Go SDK 为准，不用 MA。 */
export const KKBOX_TERRITORIES = ['TW', 'HK', 'SG', 'MY', 'JP'] as const;

export type KkboxTerritory = (typeof KKBOX_TERRITORIES)[number];

/** 未传 territory 时的默认值。 */
export const KKBOX_DEFAULT_TERRITORY = 'TW' satisfies KkboxTerritory;

/** 从 token 过期时刻扣掉的安全余量（毫秒），依据见文件头注释。 */
export const KKBOX_TOKEN_SAFETY_MARGIN_MS = 60_000;

/**
 * 列表类端点的 limit 上限：Go 社区 SDK 称搜索 PerPage “not to exceed 50”；官方权威值未确认
 *（Phase 0 U7），这里对全部列表端点保守地统一用 50，不按各 SDK 说法分端点编数字。
 */
export const KKBOX_MAX_LIMIT = 50;

/** 搜索 type 白名单（官方 search 参数：track / album / artist / playlist，可逗号分隔多选）。 */
export const KKBOX_SEARCH_TYPES = ['track', 'album', 'artist', 'playlist'] as const;

/** 支持的操作（路径模板，`:id` 为 KKBOX 资源 id）；不在表里的路径一律 404，不转发上游。 */
export const KKBOX_PATHS = [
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
] as const;

export interface KkboxHttpRequest {
    method?: string;
    url?: string;
    headers?: Record<string, string | string[] | undefined>;
    body?: unknown;
}

export interface KkboxHttpResponse {
    writeHead: (status: number, headers?: Record<string, string | string[]>) => void;
    end: (body?: string) => void;
}

/** 上游 fetch 的最小形状：只认这一层，测试用替身代替时不用拼一个完整 Response。 */
export interface KkboxFetchResponse {
    status: number;
    headers: { get: (name: string) => string | null };
    json: () => Promise<unknown>;
}

export type KkboxFetch = (
    url: string,
    init?: {
        method?: string;
        headers?: Record<string, string>;
        body?: string;
        signal?: AbortSignal;
    },
) => Promise<KkboxFetchResponse>;

export interface KkboxHandlerOptions {
    /** 上游调用时限（毫秒）；不填时读 `KKBOX_API_TIMEOUT_MS`，再不填用默认值。 */
    timeoutMs?: number;
    /** 上游 fetch 实现；不填时用全局 fetch。测试注入替身，绝不发真实请求。 */
    fetchImpl?: KkboxFetch;
}

const isRecord = (value: unknown): value is Record<string, unknown> => (
    typeof value === 'object' && value !== null && !Array.isArray(value)
);

/** KKBOX 资源 id：路径段安全字符，不含 `/`，不接受空串；长度上限只是防滥用，不是官方规范。 */
const KKBOX_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/;

const isKkboxId = (value: string): boolean => KKBOX_ID_PATTERN.test(value);

const isTerritory = (value: string): value is KkboxTerritory => (
    (KKBOX_TERRITORIES as readonly string[]).includes(value)
);

const resolveTimeoutMs = (options: KkboxHandlerOptions): number => {
    if (options.timeoutMs !== undefined && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0) {
        return Math.floor(options.timeoutMs);
    }
    const fromEnv = Number(process.env.KKBOX_API_TIMEOUT_MS);
    if (Number.isFinite(fromEnv) && fromEnv > 0) return Math.floor(fromEnv);
    return DEFAULT_KKBOX_TIMEOUT_MS;
};

class UpstreamTimeoutError extends Error {
    constructor() {
        super('KKBOX request timed out');
        this.name = 'UpstreamTimeoutError';
    }
}

class MissingCredentialsError extends Error {
    constructor() {
        super('KKBOX credentials are not configured');
        this.name = 'MissingCredentialsError';
    }
}

class InvalidTokenResponseError extends Error {
    constructor() {
        super('KKBOX token response was not usable');
        this.name = 'InvalidTokenResponseError';
    }
}

class CredentialsRejectedError extends Error {
    constructor() {
        super('Credentials were rejected');
        this.name = 'CredentialsRejectedError';
    }
}

/**
 * 把 `expires_in` 换算成过期时刻（毫秒时间戳）；读不到合法值时返回 undefined（调用方不缓存）。
 * 语义未确认（Phase 0 U3）：Python SDK 说是 unix 时间戳，Go SDK 当作秒数——数值大到像 unix 秒
 * 时间戳（>= 1e9，约 2001 年之后）就当绝对时刻，否则当作从现在起的秒数；大到像 unix 毫秒
 * 时间戳（>= 1e12）就已是毫秒，不再乘 1000。任何 plausible 的秒数时长（< 1e9 秒，约 31 年）
 * 都不会误判进时间戳分支。
 */
export const resolveTokenExpiryMs = (expiresIn: unknown, nowMs: number): number | undefined => {
    const parsed = typeof expiresIn === 'number'
        ? expiresIn
        : typeof expiresIn === 'string' && expiresIn.trim() !== '' ? Number(expiresIn.trim()) : Number.NaN;
    if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
    if (parsed >= 1_000_000_000_000) return parsed;
    if (parsed >= 1_000_000_000) return parsed * 1000;
    return nowMs + parsed * 1000;
};

const parseRetryAfterMs = (value: string | null): number | undefined => {
    if (value === null) return undefined;
    if (/^\d+$/.test(value.trim())) return Number(value.trim()) * 1000;
    const date = Date.parse(value);
    return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
};

/** 只留能进 JSON 的东西：Error 只留一句话，函数和 undefined 丢掉，不把上游内部细节带出去。 */
const toJsonSafe = (value: unknown): unknown => {
    if (value instanceof Error) {
        const text = value.message;
        return text.length > 200 ? `${text.slice(0, 200)}...` : text;
    }
    if (Array.isArray(value)) return value.map(entry => toJsonSafe(entry));
    if (isRecord(value)) {
        return Object.fromEntries(
            Object.entries(value)
                .filter(([, entry]) => entry !== undefined && typeof entry !== 'function')
                .map(([key, entry]) => [key, toJsonSafe(entry)]),
        );
    }
    return value;
};

const sendJson = (res: KkboxHttpResponse, status: number, body: unknown, headers: Record<string, string> = {}): void => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
    res.end(JSON.stringify(body));
};

const sendInvalidRequest = (res: KkboxHttpResponse, message: string): void => {
    sendJson(res, 400, { error: { code: 'invalid-request', message } });
};

type MatchedRoute =
    | { kind: 'search'; upstreamPath: string }
    | { kind: 'detail'; upstreamPath: string }
    | { kind: 'list'; upstreamPath: string };

/** 把后端路径匹配到一条登记的操作并拼出上游路径；返回 `'invalid-id'` 表示路径形状认识、但 id
 * 格式不合法（调用方回 400）；返回 undefined 表示未知操作（调用方回 404），不转发上游。 */
const matchRoute = (path: string): MatchedRoute | 'invalid-id' | undefined => {
    const segments = path.split('/').filter(Boolean);
    const [first, second, third] = segments;
    if (segments.length === 1 && first === 'search') return { kind: 'search', upstreamPath: '/search' };
    if (segments.length === 1 && (first === 'charts' || first === 'featured-playlists'
        || first === 'featured-playlist-categories' || first === 'new-hits-playlists'
        || first === 'new-release-categories' || first === 'genre-stations' || first === 'mood-stations')) {
        return { kind: 'list', upstreamPath: `/${first}` };
    }
    if (segments.length === 2) {
        if (first === 'tracks' || first === 'artists' || first === 'albums') {
            if (!isKkboxId(second)) return 'invalid-id';
            if (first === 'tracks') return { kind: 'detail', upstreamPath: `/tracks/${second}` };
            if (first === 'artists') return { kind: 'detail', upstreamPath: `/artists/${second}` };
            return { kind: 'detail', upstreamPath: `/albums/${second}` };
        }
    }
    if (segments.length === 3) {
        const subPathKnown = (first === 'artists' && (third === 'albums' || third === 'top-tracks' || third === 'related-artists'))
            || (first === 'albums' && third === 'tracks')
            || (first === 'charts' && third === 'tracks')
            || (first === 'shared-playlists' && third === 'tracks');
        if (subPathKnown) {
            if (!isKkboxId(second)) return 'invalid-id';
            return { kind: 'list', upstreamPath: `/${first}/${second}/${third}` };
        }
    }
    return undefined;
};

interface ValidatedParams {
    territory: KkboxTerritory;
    limit?: number;
    offset?: number;
    q?: string;
    type?: string;
}

/**
 * 入参校验：不合法直接由调用方回 400，不转发上游。只放行登记过的参数，
 * 未登记的 query 一律丢掉，不透传给 KKBOX。
 */
const validateParams = (
    route: MatchedRoute,
    searchParams: URLSearchParams,
): { params: ValidatedParams } | { error: string } => {
    const territoryRaw = searchParams.get('territory');
    const territory = territoryRaw === null ? KKBOX_DEFAULT_TERRITORY : territoryRaw.toUpperCase();
    if (!isTerritory(territory)) return { error: 'Invalid territory' };
    const params: ValidatedParams = { territory };
    if (route.kind === 'search') {
        const q = searchParams.get('q');
        if (q === null || q.trim() === '') return { error: 'Missing search query' };
        if (q.length > 200) return { error: 'Search query is too long' };
        params.q = q;
        const typeRaw = searchParams.get('type');
        if (typeRaw !== null && typeRaw !== '') {
            const types = typeRaw.split(',').map(entry => entry.trim().toLowerCase()).filter(Boolean);
            if (types.length === 0 || types.some(entry => !(KKBOX_SEARCH_TYPES as readonly string[]).includes(entry))) {
                return { error: 'Invalid search type' };
            }
            params.type = types.join(',');
        }
    }
    if (route.kind === 'search' || route.kind === 'list') {
        const limitRaw = searchParams.get('limit');
        if (limitRaw !== null) {
            if (!/^\d+$/.test(limitRaw)) return { error: 'Invalid limit' };
            const limit = Number(limitRaw);
            if (limit < 1 || limit > KKBOX_MAX_LIMIT) return { error: 'Invalid limit' };
            params.limit = limit;
        }
        const offsetRaw = searchParams.get('offset');
        if (offsetRaw !== null) {
            if (!/^\d+$/.test(offsetRaw)) return { error: 'Invalid offset' };
            params.offset = Number(offsetRaw);
        }
    }
    return { params };
};

export const createKkboxHandler = (options: KkboxHandlerOptions = {}) => {
    const timeoutMs = resolveTimeoutMs(options);
    const fetchImpl: KkboxFetch = options.fetchImpl ?? fetch;
    let cachedToken: string | undefined;
    let cachedTokenExpiresAtMs = 0;
    let tokenInflight: Promise<string> | null = null;

    /**
     * 带时限的上游调用：AbortController 让真 fetch 取消，同时用 Promise.race 兜底——
     * 不监听 signal 的调用（如挂起的上游）也不再等，超时后直接回 504（仿 kugou.ts 的 withTimeout）。
     */
    const fetchWithTimeout = async (
        url: string,
        init: { method?: string; headers?: Record<string, string>; body?: string },
    ): Promise<KkboxFetchResponse> => {
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            return await Promise.race([
                fetchImpl(url, { ...init, signal: controller.signal }),
                new Promise<never>((_resolve, reject) => {
                    timer = setTimeout(() => {
                        controller.abort();
                        reject(new UpstreamTimeoutError());
                    }, timeoutMs);
                }),
            ]);
        } catch (error) {
            if (error instanceof UpstreamTimeoutError) throw error;
            if (error instanceof Error && error.name === 'AbortError') throw new UpstreamTimeoutError();
            throw error;
        } finally {
            if (timer !== undefined) clearTimeout(timer);
        }
    };

    /** 换一次 Token：凭据只读服务端环境变量；Secret 与 Token 绝不进日志与错误响应。 */
    const requestToken = async (): Promise<string> => {
        const clientId = process.env.KKBOX_CLIENT_ID;
        const clientSecret = process.env.KKBOX_CLIENT_SECRET;
        if (!clientId || !clientSecret) throw new MissingCredentialsError();
        const basic = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64');
        const res = await fetchWithTimeout(KKBOX_TOKEN_URL, {
            method: 'POST',
            headers: {
                Authorization: `Basic ${basic}`,
                'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: new URLSearchParams({ grant_type: 'client_credentials' }).toString(),
        });
        if (res.status < 200 || res.status >= 300) {
            console.warn('[KKBOX] token refresh failed', res.status);
            // The token endpoint itself refused the credentials (wrong client id/secret
            // or a disabled app): a distinct error, not a generic "upstream did not answer".
            // Its message carries no credential content.
            if (res.status === 401 || res.status === 403) throw new CredentialsRejectedError();
            throw new InvalidTokenResponseError();
        }
        let data: unknown;
        try {
            data = await res.json();
        } catch {
            throw new InvalidTokenResponseError();
        }
        if (!isRecord(data) || typeof data.access_token !== 'string' || data.access_token === '') {
            throw new InvalidTokenResponseError();
        }
        const expiresAtMs = resolveTokenExpiryMs(data.expires_in, Date.now());
        if (expiresAtMs !== undefined) {
            cachedToken = data.access_token;
            cachedTokenExpiresAtMs = expiresAtMs - KKBOX_TOKEN_SAFETY_MARGIN_MS;
        } else {
            // expires_in 读不到合法值就不缓存：下次请求重新换，不拿未知寿命的 Token 赌。
            cachedToken = undefined;
            cachedTokenExpiresAtMs = 0;
        }
        return data.access_token;
    };

    /** 取可用 Token：缓存未过期直接用；并发只发一次换 Token 请求（单飞）。 */
    const getToken = (forceRefresh = false): Promise<string> => {
        if (!forceRefresh && cachedToken !== undefined && Date.now() < cachedTokenExpiresAtMs) {
            return Promise.resolve(cachedToken);
        }
        if (tokenInflight) return tokenInflight;
        tokenInflight = requestToken().finally(() => {
            tokenInflight = null;
        });
        return tokenInflight;
    };

    const discardToken = (token: string): void => {
        if (cachedToken === token) {
            cachedToken = undefined;
            cachedTokenExpiresAtMs = 0;
        }
    };

    const callUpstream = async (
        upstreamPath: string,
        params: ValidatedParams,
        token: string,
    ): Promise<KkboxFetchResponse> => {
        const url = new URL(`${KKBOX_API_BASE_URL}${upstreamPath}`);
        url.searchParams.set('territory', params.territory);
        if (params.q !== undefined) url.searchParams.set('q', params.q);
        if (params.type !== undefined) url.searchParams.set('type', params.type);
        if (params.limit !== undefined) url.searchParams.set('limit', String(params.limit));
        if (params.offset !== undefined) url.searchParams.set('offset', String(params.offset));
        return fetchWithTimeout(url.toString(), {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        });
    };

    type UpstreamFailure = {
        httpStatus: number;
        body: unknown;
        headers?: Record<string, string>;
    };

    /**
     * 上游失败分四类：超时 → 504；限流 → 429 + Retry-After；上游答了话的其它状态
     * （含 404 等）→ HTTP 200 透传 `{ status, body }`，与 kugou.ts 的包法一致；其它没问到 → 502。
     * 凭据缺失与被拒也是 502，但各有自己的 code，与笼统的 `upstream-unavailable` 区分开。
     */
    const classifyUpstreamFailure = (error: unknown): UpstreamFailure => {
        if (error instanceof UpstreamTimeoutError) {
            return { httpStatus: 504, body: { error: { code: 'upstream-timeout', message: 'KKBOX did not answer in time' } } };
        }
        if (error instanceof MissingCredentialsError) {
            return { httpStatus: 502, body: { error: { code: 'kkbox-credentials-missing', message: 'KKBOX credentials are not configured' } } };
        }
        if (error instanceof CredentialsRejectedError) {
            return { httpStatus: 502, body: { error: { code: 'kkbox-credentials-rejected', message: 'KKBOX credentials were rejected' } } };
        }
        if (error instanceof InvalidTokenResponseError) {
            return { httpStatus: 502, body: { error: { code: 'upstream-unavailable', message: 'KKBOX did not answer' } } };
        }
        return { httpStatus: 502, body: { error: { code: 'upstream-unavailable', message: 'KKBOX did not answer' } } };
    };

    const respondToUpstream = async (res: KkboxHttpResponse, upstream: KkboxFetchResponse): Promise<void> => {
        if (upstream.status === 429) {
            const retryAfterMs = parseRetryAfterMs(upstream.headers.get('retry-after'));
            sendJson(res, 429, {
                error: {
                    code: 'upstream-rate-limited',
                    message: 'KKBOX rate-limited the request',
                    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
                },
            }, retryAfterMs !== undefined ? { 'Retry-After': String(Math.ceil(retryAfterMs / 1000)) } : {});
            return;
        }
        let body: unknown;
        try {
            body = await upstream.json();
        } catch {
            sendJson(res, 502, { error: { code: 'upstream-unavailable', message: 'KKBOX did not answer' } });
            return;
        }
        // 上游答了话：成功与业务错误都透传 HTTP 200 + `{ status, body }`（仿 kugou.ts）。
        sendJson(res, 200, { status: upstream.status, body: toJsonSafe(body) });
    };

    return async (req: KkboxHttpRequest, res: KkboxHttpResponse): Promise<void> => {
        if (req.method !== 'GET') {
            sendJson(res, 405, { error: { code: 'method-not-allowed', message: 'Method not allowed' } });
            return;
        }
        const url = new URL(req.url ?? '/', 'http://localhost');
        // rewrite 注入的 `path` 是后端路径；没有它时（如本地直连）从路径里去掉 `/api/kkbox` 前缀。
        const rewritten = url.searchParams.get('path');
        const rawPath = rewritten ?? url.pathname.replace(/^\/api\/kkbox/, '');
        const path = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
        const route = matchRoute(path);
        if (route === 'invalid-id') {
            sendInvalidRequest(res, 'Invalid id');
            return;
        }
        if (!route) {
            sendJson(res, 404, { error: { code: 'unknown-operation', message: 'Unknown KKBOX operation' } });
            return;
        }
        const query = new URLSearchParams(url.search);
        query.delete('path');
        const validated = validateParams(route, query);
        if ('error' in validated) {
            sendInvalidRequest(res, validated.error);
            return;
        }
        const params = validated.params;
        try {
            let token = await getToken();
            let upstream = await callUpstream(route.upstreamPath, params, token);
            if (upstream.status === 401) {
                // 401：丢弃缓存 Token、重取后重试一次；第二次仍 401 就不再重试。
                console.warn('[KKBOX] upstream 401, refreshing token and retrying once');
                discardToken(token);
                token = await getToken(true);
                upstream = await callUpstream(route.upstreamPath, params, token);
                if (upstream.status === 401) {
                    sendJson(res, 502, { error: { code: 'upstream-unauthorized', message: 'KKBOX did not accept the access token' } });
                    return;
                }
            }
            await respondToUpstream(res, upstream);
        } catch (error) {
            const failure = classifyUpstreamFailure(error);
            sendJson(res, failure.httpStatus, failure.body, failure.headers ?? {});
        }
    };
};

export default createKkboxHandler();
