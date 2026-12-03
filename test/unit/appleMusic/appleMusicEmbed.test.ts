import { describe, expect, it } from 'vitest';
import { buildAppleMusicEmbedUrl, parseAppleMusicLink } from '@/services/onlineMusic/appleMusic/appleMusicEmbed';

// test/unit/appleMusic/appleMusicEmbed.test.ts
// The pasted-link parser behind the search page's Apple Music embed panel: share links in,
// official embed addresses out. No network, no MusicKit, no backend involved.

describe('parseAppleMusicLink', () => {
    it('parses an album link, keeping its storefront and slug', () => {
        const result = parseAppleMusicLink('https://music.apple.com/us/album/blinding-lights/1499378108');
        expect(result).toEqual({
            ok: true,
            target: {
                kind: 'album',
                storefront: 'us',
                id: '1499378108',
                trackId: undefined,
                slug: 'blinding-lights',
                slugDecoded: true,
                sourceUrl: 'https://music.apple.com/us/album/blinding-lights/1499378108',
                embedUrl: 'https://embed.music.apple.com/us/album/blinding-lights/1499378108',
            },
        });
    });

    it('parses an album link that picks one track with ?i=', () => {
        const result = parseAppleMusicLink('https://music.apple.com/us/album/blinding-lights/1499378108?i=1499378607');
        expect(result).toEqual({
            ok: true,
            target: {
                kind: 'album',
                storefront: 'us',
                id: '1499378108',
                trackId: '1499378607',
                slug: 'blinding-lights',
                slugDecoded: true,
                sourceUrl: 'https://music.apple.com/us/album/blinding-lights/1499378108?i=1499378607',
                embedUrl: 'https://embed.music.apple.com/us/album/blinding-lights/1499378108?i=1499378607',
            },
        });
    });

    it('parses a song link in another storefront', () => {
        const result = parseAppleMusicLink('https://music.apple.com/jp/song/subtitle/1648108988');
        expect(result).toEqual({
            ok: true,
            target: {
                kind: 'song',
                storefront: 'jp',
                id: '1648108988',
                trackId: undefined,
                slug: 'subtitle',
                slugDecoded: true,
                sourceUrl: 'https://music.apple.com/jp/song/subtitle/1648108988',
                embedUrl: 'https://embed.music.apple.com/jp/song/subtitle/1648108988',
            },
        });
    });

    it('keeps the link’s own storefront and drops extra tracking parameters', () => {
        const result = parseAppleMusicLink('https://music.apple.com/cn/album/%E5%91%A8%E6%9D%B0%E4%BC%A6%E7%9A%84%E5%BA%8A%E8%BE%B9%E6%95%85%E4%BA%8B/123456789?i=123456790&app=music&itsct=music_box_player&itscg=30200&ls=1&at=1000lxyz');
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.target.storefront).toBe('cn');
        expect(result.target.trackId).toBe('123456790');
        expect(result.target.embedUrl).toBe('https://embed.music.apple.com/cn/album/%E5%91%A8%E6%9D%B0%E4%BC%A6%E7%9A%84%E5%BA%8A%E8%BE%B9%E6%95%85%E4%BA%8B/123456789?i=123456790');
    });

    it('decodes a percent-encoded slug for matching, while the embed address stays encoded', () => {
        const result = parseAppleMusicLink('https://music.apple.com/hk/album/%E6%B3%A1%E6%B2%AB/6775778892?i=6775779188');
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.target.storefront).toBe('hk');
        expect(result.target.slug).toBe('泡沫');
        expect(result.target.slugDecoded).toBe(true);
        expect(result.target.embedUrl).toBe('https://embed.music.apple.com/hk/album/%E6%B3%A1%E6%B2%AB/6775778892?i=6775779188');
    });

    it('keeps a malformed slug escape as-is instead of rejecting the link', () => {
        const result = parseAppleMusicLink('https://music.apple.com/hk/album/%E6%B3%A1%E6/6775778892?i=6775779188');
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.target.slug).toBe('%E6%B3%A1%E6');
        expect(result.target.slugDecoded).toBe(false);
        expect(result.target.embedUrl).toBe('https://embed.music.apple.com/hk/album/%E6%B3%A1%E6/6775778892?i=6775779188');
    });

    it('tolerates an http:// link, normalizing it to https://', () => {
        const result = parseAppleMusicLink('http://music.apple.com/us/album/blinding-lights/1499378108');
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.target.sourceUrl).toBe('https://music.apple.com/us/album/blinding-lights/1499378108');
        expect(result.target.embedUrl).toBe('https://embed.music.apple.com/us/album/blinding-lights/1499378108');
    });

    it('tolerates the old iTunes id prefix on the id segment', () => {
        const result = parseAppleMusicLink('https://itunes.apple.com/us/album/blinding-lights/id1499378108?i=1499378607');
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.target.id).toBe('1499378108');
        expect(result.target.trackId).toBe('1499378607');
        expect(result.target.embedUrl).toBe('https://embed.music.apple.com/us/album/blinding-lights/1499378108?i=1499378607');
    });

    it('treats an empty ?i= as missing instead of rejecting the link', () => {
        const result = parseAppleMusicLink('https://music.apple.com/us/album/blinding-lights/1499378108?i=');
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.target.trackId).toBeUndefined();
        expect(result.target.embedUrl).toBe('https://embed.music.apple.com/us/album/blinding-lights/1499378108');
    });

    it('treats a ?i= with leading whitespace as a track id once trimmed', () => {
        const result = parseAppleMusicLink('https://music.apple.com/us/album/blinding-lights/1499378108?i=+123');
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.target.trackId).toBe('123');
    });

    it('tolerates a missing slug, a trailing slash, and surrounding whitespace', () => {
        const result = parseAppleMusicLink('  https://music.apple.com/us/album/1499378108/?i=1499378607  ');
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.target.slug).toBeUndefined();
        expect(result.target.embedUrl).toBe('https://embed.music.apple.com/us/album/1499378108?i=1499378607');
    });

    it('tolerates the music:// scheme, the legacy iTunes host, and a missing scheme', () => {
        const cases: Array<[string, string]> = [
            ['music://music.apple.com/us/album/blinding-lights/1499378108?i=1499378607', 'https://embed.music.apple.com/us/album/blinding-lights/1499378108?i=1499378607'],
            ['https://itunes.apple.com/us/album/blinding-lights/1499378108?i=1499378607', 'https://embed.music.apple.com/us/album/blinding-lights/1499378108?i=1499378607'],
            ['music.apple.com/us/album/blinding-lights/1499378108?i=1499378607', 'https://embed.music.apple.com/us/album/blinding-lights/1499378108?i=1499378607'],
            ['https://MUSIC.APPLE.COM/us/album/blinding-lights/1499378108', 'https://embed.music.apple.com/us/album/blinding-lights/1499378108'],
        ];
        for (const [input, embedUrl] of cases) {
            const result = parseAppleMusicLink(input);
            expect(result.ok).toBe(true);
            if (!result.ok) continue;
            expect(result.target.embedUrl).toBe(embedUrl);
            expect(result.target.sourceUrl.startsWith('https://')).toBe(true);
        }
    });

    it('ignores ?i= on a song link: the song id already names the track', () => {
        const result = parseAppleMusicLink('https://music.apple.com/us/song/subtitle/1648108988?i=1648108988');
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.target.trackId).toBeUndefined();
        expect(result.target.embedUrl).toBe('https://embed.music.apple.com/us/song/subtitle/1648108988');
    });

    it('reports empty input on its own', () => {
        expect(parseAppleMusicLink('')).toEqual({ ok: false, code: 'empty' });
        expect(parseAppleMusicLink('   ')).toEqual({ ok: false, code: 'empty' });
    });

    it('reports links that are not Apple Music at all', () => {
        for (const input of [
            'hello world',
            'https://open.spotify.com/track/2wgYCc1xORV5CI8psWTroo',
            'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            'https://music.apple.evil.com/us/album/x/123',
        ]) {
            expect(parseAppleMusicLink(input)).toEqual({ ok: false, code: 'notAppleMusic' });
        }
    });

    it('reports playlist, artist, music-video, and bare storefront links as not song or album', () => {
        for (const input of [
            'https://music.apple.com/us/playlist/todays-hits/pl.f4d106fed2bd41149aaacabb233eb5eb',
            'https://music.apple.com/us/artist/taylor-swift/159260351',
            'https://music.apple.com/us/music-video/hello/123456789',
            'https://music.apple.com/us/',
            'https://music.apple.com/us',
        ]) {
            expect(parseAppleMusicLink(input)).toEqual({ ok: false, code: 'notSongOrAlbum' });
        }
    });

    it('reports links whose id or storefront cannot be read', () => {
        for (const input of [
            'https://music.apple.com/us/album/blinding-lights/abc',
            'https://music.apple.com/us/album/',
            'https://music.apple.com/usa/album/blinding-lights/1499378108',
            'https://music.apple.com/1/album/blinding-lights/1499378108',
            'https://music.apple.com/us/album/blinding-lights/1499378108?i=abc',
            'https://music.apple.com/us/album/blinding-lights/1499378108/extra',
        ]) {
            expect(parseAppleMusicLink(input)).toEqual({ ok: false, code: 'noId' });
        }
    });
});

describe('buildAppleMusicEmbedUrl', () => {
    it('builds a song embed without a track parameter and an album embed with one', () => {
        expect(buildAppleMusicEmbedUrl({ kind: 'song', storefront: 'tw', id: '1648108988', slug: 'subtitle' }))
            .toBe('https://embed.music.apple.com/tw/song/subtitle/1648108988');
        expect(buildAppleMusicEmbedUrl({ kind: 'album', storefront: 'us', id: '1499378108', trackId: '1499378607', slug: 'blinding-lights' }))
            .toBe('https://embed.music.apple.com/us/album/blinding-lights/1499378108?i=1499378607');
        expect(buildAppleMusicEmbedUrl({ kind: 'album', storefront: 'hk', id: '1499378108' }))
            .toBe('https://embed.music.apple.com/hk/album/1499378108');
        expect(buildAppleMusicEmbedUrl({ kind: 'album', storefront: 'hk', id: '6775778892', trackId: '6775779188', slug: '%E6%B3%A1%E6', slugDecoded: false }))
            .toBe('https://embed.music.apple.com/hk/album/%E6%B3%A1%E6/6775778892?i=6775779188');
    });
});
