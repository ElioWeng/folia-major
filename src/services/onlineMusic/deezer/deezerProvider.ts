// src/services/onlineMusic/deezer/deezerProvider.ts
// Deezer provider: search + metadata + 30-second preview playback, over the public API
// (no key, no sign-in) through the same-origin backend middle layer. Three things this
// provider deliberately does not have: an `auth` member (the public API has no user
// sign-in, and no token ever enters the browser), a `lyrics` member (Deezer has no
// official lyrics endpoint, and no third-party lyrics source is wired in — lyrics for
// its songs come from Folia's automatic matching against other sources, as for any
// provider without lyrics, and are labelled with the source that actually provided
// them — never "Deezer lyrics"), and an `externalPlayback` member (there is no official
// player to steer; full tracks play on deezer.com itself, for a Premium subscriber).
// Playback is the 30-second `preview` MP3 only, always marked `preview: true` and
// announced with `status.deezerPreviewOnly` ("30s preview"); the song's deezer.com page
// is handed to the interface as the full-track link (`getSongPageUrl`).

import type { SongResult } from '../../../types';
import type { OnlineMusicProvider, ProviderAudioSource, ProviderPage } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';
import { createProviderSongMetadata } from '../../../utils/songMetadata';
import { getDeezerTransportAvailability, requestDeezer } from './deezerTransport';
import { describeDeezerFailure } from './deezerFailure';
import { normalizeDeezerCollection, normalizeDeezerSong } from './deezerNormalize';

const deezerPageUrl = (song: SongResult): string | null => {
    const sourceRef = song.sourceRef?.kind === 'online' && song.sourceRef.providerId === 'deezer'
        ? song.sourceRef
        : undefined;
    const rawPageUrl = sourceRef?.providerData?.pageUrl;
    const pageUrl = (typeof rawPageUrl === 'string' ? rawPageUrl : '').trim();
    return pageUrl.startsWith('https://') ? pageUrl : null;
};

const mediaIdOf = (song: SongResult): string => {
    const sourceRef = song.sourceRef?.kind === 'online' && song.sourceRef.providerId === 'deezer'
        ? song.sourceRef
        : undefined;
    return String(sourceRef?.mediaId ?? song.id);
};

const isReadable = (song: SongResult): boolean | undefined => {
    const providerData = song.sourceRef?.kind === 'online' && song.sourceRef.providerId === 'deezer'
        ? song.sourceRef.providerData
        : undefined;
    const readable = providerData?.readable;
    return typeof readable === 'boolean' ? readable : undefined;
};

export const deezerProvider: OnlineMusicProvider = {
    id: 'deezer', displayName: 'Deezer', shortName: 'Deezer', shortNameKey: 'onlineProviderName.deezer', mark: { letter: 'D', color: '#a238ff' },
    getAvailability: getDeezerTransportAvailability,
    capabilities: { search: true, playback: true, externalPlayback: false, lyrics: false, wordByWordLyrics: false, auth: false,
        userLibrary: false, playlists: false, albums: true, artists: true, recommendations: false,
        mutations: false },
    // The 30-second preview MP3 only, free, in Folia: the full track plays on deezer.com
    // itself, for a Premium subscriber.
    playbackStatus: 'free-preview',
    normalizeSong: normalizeDeezerSong, normalizeCollection: normalizeDeezerCollection,
    songMetadata: { getSongMetadata: createProviderSongMetadata },
    describeFailure: describeDeezerFailure,
    // The deezer.com page for the song: the interface opens it on Deezer itself, where a
    // Premium subscriber plays the full track. It is a page link, never an audio address.
    getSongPageUrl: deezerPageUrl,
    search: {
        async searchSongs(query, limit, offset) {
            if (!query.trim()) return { items: [], hasMore: false, nextOffset: offset };
            const page = await requestDeezer<ProviderPage<unknown>>('search', { query, limit, offset });
            return { ...page, items: page.items.map(normalizeDeezerSong) };
        },
        async searchAlbums(query, limit, offset) {
            if (!query.trim()) return { items: [], hasMore: false, nextOffset: offset };
            const page = await requestDeezer<ProviderPage<unknown>>('search_albums', { query, limit, offset });
            const items = page.items.flatMap(item => {
                try { return [normalizeDeezerCollection(item, 'album')]; } catch (error) {
                    console.warn('[DeezerProvider] Skipped a searched album without an id', error);
                    return [];
                }
            });
            return { ...page, items };
        },
        async searchPlaylists(query, limit, offset) {
            if (!query.trim()) return { items: [], hasMore: false, nextOffset: offset };
            const page = await requestDeezer<ProviderPage<unknown>>('search_playlists', { query, limit, offset });
            const items = page.items.flatMap(item => {
                try { return [normalizeDeezerCollection(item, 'playlist')]; } catch (error) {
                    console.warn('[DeezerProvider] Skipped a searched playlist without an id', error);
                    return [];
                }
            });
            return { ...page, items };
        },
    },
    playback: {
        // Only one quality level: the 30-second preview comes at a single bitrate, so the
        // interface offers no higher tier for Deezer songs.
        audioQualityLevels: ['standard'],
        previewNoticeKey: 'status.deezerPreviewOnly',
        async getSongDetail(id) {
            const detail = await requestDeezer<Record<string, unknown> | null>('track_detail', { id: String(id) });
            if (!detail) return null;
            return normalizeDeezerSong(detail);
        },
        async getAudioSource(song): Promise<ProviderAudioSource | null> {
            // Always re-read the track: the preview URL carries a signed expiry parameter
            // (hdnea), so an address kept from a search result may already be dead.
            // A track the API answers without a preview has no audio here at all.
            const detail = await requestDeezer<Record<string, unknown> | null>(
                'track_detail', { id: mediaIdOf(song) },
            );
            if (!detail) return null;
            const normalized = normalizeDeezerSong(detail);
            const previewUrl = normalized.sourceRef.kind === 'online'
                ? normalized.sourceRef.providerData?.previewUrl
                : undefined;
            if (typeof previewUrl !== 'string' || !previewUrl.startsWith('https://')) {
                // `readable: false` rides in the cause so the failure text can add that the
                // track may be region-restricted; the shared `region-restricted` case is not
                // used — its title says the opposite (see deezerFailure.ts).
                const readable = detail.readable;
                throw new OnlineProviderError(
                    'not-playable', 'Deezer returned no preview for this track', 'deezer',
                    typeof readable === 'boolean' ? { readable } : undefined,
                );
            }
            return { url: previewUrl, fetchedAt: Date.now(), quality: 'standard', preview: true };
        },
        getAvailability(song) {
            // `readable: false` is the API saying this track is not readable where the
            // request came from (the middle layer's region, not the listener's): the state
            // stays unknown, only the reason is restricted — never "taken down".
            if (isReadable(song) === false) return { state: 'unknown', reason: 'restricted' };
            return { state: 'unknown' };
        },
        getPlaybackStatus(song) {
            // `readable: false` is the API saying this track is not readable where the
            // request came from: not playable from this region.
            if (isReadable(song) === false) return 'region-restricted';
            return null;
        },
    },
    catalog: {
        async getAlbumDetail(id) {
            const detail = await requestDeezer<Record<string, unknown> | null>('album_detail', { id: String(id) });
            if (!detail) return null;
            return normalizeDeezerCollection(detail, 'album');
        },
        async getAlbumTracks(id, limit = 20, offset = 0) {
            const page = await requestDeezer<ProviderPage<unknown>>('album_tracks', { id: String(id), limit, offset });
            return { ...page, items: page.items.map(normalizeDeezerSong) };
        },
        async getArtistDetail(id) {
            const detail = await requestDeezer<Record<string, unknown> | null>('artist_detail', { id: String(id) });
            if (!detail) return null;
            return normalizeDeezerCollection(detail, 'artist');
        },
        async getArtistSongs(id, limit, offset) {
            const page = await requestDeezer<ProviderPage<unknown>>('artist_top_tracks', { id: String(id), limit, offset });
            return { ...page, items: page.items.map(normalizeDeezerSong) };
        },
        async getArtistAlbums(id, limit, offset) {
            const page = await requestDeezer<ProviderPage<unknown>>('artist_albums', { id: String(id), limit, offset });
            const items = page.items.flatMap(item => {
                try { return [normalizeDeezerCollection(item, 'album')]; } catch (error) {
                    console.warn('[DeezerProvider] Skipped an artist album without an id', error);
                    return [];
                }
            });
            return { ...page, items };
        },
        async getPlaylistDetail(id) {
            const detail = await requestDeezer<Record<string, unknown> | null>('playlist_detail', { id: String(id) });
            if (!detail) return null;
            return normalizeDeezerCollection(detail, 'playlist');
        },
        async getPlaylistTracks(id, limit, offset) {
            const page = await requestDeezer<ProviderPage<unknown>>('playlist_tracks', { id: String(id), limit, offset });
            return { ...page, items: page.items.map(normalizeDeezerSong) };
        },
    },
};
