import { describe, expect, it } from 'vitest';
import { audiusImage, normalizeAudiusCollection, normalizeAudiusSong } from '@/services/onlineMusic/audius/audiusNormalize';
import { albumPlaylist, listResponse, playlist, track, user } from './audiusFixtures';

// The Audius track / collection shapes, as the public API returns them.
describe('Audius normalize', () => {
    it('normalizes a track: base-encoded id, seconds to ms, uploader as artist, full stream address', () => {
        const song = normalizeAudiusSong(track());
        expect(song.id).toBe('2GpX6');
        expect(song.name).toBe('Hello- Adele (Viváswan Cover)');
        expect(song.durationMs).toBe(228000);
        expect(song.artists).toEqual([{
            id: 'E7NM7',
            name: 'Vivaswan',
            catalogRef: { providerId: 'audius', kind: 'artist', id: 'E7NM7' },
        }]);
        expect(song.album).toMatchObject({
            id: '',
            name: '',
            coverUrl: 'https://val006.open-audio-validator.com/content/QmZhYteFbJbxfiNerBAZMNLptw5FFNqyF3j7tP4ajdhu3R/480x480.jpg',
        });
        expect(song.album.catalogRef).toBeUndefined();
        expect(song.sourceRef).toEqual({
            kind: 'online',
            providerId: 'audius',
            mediaId: '2GpX6',
            providerData: {
                pageUrl: 'https://audius.co/vivaxswan/hello-adele-viváswan-cover',
                streamUrl: 'https://val010.open-audio-validator.com/tracks/cidstream/QmP6V6bn27genUKJ7DYFkjpqYa2ZJBJv9hP48dJdAje1XY?signature=shortened',
                isStreamable: true,
                isStreamGated: false,
                isDelete: false,
            },
        });
    });

    it('picks the 480px artwork for a 300px target, and the largest when nothing is big enough', () => {
        expect(audiusImage(track().artwork)).toContain('/480x480.jpg');
        expect(audiusImage(track().artwork, 2000)).toContain('/1000x1000.jpg');
        expect(audiusImage({})).toBe('');
        expect(audiusImage({ '480x480': 'http://example.com/x.jpg' })).toBe('');
    });

    it('normalizes a playlist, an album-flagged playlist and a user as collections', () => {
        expect(normalizeAudiusCollection(playlist(), 'playlist')).toMatchObject({
            providerId: 'audius', id: '63514', type: 'playlist', name: 'MONKEYS CHILL',
            coverUrl: 'https://v.audius.rickyrombo.com/content/QmY3KHSqRCWj1cKi678Gc5TsGcyventVWTpng5VbZXNcVA/480x480.jpg',
            description: '🍌',
        });
        expect(normalizeAudiusCollection(albumPlaylist(), 'album')).toMatchObject({
            providerId: 'audius', id: '63515', type: 'album', name: 'Chill Album',
        });
        expect(normalizeAudiusCollection(user(), 'artist')).toMatchObject({
            providerId: 'audius', id: 'E7NM7', type: 'artist', name: 'Vivaswan',
            coverUrl: 'https://audius-content-3.figment.io/content/QmW9f6D814fVBNsmEUcuv3KB2j8dywGYw2uPSpCwiYDq3n/480x480.jpg',
        });
    });

    it('unwraps a one-element playlist-detail list, and throws where the id is missing', () => {
        expect(normalizeAudiusCollection([playlist()], 'playlist').id).toBe('63514');
        expect(() => normalizeAudiusSong({ ...track(), id: undefined })).toThrow('Audius track ID is missing');
        expect(() => normalizeAudiusCollection({}, 'playlist')).toThrow('Audius collection ID is missing');
        expect(normalizeAudiusSong(normalizeAudiusSong(track()))).toEqual(normalizeAudiusSong(track()));
    });

    it('keeps a list answer as-is', () => {
        expect(listResponse([track()]).data).toHaveLength(1);
    });
});
