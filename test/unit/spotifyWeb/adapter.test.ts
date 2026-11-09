import { describe, expect, it } from 'vitest';
import { spotifyWebCatalogSongId, normalizeSpotifyWebCollection, normalizeSpotifyWebSong, normalizeSpotifyWebUser, spotifyWebImage } from '@/services/onlineMusic/spotifyWeb/spotifyWebNormalize';
import { spotifyWebProvider } from '@/services/onlineMusic/spotifyWeb/spotifyWebProvider';
import { account, playlist, track } from './fixtures';

// Source identity, timing and the browser-direct transport, exercised with fake data only.
describe('Spotify Web Omni adapter', () => {
    it('preserves string IDs and milliseconds, and picks the smallest cover at least 300px wide', () => {
        const song = normalizeSpotifyWebSong(track());
        expect(song).toMatchObject({ id: '4uLU6hMCjMI75M1A2tKUQC', durationMs: 200000, sourceRef: { providerId: 'spotifyWeb', mediaId: '4uLU6hMCjMI75M1A2tKUQC' } });
        expect(song.artists).toEqual([{ id: '42', name: 'Artist', catalogRef: { providerId: 'spotifyWeb', kind: 'artist', id: '42' } }]);
        expect(song.album).toMatchObject({ id: '6JWc4iAiJ9l7Z5q2X3Y4Z5', name: 'Album', coverUrl: 'https://i.scdn.co/image/300.jpg' });
        expect(song.sourceRef.kind === 'online' ? song.sourceRef.providerData : undefined).toEqual({ previewUrl: 'https://p.scdn.co/mp3-preview/abc' });
        expect(normalizeSpotifyWebSong(song)).toBe(song);
    });
    it('falls back to the smallest cover when none is 300px wide, and to empty without images', () => {
        expect(spotifyWebImage([{ url: 'https://i.scdn.co/image/64.jpg', height: 64, width: 64 }])).toBe('https://i.scdn.co/image/64.jpg');
        expect(spotifyWebImage([])).toBe('');
        expect(spotifyWebImage(undefined)).toBe('');
        const noPreview = normalizeSpotifyWebSong({ ...track(), preview_url: null });
        expect(noPreview.sourceRef.kind === 'online' ? noPreview.sourceRef.providerData : undefined).toBeUndefined();
    });
    it('keeps playlist metadata and the `/v1/me` account shape', () => {
        expect(normalizeSpotifyWebCollection(playlist()))
            .toMatchObject({ id: '37i9dQZF1DX4WYpdgoIcn6', name: 'Playlist', description: 'A list', providerId: 'spotifyWeb' });
        expect(normalizeSpotifyWebUser(account())).toMatchObject({ id: 'spotify-user-id', nickname: 'Listener', avatarUrl: 'https://example.com/avatar.jpg' });
        expect(() => normalizeSpotifyWebUser({ nickname: 'Nobody' }))
            .toThrowError(expect.objectContaining({ code: 'invalid-response', providerId: 'spotifyWeb' }));
    });
    it('refuses search, steering and sign-in without a Client ID, and answers the signed-out states instead of throwing', async () => {
        await expect(spotifyWebProvider.search!.searchSongs!('周杰伦', 30, 0))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'spotifyWeb' });
        await expect(spotifyWebProvider.search!.searchPlaylists!('周杰伦', 30, 0))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'spotifyWeb' });
        const song = normalizeSpotifyWebSong(track());
        const external = spotifyWebProvider.externalPlayback!;
        expect(external.canPlay!(song)).toBe(false);
        await expect(external.play!(song, 0)).rejects.toMatchObject({ code: 'unavailable', providerId: 'spotifyWeb' });
        await expect(external.pause!()).rejects.toMatchObject({ code: 'unavailable', providerId: 'spotifyWeb' });
        await expect(external.resume!()).rejects.toMatchObject({ code: 'unavailable', providerId: 'spotifyWeb' });
        await expect(external.seek!(10)).rejects.toMatchObject({ code: 'unavailable', providerId: 'spotifyWeb' });
        // No player exists yet: the status is "not playing", not a failure.
        await expect(external.getStatus!(song)).resolves.toMatchObject({
            mediaId: '4uLU6hMCjMI75M1A2tKUQC', isPlaying: false, positionMs: 0, durationMs: 200000, ended: false,
        });
        await expect(spotifyWebProvider.auth!.startLogin!()).rejects.toMatchObject({ code: 'unavailable', providerId: 'spotifyWeb' });
        await expect(spotifyWebProvider.auth!.openLoginPage!('key')).rejects.toMatchObject({ code: 'unavailable', providerId: 'spotifyWeb' });
        // No session and no PKCE record: the login attempt is over, not pending.
        await expect(spotifyWebProvider.auth!.checkLogin!('key')).resolves.toEqual({ state: 'expired' });
        await expect(spotifyWebProvider.auth!.getLoginStatus!()).resolves.toBeNull();
        await expect(spotifyWebProvider.auth!.logout!()).resolves.toBeUndefined();
    });
    it('takes the playback source reference of its own songs only', () => {
        const song = normalizeSpotifyWebSong(track());
        expect(spotifyWebCatalogSongId(song)).toBe('4uLU6hMCjMI75M1A2tKUQC');
        expect(() => spotifyWebCatalogSongId({ ...song, sourceRef: { kind: 'online', providerId: 'spotify', mediaId: '1' } }))
            .toThrowError(expect.objectContaining({ code: 'unsupported', providerId: 'spotifyWeb' }));
    });
    it('matches a status to its own song by catalog id only', () => {
        const song = normalizeSpotifyWebSong(track());
        const status = { mediaId: '4uLU6hMCjMI75M1A2tKUQC', isPlaying: true, positionMs: 0, durationMs: 200000, ended: false };
        expect(spotifyWebProvider.externalPlayback!.isStatusForSong!(song, status)).toBe(true);
        expect(spotifyWebProvider.externalPlayback!.isStatusForSong!(song, { ...status, mediaId: '999' })).toBe(false);
        expect(spotifyWebProvider.externalPlayback!.isStatusForSong!({ ...song, sourceRef: { kind: 'online', providerId: 'spotify', mediaId: '1' } }, status)).toBe(false);
    });
});
