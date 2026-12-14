import { OnlineProviderError } from '../../../types/onlineMusic';
import { qishuiCookieHeader } from '../../../services/trackPlayService';
import type { QishuiServerPlaylist, QishuiServerTrack } from './qishuiNormalize';

export type { QishuiServerPlaylist, QishuiServerTrack } from './qishuiNormalize';

// The same-origin recommendation endpoint (`/api/qishuiRecommend`, see
// api-ts/qishuiRecommend.ts): the browser's only way to the upstream
// `/recommend/playlist` and `/playlist/detail` reads. The browser never calls
// the qishui-api host directly, and the bound Cookie rides the same
// X-Qishui-Cookie header the `/api/track` reads use. The server's auth codes
// come back as the provider's own error codes, so the failure rules can tell
// an expired binding from a missing login apart.

/** The same-origin endpoint the app asks. */
export const QISHUI_RECOMMEND_ENDPOINT = '/api/qishuiRecommend';

/** Client-side wait cap (milliseconds): the server answers within 8 seconds upstream. */
export const QISHUI_RECOMMEND_CLIENT_TIMEOUT_MS = 10000;

export interface QishuiServerRecommendClientOptions {
    /** fetch implementation; tests inject a double, the app uses the global fetch. */
    fetchImpl?: typeof fetch;
    /** Wait cap in milliseconds; defaults to QISHUI_RECOMMEND_CLIENT_TIMEOUT_MS. */
    timeoutMs?: number;
    /** Aborts the read early when the answer is no longer needed (a lost fallback race). */
    signal?: AbortSignal;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const toNonEmptyString = (value: unknown): string | undefined => {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
};

const toFiniteNumber = (value: unknown): number | undefined => {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : undefined;
};

const parsePlaylist = (raw: unknown): QishuiServerPlaylist | null => {
    if (!isRecord(raw)) return null;
    const id = toNonEmptyString(raw.id);
    if (!id) return null;
    const playlistType = toFiniteNumber(raw.playlistType);
    const trackCount = toFiniteNumber(raw.trackCount);
    return {
        id,
        title: toNonEmptyString(raw.title) ?? '',
        ...(toNonEmptyString(raw.description) ? { description: toNonEmptyString(raw.description) } : {}),
        ...(toNonEmptyString(raw.coverUrl) ? { coverUrl: toNonEmptyString(raw.coverUrl) } : {}),
        ...(trackCount !== undefined ? { trackCount: Math.max(0, Math.floor(trackCount)) } : {}),
        ...(playlistType !== undefined ? { playlistType: Math.floor(playlistType) } : {}),
    };
};

const parseTrack = (raw: unknown): QishuiServerTrack | null => {
    if (!isRecord(raw)) return null;
    const id = toNonEmptyString(raw.id);
    const name = toNonEmptyString(raw.name);
    if (!id || !name) return null;
    const artists = (Array.isArray(raw.artists) ? raw.artists : [])
        .map((entry) => (isRecord(entry)
            ? { id: toNonEmptyString(entry.id) ?? '', name: toNonEmptyString(entry.name) ?? '' }
            : null))
        .filter((entry): entry is { id: string; name: string } => Boolean(entry && entry.name));
    const album = isRecord(raw.album) ? raw.album : null;
    const albumName = album ? toNonEmptyString(album.name) : undefined;
    return {
        id,
        name,
        durationMs: Math.max(0, toFiniteNumber(raw.durationMs) ?? 0),
        artists,
        ...(album && albumName ? {
            album: {
                id: toNonEmptyString(album.id) ?? '',
                name: albumName,
                ...(toNonEmptyString(album.coverUrl) ? { coverUrl: toNonEmptyString(album.coverUrl) } : {}),
            },
        } : {}),
    };
};

/**
 * One read of the recommendation endpoint. A 4xx/5xx with the server's error
 * code becomes the provider error that case names; anything else that fails
 * is the network.
 */
const readEndpoint = async (
    url: string,
    options: QishuiServerRecommendClientOptions,
): Promise<Record<string, unknown>> => {
    const fetchImpl = options.fetchImpl ?? fetch;
    const timeoutMs = options.timeoutMs ?? QISHUI_RECOMMEND_CLIENT_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const abortFromCaller = () => controller.abort();
    if (options.signal?.aborted) controller.abort();
    else options.signal?.addEventListener('abort', abortFromCaller, { once: true });
    try {
        const headers = qishuiCookieHeader();
        const response = await fetchImpl(url, { signal: controller.signal, ...(headers ? { headers } : {}) });
        const body: unknown = await response.json().catch(() => null);
        if (!response.ok || !isRecord(body)) {
            const code = isRecord(body) ? toNonEmptyString(body.error) : undefined;
            if (code === 'qishui_auth_expired') {
                throw new OnlineProviderError('auth-expired', 'Qishui login has expired', 'qishui');
            }
            if (code === 'qishui_auth_required') {
                throw new OnlineProviderError('auth-required', 'Sign in to Qishui first', 'qishui');
            }
            if (response.status === 404) {
                // The playlist is not there at all: not "no audio for a track".
                // The code says the thing is unavailable and the status rides
                // along, so the failure rules can tell it apart from a track
                // that answered without an address.
                throw new OnlineProviderError('unavailable', 'Qishui did not return the playlist', 'qishui', undefined, 404);
            }
            if (response.status === 503) {
                throw new OnlineProviderError('unavailable', 'Qishui recommendations are not configured', 'qishui');
            }
            throw new OnlineProviderError('network', 'Qishui did not answer', 'qishui');
        }
        return body;
    } catch (error) {
        if (error instanceof OnlineProviderError) throw error;
        throw new OnlineProviderError('network', 'Qishui did not answer', 'qishui');
    } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', abortFromCaller);
    }
};

/** Recommended playlists, newest first as the upstream lists them. */
export const fetchQishuiRecommendedPlaylists = async (
    limit: number,
    options: QishuiServerRecommendClientOptions = {},
): Promise<{ playlists: QishuiServerPlaylist[]; hasMore: boolean; nextCursor: string }> => {
    const params = new URLSearchParams({ count: String(Math.min(50, Math.max(1, Math.floor(limit) || 20))) });
    const body = await readEndpoint(`${QISHUI_RECOMMEND_ENDPOINT}?${params.toString()}`, options);
    return {
        playlists: (Array.isArray(body.playlists) ? body.playlists : [])
            .map(parsePlaylist)
            .filter((entry): entry is QishuiServerPlaylist => entry !== null),
        hasMore: body.hasMore === true,
        nextCursor: toNonEmptyString(body.nextCursor) ?? '',
    };
};

/** The same-origin search endpoint (`/api/qishuiSearch`, see api-ts/qishuiSearch.ts). */
export const QISHUI_SEARCH_ENDPOINT = '/api/qishuiSearch';

/**
 * Keyword search for songs: the browser's only way to the upstream /search read.
 * The bound Cookie rides the same X-Qishui-Cookie header the other server reads
 * use (readEndpoint sends it); an empty page is not an error — the caller
 * decides the fallback.
 */
export const fetchQishuiSearchSongs = async (
    query: string,
    limit: number,
    offset?: number,
    options: QishuiServerRecommendClientOptions = {},
): Promise<{ tracks: QishuiServerTrack[]; hasMore: boolean; nextCursor: string }> => {
    const params = new URLSearchParams({
        q: query,
        limit: String(Math.min(50, Math.max(1, Math.floor(limit) || 20))),
    });
    if (offset !== undefined && Number.isFinite(offset) && offset > 0) {
        params.set('cursor', String(Math.floor(offset)));
    }
    const body = await readEndpoint(`${QISHUI_SEARCH_ENDPOINT}?${params.toString()}`, options);
    return {
        tracks: (Array.isArray(body.tracks) ? body.tracks : [])
            .map(parseTrack)
            .filter((entry): entry is QishuiServerTrack => entry !== null),
        hasMore: body.hasMore === true,
        nextCursor: toNonEmptyString(body.nextCursor) ?? '',
    };
};

/** One playlist's meta and one page of its tracks, cursor-paged upstream. */
export const fetchQishuiPlaylistDetail = async (
    playlistId: string,
    count: number,
    cursor: string | undefined,
    options: QishuiServerRecommendClientOptions & { playlistType?: number } = {},
): Promise<{ playlist: QishuiServerPlaylist | null; tracks: QishuiServerTrack[]; hasMore: boolean; nextCursor: string }> => {
    const params = new URLSearchParams({
        playlistId,
        count: String(Math.min(50, Math.max(1, Math.floor(count) || 20))),
    });
    if (options.playlistType !== undefined) {
        params.set('playlistType', String(options.playlistType));
    }
    if (cursor) {
        params.set('cursor', cursor);
    }
    const body = await readEndpoint(`${QISHUI_RECOMMEND_ENDPOINT}?${params.toString()}`, options);
    return {
        playlist: parsePlaylist(body.playlist),
        tracks: (Array.isArray(body.tracks) ? body.tracks : [])
            .map(parseTrack)
            .filter((entry): entry is QishuiServerTrack => entry !== null),
        hasMore: body.hasMore === true,
        nextCursor: toNonEmptyString(body.nextCursor) ?? '',
    };
};
