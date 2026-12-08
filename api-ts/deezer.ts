// api-ts/deezer.ts

/**
 * Vercel 上的 Deezer 公开 API 入口：把同源的 `/api/deezer/<操作>` 转发到 `https://api.deezer.com/`。
 *
 * 扁平入口：`vercel.json` 先把 `/api/deezer/search` rewrite 成 `/api/deezer?path=/search`，再由本文件
 * 从 `path` 里还原出后端路径（照抄 `api-ts/kkbox.ts` 的先例）。只暴露 `DEEZER_PATHS`
 * 里登记的操作。
 *
 * 为什么需要中间层：2026-12-01 实测，`api.deezer.com` 的搜索/详情响应头只有
 * `Access-Control-Allow-Headers/Methods/Credentials`，没有 `Access-Control-Allow-Origin`，
 * 浏览器跨域读不到响应；试听音频（`cdnt-preview.dzcdn.net`）也走同源 `/api/lyric-proxy`
 * 中继，不再直连该 CDN（大陆直连不可达）：本文件只代理 API，音频中继见 `lyric-proxy.ts`。
 *
 * Node Runtime：只用全局 `fetch`，不依赖任何 npm 包。Deezer 公开端点免 key、无需认证，
 * 这里不持有任何凭据、不读任何密钥环境变量，也绝不引入 `VITE_` 密钥。
 *
 * 超时：上游调用时限默认 8 秒，可用 `DEEZER_API_TIMEOUT_MS` 覆盖，用 AbortController 真取消
 * fetch，超时回 504（仿 kkbox.ts 的分类）。
 *
 * 错误：上游答了话（含错误 JSON，如 id 不存在时的 `{ error: { type, message, code: 800 } }`）
 * 时透传 HTTP 200 + `{ status, body }`，与 kkbox.ts 的包法一致，让前端 transport 按上游
 * status 自行处理；限流 → 429 + Retry-After；没答上话（网络错、超时）才回结构化非 2xx，
 * 不把上游内部细节（URL、原始错）泄漏出去。入参不合法直接 400，不转发上游。
 *
 * 地区：Deezer 的 `available_countries` 有 213 个、无 CN——Deezer 不服务中国大陆。
 * 本层不做地区判断：`readable` 是上游按请求方 IP 判的（这里是 Vercel 服务器的 IP，不是听者的），
 * 地区标注与失败分类由前端 provider 按每首歌的 `readable` 做，见 `deezer/deezerProvider.ts`。
 *
 * 速率限制：官方文档未给明确数字，这里不编限流数字；前端 transport 把请求串行化，
 * 429 时按 Retry-After 退避（见 `deezerTransport.ts`）。
 */

export const config = { runtime: 'nodejs' };

/** 默认的上游调用时限（毫秒）：留在平台默认函数时长之内。 */
export const DEFAULT_DEEZER_TIMEOUT_MS = 8000;

/** Deezer 公开 API 基地址（免 key，无需认证）。 */
export const DEEZER_API_BASE_URL = 'https://api.deezer.com';

/**
 * 列表类端点的 limit 上限：只是本层的防滥用上限，不是官方公布的数字；
 * Deezer 搜索默认每页 25 条。
 */
export const DEEZER_MAX_LIMIT = 50;

/** 支持的操作（路径模板，`:id` 为 Deezer 资源 id）；不在表里的路径一律 404，不转发上游。
 * 资源路径是单数（/track/、/album/、/artist/、/playlist/），与上游一致：复数形式上游
 * 直接拒掉（HTTP 200 + { error: { code: 600, message: 'Unknown path components : /Invalid class tracks' } }），
 * 2026-12-02 实测确认。搜索子路径前端发的是复数（/search/albums、/search/playlists），
 * matchRoute 里翻成上游的单数 /search/album、/search/playlist。 */
export const DEEZER_PATHS = [
    '/search',
    '/search/albums',
    '/search/playlists',
    '/track/:id',
    '/album/:id',
    '/album/:id/tracks',
    '/artist/:id',
    '/artist/:id/top',
    '/artist/:id/albums',
    '/playlist/:id',
    '/playlist/:id/tracks',
] as const;

export interface DeezerHttpRequest {
    method?: string;
    url?: string;
    headers?: Record<string, string | string[] | undefined>;
    body?: unknown;
}

export interface DeezerHttpResponse {
    writeHead: (status: number, headers?: Record<string, string | string[]>) => void;
    end: (body?: string) => void;
}

/** 上游 fetch 的最小形状：只认这一层，测试用替身代替时不用拼一个完整 Response。 */
export interface DeezerFetchResponse {
    status: number;
    headers: { get: (name: string) => string | null };
    json: () => Promise<unknown>;
}

export type DeezerFetch = (
    url: string,
    init?: {
        method?: string;
        headers?: Record<string, string>;
        body?: string;
        signal?: AbortSignal;
    },
) => Promise<DeezerFetchResponse>;

export interface DeezerHandlerOptions {
    /** 上游调用时限（毫秒）；不填时读 `DEEZER_API_TIMEOUT_MS`，再不填用默认值。 */
    timeoutMs?: number;
    /** 上游 fetch 实现；不填时用全局 fetch。测试注入替身，绝不发真实请求。 */
    fetchImpl?: DeezerFetch;
}

const isRecord = (value: unknown): value is Record<string, unknown> => (
    typeof value === 'object' && value !== null && !Array.isArray(value)
);

/** Deezer 资源 id：纯数字（track/album/artist/playlist 都是数字 id），不接受空串。 */
const DEEZER_ID_PATTERN = /^\d{1,20}$/;

const isDeezerId = (value: string): boolean => DEEZER_ID_PATTERN.test(value);

const resolveTimeoutMs = (options: DeezerHandlerOptions): number => {
    if (options.timeoutMs !== undefined && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0) {
        return Math.floor(options.timeoutMs);
    }
    const fromEnv = Number(process.env.DEEZER_API_TIMEOUT_MS);
    if (Number.isFinite(fromEnv) && fromEnv > 0) return Math.floor(fromEnv);
    return DEFAULT_DEEZER_TIMEOUT_MS;
};

class UpstreamTimeoutError extends Error {
    constructor() {
        super('Deezer request timed out');
        this.name = 'UpstreamTimeoutError';
    }
}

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

const sendJson = (res: DeezerHttpResponse, status: number, body: unknown, headers: Record<string, string> = {}): void => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
    res.end(JSON.stringify(body));
};

const sendInvalidRequest = (res: DeezerHttpResponse, message: string): void => {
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
    if (segments.length === 2 && first === 'search'
        && (second === 'albums' || second === 'playlists')) {
        return { kind: 'search', upstreamPath: `/search/${second === 'albums' ? 'album' : 'playlist'}` };
    }
    if (segments.length === 2) {
        if (first === 'track' || first === 'album' || first === 'artist' || first === 'playlist') {
            if (!isDeezerId(second)) return 'invalid-id';
            return { kind: 'detail', upstreamPath: `/${first}/${second}` };
        }
    }
    if (segments.length === 3) {
        const subPathKnown = (first === 'album' && third === 'tracks')
            || (first === 'artist' && (third === 'top' || third === 'albums'))
            || (first === 'playlist' && third === 'tracks');
        if (subPathKnown) {
            if (!isDeezerId(second)) return 'invalid-id';
            return { kind: 'list', upstreamPath: `/${first}/${second}/${third}` };
        }
    }
    return undefined;
};

interface ValidatedParams {
    limit?: number;
    index?: number;
    q?: string;
}

/**
 * 入参校验：不合法直接由调用方回 400，不转发上游。只放行登记过的参数，
 * 未登记的 query 一律丢掉，不透传给 Deezer。
 */
const validateParams = (
    route: MatchedRoute,
    searchParams: URLSearchParams,
): { params: ValidatedParams } | { error: string } => {
    const params: ValidatedParams = {};
    if (route.kind === 'search') {
        const q = searchParams.get('q');
        if (q === null || q.trim() === '') return { error: 'Missing search query' };
        if (q.length > 200) return { error: 'Search query is too long' };
        params.q = q;
    }
    if (route.kind === 'search' || route.kind === 'list') {
        const limitRaw = searchParams.get('limit');
        if (limitRaw !== null) {
            if (!/^\d+$/.test(limitRaw)) return { error: 'Invalid limit' };
            const limit = Number(limitRaw);
            if (limit < 1 || limit > DEEZER_MAX_LIMIT) return { error: 'Invalid limit' };
            params.limit = limit;
        }
        const indexRaw = searchParams.get('index');
        if (indexRaw !== null) {
            if (!/^\d+$/.test(indexRaw)) return { error: 'Invalid index' };
            params.index = Number(indexRaw);
        }
    }
    return { params };
};

export const createDeezerHandler = (options: DeezerHandlerOptions = {}) => {
    const timeoutMs = resolveTimeoutMs(options);
    const fetchImpl: DeezerFetch = options.fetchImpl ?? fetch;

    /**
     * 带时限的上游调用：AbortController 让真 fetch 取消，同时用 Promise.race 兜底——
     * 不监听 signal 的调用（如挂起的上游）也不再等，超时后直接回 504（仿 kkbox.ts 的 withTimeout）。
     */
    const fetchWithTimeout = async (
        url: string,
        init: { method?: string; headers?: Record<string, string>; body?: string },
    ): Promise<DeezerFetchResponse> => {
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

    const callUpstream = async (
        upstreamPath: string,
        params: ValidatedParams,
    ): Promise<DeezerFetchResponse> => {
        const url = new URL(`${DEEZER_API_BASE_URL}${upstreamPath}`);
        if (params.q !== undefined) url.searchParams.set('q', params.q);
        if (params.limit !== undefined) url.searchParams.set('limit', String(params.limit));
        if (params.index !== undefined) url.searchParams.set('index', String(params.index));
        return fetchWithTimeout(url.toString(), {
            method: 'GET',
            headers: { Accept: 'application/json' },
        });
    };

    type UpstreamFailure = {
        httpStatus: number;
        body: unknown;
        headers?: Record<string, string>;
    };

    /**
     * 上游失败分三类：超时 → 504；限流 → 429 + Retry-After；上游答了话的其它状态
     * （含 404 等）→ HTTP 200 透传 `{ status, body }`，与 kkbox.ts 的包法一致；其它没问到 → 502。
     */
    const classifyUpstreamFailure = (error: unknown): UpstreamFailure => {
        if (error instanceof UpstreamTimeoutError) {
            return { httpStatus: 504, body: { error: { code: 'upstream-timeout', message: 'Deezer did not answer in time' } } };
        }
        return { httpStatus: 502, body: { error: { code: 'upstream-unavailable', message: 'Deezer did not answer' } } };
    };

    const respondToUpstream = async (res: DeezerHttpResponse, upstream: DeezerFetchResponse): Promise<void> => {
        if (upstream.status === 429) {
            const retryAfterMs = parseRetryAfterMs(upstream.headers.get('retry-after'));
            sendJson(res, 429, {
                error: {
                    code: 'upstream-rate-limited',
                    message: 'Deezer rate-limited the request',
                    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
                },
            }, retryAfterMs !== undefined ? { 'Retry-After': String(Math.ceil(retryAfterMs / 1000)) } : {});
            return;
        }
        let body: unknown;
        try {
            body = await upstream.json();
        } catch {
            sendJson(res, 502, { error: { code: 'upstream-unavailable', message: 'Deezer did not answer' } });
            return;
        }
        // 上游答了话：成功与业务错误都透传 HTTP 200 + `{ status, body }`（仿 kkbox.ts）。
        sendJson(res, 200, { status: upstream.status, body: toJsonSafe(body) });
    };

    return async (req: DeezerHttpRequest, res: DeezerHttpResponse): Promise<void> => {
        if (req.method !== 'GET') {
            sendJson(res, 405, { error: { code: 'method-not-allowed', message: 'Method not allowed' } });
            return;
        }
        const url = new URL(req.url ?? '/', 'http://localhost');
        // rewrite 注入的 `path` 是后端路径；没有它时（如本地直连）从路径里去掉 `/api/deezer` 前缀。
        const rewritten = url.searchParams.get('path');
        const rawPath = rewritten ?? url.pathname.replace(/^\/api\/deezer/, '');
        const path = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
        const route = matchRoute(path);
        if (route === 'invalid-id') {
            sendInvalidRequest(res, 'Invalid id');
            return;
        }
        if (!route) {
            sendJson(res, 404, { error: { code: 'unknown-operation', message: 'Unknown Deezer operation' } });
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
            const upstream = await callUpstream(route.upstreamPath, params);
            await respondToUpstream(res, upstream);
        } catch (error) {
            const failure = classifyUpstreamFailure(error);
            sendJson(res, failure.httpStatus, failure.body, failure.headers ?? {});
        }
    };
};

export default createDeezerHandler();
