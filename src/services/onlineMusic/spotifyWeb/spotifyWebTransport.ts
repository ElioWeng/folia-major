// src/services/onlineMusic/spotifyWeb/spotifyWebTransport.ts
// Spotify Web API 的原始请求：浏览器直连 `https://api.spotify.com/v1`（路线 B，
// 没有后端）。token 来自 `spotifyWebAuth.ts`（浏览器直连 PKCE 换来的 access token）。
// 只有这个文件（和 `spotifyWebProvider.ts` 的登录方法）碰 Spotify 的原始接口，
// 其余代码都走 `omni`。所有返回在 `spotifyWebNormalize.ts` 归一化。

import { OnlineProviderError } from '../../../types/onlineMusic';
import type { ProviderAvailability, ProviderPage } from '../../../types/onlineMusic';
import {
    SPOTIFY_WEB_NEEDS_CLIENT_ID,
    forceSpotifyWebTokenRefresh,
    getSpotifyWebAccessToken,
    isSpotifyWebConfigured,
} from './spotifyWebAuth';

export const SPOTIFY_WEB_API_BASE = 'https://api.spotify.com/v1';
export const SPOTIFY_WEB_SIGNED_OUT = 'Sign in to Spotify Web first';

/** 请求超时 15 秒。 */
const REQUEST_TIMEOUT_MS = 15_000;

export type SpotifyWebOperation =
    | 'search'
    | 'search_playlists'
    | 'song_detail'
    | 'me'
    | 'user_playlists'
    | 'playlist_tracks'
    | 'playlist_detail'
    | 'liked_tracks'
    | 'player_play'
    | 'player_queue';

export type SpotifyWebParams = Record<string, unknown>;

const networkError = (): OnlineProviderError =>
    new OnlineProviderError('network', 'Spotify Web could not be reached', 'spotifyWeb');

/** Body 不是 JSON 时解析失败：返回 null，由调用方按 HTTP 状态分流，而不是拿解析错盖掉真正的状态。 */
const tryParseJson = (text: string): unknown => {
    if (!text) return null;
    try {
        return JSON.parse(text) as unknown;
    } catch {
        return null;
    }
};

/** 响应体开头的一行预览：写进运行日志，让下一次失败能看出是谁替 Spotify 答的话
 *（比如墙内拦截页、代理报错页）。只取前 120 字、压成一行；`/v1/me` 的响应体里
 * 没有 token，token 在请求头里，不在这里出现。 */
const bodyPreview = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, 120);

const unusableResponseMessage = (response: Response, text: string): string =>
    `Spotify Web response was not usable (HTTP ${response.status}, ${response.headers.get('Content-Type') ?? 'no content type'}): ${bodyPreview(text)}`;

/** 2xx 响应的 body 必须是 JSON：Spotify 的接口（含报错）一律回 JSON，解析失败
 * 说明这句回答根本不是 Spotify 给的（拦截页、代理报错页之类），必须把状态、
 * 类型和 body 开头记下来，否则运行日志里只剩一句“不可用”，没法往下查。 */
const readJsonPayload = (response: Response, text: string): unknown => {
    if (!text) return null;
    try {
        return JSON.parse(text) as unknown;
    } catch {
        throw new OnlineProviderError('invalid-response', unusableResponseMessage(response, text), 'spotifyWeb');
    }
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

const retryAfterMs = (response: Response): number | undefined => {
    const seconds = Number(response.headers.get('Retry-After'));
    return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
};

/** 播放端点 403 的 body 里 `error.reason === 'PREMIUM_REQUIRED'` 表示账号没有 Premium。 */
const isPremiumRequired = (payload: unknown): boolean => {
    const error = record(record(payload).error);
    if (error.reason === 'PREMIUM_REQUIRED') return true;
    return typeof error.message === 'string' && /premium/i.test(error.message);
};

/** 上游报错 body 里 `error.message` 的原话：有它就直接说它，比只报状态有用
 *（比如开发模式用户名单外的账号，`/v1/me` 回 403 时原话就是原因）。 */
const upstreamErrorMessage = (payload: unknown): string | undefined => {
    const message = record(record(payload).error).message;
    return typeof message === 'string' && message.trim() ? message.trim().slice(0, 200) : undefined;
};

/** 开发模式用户名单外的账号：授权能过，调接口一律 403，原话就是
 * "User not registered in the Developer Dashboard"（见 quota-modes 文档）。
 * 只认上游自己的原话，不猜：拦截页的 HTML 里不会有这句。 */
const isNotRegistered = (payload: unknown): boolean => {
    const message = upstreamErrorMessage(payload);
    return message !== undefined && /not registered/i.test(message);
};

/** 非 2xx 的那句失败话：状态打头，后面跟上游的原话（是 JSON 报错时）或 body 开头
 *（不是 JSON 时，比如拦截页）。只报状态、不报 body 时，运行日志里没法分清是
 * 上游拒了，还是中间有人替它答的话。 */
const failureMessage = (status: number, payload: unknown, text: string, contentType: string | null): string => {
    const upstream = upstreamErrorMessage(payload);
    if (upstream) return `Spotify Web HTTP ${status}: ${upstream}`;
    if (text) return `Spotify Web HTTP ${status} (${contentType ?? 'no content type'}): ${bodyPreview(text)}`;
    return `Spotify Web HTTP ${status}`;
};

const toProviderError = (status: number, payload: unknown, text: string, contentType: string | null, waitMs?: number): OnlineProviderError => {
    if (status === 429) {
        return new OnlineProviderError('unavailable', failureMessage(status, payload, text, contentType), 'spotifyWeb', undefined, 429, waitMs);
    }
    if (status === 401) {
        return new OnlineProviderError('auth-required', SPOTIFY_WEB_SIGNED_OUT, 'spotifyWeb', undefined, 401);
    }
    if (status === 403 && isPremiumRequired(payload)) {
        return new OnlineProviderError(
            'subscription-required',
            'Spotify Web playback needs Premium',
            'spotifyWeb',
            undefined,
            403,
        );
    }
    if (status === 403 && isNotRegistered(payload)) {
        return new OnlineProviderError(
            'not-registered',
            failureMessage(status, payload, text, contentType),
            'spotifyWeb',
            undefined,
            403,
        );
    }
    if (status >= 500) {
        return new OnlineProviderError('network', failureMessage(status, payload, text, contentType), 'spotifyWeb', undefined, status);
    }
    return new OnlineProviderError(
        'invalid-response',
        failureMessage(status, payload, text, contentType),
        'spotifyWeb',
        undefined,
        status,
    );
};

const fetchSpotifyWebApi = async (
    path: string,
    init: { method?: string; body?: string } = {},
    retried = false,
): Promise<unknown> => {
    if (!isSpotifyWebConfigured()) {
        throw new OnlineProviderError('unavailable', SPOTIFY_WEB_NEEDS_CLIENT_ID, 'spotifyWeb');
    }
    const token = await getSpotifyWebAccessToken();
    if (!token) {
        throw new OnlineProviderError('auth-required', SPOTIFY_WEB_SIGNED_OUT, 'spotifyWeb');
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
        response = await fetch(`${SPOTIFY_WEB_API_BASE}${path}`, {
            method: init.method ?? 'GET',
            headers: {
                Authorization: `Bearer ${token}`,
                ...(init.body ? { 'Content-Type': 'application/json' } : {}),
            },
            ...(init.body ? { body: init.body } : {}),
            signal: controller.signal,
        });
    } catch {
        throw networkError();
    } finally {
        clearTimeout(timeout);
    }
    if (response.status === 401 && !retried) {
        // token 可能在会话换掉之后才失效：强制续期一次再试，续期失败直接按未登录处理。
        const refreshed = await forceSpotifyWebTokenRefresh();
        if (refreshed) return fetchSpotifyWebApi(path, init, true);
        throw new OnlineProviderError('auth-required', SPOTIFY_WEB_SIGNED_OUT, 'spotifyWeb', undefined, 401);
    }
    const text = await response.text();
    if (!response.ok) {
        // 报错的 body 不一定是 JSON（拦截页、代理报错页就不是）：按 HTTP 状态分流，
        // 不能先解析、拿解析错把 401 / 429 / 5xx 盖成一句“不可用”；原话或 body 开头
        // 也要进那句失败话，否则运行日志里只剩一个状态，分不清是上游拒了还是
        // 中间有人替它答的话。
        throw toProviderError(response.status, tryParseJson(text), text, response.headers.get('Content-Type'), retryAfterMs(response));
    }
    return readJsonPayload(response, text);
};

/** 搜索分页：`next` 为 null 表示没有下一页。 */
const toSearchPage = (paging: unknown, items: unknown[], offset: number, limit: number): ProviderPage<unknown> => {
    const page = items.slice(0, Math.max(0, limit));
    return {
        items: page,
        hasMore: typeof record(paging).next === 'string',
        nextOffset: offset + page.length,
    };
};

/** 歌单/曲库分页：和搜索同一套 `next` 判法，再把上游给的总数留在页里。 */
const toLibraryPage = (paging: unknown, items: unknown[], offset: number, limit: number): ProviderPage<unknown> => {
    const page = toSearchPage(paging, items, offset, limit);
    const total = record(paging).total;
    return typeof total === 'number' && Number.isFinite(total) ? { ...page, total } : page;
};

/** 分页参数：offset 不为负；limit 夹到上游一页的上限里。 */
const pageParams = (params: unknown, maxLimit: number): { limit: number; offset: number } => ({
    limit: Math.min(maxLimit, Math.max(1, numberParam(params, 'limit', 20))),
    offset: Math.max(0, numberParam(params, 'offset', 0)),
});

const searchTracks = async (params: unknown): Promise<ProviderPage<unknown>> => {
    const query = stringParam(params, 'query');
    const offset = numberParam(params, 'offset', 0);
    const limit = numberParam(params, 'limit', 20);
    const searchParams = new URLSearchParams({
        q: query,
        type: 'track',
        limit: String(limit),
        offset: String(offset),
    });
    const payload = await fetchSpotifyWebApi(`/search?${searchParams.toString()}`);
    const tracks = record(record(payload).tracks);
    const items = Array.isArray(tracks.items) ? tracks.items : [];
    return toSearchPage(tracks, items, offset, limit);
};

const searchPlaylists = async (params: unknown): Promise<ProviderPage<unknown>> => {
    const query = stringParam(params, 'query');
    const offset = numberParam(params, 'offset', 0);
    const limit = numberParam(params, 'limit', 20);
    const searchParams = new URLSearchParams({
        q: query,
        type: 'playlist',
        limit: String(limit),
        offset: String(offset),
    });
    const payload = await fetchSpotifyWebApi(`/search?${searchParams.toString()}`);
    const playlists = record(record(payload).playlists);
    const items = Array.isArray(playlists.items) ? playlists.items : [];
    return toSearchPage(playlists, items, offset, limit);
};

const songDetail = async (params: unknown): Promise<unknown> => {
    const id = stringParam(params, 'id');
    return fetchSpotifyWebApi(`/tracks/${encodeURIComponent(id)}`);
};

const userPlaylists = async (params: unknown): Promise<ProviderPage<unknown>> => {
    const { limit, offset } = pageParams(params, 50);
    const searchParams = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    const payload = await fetchSpotifyWebApi(`/me/playlists?${searchParams.toString()}`);
    const body = record(payload);
    const items = Array.isArray(body.items) ? body.items : [];
    return toLibraryPage(payload, items, offset, limit);
};

const playlistTracks = async (params: unknown): Promise<ProviderPage<unknown>> => {
    const id = stringParam(params, 'id');
    const { limit, offset } = pageParams(params, 100);
    const searchParams = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    const payload = await fetchSpotifyWebApi(`/playlists/${encodeURIComponent(id)}/tracks?${searchParams.toString()}`);
    const body = record(payload);
    const items = Array.isArray(body.items) ? body.items : [];
    return toLibraryPage(payload, items, offset, limit);
};

const playlistDetail = async (params: unknown): Promise<unknown> => {
    const id = stringParam(params, 'id');
    return fetchSpotifyWebApi(`/playlists/${encodeURIComponent(id)}`);
};

const likedTracks = async (params: unknown): Promise<ProviderPage<unknown>> => {
    const { limit, offset } = pageParams(params, 50);
    const searchParams = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    const payload = await fetchSpotifyWebApi(`/me/tracks?${searchParams.toString()}`);
    const body = record(payload);
    const items = Array.isArray(body.items) ? body.items : [];
    return toLibraryPage(payload, items, offset, limit);
};

const playerPlay = async (params: unknown): Promise<null> => {
    const deviceId = stringParam(params, 'deviceId');
    const uri = stringParam(params, 'uri');
    const positionMs = numberParam(params, 'positionMs', 0);
    const searchParams = new URLSearchParams();
    if (deviceId) searchParams.set('device_id', deviceId);
    const query = searchParams.toString();
    await fetchSpotifyWebApi(`/me/player/play${query ? `?${query}` : ''}`, {
        method: 'PUT',
        body: JSON.stringify({ uris: [uri], position_ms: positionMs }),
    });
    return null;
};

const playerQueue = async (params: unknown): Promise<null> => {
    const deviceId = stringParam(params, 'deviceId');
    const uri = stringParam(params, 'uri');
    const searchParams = new URLSearchParams({ uri });
    if (deviceId) searchParams.set('device_id', deviceId);
    await fetchSpotifyWebApi(`/me/player/queue?${searchParams.toString()}`, { method: 'POST' });
    return null;
};

export async function requestSpotifyWeb<T = unknown>(operation: SpotifyWebOperation, params: SpotifyWebParams = {}): Promise<T> {
    switch (operation) {
        case 'search':
            return searchTracks(params) as T;
        case 'search_playlists':
            return searchPlaylists(params) as T;
        case 'song_detail':
            return songDetail(params) as T;
        case 'user_playlists':
            return userPlaylists(params) as T;
        case 'playlist_tracks':
            return playlistTracks(params) as T;
        case 'playlist_detail':
            return playlistDetail(params) as T;
        case 'liked_tracks':
            return likedTracks(params) as T;
        case 'me':
            return fetchSpotifyWebApi('/me') as T;
        case 'player_play':
            return playerPlay(params) as T;
        case 'player_queue':
            return playerQueue(params) as T;
        default:
            throw new OnlineProviderError('unsupported', `Spotify Web operation is not supported: ${operation}`, 'spotifyWeb');
    }
}

export const getSpotifyWebTransportAvailability = (): ProviderAvailability =>
    isSpotifyWebConfigured()
        ? { configured: true }
        : { configured: false, reason: 'not-configured' };
