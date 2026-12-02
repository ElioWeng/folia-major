// src/services/onlineMusic/deezer/deezerTransport.ts
// Deezer 公开 API 的原始请求：浏览器只调同源的后端中间层（VITE_DEEZER_API_BASE，
// .env.example 的值是 /api/deezer，须在 Vercel 环境变量里设置，未设置时不可用；
// 另一端由 api-ts/deezer.ts 代理到 https://api.deezer.com/）。
// 只有这个文件碰 Deezer 的原始接口，其余代码都走 omni。公开端点免 key、无需认证，
// 这里不带任何密钥、不换 Token。浏览器不能直连 api.deezer.com：
// 2026-12-01 实测响应头没有 Access-Control-Allow-Origin（见 api-ts/deezer.ts 的文件头注释）。
//
// 节流：官方文档未给明确的速率限制数字，这里不编数字。请求在 transport 里串行化
// （一条 promise 链，一次只发一个），搜索框的防抖由调用搜索的界面层做；
// 429 时按后端给的 Retry-After 退避，由失败分类交给共用规则。

import { OnlineProviderError } from '../../../types/onlineMusic';
import type { ProviderAvailability, ProviderPage } from '../../../types/onlineMusic';

export const DEEZER_OPERATIONS = [
    'search', 'search_albums', 'search_playlists',
    'track_detail',
    'album_detail', 'album_tracks',
    'artist_detail', 'artist_top_tracks', 'artist_albums',
    'playlist_detail', 'playlist_tracks',
] as const;

export type DeezerOperation = typeof DEEZER_OPERATIONS[number];
export type DeezerParams = Record<string, string | number | undefined>;

// The backend base is not configured: Deezer cannot be used here at all.
export const DEEZER_API_BASE_MISSING = 'VITE_DEEZER_API_BASE is not configured';

/** 请求超时 15 秒。 */
const REQUEST_TIMEOUT_MS = 15_000;

/** Deezer 搜索默认每页 25 条；这里只做防滥用的上限，不冒充官方数字。 */
const MAX_LIMIT = 50;

// Deezer 资源路径是单数（/track/、/album/、/artist/、/playlist/）：复数形式上游直接
// 拒掉（HTTP 200 + { error: { code: 600, message: 'Unknown path components : /Invalid class tracks' } }），
// 2026-12-02 实测确认。搜索子路径是例外：前端仍发 /search/albums、/search/playlists，
// 由 api-ts/deezer.ts 翻成上游的单数 /search/album、/search/playlist。
const ENDPOINTS: Record<DeezerOperation, string> = {
    search: '/search',
    search_albums: '/search/albums',
    search_playlists: '/search/playlists',
    track_detail: '/track/{id}',
    album_detail: '/album/{id}',
    album_tracks: '/album/{id}/tracks',
    artist_detail: '/artist/{id}',
    artist_top_tracks: '/artist/{id}/top',
    artist_albums: '/artist/{id}/albums',
    playlist_detail: '/playlist/{id}',
    playlist_tracks: '/playlist/{id}/tracks',
};

const getDeezerApiBase = (): string => {
    const viteEnv = (import.meta as unknown as { env?: Record<string, string> }).env;
    const viteRaw: unknown = viteEnv && viteEnv.MODE !== 'test' ? viteEnv.VITE_DEEZER_API_BASE : undefined;
    const viteValue = typeof import.meta !== 'undefined' && typeof viteRaw === 'string' ? viteRaw : '';
    const processValue = typeof process !== 'undefined'
        ? (process.env.VITE_DEEZER_API_BASE || '')
        : '';
    const value = viteValue || processValue;
    return value.trim().replace(/\/$/, '');
};

const record = (value: unknown): Record<string, unknown> =>
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

const stringParam = (params: unknown, key: string): string => {
    const value = record(params)[key];
    return typeof value === 'string' ? value : '';
};

const numberParam = (params: unknown, key: string, fallback: number): number => {
    const value = record(params)[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
};

// The middle layer rejects limit > 50 (DEEZER_MAX_LIMIT in api-ts/deezer.ts): clamp
// here instead of forwarding a value the backend would refuse with 400.
const clampLimit = (limit: number): number => Math.min(MAX_LIMIT, Math.max(1, limit));

// Reads a 429 Retry-After (delta seconds or HTTP date); anything unreadable is left out.
const retryAfterMs = (response: Response): number | undefined => {
    const raw = response.headers.get('Retry-After')?.trim();
    if (!raw) return undefined;
    if (/^\d+$/.test(raw)) {
        const ms = Number(raw) * 1000;
        return Number.isSafeInteger(ms) ? ms : undefined;
    }
    const date = Date.parse(raw);
    return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
};

// The middle layer's error bodies carry `{ error: { code, message } }` (api-ts/deezer.ts):
// that code is kept in the cause so the failure classification can tell a rate limit from
// the upstream being down. When the body was already read (the `{ status, body }`
// envelope path), the caller passes the code in instead of reading it again.
const errorCodeOf = (body: unknown): string | undefined => {
    const code = record(record(body).error).code;
    return typeof code === 'string' ? code : undefined;
};

const readErrorCode = async (response: Response): Promise<string | undefined> => {
    if (typeof response.json !== 'function') return undefined;
    try {
        return errorCodeOf(await response.json());
    } catch {
        return undefined;
    }
};

// Turns a non-2xx answer into an OnlineProviderError. 429 carries the wait the backend
// asks for; other 4xx is the platform refusing (no user sign-in exists on this public API,
// so neither becomes `auth-required`).
const toDeezerHttpError = async (response: Response, knownCode?: string): Promise<OnlineProviderError> => {
    const message = `Deezer HTTP ${response.status}`;
    const code = knownCode ?? (await readErrorCode(response));
    const cause = code === undefined ? undefined : { errorCode: code };
    if (response.status === 429) {
        return new OnlineProviderError('unavailable', message, 'deezer', cause, 429, retryAfterMs(response));
    }
    // 401/403 is the platform refusing (no user sign-in exists on this public API,
    // so neither becomes `auth-required`).
    if (response.status === 401 || response.status === 403) {
        return new OnlineProviderError('unavailable', message, 'deezer', cause, response.status);
    }
    if (response.status >= 500) {
        return new OnlineProviderError('network', message, 'deezer', cause, response.status);
    }
    return new OnlineProviderError('invalid-response', message, 'deezer', cause, response.status);
};

const endpointPath = (operation: DeezerOperation, params: unknown): string => {
    const template = ENDPOINTS[operation];
    if (!template.includes('{id}')) return template;
    return template.replace('{id}', encodeURIComponent(stringParam(params, 'id')));
};

const fetchDeezer = async (operation: DeezerOperation, path: string, query: URLSearchParams): Promise<unknown> => {
    const base = getDeezerApiBase();
    if (!base) {
        throw new OnlineProviderError('unavailable', DEEZER_API_BASE_MISSING, 'deezer');
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
        const queryString = query.toString();
        const url = queryString ? `${base}${path}?${queryString}` : `${base}${path}`;
        response = await fetch(url, { signal: controller.signal });
    } catch (error) {
        if (controller.signal.aborted) {
            throw new OnlineProviderError('network', `Deezer request timed out: ${operation}`, 'deezer');
        }
        throw new OnlineProviderError('network', `Deezer request failed: ${operation}`, 'deezer', error);
    } finally {
        clearTimeout(timeout);
    }
    if (!response.ok) throw await toDeezerHttpError(response);
    let payload: unknown;
    try {
        payload = await response.json();
    } catch (error) {
        throw new OnlineProviderError('invalid-response', `Deezer ${operation} returned an unreadable body`, 'deezer', error);
    }
    // The middle layer wraps every answered upstream status as HTTP 200 + `{ status, body }`
    // (api-ts/deezer.ts): unwrap it so the rest of the transport sees the raw Deezer envelope.
    // A payload without that shape is used as-is (defensive fallback). A 429 never arrives
    // this way — the backend answers it directly.
    const envelope = record(payload);
    if (typeof envelope.status === 'number' && 'body' in envelope) {
        if (envelope.status >= 200 && envelope.status < 300) return envelope.body;
        throw await toDeezerHttpError(
            { status: envelope.status, headers: { get: () => null } } as unknown as Response,
            errorCodeOf(envelope.body),
        );
    }
    return payload;
};

// A list answer: `data` / `total` / `next` (a URL string while there is another page, null at the end).
const toListPage = (payload: unknown, offset: number, limit: number): ProviderPage<unknown> => {
    const envelope = record(payload);
    const items = Array.isArray(envelope.data) ? envelope.data : [];
    const total = Number(envelope.total);
    const page = items.slice(0, Math.max(0, limit));
    return {
        items: page,
        ...(Number.isFinite(total) ? { total } : {}),
        hasMore: typeof envelope.next === 'string'
            ? true
            : Number.isFinite(total) ? offset + page.length < total : page.length === limit,
        nextOffset: offset + page.length,
    };
};

const SEARCH_OPERATIONS: ReadonlySet<DeezerOperation> = new Set([
    'search', 'search_albums', 'search_playlists',
]);

const searchOf = async (operation: DeezerOperation, params: unknown): Promise<ProviderPage<unknown>> => {
    const query = stringParam(params, 'query');
    const offset = numberParam(params, 'offset', 0);
    const limit = clampLimit(numberParam(params, 'limit', 20));
    const searchParams = new URLSearchParams({
        q: query,
        limit: String(limit),
        index: String(offset),
    });
    const payload = await fetchDeezer(operation, endpointPath(operation, params), searchParams);
    return toListPage(payload, offset, limit);
};

const DETAIL_OPERATIONS: ReadonlySet<DeezerOperation> = new Set([
    'track_detail', 'album_detail', 'artist_detail', 'playlist_detail',
]);

// A detail answer is the resource itself; Deezer answers a missing id with HTTP 200 +
// `{ error: { type, message, code: 800 } }` — that is "no such song", not a failure,
// so the caller gets null.
const detailOf = async (operation: DeezerOperation, params: unknown): Promise<unknown> => {
    const payload = await fetchDeezer(operation, endpointPath(operation, params), new URLSearchParams());
    const envelope = record(payload);
    if (envelope.error !== undefined) return null;
    return payload;
};

const listOf = async (operation: DeezerOperation, params: unknown): Promise<ProviderPage<unknown>> => {
    const offset = numberParam(params, 'offset', 0);
    const limit = clampLimit(numberParam(params, 'limit', 20));
    const query = new URLSearchParams({
        limit: String(limit),
        index: String(offset),
    });
    const payload = await fetchDeezer(operation, endpointPath(operation, params), query);
    return toListPage(payload, offset, limit);
};

// Requests run one at a time (a promise chain): the public API publishes no rate-limit
// number, so this side stays serial instead of guessing one. A rejected request does not
// break the chain for the next one.
let queue: Promise<void> = Promise.resolve();

export async function requestDeezer<T = unknown>(operation: DeezerOperation, params: DeezerParams = {}): Promise<T> {
    const task = async (): Promise<T> => {
        if (SEARCH_OPERATIONS.has(operation)) {
            return (await searchOf(operation, params)) as T;
        }
        if (DETAIL_OPERATIONS.has(operation)) {
            return (await detailOf(operation, params)) as T;
        }
        return (await listOf(operation, params)) as T;
    };
    const run = queue.then(task, task);
    queue = run.then(() => undefined, () => undefined);
    return run;
}

export const getDeezerTransportAvailability = (): ProviderAvailability =>
    getDeezerApiBase()
        ? { configured: true }
        : { configured: false, reason: 'not-configured' };
