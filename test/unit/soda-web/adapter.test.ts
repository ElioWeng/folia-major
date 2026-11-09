import { describe, expect, it } from 'vitest';
import { normalizeSodaWebCollection, normalizeSodaWebSong, normalizeSodaWebUser, sodaWebSongId } from '@/services/onlineMusic/soda-web/sodaWebNormalize';
import { parseSodaWebLyrics } from '@/services/onlineMusic/soda-web/sodaWebLyrics';
import { sodaWebProvider } from '@/services/onlineMusic/soda-web/sodaWebProvider';
import { guowenyePlaylist, guowenyeProfile, guowenyeTrack, track } from './fixtures';

// Source identity, timing and the not-yet-connected transport, exercised with fake data only.
describe('Soda Web Omni adapter', () => {
    it('preserves large string IDs and milliseconds, without inventing album navigation or a takedown', () => {
        const song = normalizeSodaWebSong({ ...track(), commerce_info: { payment_type: 3 } });
        expect(song).toMatchObject({ id: '7676337516358617115', durationMs: 200000, sourceRef: { providerId: 'soda-web', mediaId: '7676337516358617115' } });
        expect(song.album.catalogRef).toBeUndefined();
        expect(sodaWebProvider.playback?.getAvailability?.(song)).toEqual({ state: 'unknown' });
        expect(normalizeSodaWebSong(song)).toBe(song);
    });
    it('keeps playlist ownership and opaque owner ID in collection metadata', () => {
        expect(normalizeSodaWebCollection({ base_info: { id: '11', title: 'Playlist', owner_id: '22' }, isOwned: false }))
            .toMatchObject({ id: '11', name: 'Playlist', isOwned: false, providerData: { ownerId: '22' } });
    });
    it('rejects every search, detail and playback call as not connected, with the provider id', async () => {
        await expect(sodaWebProvider.search!.searchSongs!('周杰伦', 30, 0))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'soda-web' });
        const song = normalizeSodaWebSong(track());
        await expect(sodaWebProvider.playback!.getSongDetail!('1'))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'soda-web' });
        await expect(sodaWebProvider.playback!.getAudioSource!(song, 'standard'))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'soda-web' });
    });
    it('parses the backend lyric shapes instead of throwing once a backend is wired', () => {
        const parsed = parseSodaWebLyrics({ lyric_entity: { type: 'lrc', content: '[00:01.00]line' } });
        expect(parsed.lyrics).not.toBeNull();
        expect(parsed.lyrics?.lines).toHaveLength(1);
        expect(parsed.mainText).toBe('[00:01.00]line');
        expect(parseSodaWebLyrics({ lrc: '[00:02.00]guowenye' }).lyrics?.lines).toHaveLength(1);
        expect(parseSodaWebLyrics({}).lyrics).toBeNull();
    });
    it('normalizes the guowenye backend track, playlist and profile shapes', () => {
        const song = normalizeSodaWebSong(guowenyeTrack());
        expect(song).toMatchObject({ id: '7079108541549643812', name: 'Guowenye Song', durationMs: 180000,
            album: { id: '71', name: 'Guowenye Album', coverUrl: 'https://p3.douyinpic.com/cover.jpg' },
            sourceRef: { providerId: 'soda-web', mediaId: '7079108541549643812' } });
        expect(song.artists).toEqual([{ id: '42', name: 'Artist', catalogRef: { providerId: 'soda-web', kind: 'artist', id: '42' } }]);
        expect(normalizeSodaWebCollection(guowenyePlaylist()))
            .toMatchObject({ id: '7096700219496368135', name: 'Guowenye Playlist', trackCount: 12 });
        expect(normalizeSodaWebUser(guowenyeProfile())).toMatchObject({ id: 'u1', nickname: 'User', vipType: 1 });
    });
    it('does not guess a duration from a bare duration field', () => {
        expect(normalizeSodaWebSong({ ...guowenyeTrack(), raw: {} }).durationMs).toBe(0);
    });
    it('takes the playback source reference of its own songs only', () => {
        const song = normalizeSodaWebSong(track());
        expect(sodaWebSongId(song)).toBe('7676337516358617115');
        expect(() => sodaWebSongId({ ...song, sourceRef: { kind: 'online', providerId: 'qishui', mediaId: '1' } }))
            .toThrowError(expect.objectContaining({ code: 'unsupported', providerId: 'soda-web' }));
    });
});
