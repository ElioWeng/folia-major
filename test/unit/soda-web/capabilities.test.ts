import { describe, expect, it } from 'vitest';
import { sodaWebProvider } from '@/services/onlineMusic/soda-web/sodaWebProvider';
import { normalizeSodaWebSong } from '@/services/onlineMusic/soda-web/sodaWebNormalize';
import { omni } from '@/services/onlineMusic/omni';
import { track } from './fixtures';

// Route A: the framework is registered but nothing is connected yet.
describe('Soda Web account capabilities', () => {
    it('declares only search, playback, lyrics and auth', () => {
        expect(sodaWebProvider.capabilities).toMatchObject({
            search: true, playback: true, lyrics: true, auth: true,
            wordByWordLyrics: false, userLibrary: false, playlists: false,
            albums: false, artists: false, recommendations: false, mutations: false,
        });
    });
    it('reports the provider as not configured', () => {
        expect(sodaWebProvider.getAvailability?.()).toEqual({ configured: false, reason: 'not-configured' });
        const summary = omni.getProviderSummaries().find(item => item.providerId === 'soda-web');
        expect(summary?.availability).toEqual({ configured: false, reason: 'not-configured' });
    });
    it('offers no account writes through Omni', () => {
        const song = normalizeSodaWebSong(track());
        expect(omni.canLikeSong(song)).toBe(false);
        expect(omni.canAddSongToPlaylist(song)).toBe(false);
        expect(omni.canCreatePlaylistForSong(song)).toBe(false);
        expect(omni.canSubscribeCollection({ providerId: 'soda-web', type: 'playlist', id: '99', name: 'List', isOwned: false })).toBe(false);
        expect(omni.canEditCollectionTracks({ providerId: 'soda-web', type: 'playlist', id: '99', name: 'List', isOwned: true })).toBe(false);
    });
    it('keeps the login texts and TTL', () => {
        expect(sodaWebProvider.auth?.getLoginTexts?.()).toEqual({ title: 'home.loginTitleSodaWeb', note: 'home.loginNoteSodaWeb' });
        expect(sodaWebProvider.auth?.getLoginTtlMs?.()).toBe(300000);
    });
});
