import { describe, expect, it } from 'vitest';
import { kkboxImage, normalizeKkboxCollection, normalizeKkboxSong } from '@/services/onlineMusic/kkbox/kkboxNormalize';
import { album, artist, playlist, track, trackWithArtists } from './fixtures';

// The KKBOX track / collection shapes, as the Phase 0 capability report describes them:
// no audio URL anywhere, the page link in `url`, images as {height, width, url}.
describe('KKBOX normalize', () => {
    it('normalizes a track from its album artist, keeping the page link and no audio address', () => {
        const song = normalizeKkboxSong(track());
        expect(song.id).toBe('4qD8v9Z9Z9Z9Z9Z9');
        expect(song.name).toBe('夜に駆ける');
        expect(song.durationMs).toBe(300000);
        expect(song.artists).toEqual([
            { id: '8aB8v9Z9Z9Z9Z9Z9', name: 'YOASOBI', catalogRef: { providerId: 'kkbox', kind: 'artist', id: '8aB8v9Z9Z9Z9Z9Z9' } },
        ]);
        expect(song.album).toMatchObject({ id: '9aB8v9Z9Z9Z9Z9Z9', name: 'THE BOOK', coverUrl: 'https://i.kkbox.com/image-500.jpg' });
        expect(song.sourceRef).toEqual({
            kind: 'online', providerId: 'kkbox', mediaId: '4qD8v9Z9Z9Z9Z9Z9',
            providerData: { pageUrl: 'https://www.kkbox.com/tw/en/song/4qD8v9Z9Z9Z9Z9Z9', trackNumber: 1 },
        });
        // Nothing in the normalized song claims an audio address.
        expect(JSON.stringify(song)).not.toMatch(/mp3|audio|play\.kkbox|preview/i);
    });

    it('prefers the artists array when the track carries one', () => {
        const song = normalizeKkboxSong(trackWithArtists());
        expect(song.artists.map(artist => artist.name)).toEqual(['YOASOBI', 'Ayase']);
    });

    it('throws where the track has no id, and passes an already normalized song through', () => {
        expect(() => normalizeKkboxSong({ name: 'Nameless' })).toThrow('KKBOX track ID is missing');
        const song = normalizeKkboxSong(track());
        expect(normalizeKkboxSong(song)).toBe(song);
    });

    it('picks the image closest to the display width, and the largest when none is big enough', () => {
        expect(kkboxImage(track().album.images)).toBe('https://i.kkbox.com/image-500.jpg');
        expect(kkboxImage([
            { url: 'https://i.kkbox.com/small-160.jpg', height: 160, width: 160 },
            { url: 'https://i.kkbox.com/small-100.jpg', height: 100, width: 100 },
        ])).toBe('https://i.kkbox.com/small-160.jpg');
        expect(kkboxImage([
            { url: 'http://i.kkbox.com/plain.jpg', height: 500, width: 500 },
            { url: 'https://i.kkbox.com/secure.jpg', height: 500, width: 500 },
        ])).toBe('https://i.kkbox.com/secure.jpg');
        expect(kkboxImage([])).toBe('');
        expect(kkboxImage(undefined)).toBe('');
    });

    it('normalizes a playlist by its title, an album and an artist by their name', () => {
        expect(normalizeKkboxCollection(playlist())).toMatchObject({
            providerId: 'kkbox', id: '5qD8v9Z9Z9Z9Z9Z9', type: 'playlist',
            name: '華語速爆新歌', coverUrl: 'https://i.kkbox.com/playlist-300.jpg',
            description: '本週最熱門的華語新歌',
        });
        expect(normalizeKkboxCollection(album(), 'album')).toMatchObject({
            providerId: 'kkbox', id: '9aB8v9Z9Z9Z9Z9Z9', type: 'album', name: 'THE BOOK',
        });
        expect(normalizeKkboxCollection(artist(), 'artist')).toMatchObject({
            providerId: 'kkbox', id: '8aB8v9Z9Z9Z9Z9Z9', type: 'artist', name: 'YOASOBI',
        });
        expect(() => normalizeKkboxCollection({ title: 'No id' })).toThrow('KKBOX collection ID is missing');
    });
});
