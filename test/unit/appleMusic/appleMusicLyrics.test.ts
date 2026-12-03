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
    searchProviderSongs: vi.fn(),
    getLyrics: vi.fn(),
}));

vi.mock('@/services/onlineMusic/omni', () => ({ omni: omniMock }));

const { resolveAppleMusicLyrics } = await import('@/services/onlineMusic/appleMusic/appleMusicLyrics');

const SONG_LINK = 'https://music.apple.com/us/album/shape-of-you/1193701079?i=1193701080';
const ALBUM_LINK = 'https://music.apple.com/us/album/shape-of-you/1193701079';
const SONG_ONLY_LINK = 'https://music.apple.com/us/song/shape-of-you/1193701080';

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

        expect(omniMock.getSongDetail).toHaveBeenCalledWith('itunes', '1193701080');
        expect(omniMock.searchProviderSongs).toHaveBeenCalledWith('netease', expect.stringContaining('Shape of You'), { limit: 5, offset: 0 });
        expect(resolved.status).toBe('ready');
        if (resolved.status !== 'ready') return;
        expect(resolved.track.name).toBe('Shape of You');
        expect(resolved.track.artist).toBe('Ed Sheeran');
        expect(resolved.track.coverUrl).toBe('https://example.com/cover/600x600bb.jpg');
        expect(resolved.matchedSongName).toBe('Shape of You');
        expect(resolved.matchedArtistName).toBe('Ed Sheeran');
        expect(resolved.lyrics.lines).toHaveLength(3);
    });

    it('reads the track id from ?i= on an album link', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs.mockResolvedValueOnce({ items: [neteaseSong()], hasMore: false, nextOffset: 1 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(omniMock.getSongDetail).toHaveBeenCalledWith('itunes', '1193701080');
        expect(resolved.status).toBe('ready');
    });

    it('reads the id straight from a /song/ link', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs.mockResolvedValueOnce({ items: [neteaseSong()], hasMore: false, nextOffset: 1 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_ONLY_LINK));
        expect(omniMock.getSongDetail).toHaveBeenCalledWith('itunes', '1193701080');
        expect(resolved.status).toBe('ready');
    });

    it('has no song to look up on a bare album link', async () => {
        const resolved = await resolveAppleMusicLyrics(targetOf(ALBUM_LINK));
        expect(omniMock.getSongDetail).not.toHaveBeenCalled();
        expect(resolved).toEqual({ status: 'no-info' });
    });

    it('has no song info when the lookup answers nothing', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(null);
        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(resolved).toEqual({ status: 'no-info' });
    });

    it('has no song info when the lookup fails', async () => {
        omniMock.getSongDetail.mockRejectedValueOnce(new Error('lookup down'));
        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(resolved).toEqual({ status: 'no-info' });
    });

    it('finds no lyrics when the lyric provider answers a different song', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs.mockResolvedValueOnce({
            items: [neteaseSong({ id: '999', name: 'Castle on the Hill', durationMs: 261000 })],
            hasMore: false,
            nextOffset: 1,
        });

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
        omniMock.searchProviderSongs.mockResolvedValueOnce({
            items: [neteaseSong({ artists: [{ id: '2', name: 'Adele' }] })],
            hasMore: false,
            nextOffset: 1,
        });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(omniMock.getLyrics).not.toHaveBeenCalled();
        expect(resolved.status).toBe('no-lyrics');
    });

    it('finds no lyrics when the title and artist match but the duration clearly does not', async () => {
        // Same title, same artist, 15 seconds longer: a live, remix, or extended
        // version whose timeline would not fit the Apple Music track. The
        // title-and-artist bypass must not let it through.
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs.mockResolvedValueOnce({
            items: [neteaseSong({ durationMs: 248000 })],
            hasMore: false,
            nextOffset: 1,
        });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(omniMock.getLyrics).not.toHaveBeenCalled();
        expect(resolved.status).toBe('no-lyrics');
    });

    it('finds no lyrics when the search fails', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs.mockRejectedValueOnce(new Error('search down'));

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(resolved.status).toBe('no-lyrics');
    });

    it('finds no lyrics when the matched song has no words', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs.mockResolvedValueOnce({ items: [neteaseSong()], hasMore: false, nextOffset: 1 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: null, isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(resolved.status).toBe('no-lyrics');
    });

    it('finds no lyrics when the matched words carry no timing', async () => {
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs.mockResolvedValueOnce({ items: [neteaseSong()], hasMore: false, nextOffset: 1 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: untimedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(SONG_LINK));
        expect(resolved.status).toBe('no-lyrics');
    });
});
