// src/services/onlineMusic/audius/audiusProvider.ts
// Audius provider: search + metadata + full-track playback, over the public API
// (no key, no sign-in), called directly from the browser — the API answers with
// `Access-Control-Allow-Origin: *`, so no backend middle layer is needed. Three things this
// provider deliberately does not have: an `auth` member (the public API has no user
// sign-in, and no token ever enters the browser), a `lyrics` member (Audius has no
// official lyrics endpoint, and no third-party lyrics source is wired in — lyrics for
// its songs come from Folia's automatic matching against other sources, as for any
// provider without lyrics, and are labelled with the source that actually provided
// them), and an `externalPlayback` member (there is no official player to steer;
// the full track plays in Folia itself from the signed content-node address).
// Playback is the whole track, not a preview: the `stream.url` address the track
// detail carries is the full recording, hosted by the network under artist-granted
// terms. The catalogue is independent artists, remixes and covers, not the major-label
// catalogue; albums are playlists flagged `is_album`, and artists are the users who
// uploaded the tracks.

import type { SongResult } from '../../../types';
import type { OnlineMusicProvider, ProviderAudioSource, ProviderPage } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';
import { createProviderSongMetadata } from '../../../utils/songMetadata';
import { getAudiusTransportAvailability, requestAudius } from './audiusTransport';
import { describeAudiusFailure } from './audiusFailure';
import { AUDIUS_STREAM_PROBE_ATTEMPTS, verifyAudiusStreamUrl } from './audiusStreamProbe';
import { normalizeAudiusCollection, normalizeAudiusSong, record } from './audiusNormalize';

/** How many extra raw pages `searchSongs` reads past a page the playability filter emptied. */
export const AUDIUS_SEARCH_EMPTY_PAGE_REFETCHES = 2;

const pageUrlOf = (song: SongResult): string | null => {
    const sourceRef = song.sourceRef?.kind === 'online' && song.sourceRef.providerId === 'audius'
        ? song.sourceRef
        : undefined;
    const rawPageUrl = sourceRef?.providerData?.pageUrl;
    const pageUrl = (typeof rawPageUrl === 'string' ? rawPageUrl : '').trim();
    return pageUrl.startsWith('https://') ? pageUrl : null;
};

const mediaIdOf = (song: SongResult): string => {
    const sourceRef = song.sourceRef?.kind === 'online' && song.sourceRef.providerId === 'audius'
        ? song.sourceRef
        : undefined;
    return String(sourceRef?.mediaId ?? song.id);
};

const flagOf = (song: SongResult, key: string): boolean | undefined => {
    const providerData = song.sourceRef?.kind === 'online' && song.sourceRef.providerId === 'audius'
        ? song.sourceRef.providerData
        : undefined;
    const value = providerData?.[key];
    return typeof value === 'boolean' ? value : undefined;
};

export const audiusProvider: OnlineMusicProvider = {
    id: 'audius', displayName: 'Audius', shortName: 'Audius', shortNameKey: 'onlineProviderName.audius', mark: { letter: 'A', color: '#cc0fe0' },
    getAvailability: getAudiusTransportAvailability,
    capabilities: { search: true, playback: true, externalPlayback: false, lyrics: false, wordByWordLyrics: false, auth: false,
        userLibrary: false, playlists: false, albums: true, artists: true, recommendations: false,
        mutations: false },
    // Full tracks, free, in Folia: the stream address the track detail carries is the whole
    // recording. A track the network flags gone or not streamable has no audio here at all;
    // a gated one needs a purchase.
    playbackStatus: 'free-full',
    normalizeSong: normalizeAudiusSong, normalizeCollection: normalizeAudiusCollection,
    songMetadata: { getSongMetadata: createProviderSongMetadata },
    describeFailure: describeAudiusFailure,
    // The audius.co page for the song: the interface opens it on Audius itself.
    // It is a page link, never an audio address.
    getSongPageUrl: pageUrlOf,
    search: {
        async searchSongs(query, limit, offset) {
            if (!query.trim()) return { items: [], hasMore: false, nextOffset: offset };
            // A track the network flags not streamable, stream-gated or deleted has no
            // playable address: it never reaches the list, so tapping it cannot end in
            // "Audius returned no audio". Only an explicit flag filters: a track the
            // search answers without the flags stays, as before.
            const playable = (items: unknown[]) => items.flatMap(item => {
                const track = record(item);
                if (track.is_streamable === false || track.is_stream_gated === true || track.is_delete === true) return [];
                return [normalizeAudiusSong(item)];
            });
            // A page the filter empties, with more pages behind it, must not strand the
            // search on an empty page: keep reading (at most two extra pages) until a
            // playable track shows up, so the list still reaches one. The returned
            // hasMore/nextOffset are the last page read, so paging on resumes there.
            let page = await requestAudius<ProviderPage<unknown>>('search', { query, limit, offset });
            let items = playable(page.items);
            let extraPages = 0;
            while (items.length === 0 && page.hasMore && extraPages < AUDIUS_SEARCH_EMPTY_PAGE_REFETCHES) {
                page = await requestAudius<ProviderPage<unknown>>('search', { query, limit, offset: page.nextOffset });
                items = playable(page.items);
                extraPages += 1;
            }
            return { ...page, items };
        },
        async searchAlbums(query, limit, offset) {
            if (!query.trim()) return { items: [], hasMore: false, nextOffset: offset };
            // The playlist search answers playlists and albums together; only the
            // `is_album` ones are albums. Paging stays on the raw playlist page
            // (nextOffset counts raw playlists), so a page can hold fewer albums.
            const page = await requestAudius<ProviderPage<unknown>>('search_playlists', { query, limit, offset });
            const items = page.items.flatMap(item => {
                if (record(item).is_album !== true) return [];
                try { return [normalizeAudiusCollection(item, 'album')]; } catch (error) {
                    console.warn('[AudiusProvider] Skipped a searched album without an id', error);
                    return [];
                }
            });
            return { ...page, items };
        },
        async searchPlaylists(query, limit, offset) {
            if (!query.trim()) return { items: [], hasMore: false, nextOffset: offset };
            const page = await requestAudius<ProviderPage<unknown>>('search_playlists', { query, limit, offset });
            const items = page.items.flatMap(item => {
                try { return [normalizeAudiusCollection(item, 'playlist')]; } catch (error) {
                    console.warn('[AudiusProvider] Skipped a searched playlist without an id', error);
                    return [];
                }
            });
            return { ...page, items };
        },
    },
    playback: {
        // Only one quality level: the network serves one stream per track, so the
        // interface offers no higher tier for Audius songs. No preview notice: this
        // is the full track, not a preview.
        audioQualityLevels: ['standard'],
        async getSongDetail(id) {
            const detail = await requestAudius<Record<string, unknown> | null>('track_detail', { id: String(id) });
            if (!detail) return null;
            return normalizeAudiusSong(detail);
        },
        async getAudioSource(song): Promise<ProviderAudioSource | null> {
            // Always re-read the track: the stream URL carries a signed expiry, so an
            // address kept from a search result may already be dead. A track the API
            // answers without a stream address has no audio here at all.
            //
            // The address is then probed before it is handed to the player: the content
            // node behind it may be dead, and the player would sit at 00:00 in silence
            // without ever firing `error`. A probe that fails re-asks the detail for a
            // fresh address (a new node allocation); only after every attempt fails is
            // the track reported not playable.
            for (let attempt = 0; attempt < AUDIUS_STREAM_PROBE_ATTEMPTS; attempt += 1) {
                const detail = await requestAudius<Record<string, unknown> | null>(
                    'track_detail', { id: mediaIdOf(song) },
                );
                if (!detail) return null;
                const normalized = normalizeAudiusSong(detail);
                const providerData = normalized.sourceRef.kind === 'online'
                    ? normalized.sourceRef.providerData
                    : undefined;
                const streamUrl = providerData?.streamUrl;
                if (typeof streamUrl !== 'string' || !streamUrl.startsWith('https://')) {
                    const cause: Record<string, boolean> = {};
                    if (providerData?.isStreamable === false) cause.streamable = false;
                    if (providerData?.isStreamGated === true) cause.gated = true;
                    if (providerData?.isDelete === true) cause.deleted = true;
                    throw new OnlineProviderError(
                        'not-playable', 'Audius returned no stream address for this track', 'audius',
                        Object.keys(cause).length > 0 ? cause : undefined,
                    );
                }
                if (await verifyAudiusStreamUrl(streamUrl)) {
                    return { url: streamUrl, fetchedAt: Date.now(), quality: 'standard', preview: false };
                }
                console.warn('[AudiusProvider] Stream address did not answer a range probe; asking for a fresh address', { attempt: attempt + 1 });
            }
            throw new OnlineProviderError(
                'not-playable', 'Audius stream address did not answer', 'audius',
                { streamUnreachable: true },
            );
        },
        getAvailability(song) {
            // `is_delete` is the network saying the track is gone: the state is
            // unavailable (taken down). A track that is not streamable, or is gated
            // behind a purchase, stays unknown with a restricted reason — never
            // "taken down".
            if (flagOf(song, 'isDelete') === true) return { state: 'unavailable' };
            if (flagOf(song, 'isStreamable') === false || flagOf(song, 'isStreamGated') === true) {
                return { state: 'unknown', reason: 'restricted' };
            }
            return { state: 'unknown' };
        },
        getPlaybackStatus(song) {
            if (flagOf(song, 'isDelete') === true) return 'unavailable';
            if (flagOf(song, 'isStreamable') === false) return 'unavailable';
            if (flagOf(song, 'isStreamGated') === true) return 'premium-required';
            return null;
        },
    },
    catalog: {
        // An album here is a playlist flagged `is_album`: the detail and the tracks
        // are read through the playlist endpoints, under the same id.
        async getAlbumDetail(id) {
            const detail = await requestAudius<Record<string, unknown> | null>('playlist_detail', { id: String(id) });
            if (!detail) return null;
            return normalizeAudiusCollection(detail, 'album');
        },
        async getAlbumTracks(id, limit = 20, offset = 0) {
            const page = await requestAudius<ProviderPage<unknown>>('playlist_tracks', { id: String(id), limit, offset });
            return { ...page, items: page.items.map(normalizeAudiusSong) };
        },
        async getArtistDetail(id) {
            const detail = await requestAudius<Record<string, unknown> | null>('artist_detail', { id: String(id) });
            if (!detail) return null;
            return normalizeAudiusCollection(detail, 'artist');
        },
        async getArtistSongs(id, limit, offset) {
            const page = await requestAudius<ProviderPage<unknown>>('artist_top_tracks', { id: String(id), limit, offset });
            return { ...page, items: page.items.map(normalizeAudiusSong) };
        },
        async getArtistAlbums(id, limit, offset) {
            // The user-playlists endpoint answers playlists and albums together, so the
            // provider reads raw pages until it has filled `limit` albums (at most five
            // raw pages per call). `offset`/`nextOffset` count raw playlists, not albums,
            // so a caller paging on can resume exactly where this call stopped.
            const collected: ReturnType<typeof normalizeAudiusCollection>[] = [];
            let rawOffset = offset;
            let hasMore = false;
            for (let round = 0; round < 5 && collected.length < limit; round += 1) {
                const pageStart = rawOffset;
                const page = await requestAudius<ProviderPage<unknown>>(
                    'artist_albums', { id: String(id), limit: 20, offset: rawOffset },
                );
                rawOffset = page.nextOffset;
                hasMore = page.hasMore;
                // How far into this raw page the loop got: the next call must resume
                // here, not at the page end — the page can hold albums past the point
                // where `limit` was reached, and resuming at the page end would drop them.
                let consumed = 0;
                for (const item of page.items) {
                    consumed += 1;
                    if (record(item).is_album !== true) continue;
                    try { collected.push(normalizeAudiusCollection(item, 'album')); } catch (error) {
                        console.warn('[AudiusProvider] Skipped an artist album without an id', error);
                    }
                    if (collected.length >= limit) break;
                }
                if (collected.length >= limit) {
                    rawOffset = pageStart + consumed;
                    hasMore = consumed < page.items.length || page.hasMore;
                    break;
                }
                if (!page.hasMore) break;
            }
            return { items: collected.slice(0, limit), hasMore, nextOffset: rawOffset };
        },
        async getPlaylistDetail(id) {
            const detail = await requestAudius<Record<string, unknown> | null>('playlist_detail', { id: String(id) });
            if (!detail) return null;
            return normalizeAudiusCollection(detail, 'playlist');
        },
        async getPlaylistTracks(id, limit, offset) {
            const page = await requestAudius<ProviderPage<unknown>>('playlist_tracks', { id: String(id), limit, offset });
            return { ...page, items: page.items.map(normalizeAudiusSong) };
        },
    },
};
