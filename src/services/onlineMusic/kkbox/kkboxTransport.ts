// src/services/onlineMusic/kkbox/kkboxTransport.ts
// KKBOX Open API v1.1 的原始请求：浏览器只调同源的后端中间层（VITE_KKBOX_API_BASE，
// 默认 /api/kkbox；另一端由 api-ts/kkbox.ts 代理到 https://api.kkbox.com/v1.1/ 并持有
// 应用级 Token）。只有这个文件碰 KKBOX 的原始接口，其余代码都走 omni。认证服务器
// 不支持 CORS、Client Secret 绝不能进浏览器，所以这里不换 Token、不带任何密钥。
// 不做 /recommendations：无官方 SDK 佐证（见 UPSTREAMS.md 的 KKBOX 一节）。

import { OnlineProviderError } from '../../../types/onlineMusic';
import type { ProviderAvailability, ProviderPage } from '../../../types/onlineMusic';

export const KKBOX_OPERATIONS = [
    'search', 'search_albums', 'search_artists', 'search_playlists',
    'track_detail',
    'artist_detail', 'artist_albums', 'artist_top_tracks', 'artist_related_artists',
    'album_detail', 'album_tracks',
    'charts', 'chart_tracks',
    'featured_playlists',
    'featured_playlist_categories',
    'new_hits_playlists',
    'new_release_categories',
    'shared_playlist_tracks',
    'genre_stations',
    'mood_stations',
] as const;

export type KkboxOperation = typeof KKBOX_OPERATIONS[number];
export type KkboxParams = Record<string, string | number | undefined>;

// KKBOX 内容地区：TW/HK/SG/MY/JP，默认 TW，无 CN。MY 以 JS/Go SDK 为准；Python SDK
// 写 MA 疑似笔误，须以官方参考或真实响应核实，不用 MA。
export const KKBOX_TERRITORIES = ['TW', 'HK', 'SG', 'MY', 'JP'] as const;
export type KkboxTerritory = typeof KKBOX_TERRITORIES[number];
export const KKBOX_DEFAULT_TERRITORY: KkboxTerritory = 'TW';

// The backend base is not configured: KKBOX cannot be used here at all.
export const KKBOX_API_BASE_MISSING = 'VITE_KKBOX_API_BASE is not configured';

/** 请求超时 15 秒。 */
const REQUEST_TIMEOUT_MS = 15_000;

const ENDPOINTS: Record<KkboxOperation, string> = {
    search: '/search',
    search_albums: '/search',
    search_artists: '/search',
    search_playlists: '/search',
    track_detail: '/tracks/{id}',
    artist_detail: '/artists/{id}',
    artist_albums: '/artists/{id}/albums',
    artist_top_tracks: '/artists/{id}/top-tracks',
    artist_related_artists: '/artists/{id}/related-artists',
    album_detail: '/albums/{id}',
    album_tracks: '/albums/{id}/tracks',
    charts: '/charts',
    chart_tracks: '/charts/{id}/tracks',
    featured_playlists: '/featured-playlists',
    featured_playlist_categories: '/featured-playlist-categories',
    new_hits_playlists: '/new-hits-playlists',
    new_release_categories: '/new-release-categories',
    shared_playlist_tracks: '/shared-playlists/{id}/tracks',
    genre_stations: '/genre-stations',
    mood_stations: '/mood-stations',
};

const getKkboxApiBase = (): string => {
    const viteEnv = (import.meta as unknown as { env?: Record<string, string> }).env;
    const viteRaw: unknown = viteEnv && viteEnv.MODE !== 'test' ? viteEnv.VITE_KKBOX_API_BASE : undefined;
    const viteValue = typeof import.meta !== 'undefined' && typeof viteRaw === 'string' ? viteRaw : '';
    const processValue = typeof process !== 'undefined'
        ? (process.env.VITE_KKBOX_API_BASE || '')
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

const territoryParam = (params: unknown): KkboxTerritory => {
    // The middle layer upper-cases the territory before its whitelist check
    // (api-ts/kkbox.ts), so 'hk' means HK here too instead of silently falling back to TW.
    const value = stringParam(params, 'territory').toUpperCase();
    return (KKBOX_TERRITORIES as readonly string[]).includes(value)
        ? value as KkboxTerritory
        : KKBOX_DEFAULT_TERRITORY;
};

// The middle layer rejects limit > 50 (KKBOX_MAX_LIMIT in api-ts/kkbox.ts): clamp
// here instead of forwarding a value the backend would refuse with 400.
const clampLimit = (limit: number): number => Math.min(50, Math.max(1, limit));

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

// The middle layer's error bodies carry `{ error: { code, message } }` (api-ts/kkbox.ts):
// that code is kept in the cause so a missing deployment credential
// (`kkbox-credentials-missing` / `kkbox-credentials-rejected`) can be told apart from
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
// asks for; 401/403 is the server-side app token being refused, not a user who has not
// signed in (KKBOX has no user sign-in here), so neither becomes `auth-required`.
const toKkboxHttpError = async (response: Response, knownCode?: string): Promise<OnlineProviderError> => {
    const message = `KKBOX HTTP ${response.status}`;
    const code = knownCode ?? (await readErrorCode(response));
    const cause = code === undefined ? undefined : { errorCode: code };
    if (response.status === 429) {
        return new OnlineProviderError('unavailable', message, 'kkbox', cause, 429, retryAfterMs(response));
    }
    if (response.status === 401 || response.status === 403) {
        return new OnlineProviderError('unavailable', message, 'kkbox', cause, response.status);
    }
    if (response.status >= 500) {
        return new OnlineProviderError('network', message, 'kkbox', cause, response.status);
    }
    return new OnlineProviderError('invalid-response', message, 'kkbox', cause, response.status);
};

const endpointPath = (operation: KkboxOperation, params: unknown): string => {
    const template = ENDPOINTS[operation];
    if (!template.includes('{id}')) return template;
    return template.replace('{id}', encodeURIComponent(stringParam(params, 'id')));
};

const fetchKkbox = async (operation: KkboxOperation, path: string, query: URLSearchParams): Promise<unknown> => {
    const base = getKkboxApiBase();
    if (!base) {
        throw new OnlineProviderError('unavailable', KKBOX_API_BASE_MISSING, 'kkbox');
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
        response = await fetch(`${base}${path}?${query.toString()}`, { signal: controller.signal });
    } catch (error) {
        if (controller.signal.aborted) {
            throw new OnlineProviderError('network', `KKBOX request timed out: ${operation}`, 'kkbox');
        }
        throw new OnlineProviderError('network', `KKBOX request failed: ${operation}`, 'kkbox', error);
    } finally {
        clearTimeout(timeout);
    }
    if (!response.ok) throw await toKkboxHttpError(response);
    let payload: unknown;
    try {
        payload = await response.json();
    } catch (error) {
        throw new OnlineProviderError('invalid-response', `KKBOX ${operation} returned an unreadable body`, 'kkbox', error);
    }
    // The middle layer wraps every answered upstream status as HTTP 200 + `{ status, body }`
    // (api-ts/kkbox.ts): unwrap it so the rest of the transport sees the raw KKBOX envelope.
    // A payload without that shape is used as-is (defensive fallback). A 429 never arrives
    // this way — the backend answers it directly.
    const envelope = record(payload);
    if (typeof envelope.status === 'number' && 'body' in envelope) {
        if (envelope.status >= 200 && envelope.status < 300) return envelope.body;
        throw await toKkboxHttpError(
            { status: envelope.status, headers: { get: () => null } } as unknown as Response,
            errorCodeOf(envelope.body),
        );
    }
    return payload;
};

// A list answer: `data` / `paging` (`offset`, `limit`, `previous`, `next`) / `summary` (`total`).
// `paging.next` is a URL string while there is another page, null at the end.
const toListPage = (payload: unknown, offset: number, limit: number): ProviderPage<unknown> => {
    const envelope = record(payload);
    const items = Array.isArray(envelope.data) ? envelope.data : [];
    const paging = record(envelope.paging);
    const total = Number(record(envelope.summary).total);
    const page = items.slice(0, Math.max(0, limit));
    return {
        items: page,
        ...(Number.isFinite(total) ? { total } : {}),
        hasMore: typeof paging.next === 'string'
            ? true
            : Number.isFinite(total) ? offset + page.length < total : page.length === limit,
        nextOffset: offset + page.length,
    };
};

const SEARCH_GROUPS = {
    search: 'tracks',
    search_albums: 'albums',
    search_artists: 'artists',
    search_playlists: 'playlists',
} as const;

const searchGroup = async (
    operation: keyof typeof SEARCH_GROUPS,
    params: unknown,
): Promise<ProviderPage<unknown>> => {
    const query = stringParam(params, 'query');
    const offset = numberParam(params, 'offset', 0);
    const limit = clampLimit(numberParam(params, 'limit', 20));
    const group = SEARCH_GROUPS[operation];
    const searchParams = new URLSearchParams({
        q: query,
        type: group === 'tracks' ? 'track' : group === 'albums' ? 'album' : group === 'artists' ? 'artist' : 'playlist',
        territory: territoryParam(params),
        limit: String(limit),
        offset: String(offset),
    });
    const payload = await fetchKkbox(operation, '/search', searchParams);
    return toListPage(record(payload)[group], offset, limit);
};

const DETAIL_OPERATIONS: ReadonlySet<KkboxOperation> = new Set([
    'track_detail', 'artist_detail', 'album_detail',
]);

const detailOf = async (operation: KkboxOperation, params: unknown): Promise<unknown> => {
    const query = new URLSearchParams({ territory: territoryParam(params) });
    const payload = await fetchKkbox(operation, endpointPath(operation, params), query);
    const envelope = record(payload);
    return envelope.data !== undefined ? envelope.data : payload;
};

const listOf = async (operation: KkboxOperation, params: unknown): Promise<ProviderPage<unknown>> => {
    const offset = numberParam(params, 'offset', 0);
    const limit = clampLimit(numberParam(params, 'limit', 20));
    const query = new URLSearchParams({
        territory: territoryParam(params),
        limit: String(limit),
        offset: String(offset),
    });
    const payload = await fetchKkbox(operation, endpointPath(operation, params), query);
    return toListPage(payload, offset, limit);
};

export async function requestKkbox<T = unknown>(operation: KkboxOperation, params: KkboxParams = {}): Promise<T> {
    if (operation in SEARCH_GROUPS) {
        return (await searchGroup(operation as keyof typeof SEARCH_GROUPS, params)) as T;
    }
    if (DETAIL_OPERATIONS.has(operation)) {
        return (await detailOf(operation, params)) as T;
    }
    return (await listOf(operation, params)) as T;
}

export const getKkboxTransportAvailability = (): ProviderAvailability =>
    getKkboxApiBase()
        ? { configured: true }
        : { configured: false, reason: 'not-configured' };
