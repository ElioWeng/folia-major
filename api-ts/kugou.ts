import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

// api-ts/kugou.ts

/**
 * Vercel 上的酷狗音乐 API 入口：把同源的 `/api/kugou/<操作>` 还原成 KuGouMusicApi 的一次函数调用。
 *
 * 扁平入口：`vercel.json` 先把 `/api/kugou/search` rewrite 成 `/api/kugou?path=/search`，再由本文件
 * 从 `path` 里还原出后端路径（照抄 `api-ts/qq.ts` 的先例）。只暴露 `KUGOU_PATH_TO_MODULE` 里登记的
 * 操作，不把上游 168 个模块无差别全暴露；`/logout` 在上游没有模块，由本文件直接回答。
 *
 * Node Runtime：上游用 `node:fs`、`require`、axios，Edge 跑不了。不要把 platform 环境变量设成 lite：
 * 实测 lite 路径挂起 20–90 秒无响应，默认的 android 路径 1.4 秒成功。
 *
 * 设备注入：上游 `server.js` 的中间件会给每个请求补 GUID/MID/DEV/MAC/WEBGL，`register_dev` 没有这些
 * 就在内部报错；本文件按同一规则补（调用方已带的值不覆盖），身份在同个容器里只生成一次。
 *
 * 超时：上游 `createRequest` 没有任何 axios timeout，挂起的上游会烧掉整个函数时长直至平台 504；
 * 本文件在调用外包一层 `Promise.race`（默认 8 秒，可用 `KUGOU_API_TIMEOUT_MS` 覆盖），超时后回 504。
 * 超时的那次上游调用本身停不下来（库不支持取消），只不再等它。
 *
 * 错误：酷狗自己答了话（含 error_code，如设备验证 20028）时透传（仅做 JSON 安全化），HTTP 200 + 上游的 status/body，
 * 这样前端 transport 已有的 20028 重注册重试能跑到；没答上话（网络错、超时、限流）才回非 2xx 的结构化
 * 错误，不把上游内部细节（axios 错、URL、参数）泄漏出去。
 */

export const config = { runtime: 'nodejs' };

/** 默认的上游调用时限（毫秒）：留在平台默认函数时长之内。 */
export const DEFAULT_KUGOU_TIMEOUT_MS = 8000;

/** 前端 transport 的操作路径 → KuGouMusicApi 的模块名；`logout` 没有模块，见 `handleLogout`。 */
export const KUGOU_PATH_TO_MODULE: Record<string, string> = {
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
};

/** 上游一个模块函数的形状：只认这一层，不碰库内部的其它导出。 */
export type KugouModuleFunction = (params: Record<string, unknown>) => Promise<unknown>;

export interface KugouApiLike {
    [operation: string]: unknown;
}

export interface KugouHttpRequest {
    method?: string;
    url?: string;
    headers?: Record<string, string | string[] | undefined>;
    body?: unknown;
}

export interface KugouHttpResponse {
    writeHead: (status: number, headers?: Record<string, string | string[]>) => void;
    end: (body?: string) => void;
}

export interface KugouHandlerOptions {
    /** 上游调用时限（毫秒）；不填时读 `KUGOU_API_TIMEOUT_MS`，再不填用默认值。 */
    timeoutMs?: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> => (
    typeof value === 'object' && value !== null && !Array.isArray(value)
);

const md5Hex = (value: string): string => createHash('md5').update(value, 'utf8').digest('hex');

const isUuidV4 = (value: string): boolean => (
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
);

const randomUpperAlphanumeric = (length: number): string => {
    const charset = '1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    return Array.from(randomBytes(length), byte => charset[byte % charset.length]).join('');
};

const randomUint64Decimal = (): string => BigInt(`0x${randomBytes(8).toString('hex')}`).toString(10);

/**
 * 本容器（一次冷启动）的设备身份：照抄上游 `server.js` 的生成规则，只是不经过它的 Express 中间件。
 * GUID 是 UUID 的 MD5（环境变量是 UUIDv4 时同样先 MD5），MID 是 GUID 再 MD5 后按十六进制转十进制。
 */
let deviceCookies: Record<string, string> | undefined;

const getDeviceCookies = (): Record<string, string> => {
    if (deviceCookies) return deviceCookies;
    const envGuid = process.env.KUGOU_API_GUID;
    const guid = envGuid
        ? (isUuidV4(envGuid) ? md5Hex(envGuid) : envGuid)
        : md5Hex(randomUUID());
    deviceCookies = {
        KUGOU_API_GUID: guid,
        KUGOU_API_MID: BigInt(`0x${md5Hex(guid)}`).toString(10),
        KUGOU_API_DEV: (process.env.KUGOU_API_DEV ?? randomUpperAlphanumeric(10)).toUpperCase(),
        KUGOU_API_MAC: (process.env.KUGOU_API_MAC ?? '02:00:00:00:00:00').toUpperCase(),
        KUGOU_API_WEBGL: process.env.KUGOU_API_WEBGL ?? randomUint64Decimal(),
    };
    return deviceCookies;
};

/** Cookie 字符串转对象：按第一个 `=` 切分，值里的 `=` 不丢（上游的 `cookieToJson` 会丢）。 */
const parseCookieString = (value: string): Record<string, string> => {
    const parsed: Record<string, string> = {};
    for (const entry of value.split(';')) {
        const separator = entry.indexOf('=');
        if (separator <= 0) continue;
        const key = entry.slice(0, separator).trim();
        if (key) parsed[key] = entry.slice(separator + 1).trim();
    }
    return parsed;
};

const cookieEntriesOf = (value: unknown): Record<string, string> => {
    if (typeof value === 'string') return parseCookieString(value);
    if (isRecord(value)) {
        return Object.fromEntries(
            Object.entries(value).map(([key, entry]) => [key, String(entry)]),
        );
    }
    return {};
};

const resolveTimeoutMs = (options: KugouHandlerOptions): number => {
    if (options.timeoutMs !== undefined && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0) {
        return Math.floor(options.timeoutMs);
    }
    const fromEnv = Number(process.env.KUGOU_API_TIMEOUT_MS);
    if (Number.isFinite(fromEnv) && fromEnv > 0) return Math.floor(fromEnv);
    return DEFAULT_KUGOU_TIMEOUT_MS;
};

class UpstreamTimeoutError extends Error {
    constructor() {
        super('KuGouMusicApi request timed out');
        this.name = 'UpstreamTimeoutError';
    }
}

const withTimeout = async <T>(promise: Promise<T>, timeoutMs: number): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            promise,
            new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => reject(new UpstreamTimeoutError()), timeoutMs);
            }),
        ]);
    } finally {
        if (timer !== undefined) clearTimeout(timer);
    }
};

/** 上游回答里的 error_code：酷狗自己答了话的标志；没有它就是没问到酷狗。 */
const errorCodeOf = (body: unknown): number | undefined => {
    if (!isRecord(body)) return undefined;
    const raw = body.error_code ?? body.errcode;
    const parsed = typeof raw === 'number' ? raw : typeof raw === 'string' && raw !== '' ? Number(raw) : Number.NaN;
    return Number.isFinite(parsed) ? parsed : undefined;
};

/** axios 的错里带的 HTTP 状态（只在上游没包成回答对象时才有）。 */
const axiosStatusOf = (value: unknown): number | undefined => {
    const status = (value as { response?: { status?: unknown } } | null | undefined)?.response?.status;
    return typeof status === 'number' && Number.isFinite(status) ? status : undefined;
};

const axiosRetryAfterMs = (value: unknown): number | undefined => {
    const headers = (value as { response?: { headers?: Record<string, unknown> } } | null | undefined)?.response?.headers;
    const raw = headers?.['retry-after'] ?? headers?.['Retry-After'];
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw * 1000;
    if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) return Number(raw.trim()) * 1000;
    if (typeof raw === 'string') {
        const date = Date.parse(raw);
        return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
    }
    return undefined;
};

const axiosErrorCode = (value: unknown): string | undefined => {
    const code = (value as { code?: unknown } | null | undefined)?.code;
    return typeof code === 'string' ? code : undefined;
};

/** 只留能进 JSON 的东西：Error 只留一句话，函数和 undefined 丢掉，不把上游内部细节带出去。 */
const toJsonSafe = (value: unknown): unknown => {
    if (value instanceof Error) {
        const code = axiosErrorCode(value);
        const text = code ? `${code}: ${value.message}` : value.message;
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

const cookieArrayOf = (value: unknown): string[] => (
    Array.isArray(value) ? value.map(entry => String(entry)) : []
);

type UpstreamFailure = {
    httpStatus: number;
    body: unknown;
    headers?: Record<string, string>;
};

/**
 * 上游一次调用的失败分三类：酷狗答了话（有 error_code）→ HTTP 200 原样透传，让前端已有的
 * 20028 重注册重试和各操作的 error_code 处理跑到；限流 → 429 + Retry-After；其它没问到 → 502，
 * 其中超时（含库内挂起）→ 504。
 */
const classifyUpstreamFailure = (error: unknown): UpstreamFailure => {
    if (error instanceof UpstreamTimeoutError) {
        return { httpStatus: 504, body: { error: { code: 'upstream-timeout', message: 'KuGou did not answer in time' } } };
    }
    const answer = isRecord(error) ? error : undefined;
    const body = answer?.body;
    if (answer && errorCodeOf(body) !== undefined) {
        return {
            httpStatus: 200,
            body: { status: typeof answer.status === 'number' ? answer.status : 502, body: toJsonSafe(body), cookie: cookieArrayOf(answer.cookie) },
        };
    }
    const cause = isRecord(body) && body.msg !== undefined ? body.msg : error;
    const axiosStatus = axiosStatusOf(cause);
    if (axiosStatus === 429) {
        const retryAfterMs = axiosRetryAfterMs(cause);
        return {
            httpStatus: 429,
            body: { error: { code: 'upstream-rate-limited', message: 'KuGou rate-limited the request', ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) } },
            ...(retryAfterMs !== undefined ? { headers: { 'Retry-After': String(Math.ceil(retryAfterMs / 1000)) } } : {}),
        };
    }
    const code = axiosErrorCode(cause);
    if (code === 'ECONNABORTED' || code === 'ETIMEDOUT') {
        return { httpStatus: 504, body: { error: { code: 'upstream-timeout', message: 'KuGou did not answer in time' } } };
    }
    return { httpStatus: 502, body: { error: { code: 'upstream-unavailable', message: 'KuGou did not answer' } } };
};

const sendJson = (res: KugouHttpResponse, status: number, body: unknown, headers: Record<string, string> = {}): void => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
    res.end(JSON.stringify(body));
};

/** POST 的 JSON 体：Vercel 已解析时直接取，否则从请求流里读一次。 */
const readJsonBody = async (req: KugouHttpRequest): Promise<Record<string, unknown>> => {
    if (req.body !== undefined && req.body !== null) {
        if (typeof req.body === 'string') {
            try {
                const parsed: unknown = JSON.parse(req.body);
                return isRecord(parsed) ? parsed : {};
            } catch {
                return {};
            }
        }
        return isRecord(req.body) ? req.body : {};
    }
    const asyncIterable = req as unknown as AsyncIterable<Uint8Array>;
    if (typeof asyncIterable[Symbol.asyncIterator] !== 'function') return {};
    const chunks: Uint8Array[] = [];
    for await (const chunk of asyncIterable) {
        chunks.push(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk);
    }
    if (chunks.length === 0) return {};
    try {
        const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        return isRecord(parsed) ? parsed : {};
    } catch {
        return {};
    }
};

/** 上游没有 logout 模块：登出只清前端自己的会话，后端直接答成功（桌面桥接层同款）。 */
const handleLogout = (res: KugouHttpResponse): void => {
    sendJson(res, 200, { status: 200, body: { code: 200 }, cookie: [] });
};

export const createKugouHandler = (api: KugouApiLike, options: KugouHandlerOptions = {}) => {
    const timeoutMs = resolveTimeoutMs(options);
    return async (req: KugouHttpRequest, res: KugouHttpResponse): Promise<void> => {
        if (req.method !== 'GET' && req.method !== 'POST') {
            sendJson(res, 405, { error: { code: 'method-not-allowed', message: 'Method not allowed' } });
            return;
        }
        const url = new URL(req.url ?? '/', 'http://localhost');
        // rewrite 注入的 `path` 是后端路径；没有它时（如本地直连）从路径里去掉 `/api/kugou` 前缀。
        const rewritten = url.searchParams.get('path');
        const rawPath = rewritten ?? url.pathname.replace(/^\/api\/kugou/, '');
        const path = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
        if (path === '/logout') {
            handleLogout(res);
            return;
        }
        const moduleName = KUGOU_PATH_TO_MODULE[path];
        if (!moduleName) {
            sendJson(res, 404, { error: { code: 'unknown-operation', message: 'Unknown KuGou operation' } });
            return;
        }
        const queryParams: Record<string, unknown> = {};
        for (const [key, value] of url.searchParams) {
            if (key !== 'path') queryParams[key] = value;
        }
        const bodyParams = req.method === 'POST' ? await readJsonBody(req) : {};
        // 上游 server.js 的合并顺序：query 里的 cookie、其余 query 参数、body（body 赢）。
        const { cookie: queryCookie, ...restQuery } = queryParams;
        const { cookie: bodyCookie, ...restBody } = bodyParams;
        const clientCookies = { ...cookieEntriesOf(queryCookie), ...cookieEntriesOf(bodyCookie) };
        const params: Record<string, unknown> = {
            ...restQuery,
            ...restBody,
            cookie: { ...getDeviceCookies(), ...clientCookies },
        };
        // 不回落到同名新模块：`playlist_track_all`（公开歌单，参数 id）与
        // `playlist_track_all_new`（本人歌单，参数 listid + userid/token）是两个
        // 不同的接口，拿同一批参数调后者会静默返回另一份歌单。缺模块就报 502，
        // 让调用方明确失败，而不是拿到错误数据。桌面桥接层仍有同款回落，见 UPSTREAMS.md。
        const candidate = api[moduleName];
        const moduleFunction = typeof candidate === 'function'
            ? (candidate as KugouModuleFunction)
            : undefined;
        if (!moduleFunction) {
            sendJson(res, 502, { error: { code: 'operation-unavailable', message: 'KuGou operation is unavailable in this backend' } });
            return;
        }
        try {
            const answer = await withTimeout(Promise.resolve(moduleFunction(params)), timeoutMs);
            if (isRecord(answer) && 'body' in answer) {
                sendJson(res, 200, {
                    status: typeof answer.status === 'number' ? answer.status : 200,
                    body: toJsonSafe(answer.body),
                    cookie: cookieArrayOf(answer.cookie),
                });
            } else {
                sendJson(res, 200, { status: 200, body: toJsonSafe(answer), cookie: [] });
            }
        } catch (error) {
            const failure = classifyUpstreamFailure(error);
            sendJson(res, failure.httpStatus, failure.body, failure.headers ?? {});
        }
    };
};

const require = createRequire(import.meta.url);
const kugouApi = require('kugoumusicapi') as unknown as KugouApiLike;

export default createKugouHandler(kugouApi);
