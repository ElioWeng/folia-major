import { describe, expect, it } from 'vitest';
import { spotifyWebProvider } from '@/services/onlineMusic/spotifyWeb/spotifyWebProvider';
import { normalizeSpotifyWebSong } from '@/services/onlineMusic/spotifyWeb/spotifyWebNormalize';
import { omni } from '@/services/onlineMusic/omni';
import { getPlatformLyricSource } from '@/utils/lyrics/lyricSources';
import { track } from './fixtures';

// Route B: browser-direct PKCE, live in the working tree; without a Client ID the
// provider still reports itself as not configured.
describe('Spotify Web account capabilities', () => {
    it('declares search, external playback and auth only; no audio address, no lyrics from Spotify', () => {
        expect(spotifyWebProvider.capabilities).toMatchObject({
            search: true, playback: false, externalPlayback: true, lyrics: false, auth: true,
            wordByWordLyrics: false, userLibrary: false, playlists: false,
            albums: false, artists: false, recommendations: false, mutations: false,
        });
        expect(spotifyWebProvider.playback).toBeUndefined();
        expect(spotifyWebProvider.lyrics).toBeUndefined();
        expect(spotifyWebProvider.externalPlayback).toBeDefined();
    });
    it('reports the provider as not configured', () => {
        expect(spotifyWebProvider.getAvailability?.()).toEqual({ configured: false, reason: 'not-configured' });
        const summary = omni.getProviderSummaries().find(item => item.providerId === 'spotifyWeb');
        expect(summary?.availability).toEqual({ configured: false, reason: 'not-configured' });
    });
    it('offers no account writes through Omni', () => {
        const song = normalizeSpotifyWebSong(track());
        expect(omni.canLikeSong(song)).toBe(false);
        expect(omni.canAddSongToPlaylist(song)).toBe(false);
        expect(omni.canCreatePlaylistForSong(song)).toBe(false);
        expect(omni.canSubscribeCollection({ providerId: 'spotifyWeb', type: 'playlist', id: '99', name: 'List', isOwned: false })).toBe(false);
        expect(omni.canEditCollectionTracks({ providerId: 'spotifyWeb', type: 'playlist', id: '99', name: 'List', isOwned: true })).toBe(false);
    });
    it('keeps the login texts, and declares a five-minute login TTL as a poll backstop', () => {
        expect(spotifyWebProvider.auth?.getLoginTexts?.()).toEqual({ title: 'home.loginTitleSpotifyWeb', note: 'home.loginNoteSpotifyWeb' });
        expect(spotifyWebProvider.auth?.getLoginTtlMs?.()).toBe(300000);
    });
    it('is not a lyric source: its songs take lyrics from automatic matching', () => {
        expect(getPlatformLyricSource('spotifyWeb')).toBeUndefined();
    });
});
