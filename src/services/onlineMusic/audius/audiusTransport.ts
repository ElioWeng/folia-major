// src/services/onlineMusic/audius/audiusTransport.ts
// Audius 公开 API 的原始请求：浏览器直接调 `https://api.audius.co/v1`，不用中间层，
// 不用环境变量、不读任何密钥。2026-12-02 实测：带 Origin 的搜索/详情响应都带
// `Access-Control-Allow-Origin: *`（不带 Origin 的 curl 看不到这个头，别被它骗了），
// 浏览器跨域读得到；整曲音频的内容节点直链同样直接播。只有这个文件碰 Audius 的
// 原始接口，其余代码都走 omni。公开端点免 key、无需认证，这里不带任何密钥、不换
// Token；`app_name` 是上游要求每个请求带的自报应用名（这里固定填 `Folia`，
// 只是一个标识，不用注册、不是密钥）。
//
// 节流：免费档的公开限额是每秒 10 次、每月 50 万次（官方文档），这里不把数字写成
// 代码里的上限，只把请求串行化（一条 promise 链，一次只发一个），搜索框的防抖由
// 调用搜索的界面层做；429 时按后端给的 Retry-After 退避，由失败分类交给共用规则。

import { OnlineProviderError } from '../../../types/onlineMusic';
import type { ProviderAvailability, ProviderPage } from '../../../types/onlineMusic';

export const AUDIUS_OPERATIONS = [
    'search', 'search_playlists',
    'track_detail',
    'playlist_detail', 'playlist_tracks',
    'artist_detail', 'artist_top_tracks', 'artist_albums',
] as const;

export type AudiusOperation = typeof AUDIUS_OPERATIONS[number];
export type AudiusParams = Record<string, string | number | undefined>;

/** Audius 公开 API 基地址（免 key，无需认证，浏览器直连）。 */
export const AUDIUS_API_BASE_URL = 'https://api.audius.co/v1';

/** 自报的应用名：上游要求每个请求带 `app_name`，只是一个标识，不用注册、不是密钥。 */
export const AUDIUS_APP_NAME = 'Folia';

/** 请求超时 15 秒。 */
const REQUEST_TIMEOUT_MS = 15_000;

/** Audius 搜索默认每页 10 条；这里只做防滥用的上限，不冒充官方数字。 */
const MAX_LIMIT = 50;

// 上游的资源路径。曲目与用户 id 是 base 编码的字符串（如 2GpX6），歌单 id 是数字。
const ENDPOINTS: Record<AudiusOperation, string> = {
    search: '/tracks/search',
    search_playlists: '/playlists/search',
    track_detail: '/tracks/{id}',
    playlist_detail: '/playlists/{id}',
    playlist_tracks: '/playlists/{id}/tracks',
    artist_detail: '/users/{id}',
    artist_top_tracks: '/users/{id}/tracks',
    artist_albums: '/users/{id}/playlists',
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

// 只做本层防滥用的上限，不冒充官方数字：超大的 limit 在这里夹住，不发给上游。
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

// Turns a non-2xx answer into an OnlineProviderError. 429 carries the wait the API
// asks for; other 4xx is the platform refusing (no user sign-in exists on this public API,
// so neither becomes `auth-required`).
const toAudiusHttpError = async (response: Response): Promise<OnlineProviderError> => {
    const message = `Audius HTTP ${response.status}`;
    if (response.status === 429) {
        return new OnlineProviderError('unavailable', message, 'audius', undefined, 429, retryAfterMs(response));
    }
    // 401/403 is the platform refusing (no user sign-in exists on this public API,
    // so neither becomes `auth-required`).
    if (response.status === 401 || response.status === 403) {
        return new OnlineProviderError('unavailable', message, 'audius', undefined, response.status);
    }
    if (response.status >= 500) {
        return new OnlineProviderError('network', message, 'audius', undefined, response.status);
    }
    return new OnlineProviderError('invalid-response', message, 'audius', undefined, response.status);
};

const endpointPath = (operation: AudiusOperation, params: unknown): string => {
    const template = ENDPOINTS[operation];
    if (!template.includes('{id}')) return template;
    return template.replace('{id}', encodeURIComponent(stringParam(params, 'id')));
};

const fetchAudius = async (operation: AudiusOperation, path: string, query: URLSearchParams): Promise<unknown> => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
        query.set('app_name', AUDIUS_APP_NAME);
        const queryString = query.toString();
        const url = queryString ? `${AUDIUS_API_BASE_URL}${path}?${queryString}` : `${AUDIUS_API_BASE_URL}${path}`;
        response = await fetch(url, { signal: controller.signal });
    } catch (error) {
        if (controller.signal.aborted) {
            throw new OnlineProviderError('network', `Audius request timed out: ${operation}`, 'audius');
        }
        throw new OnlineProviderError('network', `Audius request failed: ${operation}`, 'audius', error);
    } finally {
        clearTimeout(timeout);
    }
    if (!response.ok) throw await toAudiusHttpError(response);
    try {
        return await response.json();
    } catch (error) {
        throw new OnlineProviderError('invalid-response', `Audius ${operation} returned an unreadable body`, 'audius', error);
    }
};

// A list answer: `{ data: [...] }` (no total — the API publishes none). A page is full
// exactly when it holds as many items as asked for; anything shorter is the last page.
const toListPage = (payload: unknown, offset: number, limit: number): ProviderPage<unknown> => {
    const envelope = record(payload);
    const items = Array.isArray(envelope.data) ? envelope.data : [];
    const page = items.slice(0, Math.max(0, limit));
    return {
        items: page,
        hasMore: page.length === limit,
        nextOffset: offset + page.length,
    };
};

const SEARCH_OPERATIONS: ReadonlySet<AudiusOperation> = new Set([
    'search', 'search_playlists',
]);

const searchOf = async (operation: AudiusOperation, params: unknown): Promise<ProviderPage<unknown>> => {
    const query = stringParam(params, 'query');
    const offset = numberParam(params, 'offset', 0);
    const limit = clampLimit(numberParam(params, 'limit', 20));
    const searchParams = new URLSearchParams({
        query,
        limit: String(limit),
        offset: String(offset),
    });
    const payload = await fetchAudius(operation, endpointPath(operation, params), searchParams);
    return toListPage(payload, offset, limit);
};

const DETAIL_OPERATIONS: ReadonlySet<AudiusOperation> = new Set([
    'track_detail', 'playlist_detail', 'artist_detail',
]);

// A detail answer is `{ data: <resource> }`; the playlist detail is the odd one out and
// answers `{ data: [<resource>] }` (a one-element list, verified live 2026-12-02), so a
// single-element list is unwrapped here. No `data`, or an empty list, is "no such song".
// An unknown id is different upstream, and differs by resource: tracks and users
// answer HTTP 400 + `{ code: 400, error: 'invalid trackId' }`, playlists answer
// HTTP 404 + `{ code: 404, error: 'playlist not found' }` (both verified live
// 2026-12-02) — either way that is "no such resource", not a failure, so the caller
// gets null. A 400/404 here can only come from the id: detail calls carry no other param.
const detailOf = async (operation: AudiusOperation, params: unknown): Promise<unknown> => {
    let payload: unknown;
    try {
        payload = await fetchAudius(operation, endpointPath(operation, params), new URLSearchParams());
    } catch (error) {
        if (error instanceof OnlineProviderError && (error.httpStatus === 400 || error.httpStatus === 404)) return null;
        throw error;
    }
    const data = record(payload).data;
    if (Array.isArray(data)) return data.length === 1 ? data[0] : null;
    return data === undefined || data === null ? null : data;
};

const listOf = async (operation: AudiusOperation, params: unknown): Promise<ProviderPage<unknown>> => {
    const offset = numberParam(params, 'offset', 0);
    const limit = clampLimit(numberParam(params, 'limit', 20));
    const query = new URLSearchParams({
        limit: String(limit),
        offset: String(offset),
    });
    const payload = await fetchAudius(operation, endpointPath(operation, params), query);
    return toListPage(payload, offset, limit);
};

// Requests run one at a time (a promise chain): the public free tier allows 10 requests a
// second, and serial requests stay far below it without guessing a client-side budget.
// A rejected request does not break the chain for the next one.
let queue: Promise<void> = Promise.resolve();

export async function requestAudius<T = unknown>(operation: AudiusOperation, params: AudiusParams = {}): Promise<T> {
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

// No backend base to configure: the browser talks to the public API directly,
// so Audius is always available here.
export const getAudiusTransportAvailability = (): ProviderAvailability => ({ configured: true });
