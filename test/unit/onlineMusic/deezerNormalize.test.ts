import { describe, expect, it } from 'vitest';
import { deezerImage, normalizeDeezerCollection, normalizeDeezerSong } from '@/services/onlineMusic/deezer/deezerNormalize';
import { album, artist, playlist, track } from './deezerFixtures';

// The Deezer track / collection shapes, as live responses show them (2026-12-01):
// duration in seconds, the page link in `link`, the 30-second preview MP3 in `preview`,
// covers as cover_small/medium/big/xl. No full-track audio URL anywhere.
describe('Deezer normalize', () => {
    it('normalizes a track, converting seconds to milliseconds and keeping preview + page link', () => {
        const song = normalizeDeezerSong(track());
        expect(song.id).toBe('3135556');
        expect(song.name).toBe('Harder, Better, Faster, Stronger');
        expect(song.durationMs).toBe(226000);
        expect(song.artists).toEqual([
            { id: '27', name: 'Daft Punk', catalogRef: { providerId: 'deezer', kind: 'artist', id: '27' } },
        ]);
        expect(song.album).toMatchObject({ id: '302127', name: 'Discovery', coverUrl: 'https://cdn-images.dzcdn.net/images/cover/500x500-000000-80-0-0.jpg' });
        expect(song.sourceRef).toEqual({
            kind: 'online', providerId: 'deezer', mediaId: '3135556',
            providerData: {
                pageUrl: 'https://www.deezer.com/track/3135556',
                previewUrl: 'https://cdnt-preview.dzcdn.net/api/1/1/6/a/2/0/6a2c0a5670afe821e08fc5154909534a.mp3',
                readable: true,
            },
        });
        // Nothing in the normalized song claims a full-track audio address.
        expect(JSON.stringify(song)).not.toMatch(/fulltrack|full-track|audioUrl/i);
    });

    it('keeps an explicit track marked and a not-readable track flagged', () => {
        const explicit = normalizeDeezerSong({ ...track(), explicit_lyrics: true });
        expect(explicit.sourceRef.kind).toBe('online');
        if (explicit.sourceRef.kind === 'online') expect(explicit.sourceRef.providerData?.explicit).toBe(true);
        const unreadable = normalizeDeezerSong({ ...track(), readable: false });
        if (unreadable.sourceRef.kind === 'online') expect(unreadable.sourceRef.providerData?.readable).toBe(false);
    });

    it('throws where the track has no id, and passes an already normalized song through', () => {
        expect(() => normalizeDeezerSong({ title: 'Nameless' })).toThrow('Deezer track ID is missing');
        const song = normalizeDeezerSong(track());
        expect(normalizeDeezerSong(song)).toBe(song);
    });

    it('picks the cover closest to the display width, and the largest when none is big enough', () => {
        expect(deezerImage(track().album, 'cover')).toBe('https://cdn-images.dzcdn.net/images/cover/500x500-000000-80-0-0.jpg');
        expect(deezerImage(track().album, 'cover', 2000)).toBe('https://cdn-images.dzcdn.net/images/cover/1000x1000-000000-80-0-0.jpg');
        expect(deezerImage(track().artist, 'picture', 100)).toBe('https://cdn-images.dzcdn.net/images/artist/250x250-000000-80-0-0.jpg');
        expect(deezerImage({}, 'cover')).toBe('');
        // The bare `cover` API address (api.deezer.com/.../image) is not a CDN picture.
        expect(deezerImage({ cover: 'https://api.deezer.com/album/302127/image' }, 'cover')).toBe('');
    });

    it('normalizes an album, an artist and a playlist by their own name fields', () => {
        expect(normalizeDeezerCollection(album(), 'album')).toMatchObject({
            providerId: 'deezer', id: '302127', type: 'album', name: 'Discovery', trackCount: 14,
        });
        expect(normalizeDeezerCollection(artist(), 'artist')).toMatchObject({
            providerId: 'deezer', id: '75798', type: 'artist', name: 'Adele',
            coverUrl: 'https://cdn-images.dzcdn.net/images/artist/500x500-000000-80-0-0.jpg',
        });
        expect(normalizeDeezerCollection(playlist())).toMatchObject({
            providerId: 'deezer', id: '14355453841', type: 'playlist', name: 'Chill', trackCount: 715,
        });
        expect(() => normalizeDeezerCollection({ title: 'No id' })).toThrow('Deezer collection ID is missing');
    });
});
