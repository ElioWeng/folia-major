// src/services/onlineMusic/itunes/itunesTransport.ts
// iTunes Search API 的原始请求：浏览器直接调 `https://itunes.apple.com`，不用中间层，
// 不用环境变量、不读任何密钥。2026-12-02 实测搜索响应带 `Access-Control-Allow-Origin: *`，
// 浏览器跨域读得到；试听音频的 CDN 同样允许跨域读。只有这个文件碰 iTunes 的原始接口，
// 其余代码都走 omni。公开接口免 key、无需认证，这里不带任何密钥、不换 Token。
//
// 分页：搜索接口没有 offset 参数，这里按 `offset + limit` 多要、再切出本页（上限定 200，
// 是接口单次最多返回的条数）。lookup 接口同样没有 offset，专辑曲目与歌手歌曲也按
// 这个办法切；lookup 的 limit 只计关联项，被查的资源本身是额外附送的（实测 limit=1
// 返回 2 条），所以 lookup 不用再 +1。`hasMore` 按“要到的条数有没有到顶”认：恰好到顶
// 时可能多报一页空页，不谎报总数。
//
// 节流：官方文档写 Search API 约 20 次/分钟。这里不靠硬性间隔去卡这个约数：请求在
// transport 里串行化（一条 promise 链，一次只发一个），搜索框的防抖由调用搜索的界面
// 层做；超了限后端回 429 时按它给的 Retry-After 退避，由失败分类交给共用规则。

import { OnlineProviderError } from '../../../types/onlineMusic';
import type { ProviderAvailability, ProviderPage } from '../../../types/onlineMusic';

export const ITUNES_OPERATIONS = [
    'search', 'search_albums',
    'track_detail',
    'album_detail', 'album_tracks',
    'artist_detail', 'artist_top_tracks', 'artist_albums',
] as const;

export type ItunesOperation = typeof ITUNES_OPERATIONS[number];
export type ItunesParams = Record<string, string | number | undefined>;

/** iTunes Search API 基地址（免 key，无需认证，浏览器直连）。 */
export const ITUNES_API_BASE_URL = 'https://itunes.apple.com';

/** 请求超时 15 秒。 */
const REQUEST_TIMEOUT_MS = 15_000;

/** 接口单次最多返回 200 条：多要、再切页的上限。 */
const MAX_LIMIT = 200;

/** 搜索默认每页 20 条；这里只做防滥用的上限，不冒充官方数字。 */
const DEFAULT_LIMIT = 20;

// 搜索走 /search（entity 分歌与专辑），其余走 /lookup（按 id 查资源与关联列表）。
const SEARCH_OPERATIONS: ReadonlySet<ItunesOperation> = new Set([
    'search', 'search_albums',
]);

const DETAIL_OPERATIONS: ReadonlySet<ItunesOperation> = new Set([
    'track_detail', 'album_detail', 'artist_detail',
]);

const LIST_OPERATIONS: ReadonlySet<ItunesOperation> = new Set([
    'album_tracks', 'artist_top_tracks', 'artist_albums',
]);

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

const clampLimit = (limit: number): number => Math.min(MAX_LIMIT, Math.max(1, limit));

// A two-letter storefront country (tw, us, …): the caller hands the link's own,
// anything else reads as the US store, which is what every call has used so far.
// The API takes upper case; the check keeps the shape, the value itself is the
// caller's to name.
const countryParam = (params: unknown): string => {
    const value = stringParam(params, 'country').toUpperCase();
    return /^[A-Z]{2}$/.test(value) ? value : 'US';
};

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

// Turns a non-2xx answer into an OnlineProviderError. 429 carries the wait the backend
// asks for; other 4xx is the platform refusing (no user sign-in exists on this public API,
// so neither becomes `auth-required`).
const toItunesHttpError = async (response: Response): Promise<OnlineProviderError> => {
    const message = `iTunes HTTP ${response.status}`;
    if (response.status === 429) {
        return new OnlineProviderError('unavailable', message, 'itunes', undefined, 429, retryAfterMs(response));
    }
    // 401/403 is the platform refusing (no user sign-in exists on this public API,
    // so neither becomes `auth-required`).
    if (response.status === 401 || response.status === 403) {
        return new OnlineProviderError('unavailable', message, 'itunes', undefined, response.status);
    }
    if (response.status >= 500) {
        return new OnlineProviderError('network', message, 'itunes', undefined, response.status);
    }
    return new OnlineProviderError('invalid-response', message, 'itunes', undefined, response.status);
};

const fetchItunes = async (path: string, query: URLSearchParams): Promise<unknown> => {
    const base = ITUNES_API_BASE_URL;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
        const queryString = query.toString();
        const url = queryString ? `${base}${path}?${queryString}` : `${base}${path}`;
        response = await fetch(url, { signal: controller.signal });
    } catch (error) {
        if (controller.signal.aborted) {
            throw new OnlineProviderError('network', 'iTunes request timed out', 'itunes');
        }
        throw new OnlineProviderError('network', 'iTunes request failed', 'itunes', error);
    } finally {
        clearTimeout(timeout);
    }
    if (!response.ok) throw await toItunesHttpError(response);
    try {
        return await response.json();
    } catch (error) {
        throw new OnlineProviderError('invalid-response', 'iTunes returned an unreadable body', 'itunes', error);
    }
};

// 搜索回答：`results` 数组（`resultCount` 是本次返回的条数，不是总数）。
// 接口没有 offset：按 offset + limit 多要，再切出本页；要到的条数到顶了才可能有下一页。
const searchOf = async (operation: ItunesOperation, params: unknown): Promise<ProviderPage<unknown>> => {
    const term = stringParam(params, 'query');
    const offset = numberParam(params, 'offset', 0);
    const limit = clampLimit(numberParam(params, 'limit', DEFAULT_LIMIT));
    const fetchLimit = Math.min(MAX_LIMIT, offset + limit);
    const searchParams = new URLSearchParams({
        term,
        media: 'music',
        entity: operation === 'search_albums' ? 'album' : 'song',
        limit: String(fetchLimit),
        country: 'US',
    });
    const payload = await fetchItunes('/search', searchParams);
    const results = Array.isArray(record(payload).results) ? (record(payload).results as unknown[]) : [];
    const page = results.slice(offset, offset + limit);
    return {
        items: page,
        hasMore: page.length === limit && results.length === fetchLimit,
        nextOffset: offset + page.length,
    };
};

// 详情回答：`results` 只有一条（查无此 id 时 `resultCount` 为 0），取第一条；
// 没有第一条就是“没有这首歌”，回 null，不算失败。按调用方给的地区查：不给
// 地区就是美国区，和以前一样。
const detailOf = async (operation: ItunesOperation, params: unknown): Promise<unknown> => {
    const id = stringParam(params, 'id');
    const searchParams = new URLSearchParams({ id, country: countryParam(params) });
    const payload = await fetchItunes('/lookup', searchParams);
    const results = Array.isArray(record(payload).results) ? (record(payload).results as unknown[]) : [];
    return results.length > 0 ? results[0] : null;
};

// 列表回答：`/lookup?id=<id>&entity=song|album` 的 `results` 第一条是被查的资源本身，
// 其余才是列表；同样按 offset + limit 多要、再切出本页。limit 只计关联项，第一条不占
// 限额（实测 limit=1 返回 2 条、limit=5 返回 6 条），所以这里不用 +1；多要 1 条反而
// 让 `hasMore` 在还有下一页时恒不成立。
const listOf = async (operation: ItunesOperation, params: unknown): Promise<ProviderPage<unknown>> => {
    const id = stringParam(params, 'id');
    const offset = numberParam(params, 'offset', 0);
    const limit = clampLimit(numberParam(params, 'limit', DEFAULT_LIMIT));
    const fetchLimit = Math.min(MAX_LIMIT, offset + limit);
    const searchParams = new URLSearchParams({
        id,
        entity: operation === 'artist_albums' ? 'album' : 'song',
        limit: String(fetchLimit),
        country: countryParam(params),
    });
    const payload = await fetchItunes('/lookup', searchParams);
    const results = Array.isArray(record(payload).results) ? (record(payload).results as unknown[]) : [];
    const all = results.slice(1);
    const page = all.slice(offset, offset + limit);
    return {
        items: page,
        hasMore: page.length === limit && all.length === offset + limit,
        nextOffset: offset + page.length,
    };
};

// Requests run one at a time (a promise chain): the public API allows about 20 requests
// a minute, and serial requests with the search box debounced stay under it in normal use
// without a hard gap that would slow paging; a 429 still carries the wait the backend asks
// for. A rejected request does not break the chain for the next one.
let queue: Promise<void> = Promise.resolve();

export async function requestItunes<T = unknown>(operation: ItunesOperation, params: ItunesParams = {}): Promise<T> {
    const task = async (): Promise<T> => {
        if (SEARCH_OPERATIONS.has(operation)) {
            return (await searchOf(operation, params)) as T;
        }
        if (DETAIL_OPERATIONS.has(operation)) {
            return (await detailOf(operation, params)) as T;
        }
        if (LIST_OPERATIONS.has(operation)) {
            return (await listOf(operation, params)) as T;
        }
        throw new OnlineProviderError('unsupported', `Unknown iTunes operation: ${operation}`, 'itunes');
    };
    const run = queue.then(task, task);
    queue = run.then(() => undefined, () => undefined);
    return run;
}

// No backend base to configure: the browser talks to the public API directly,
// so iTunes is always available here.
export const getItunesTransportAvailability = (): ProviderAvailability => ({ configured: true });
