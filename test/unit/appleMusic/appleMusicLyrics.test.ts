import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LyricData, UnifiedSong } from '@/types';
import { parseAppleMusicLink } from '@/services/onlineMusic/appleMusic/appleMusicEmbed';

// test/unit/appleMusic/appleMusicLyrics.test.ts
// Resolving a pasted Apple Music link to timestamped NetEase words: the song is
// read from the public metadata lookup, the lyric provider is asked by title and
// artist, and only a reliable, timed match counts. The lookup, the search, and
// the lyric fetch are all mocked; nothing here touches the network.

const omniMock = vi.hoisted(() => ({
    getSongDetail: vi.fn(),
    getCollectionTracks: vi.fn(),
    searchProviderSongs: vi.fn(),
    getLyrics: vi.fn(),
}));

vi.mock('@/services/onlineMusic/omni', () => ({ omni: omniMock }));

const { resolveAppleMusicLyrics } = await import('@/services/onlineMusic/appleMusic/appleMusicLyrics');

const SONG_LINK = 'https://music.apple.com/us/album/shape-of-you/1193701079?i=1193701080';
const ALBUM_LINK = 'https://music.apple.com/us/album/shape-of-you/1193701079';
const SONG_ONLY_LINK = 'https://music.apple.com/us/song/shape-of-you/1193701080';
const NO_SLUG_LINK = 'https://music.apple.com/us/album/1193701079?i=1193701080';

const targetOf = (link: string) => {
    const parsed = parseAppleMusicLink(link);
    if (!parsed.ok) throw new Error(`test link did not parse: ${link}`);
    return parsed.target;
};

const song = (overrides: Partial<UnifiedSong> = {}): UnifiedSong => ({
    id: '1193701080',
    name: 'Shape of You',
    durationMs: 233000,
    artists: [{ id: '183313439', name: 'Ed Sheeran' }],
    album: { id: '1193701079', name: '÷ (Divide)', coverUrl: 'https://example.com/cover/600x600bb.jpg' },
    sourceRef: { kind: 'online', providerId: 'itunes', mediaId: '1193701080' },
    ...overrides,
});

const neteaseSong = (overrides: Partial<UnifiedSong> = {}): UnifiedSong => ({
    id: '123456',
    name: 'Shape of You',
    durationMs: 233000,
    artists: [{ id: '1', name: 'Ed Sheeran' }],
    album: { id: '1', name: '÷ (Divide)', coverUrl: '' },
    sourceRef: { kind: 'online', providerId: 'netease', mediaId: '123456' },
    ...overrides,
});

const qqSong = (overrides: Partial<UnifiedSong> = {}): UnifiedSong => ({
    id: '456',
    name: 'Shape of You',
    durationMs: 233000,
    artists: [{ id: '2', name: 'Ed Sheeran' }],
    album: { id: '2', name: '÷ (Divide)', coverUrl: '' },
    sourceRef: { kind: 'online', providerId: 'qq', mediaId: '456' },
    ...overrides,
});

const albumTracks = (): UnifiedSong[] => [
    song({ id: '1193701326', name: 'Eraser', durationMs: 227000 }),
    song({ id: '1193701328', name: 'Castle on the Hill', durationMs: 261000 }),
    song({ id: '1193701392', name: 'Shape of You', durationMs: 233000 }),
    song({ id: '1193701400', name: 'Perfect', durationMs: 263000 }),
];

const albumTracksPage = (items: UnifiedSong[]) => ({ items, hasMore: false, nextOffset: items.length });

const timedLyrics = (): LyricData => ({
    lines: [
        { words: [], startTime: 0, endTime: 2, fullText: "The club isn't the best place to find a lover" },
        { words: [], startTime: 2, endTime: 5, fullText: 'So the bar is where I go' },
        { words: [], startTime: 5, endTime: 9, fullText: 'Me and my friends at the table doing shots' },
    ],
});

const untimedLyrics = (): LyricData => ({
    lines: [
        { words: [], startTime: 0, endTime: 0, fullText: "The club isn't the best place to find a lover" },
        { words: [], startTime: 0, endTime: 0, fullText: 'So the bar is where I go' },
    ],
});

describe('resolving Apple Music lyrics', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('resolves a song link to the matched song and its timed words', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs.mockResolvedValueOnce({ items: [neteaseSong()], hasMore: false, nextOffset: 1 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));

        expect(omniMock.getSongDetail).toHaveBeenCalledWith('itunes', '1193701080', { country: 'us' });
        expect(omniMock.searchProviderSongs).toHaveBeenCalledWith('netease', expect.stringContaining('Shape of You'), { limit: 5, offset: 0 });
        expect(resolved.status).toBe('ready');
        if (resolved.status !== 'ready') return;
        expect(resolved.track.name).toBe('Shape of You');
        expect(resolved.track.artist).toBe('Ed Sheeran');
        expect(resolved.track.coverUrl).toBe('https://example.com/cover/600x600bb.jpg');
        expect(resolved.matchedSongName).toBe('Shape of You');
        expect(resolved.matchedArtistName).toBe('Ed Sheeran');
        expect(resolved.lyrics.lines).toHaveLength(3);
        expect(resolved.lyricsProvider).toBe('netease');
        // The panel plays the words' own copy: the ready answer carries the song itself.
        expect(resolved.matchedSong).toEqual(neteaseSong());
    });

    it('does not ask the fallback when the first provider has timed words', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs.mockResolvedValueOnce({ items: [neteaseSong()], hasMore: false, nextOffset: 1 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(omniMock.searchProviderSongs).toHaveBeenCalledTimes(1);
        expect(omniMock.searchProviderSongs).toHaveBeenCalledWith('netease', expect.stringContaining('Shape of You'), { limit: 5, offset: 0 });
        expect(resolved.status).toBe('ready');
        if (resolved.status !== 'ready') return;
        expect(resolved.lyricsProvider).toBe('netease');
    });

    it('asks the fallback when the first provider finds no song', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs
            .mockResolvedValueOnce({ items: [], hasMore: false, nextOffset: 0 })
            .mockResolvedValueOnce({ items: [qqSong()], hasMore: false, nextOffset: 1 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(omniMock.searchProviderSongs).toHaveBeenCalledTimes(2);
        expect(omniMock.searchProviderSongs).toHaveBeenNthCalledWith(1, 'netease', expect.stringContaining('Shape of You'), { limit: 5, offset: 0 });
        expect(omniMock.searchProviderSongs).toHaveBeenNthCalledWith(2, 'qq', expect.stringContaining('Shape of You'), { limit: 5, offset: 0 });
        expect(resolved.status).toBe('ready');
        if (resolved.status !== 'ready') return;
        expect(resolved.lyricsProvider).toBe('qq');
        expect(resolved.matchedSongName).toBe('Shape of You');
        // The fallback's copy is the one to play, not the first provider's.
        expect(resolved.matchedSong).toEqual(qqSong());
    });

    it('asks the fallback when the first provider matches no song', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs
            .mockResolvedValueOnce({ items: [neteaseSong({ name: 'Castle on the Hill', durationMs: 261000 })], hasMore: false, nextOffset: 1 })
            .mockResolvedValueOnce({ items: [qqSong()], hasMore: false, nextOffset: 1 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(omniMock.getLyrics).toHaveBeenCalledTimes(1);
        expect(resolved.status).toBe('ready');
        if (resolved.status !== 'ready') return;
        expect(resolved.lyricsProvider).toBe('qq');
    });

    it('asks the fallback when the first provider’s search fails', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs
            .mockRejectedValueOnce(new Error('search down'))
            .mockResolvedValueOnce({ items: [qqSong()], hasMore: false, nextOffset: 1 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(resolved.status).toBe('ready');
        if (resolved.status !== 'ready') return;
        expect(resolved.lyricsProvider).toBe('qq');
    });

    it('asks the fallback when the first provider’s words carry no timing', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs
            .mockResolvedValueOnce({ items: [neteaseSong()], hasMore: false, nextOffset: 1 })
            .mockResolvedValueOnce({ items: [qqSong()], hasMore: false, nextOffset: 1 });
        omniMock.getLyrics
            .mockResolvedValueOnce({ lyrics: untimedLyrics(), isPureMusic: false })
            .mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(omniMock.getLyrics).toHaveBeenCalledTimes(2);
        expect(resolved.status).toBe('ready');
        if (resolved.status !== 'ready') return;
        expect(resolved.lyricsProvider).toBe('qq');
    });

    it('asks the fallback when the first provider has no words', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs
            .mockResolvedValueOnce({ items: [neteaseSong()], hasMore: false, nextOffset: 1 })
            .mockResolvedValueOnce({ items: [qqSong()], hasMore: false, nextOffset: 1 });
        omniMock.getLyrics
            .mockResolvedValueOnce({ lyrics: null, isPureMusic: false })
            .mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(omniMock.getLyrics).toHaveBeenCalledTimes(2);
        expect(resolved.status).toBe('ready');
        if (resolved.status !== 'ready') return;
        expect(resolved.lyricsProvider).toBe('qq');
    });

    it('refuses a wrong song from the fallback too', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs
            .mockResolvedValueOnce({ items: [], hasMore: false, nextOffset: 0 })
            .mockResolvedValueOnce({ items: [qqSong({ artists: [{ id: '3', name: 'Adele' }] })], hasMore: false, nextOffset: 1 });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(omniMock.getLyrics).not.toHaveBeenCalled();
        expect(resolved.status).toBe('no-lyrics');
    });

    it('finds no lyrics when the fallback words carry no timing', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs
            .mockResolvedValueOnce({ items: [], hasMore: false, nextOffset: 0 })
            .mockResolvedValueOnce({ items: [qqSong()], hasMore: false, nextOffset: 1 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: untimedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(resolved.status).toBe('no-lyrics');
    });

    it('finds no lyrics when neither provider has words', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs
            .mockResolvedValueOnce({ items: [], hasMore: false, nextOffset: 0 })
            .mockResolvedValueOnce({ items: [], hasMore: false, nextOffset: 0 });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(omniMock.getLyrics).not.toHaveBeenCalled();
        expect(resolved.status).toBe('no-lyrics');
    });

    it('reads the track id from ?i= on an album link', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs.mockResolvedValueOnce({ items: [neteaseSong()], hasMore: false, nextOffset: 1 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(omniMock.getSongDetail).toHaveBeenCalledWith('itunes', '1193701080', { country: 'us' });
        expect(omniMock.getCollectionTracks).not.toHaveBeenCalled();
        expect(resolved.status).toBe('ready');
    });

    it('falls back to the album track list when ?i= is not a store track id', async () => {
        // The share link's ?i=1193701080 answers resultCount 0 on the real Lookup;
        // the store track id is 1193701392, found in the album's track list by slug.
        omniMock.getSongDetail.mockResolvedValueOnce(null);
        omniMock.getCollectionTracks.mockResolvedValueOnce(albumTracksPage(albumTracks()));
        omniMock.searchProviderSongs.mockResolvedValueOnce({ items: [neteaseSong()], hasMore: false, nextOffset: 1 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(omniMock.getCollectionTracks).toHaveBeenCalledWith(
            { providerId: 'itunes', id: '1193701079', name: 'shape-of-you', type: 'album', storefront: 'us' },
            { limit: 200, offset: 0 },
        );
        expect(resolved.status).toBe('ready');
        if (resolved.status !== 'ready') return;
        expect(resolved.track.trackId).toBe('1193701392');
        expect(resolved.track.name).toBe('Shape of You');
        expect(resolved.track.artist).toBe('Ed Sheeran');
    });

    it('looks a Taiwan link up in the Taiwan store, not the US store', async () => {
        // A track that only exists in the Taiwan store answers nothing from the US
        // store: the link's own storefront, not a default, has to reach the lookup.
        const taiwanLink = 'https://music.apple.com/tw/album/shape-of-you/1193701079?i=1193701080';
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs.mockResolvedValueOnce({ items: [neteaseSong()], hasMore: false, nextOffset: 1 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(taiwanLink));
        expect(omniMock.getSongDetail).toHaveBeenCalledWith('itunes', '1193701080', { country: 'tw' });
        expect(resolved.status).toBe('ready');
    });

    it('reads the album track list from the link’s own store when ?i= is not a store track id', async () => {
        const taiwanLink = 'https://music.apple.com/tw/album/shape-of-you/1193701079?i=1193701080';
        omniMock.getSongDetail.mockResolvedValueOnce(null);
        omniMock.getCollectionTracks.mockResolvedValueOnce(albumTracksPage(albumTracks()));
        omniMock.searchProviderSongs.mockResolvedValueOnce({ items: [neteaseSong()], hasMore: false, nextOffset: 1 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(taiwanLink));
        expect(omniMock.getCollectionTracks).toHaveBeenCalledWith(
            { providerId: 'itunes', id: '1193701079', name: 'shape-of-you', type: 'album', storefront: 'tw' },
            { limit: 200, offset: 0 },
        );
        expect(resolved.status).toBe('ready');
        if (resolved.status !== 'ready') return;
        expect(resolved.track.trackId).toBe('1193701392');
    });

    it('matches an encoded Chinese slug against the album track list', async () => {
        // A share link carries a Chinese title percent-encoded (%E6%B3%A1%E6%B2%AB);
        // the slug has to be decoded before it can name the track 泡沫 in the
        // album's track list, or the fallback misses every Chinese song.
        const foamLink = 'https://music.apple.com/hk/album/%E6%B3%A1%E6%B2%AB/6775778892?i=6775779188';
        omniMock.getSongDetail.mockResolvedValueOnce(null);
        omniMock.getCollectionTracks.mockResolvedValueOnce(albumTracksPage([
            song({ id: '6775779188', name: '泡沫', durationMs: 258866, artists: [{ id: '1', name: 'G.E.M.' }], album: { id: '1', name: 'Xposed', coverUrl: '' } }),
        ]));
        omniMock.searchProviderSongs.mockResolvedValueOnce({
            items: [neteaseSong({ id: '233931', name: '泡沫', durationMs: 258866, artists: [{ id: '1', name: 'G.E.M.邓紫棋' }], album: { id: '1', name: 'Xposed', coverUrl: '' } })],
            hasMore: false,
            nextOffset: 1,
        });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(foamLink));
        expect(omniMock.getCollectionTracks).toHaveBeenCalledWith(
            { providerId: 'itunes', id: '6775778892', name: '泡沫', type: 'album', storefront: 'hk' },
            { limit: 200, offset: 0 },
        );
        expect(resolved.status).toBe('ready');
        if (resolved.status !== 'ready') return;
        expect(resolved.track.trackId).toBe('6775779188');
        expect(resolved.track.name).toBe('泡沫');
    });

    it('has no song info when the album track list names no slug match', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(null);
        omniMock.getCollectionTracks.mockResolvedValueOnce(albumTracksPage([
            song({ id: '1193701326', name: 'Eraser', durationMs: 227000 }),
            song({ id: '1193701328', name: 'Castle on the Hill', durationMs: 261000 }),
        ]));

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(omniMock.getLyrics).not.toHaveBeenCalled();
        expect(resolved).toEqual({ status: 'no-info' });
    });

    it('has no song info when the album track list fails to load', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(null);
        omniMock.getCollectionTracks.mockRejectedValueOnce(new Error('album tracks down'));

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(resolved).toEqual({ status: 'no-info' });
    });

    it('does not read an album for a /song/ link whose lookup answers nothing', async () => {
        // A /song/ link carries no album id, so there is nothing to fall back to:
        // its id is the track id by Apple's own URL form.
        omniMock.getSongDetail.mockResolvedValueOnce(null);

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_ONLY_LINK));
        expect(omniMock.getCollectionTracks).not.toHaveBeenCalled();
        expect(resolved).toEqual({ status: 'no-info' });
    });

    it('does not fall back without a slug to match against', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(null);

        const resolved = await resolveAppleMusicLyrics(targetOf(NO_SLUG_LINK));
        expect(omniMock.getCollectionTracks).not.toHaveBeenCalled();
        expect(resolved).toEqual({ status: 'no-info' });
    });

    it('matches the studio track by slug, not a live cut of the same name', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(null);
        omniMock.getCollectionTracks.mockResolvedValueOnce(albumTracksPage([
            song({ id: '1784251799', name: 'Shape of You (Live)', durationMs: 236000 }),
            song({ id: '1193701392', name: 'Shape of You', durationMs: 233000 }),
        ]));
        omniMock.searchProviderSongs.mockResolvedValueOnce({ items: [neteaseSong()], hasMore: false, nextOffset: 1 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(resolved.status).toBe('ready');
        if (resolved.status !== 'ready') return;
        expect(resolved.track.trackId).toBe('1193701392');
    });

    it('matches a hyphenated title by slug', async () => {
        // A hyphen inside the title is a word separator on both sides: without the
        // title-side replacement, "Re-Write the Stars" normalises to "rewrite the
        // stars" while the slug gives "re write the stars", and the song is missed.
        const hyphenatedLink = 'https://music.apple.com/us/album/re-write-the-stars/1193701079?i=1193701080';
        omniMock.getSongDetail.mockResolvedValueOnce(null);
        omniMock.getCollectionTracks.mockResolvedValueOnce(albumTracksPage([
            song({ id: '1193701444', name: 'Re-Write the Stars', durationMs: 233000 }),
        ]));
        omniMock.searchProviderSongs.mockResolvedValueOnce({ items: [neteaseSong({ name: 'Re-Write the Stars' })], hasMore: false, nextOffset: 1 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(hyphenatedLink));
        expect(resolved.status).toBe('ready');
        if (resolved.status !== 'ready') return;
        expect(resolved.track.trackId).toBe('1193701444');
        expect(resolved.track.name).toBe('Re-Write the Stars');
    });

    it('reads the id straight from a /song/ link', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs.mockResolvedValueOnce({ items: [neteaseSong()], hasMore: false, nextOffset: 1 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_ONLY_LINK));
        expect(omniMock.getSongDetail).toHaveBeenCalledWith('itunes', '1193701080', { country: 'us' });
        expect(resolved.status).toBe('ready');
    });

    it('has no song to look up on a bare album link', async () => {
        const resolved = await resolveAppleMusicLyrics(targetOf(ALBUM_LINK));
        expect(omniMock.getSongDetail).not.toHaveBeenCalled();
        expect(resolved).toEqual({ status: 'no-info' });
    });

    it('has no song info when the lookup answers nothing', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(null);
        omniMock.getCollectionTracks.mockResolvedValueOnce(albumTracksPage([]));
        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(resolved).toEqual({ status: 'no-info' });
    });

    it('has no song info when the lookup fails', async () => {
        omniMock.getSongDetail.mockRejectedValueOnce(new Error('lookup down'));
        omniMock.getCollectionTracks.mockResolvedValueOnce(albumTracksPage([]));
        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(resolved).toEqual({ status: 'no-info' });
    });

    it('finds no lyrics when the lyric provider answers a different song', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs
            .mockResolvedValueOnce({
                items: [neteaseSong({ id: '999', name: 'Castle on the Hill', durationMs: 261000 })],
                hasMore: false,
                nextOffset: 1,
            })
            .mockResolvedValueOnce({ items: [], hasMore: false, nextOffset: 0 });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(omniMock.getLyrics).not.toHaveBeenCalled();
        expect(resolved.status).toBe('no-lyrics');
        if (resolved.status !== 'no-lyrics') return;
        expect(resolved.track.name).toBe('Shape of You');
    });

    it('still takes the match when the album name carries no matchable text', async () => {
        // '÷ (Divide)' normalises to nothing, so the album part scores 0 and the
        // total stops at 70 — but the title and the artist both agree, and that
        // names the song.
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs.mockResolvedValueOnce({ items: [neteaseSong()], hasMore: false, nextOffset: 1 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(resolved.status).toBe('ready');
    });

    it('finds no lyrics when the title matches but the artist does not', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs
            .mockResolvedValueOnce({
                items: [neteaseSong({ artists: [{ id: '2', name: 'Adele' }] })],
                hasMore: false,
                nextOffset: 1,
            })
            .mockResolvedValueOnce({ items: [], hasMore: false, nextOffset: 0 });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(omniMock.getLyrics).not.toHaveBeenCalled();
        expect(resolved.status).toBe('no-lyrics');
    });

    it('finds no lyrics when the title and artist match but the duration clearly does not', async () => {
        // Same title, same artist, 15 seconds longer: a live, remix, or extended
        // version whose timeline would not fit the Apple Music track. The
        // title-and-artist bypass must not let it through.
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs
            .mockResolvedValueOnce({
                items: [neteaseSong({ durationMs: 248000 })],
                hasMore: false,
                nextOffset: 1,
            })
            .mockResolvedValueOnce({ items: [], hasMore: false, nextOffset: 0 });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(omniMock.getLyrics).not.toHaveBeenCalled();
        expect(resolved.status).toBe('no-lyrics');
    });

    it('finds no lyrics when the search fails', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs
            .mockRejectedValueOnce(new Error('search down'))
            .mockResolvedValueOnce({ items: [], hasMore: false, nextOffset: 0 });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(resolved.status).toBe('no-lyrics');
    });

    it('finds no lyrics when the matched song has no words', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs
            .mockResolvedValueOnce({ items: [neteaseSong()], hasMore: false, nextOffset: 1 })
            .mockResolvedValueOnce({ items: [], hasMore: false, nextOffset: 0 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: null, isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(resolved.status).toBe('no-lyrics');
    });

    it('finds no lyrics when the matched words carry no timing', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs
            .mockResolvedValueOnce({ items: [neteaseSong()], hasMore: false, nextOffset: 1 })
            .mockResolvedValueOnce({ items: [], hasMore: false, nextOffset: 0 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: untimedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(resolved.status).toBe('no-lyrics');
    });
});
