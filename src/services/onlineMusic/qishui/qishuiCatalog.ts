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

// One cache write: refreshing an entry moves it to the newest end of the
// insertion order, so the "drop the oldest" eviction below never drops an
// entry that was just refreshed (Map.set alone keeps the old position).
const storeServerPlaylist = (id: string, next: ServerPlaylistCacheEntry): void => {
    serverPlaylistCache.delete(id);
    serverPlaylistCache.set(id, next);
    while (serverPlaylistCache.size > SERVER_PLAYLIST_CACHE_MAX) {
        const oldest = serverPlaylistCache.keys().next().value;
        if (oldest === undefined) break;
        serverPlaylistCache.delete(oldest);
    }
};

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
        const cursorBefore = entry.nextCursor;
        const page = await fetchQishuiPlaylistDetail(id, SERVER_PLAYLIST_PAGE_SIZE,
            entry.nextCursor ? entry.nextCursor : undefined, { playlistType });
        const freshTracks = page.tracks.map(normalizeQishuiServerTrack);
        // The upstream cursor is a mixed-feed offset, not a track count, so
        // a page can re-read tracks already pulled (a cursor one step off the
        // page boundary re-reads nearly the whole first page). Merge by track
        // id, first read wins, order kept; a page that adds nothing new is a
        // stall just like an empty page or a cursor that did not move.
        const seen = new Set(entry.tracks.map(track => track.id));
        const newTracks = freshTracks.filter(track => {
            if (seen.has(track.id)) return false;
            // A page can repeat a track within itself too: remember the ids
            // this page already accepted, not just the earlier pages'.
            seen.add(track.id);
            return true;
        });
        // The upstream said there is more, but this page adds nothing, or its
        // cursor did not move on from the one this read used: there is no next
        // page to reach, so stop here instead of re-reading the same page.
        // The entry is still stored, with hasMore off, so a later read does
        // not try the same dead page again.
        const stalled = freshTracks.length === 0 || newTracks.length === 0 || page.nextCursor === cursorBefore;
        const trackCount = page.playlist?.trackCount ?? entry.trackCount;
        const fetched = entry.tracks.length + newTracks.length;
        // The upstream never sends has_more, so a non-empty cursor plus a
        // shortfall against the playlist's own track count is the only signal
        // that another page exists: page 1 of a 50-track list can return 43
        // distinct tracks with hasMore false, and the last 7 only come from
        // page 2. The stall checks above still win — an empty first page, a
        // page that adds nothing, or a cursor that did not move all stop
        // here — so a 0-track list never spends an extra read on its
        // non-empty cursor, and reaching the declared total stops the read
        // even if the upstream claimed more.
        const moreByCount = page.nextCursor !== '' && trackCount !== undefined && fetched < trackCount;
        const complete = trackCount !== undefined && fetched >= trackCount;
        entry = {
            tracks: [...entry.tracks, ...newTracks],
            nextCursor: page.nextCursor,
            hasMore: stalled || complete ? false : page.hasMore || moreByCount,
            fetchedAt: Date.now(),
            ...(trackCount !== undefined ? { trackCount } : {}),
        };
        storeServerPlaylist(id, entry);
        if (stalled) break;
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
            // The tracks from this count=1 read are deliberately NOT seeded
            // into the cache: count is a mixed-feed window, not a track count,
            // so the read usually returns 0 tracks with nextCursor '1', and
            // continuing from that cursor re-reads the first page almost
            // whole. The tracks read below always starts from the top.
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
