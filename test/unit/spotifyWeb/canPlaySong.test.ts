// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { omni } from '@/services/onlineMusic/omni';
import { normalizeSpotifyWebSong } from '@/services/onlineMusic/spotifyWeb/spotifyWebNormalize';
import { track } from './fixtures';

// test/unit/spotifyWeb/canPlaySong.test.ts
// `omni.canPlaySong` for Spotify Web: the provider's `playback` member is detail-only
// (`getSongDetail`, `getAudioSource` always null), so whether a song can sound depends on
// the external player and the account tier, not on that member existing. Mock fetch is
// not needed: the session is seeded in localStorage, as in linkPaste.test.ts.
describe('omni.canPlaySong for Spotify Web', () => {
    const seedSession = (product: 'free' | 'premium') => {
        localStorage.setItem('online_provider:spotifyWeb:session', JSON.stringify({
            accessToken: 'fake-access-token',
            refreshToken: 'fake-refresh-token',
            expiresAtMs: Date.now() + 3_600_000,
            product,
        }));
    };

    beforeEach(() => {
        vi.stubEnv('VITE_SPOTIFY_CLIENT_ID', 'fake-client-id');
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        localStorage.clear();
        sessionStorage.clear();
    });

    it('reports a free account song as unplayable, so the queue skips it instead of starting the SDK player', () => {
        seedSession('free');
        expect(omni.canPlaySong(normalizeSpotifyWebSong(track()))).toBe(false);
    });

    it('reports a premium account song as playable through the external player', () => {
        seedSession('premium');
        expect(omni.canPlaySong(normalizeSpotifyWebSong(track()))).toBe(true);
    });

    it('reports a song as unplayable with no session', () => {
        expect(omni.canPlaySong(normalizeSpotifyWebSong(track()))).toBe(false);
    });
});
