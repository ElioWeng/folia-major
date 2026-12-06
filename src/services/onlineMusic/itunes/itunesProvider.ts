// src/services/onlineMusic/itunes/itunesProvider.ts
// iTunes provider: search + metadata + 30-second preview playback, over the public
// Search API (no key, no sign-in), called directly from the browser — the API answers
// with `Access-Control-Allow-Origin: *`, so no backend middle layer is needed.
// Three things this provider deliberately does not have: an `auth` member (the public
// API has no user sign-in, and no token ever enters the browser), a `lyrics` member
// (iTunes has no official lyrics endpoint, and no third-party lyrics source is wired
// in — lyrics for its songs come from Folia's automatic matching against other sources,
// as for any provider without lyrics, and are labelled with the source that actually
// provided them), and an `externalPlayback` member (there is no official player to
// steer; full tracks play in the store itself, for a buyer or a subscriber).
// Playback is the 30-second `previewUrl` audio only, always marked `preview: true` and
// announced with `status.itunesPreviewOnly` ("30s preview"); the song's store page
// is handed to the interface as the full-track link (`getSongPageUrl`).

import type { SongResult } from '../../../types';
import type { OnlineMusicProvider, ProviderAudioSource, ProviderPage } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';
import { createProviderSongMetadata } from '../../../utils/songMetadata';
import { getItunesTransportAvailability, requestItunes } from './itunesTransport';
import { describeItunesFailure } from './itunesFailure';
import { normalizeItunesCollection, normalizeItunesSong } from './itunesNormalize';

const pageUrlOf = (song: SongResult): string | null => {
    const sourceRef = song.sourceRef?.kind === 'online' && song.sourceRef.providerId === 'itunes'
        ? song.sourceRef
        : undefined;
    const rawPageUrl = sourceRef?.providerData?.pageUrl;
    const pageUrl = (typeof rawPageUrl === 'string' ? rawPageUrl : '').trim();
    return pageUrl.startsWith('https://') ? pageUrl : null;
};

const mediaIdOf = (song: SongResult): string => {
    const sourceRef = song.sourceRef?.kind === 'online' && song.sourceRef.providerId === 'itunes'
        ? song.sourceRef
        : undefined;
    return String(sourceRef?.mediaId ?? song.id);
};

const previewUrlOf = (song: SongResult): string | undefined => {
    const providerData = song.sourceRef?.kind === 'online' && song.sourceRef.providerId === 'itunes'
        ? song.sourceRef.providerData
        : undefined;
    const previewUrl = providerData?.previewUrl;
    return typeof previewUrl === 'string' && previewUrl.startsWith('https://') ? previewUrl : undefined;
};

export const itunesProvider: OnlineMusicProvider = {
    id: 'itunes', displayName: 'iTunes', shortName: 'iTunes', shortNameKey: 'onlineProviderName.itunes', mark: { letter: 'i', color: '#fa2d48' },
    getAvailability: getItunesTransportAvailability,
    capabilities: { search: true, playback: true, externalPlayback: false, lyrics: false, wordByWordLyrics: false, auth: false,
        userLibrary: false, playlists: false, albums: true, artists: true, recommendations: false,
        mutations: false },
    // The 30-second preview audio only, free, in Folia: the full track plays in the store
    // itself, for a buyer or a subscriber.
    playbackStatus: 'free-preview',
    normalizeSong: normalizeItunesSong, normalizeCollection: normalizeItunesCollection,
    songMetadata: { getSongMetadata: createProviderSongMetadata },
    describeFailure: describeItunesFailure,
    // The store page for the song: the interface opens it in the store itself, where a
    // buyer or a subscriber plays the full track. It is a page link, never an audio address.
    getSongPageUrl: pageUrlOf,
    search: {
        async searchSongs(query, limit, offset) {
            if (!query.trim()) return { items: [], hasMore: false, nextOffset: offset };
            const page = await requestItunes<ProviderPage<unknown>>('search', { query, limit, offset });
            return { ...page, items: page.items.map(normalizeItunesSong) };
        },
        async searchAlbums(query, limit, offset) {
            if (!query.trim()) return { items: [], hasMore: false, nextOffset: offset };
            const page = await requestItunes<ProviderPage<unknown>>('search_albums', { query, limit, offset });
            const items = page.items.flatMap(item => {
                try { return [normalizeItunesCollection(item, 'album')]; } catch (error) {
                    console.warn('[ItunesProvider] Skipped a searched album without an id', error);
                    return [];
                }
            });
            return { ...page, items };
        },
    },
    playback: {
        // Only one quality level: the 30-second preview comes at a single bitrate, so the
        // interface offers no higher tier for iTunes songs.
        audioQualityLevels: ['standard'],
        previewNoticeKey: 'status.itunesPreviewOnly',
        async getSongDetail(id, options) {
            const detail = await requestItunes<Record<string, unknown> | null>(
                'track_detail', { id: String(id), country: options?.country },
            );
            if (!detail) return null;
            return normalizeItunesSong(detail);
        },
        async getAudioSource(song): Promise<ProviderAudioSource | null> {
            // The preview address is a static CDN address with no signed expiry, so the
            // one kept from the search result plays as-is; only a song without one is
            // re-read by id. A track the API answers without a preview has no audio here.
            const kept = previewUrlOf(song);
            if (kept) return { url: kept, fetchedAt: Date.now(), quality: 'standard', preview: true };
            const detail = await requestItunes<Record<string, unknown> | null>(
                'track_detail', { id: mediaIdOf(song) },
            );
            if (!detail) return null;
            const normalized = normalizeItunesSong(detail);
            const previewUrl = normalized.sourceRef.kind === 'online'
                ? normalized.sourceRef.providerData?.previewUrl
                : undefined;
            if (typeof previewUrl !== 'string' || !previewUrl.startsWith('https://')) {
                throw new OnlineProviderError(
                    'not-playable', 'iTunes returned no preview for this track', 'itunes',
                );
            }
            return { url: previewUrl, fetchedAt: Date.now(), quality: 'standard', preview: true };
        },
        getPlaybackStatus(song) {
            // A track the API answers without a preview has no audio here at all.
            if (!previewUrlOf(song)) return 'unavailable';
            return null;
        },
    },
    catalog: {
        async getAlbumDetail(id) {
            const detail = await requestItunes<Record<string, unknown> | null>('album_detail', { id: String(id) });
            if (!detail) return null;
            return normalizeItunesCollection(detail, 'album');
        },
        async getAlbumTracks(id, limit = 20, offset = 0, collection) {
            const page = await requestItunes<ProviderPage<unknown>>(
                'album_tracks', { id: String(id), limit, offset, country: collection?.storefront },
            );
            return { ...page, items: page.items.map(normalizeItunesSong) };
        },
        async getArtistDetail(id) {
            const detail = await requestItunes<Record<string, unknown> | null>('artist_detail', { id: String(id) });
            if (!detail) return null;
            return normalizeItunesCollection(detail, 'artist');
        },
        async getArtistSongs(id, limit, offset) {
            const page = await requestItunes<ProviderPage<unknown>>('artist_top_tracks', { id: String(id), limit, offset });
            return { ...page, items: page.items.map(normalizeItunesSong) };
        },
        async getArtistAlbums(id, limit, offset) {
            const page = await requestItunes<ProviderPage<unknown>>('artist_albums', { id: String(id), limit, offset });
            const items = page.items.flatMap(item => {
                try { return [normalizeItunesCollection(item, 'album')]; } catch (error) {
                    console.warn('[ItunesProvider] Skipped an artist album without an id', error);
                    return [];
                }
            });
            return { ...page, items };
        },
    },
};
