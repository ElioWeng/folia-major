import i18n from '../../../i18n/config';
import type { OnlineCatalogProvider, OnlineLibraryProvider, ProviderCollection, ProviderLikedSongIds, ProviderPage } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';
import { normalizeQishuiCollection, normalizeQishuiSong, normalizeQishuiServerPlaylist, normalizeQishuiServerTrack, record, type QishuiRecord } from './qishuiNormalize';
import { requestQishui } from './qishuiTransport';
import { createQishuiSceneCover } from './qishuiSceneCover';
import { isQishuiWebRuntime } from './qishuiWebPlayback';
import { fetchQishuiPlaylistDetail } from './qishuiServerCatalog';

// Catalogue and account collection reads; paging metadata is supplied by the car bridge.
const RECENT_ID = 'recent-played';

// A server playlist's tracks, pulled a page at a time from `/api/qishuiRecommend`
// (the upstream serves at most 50 per read) and kept so the song list page can
// page forward without re-reading what it already has. Entries older than five
// minutes, or more than five playlists, are dropped.
type ServerPlaylistCacheEntry = {
    tracks: ReturnType<typeof normalizeQishuiServerTrack>[];
    nextCursor: string;
    hasMore: boolean;
    fetchedAt: number;
    trackCount?: number;
};
const serverPlaylistCache = new Map<string, ServerPlaylistCacheEntry>();
const SERVER_PLAYLIST_CACHE_TTL_MS = 5 * 60_000;
const SERVER_PLAYLIST_CACHE_MAX = 5;
const SERVER_PLAYLIST_PAGE_SIZE = 50;

const readServerPlaylistTracks = async (
    id: string,
    limit: number,
    offset: number,
    collection?: ProviderCollection,
): Promise<ProviderPage<ReturnType<typeof normalizeQishuiServerTrack>>> => {
    const cached = serverPlaylistCache.get(id);
    const fresh = cached !== undefined && Date.now() - cached.fetchedAt < SERVER_PLAYLIST_CACHE_TTL_MS;
    let entry: ServerPlaylistCacheEntry = fresh
        ? cached
        : { tracks: [], nextCursor: '', hasMore: true, fetchedAt: Date.now(),
            ...(collection?.trackCount !== undefined ? { trackCount: collection.trackCount } : {}) };
    const playlistType = typeof collection?.providerData?.playlistType === 'number'
        ? collection.providerData.playlistType
        : undefined;
    while (entry.hasMore && entry.tracks.length < offset + limit) {
        const page = await fetchQishuiPlaylistDetail(id, SERVER_PLAYLIST_PAGE_SIZE,
            entry.nextCursor ? entry.nextCursor : undefined, { playlistType });
        entry = {
            tracks: [...entry.tracks, ...page.tracks.map(normalizeQishuiServerTrack)],
            nextCursor: page.nextCursor,
            hasMore: page.hasMore,
            fetchedAt: Date.now(),
            ...(page.playlist?.trackCount !== undefined
                ? { trackCount: page.playlist.trackCount }
                : entry.trackCount !== undefined ? { trackCount: entry.trackCount } : {}),
        };
        serverPlaylistCache.set(id, entry);
        while (serverPlaylistCache.size > SERVER_PLAYLIST_CACHE_MAX) {
            const oldest = serverPlaylistCache.keys().next().value;
            if (oldest === undefined) break;
            serverPlaylistCache.delete(oldest);
        }
    }
    const items = entry.tracks.slice(offset, offset + limit);
    return {
        items,
        hasMore: entry.hasMore || offset + items.length < entry.tracks.length,
        nextOffset: offset + items.length,
        ...(entry.trackCount !== undefined ? { total: entry.trackCount } : {}),
    };
};

const isServerPlaylist = (collection?: ProviderCollection): boolean =>
    collection?.providerData?.via === 'track-server';
const recentCollection = async (): Promise<ProviderCollection> => ({ providerId: 'qishui', id: RECENT_ID, type: 'history',
    name: i18n.t('qishui.recentPlayed'), isOwned: false, coverUrl: await createQishuiSceneCover(RECENT_ID, '') });
export const qishuiCatalog: OnlineCatalogProvider = {
    async getPlaylistTracks(id, limit, offset, collection) {
        if (id === RECENT_ID) {
            const page = await requestQishui<ProviderPage<unknown>>('recent_played', { limit, offset });
            return { ...page, items: page.items.map(normalizeQishuiSong) };
        }
        // A playlist the search page opened from the server's recommendations: its tracks
        // come from `/api/qishuiRecommend`, not the car bridge. The desktop path is untouched.
        if (isQishuiWebRuntime() && isServerPlaylist(collection)) {
            return readServerPlaylistTracks(String(id), limit, offset, collection);
        }
        const page = await requestQishui<ProviderPage<unknown>>('playlist_tracks', { id: String(id), limit, offset,
            ownerId: typeof collection?.providerData?.ownerId === 'string' ? collection.providerData.ownerId : '' });
        return { ...page, items: page.items.map(normalizeQishuiSong) };
    },
    async getPlaylistDetail(id, collection) {
        if (id === RECENT_ID) return recentCollection();
        if (isQishuiWebRuntime() && isServerPlaylist(collection)) {
            const { playlist } = await fetchQishuiPlaylistDetail(String(id), 1, undefined, {
                playlistType: typeof collection?.providerData?.playlistType === 'number'
                    ? collection.providerData.playlistType
                    : undefined,
            });
            if (!playlist) return null;
            return {
                ...normalizeQishuiServerPlaylist(playlist),
                ...(collection ?? {}),
                name: playlist.title,
                ...(playlist.description ? { description: playlist.description } : {}),
                ...(playlist.coverUrl ? { coverUrl: playlist.coverUrl } : {}),
                ...(playlist.trackCount !== undefined ? { trackCount: playlist.trackCount } : {}),
            };
        }
        const raw = await requestQishui('playlist_detail', { id: String(id), limit: 1,
            ownerId: typeof collection?.providerData?.ownerId === 'string' ? collection.providerData.ownerId : '' });
        if (!raw) return null;
        const detail = normalizeQishuiCollection({ ...record(raw), isOwned: collection?.isOwned ?? record(raw).isOwned });
        return { ...collection, ...detail, ...(collection?.isLiked === true ? { isLiked: true } : {}) };
    },
    async getArtistSongs(id, limit, offset) {
        const page = await requestQishui<ProviderPage<unknown>>('artist_songs', { id: String(id), limit, offset });
        return { ...page, items: page.items.map(normalizeQishuiSong) };
    },
    async getArtistDetail(id) {
        const raw = await requestQishui('artist_detail', { id: String(id) });
        return raw ? normalizeQishuiCollection(raw, 'artist') : null;
    },
};
export const qishuiLibrary: OnlineLibraryProvider = {
    async getUserPlaylists(_userId, limit, offset) {
        // The read-only history card occupies one row; translate the library offset to playlist rows.
        const first = offset === 0;
        const page = await requestQishui<ProviderPage<QishuiRecord>>('user_playlists', {
            limit: first ? Math.max(1, limit - 1) : limit, offset: Math.max(0, offset - 1),
        });
        const rows = first && limit === 1 ? [] : page.items.map(item => normalizeQishuiCollection(item));
        const items = [...(first ? [await recentCollection()] : []), ...rows];
        return { items, hasMore: first && limit === 1 ? page.items.length > 0 || page.hasMore : page.hasMore,
            nextOffset: offset + items.length, ...(page.total === undefined ? {} : { total: page.total + 1 }) };
    },
    async getLikedSongIds() {
        const data = await requestQishui<ProviderLikedSongIds>('liked_songs');
        if (!Array.isArray(data.ids) || data.ids.some(id => typeof id !== 'string' || !/^\d+$/.test(id)) || typeof data.whole !== 'boolean') {
            throw new OnlineProviderError('invalid-response', 'Qishui liked songs are missing', 'qishui');
        }
        console.info('[Qishui] Liked songs read', { count: data.ids.length, whole: data.whole });
        return { ids: data.ids, whole: data.whole };
    },
};
