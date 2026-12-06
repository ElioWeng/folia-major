// src/services/onlineMusic/kkbox/kkboxProvider.ts
// KKBOX provider: the narrow Phase 1 shape — a metadata provider only. It searches the
// KKBOX catalog (Open API v1.1, through the same-origin backend middle layer) and hands
// each song its KKBOX web page, where the visitor plays it on KKBOX itself (scheme D).
// Three things this provider deliberately does not have: a `playback` member (the Open
// API returns no audio URL at all, and full tracks need a Premium membership on KKBOX's
// own player), an `externalPlayback` member (there is no official player to steer), and
// a `lyrics` member (the Open API has no lyrics endpoint; lyrics for its songs come from
// Folia's automatic matching against other sources, as for any provider without lyrics,
// and are labelled with the source that actually provided them — never "KKBOX lyrics").
// There is also no `auth` member: the app-level token lives in the server-side middle
// layer, and no user signs in. What it does opt into is cross-source audio first: a tap
// on a searched song tries a full-track copy on another provider before reporting no
// audio, so a song that exists elsewhere plays inside Folia instead of showing a
// misleading failure for a track the catalogue simply has no audio for.

import type { SongResult } from '../../../types';
import type { OnlineMusicProvider, ProviderPage } from '../../../types/onlineMusic';
import { createProviderSongMetadata } from '../../../utils/songMetadata';
import { getKkboxTransportAvailability, requestKkbox } from './kkboxTransport';
import { describeKkboxFailure } from './kkboxFailure';
import { normalizeKkboxCollection, normalizeKkboxSong } from './kkboxNormalize';

const kkboxPageUrl = (song: SongResult): string | null => {
    const sourceRef = song.sourceRef?.kind === 'online' && song.sourceRef.providerId === 'kkbox'
        ? song.sourceRef
        : undefined;
    const rawPageUrl = sourceRef?.providerData?.pageUrl;
    const pageUrl = (typeof rawPageUrl === 'string' ? rawPageUrl : '').trim();
    return pageUrl.startsWith('https://') ? pageUrl : null;
};

export const kkboxProvider: OnlineMusicProvider = {
    id: 'kkbox', displayName: 'KKBOX', shortName: 'KKBOX', shortNameKey: 'onlineProviderName.kkbox', mark: { letter: 'K', color: '#0284c7' },
    getAvailability: getKkboxTransportAvailability,
    capabilities: { search: true, playback: false, externalPlayback: false, lyrics: false, wordByWordLyrics: false, auth: false,
        userLibrary: false, playlists: false, albums: false, artists: false, recommendations: false,
        mutations: false, crossSourceAudioFirst: true },
    // No audio in Folia at all: the Open API returns no audio URL, and full tracks need a
    // Premium membership on KKBOX's own player. A later phase that matches a KKBOX song to
    // audio on another source stamps that source's status on the song instead.
    playbackStatus: 'unavailable',
    normalizeSong: normalizeKkboxSong, normalizeCollection: normalizeKkboxCollection,
    songMetadata: { getSongMetadata: createProviderSongMetadata },
    describeFailure: describeKkboxFailure,
    // The KKBOX web page for the song: the interface opens it in KKBOX itself (scheme D).
    // It is a page link, never an audio address; nothing here promises playback inside Folia.
    getSongPageUrl: kkboxPageUrl,
    search: {
        async searchSongs(query, limit, offset) {
            if (!query.trim()) return { items: [], hasMore: false, nextOffset: offset };
            const page = await requestKkbox<ProviderPage<unknown>>('search', { query, limit, offset });
            return { ...page, items: page.items.map(normalizeKkboxSong) };
        },
        async searchAlbums(query, limit, offset) {
            if (!query.trim()) return { items: [], hasMore: false, nextOffset: offset };
            const page = await requestKkbox<ProviderPage<unknown>>('search_albums', { query, limit, offset });
            const items = page.items.flatMap(item => {
                try { return [normalizeKkboxCollection(item, 'album')]; } catch (error) {
                    console.warn('[KkboxProvider] Skipped a searched album without an id', error);
                    return [];
                }
            });
            return { ...page, items };
        },
        async searchPlaylists(query, limit, offset) {
            if (!query.trim()) return { items: [], hasMore: false, nextOffset: offset };
            const page = await requestKkbox<ProviderPage<unknown>>('search_playlists', { query, limit, offset });
            const items = page.items.flatMap(item => {
                try { return [normalizeKkboxCollection(item, 'playlist')]; } catch (error) {
                    console.warn('[KkboxProvider] Skipped a searched playlist without an id', error);
                    return [];
                }
            });
            return { ...page, items };
        },
    },
};
