import { describe, expect, it } from 'vitest';
import { normalizeItunesCollection, normalizeItunesSong } from '@/services/onlineMusic/itunes/itunesNormalize';
import { album, artist, track } from './itunesFixtures';

// The iTunes track / collection shapes, as the Search API returns them.
describe('iTunes normalize', () => {
    it('normalizes a track: numeric id as string, millis as-is, store page + preview kept', () => {
        const song = normalizeItunesSong(track());
        expect(song.id).toBe('1544491998');
        expect(song.name).toBe('Someone Like You');
        expect(song.durationMs).toBe(285240);
        expect(song.artists).toEqual([{
            id: '262836961',
            name: 'Adele',
            catalogRef: { providerId: 'itunes', kind: 'artist', id: '262836961' },
        }]);
        expect(song.album).toMatchObject({
            id: '1544491232',
            name: '21',
            coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/eb/ca/25/ebca2596-cd1e-b295-91a3-771c868d0a79/191404113868.png/600x600bb.jpg',
            catalogRef: { providerId: 'itunes', kind: 'album', id: '1544491232' },
        });
        expect(song.sourceRef).toEqual({
            kind: 'online',
            providerId: 'itunes',
            mediaId: '1544491998',
            providerData: {
                pageUrl: 'https://music.apple.com/us/album/someone-like-you/1544491232?i=1544491998&uo=4',
                previewUrl: 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview211/v4/08/22/2e/08222e25-43f5-20e6-a442-b8127ac83368/mzaf_1689070223363740216.plus.aac.p.m4a',
            },
        });
    });

    it('marks an explicit track, and upgrades only the 100px artwork suffix', () => {
        const explicit = normalizeItunesSong({ ...track(), trackExplicitness: 'explicit' });
        expect(explicit.sourceRef.kind === 'online' ? explicit.sourceRef.providerData?.explicit : undefined).toBe(true);
        const noArtwork = normalizeItunesSong({ ...track(), artworkUrl100: undefined });
        expect(noArtwork.album.coverUrl).toBe('');
        const otherArtwork = normalizeItunesSong({ ...track(), artworkUrl100: 'https://example.com/cover.png' });
        expect(otherArtwork.album.coverUrl).toBe('https://example.com/cover.png');
    });

    it('normalizes an album and an artist as collections', () => {
        expect(normalizeItunesCollection(album(), 'album')).toMatchObject({
            providerId: 'itunes', id: '1544491232', type: 'album', name: '21', trackCount: 12,
            coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/eb/ca/25/ebca2596-cd1e-b295-91a3-771c868d0a79/191404113868.png/600x600bb.jpg',
        });
        expect(normalizeItunesCollection(artist(), 'artist')).toMatchObject({
            providerId: 'itunes', id: '262836961', type: 'artist', name: 'Adele',
        });
    });

    it('throws where the id is missing, and passes an already-normalized song through', () => {
        expect(() => normalizeItunesSong({ ...track(), trackId: undefined })).toThrow('iTunes track ID is missing');
        expect(() => normalizeItunesCollection({}, 'album')).toThrow('iTunes collection ID is missing');
        expect(normalizeItunesSong(normalizeItunesSong(track()))).toEqual(normalizeItunesSong(track()));
    });
});
