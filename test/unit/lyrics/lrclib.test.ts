import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getOnlineMusicProvider } from '@/services/onlineMusic/providerRegistry';
import { autoMatchBestLyric } from '@/utils/lyrics/autoMatchBestLyric';
import { fetchLyricsForMatchSource } from '@/utils/lyrics/lyricMatchSources';
import { fetchAmllDbLyrics } from '@/utils/lyrics/providers/amllDbProvider';
import type * as amllDbProviderModule from '@/utils/lyrics/providers/amllDbProvider';
import { searchQQLyrics, fetchQQLyrics } from '@/services/onlineMusic/qq/qqLyricProvider';
import {
    buildLrclibGetUrl,
    buildLrclibSearchUrl,
    clearLrclibLyricsCache,
    fetchLrclibLyrics,
    fetchLrclibLyricsById,
    searchLrclibSongs,
} from '@/utils/lyrics/providers/lrclibProvider';

// test/unit/lyrics/lrclib.test.ts
// The LRCLIB lyric source: the direct client (mocked fetch, no live requests) and its step
// in the automatic pick (the other sources mocked, as in autoMatchBestLyric.test.ts).

vi.mock('@/services/onlineMusic/netease/netease', () => ({
    neteaseApi: { cloudSearch: vi.fn(), getLyric: vi.fn(), getSongDetail: vi.fn(), getChorus: vi.fn() },
}));
vi.mock('@/utils/lyrics/neteaseProcessing', () => ({
    parseNeteaseChorusRanges: vi.fn(() => []),
    processNeteaseLyrics: vi.fn(),
}));
vi.mock('@/services/onlineMusic/qq/qqLyricProvider', () => ({
    searchQQLyrics: vi.fn(),
    fetchQQLyrics: vi.fn(),
}));
vi.mock('@/services/onlineMusic/kugou/kugouLyricProvider', () => ({
    searchKugouLyrics: vi.fn(),
    fetchKugouLyrics: vi.fn(),
}));
vi.mock('@/utils/lyrics/providers/amllDbProvider', async (importOriginal) => ({
    ...await importOriginal<typeof amllDbProviderModule>(),
    fetchAmllDbLyrics: vi.fn(),
}));

const entry = (overrides: Record<string, unknown> = {}) => ({
    id: 987,
    trackName: 'Shape of You',
    artistName: 'Ed Sheeran',
    albumName: 'Divide',
    duration: 234,
    instrumental: false,
    plainLyrics: 'The club isn\'t the best place\nto find a lover',
    syncedLyrics: '[00:01.00]The club isn\'t the best place\n[00:05.00]to find a lover',
    ...overrides,
});

const jsonResponse = (status: number, body: unknown) => ({
    status,
    json: async () => body,
});

const target = { title: 'Shape of You', artist: 'Ed Sheeran', durationMs: 234000, album: 'Divide' };

describe('lrclibProvider', () => {
    const fetchMock = vi.fn();

    beforeEach(() => {
        vi.resetAllMocks();
        clearLrclibLyricsCache();
        vi.stubGlobal('fetch', fetchMock);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('prefers synced lyrics from /api/get, identified as Folia', async () => {
        fetchMock.mockResolvedValue(jsonResponse(200, entry()));

        const result = await fetchLrclibLyrics(target);

        expect(result?.id).toBe(987);
        expect(result?.lyrics.lines.map(line => [line.fullText, line.startTime])).toEqual([
            ['The club isn\'t the best place', 1],
            ['to find a lover', 5],
        ]);
        expect(result?.lyrics.isWordByWord).toBe(false);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(buildLrclibGetUrl(target));
        expect((init.headers as Record<string, string>)['X-User-Agent']).toMatch(/^Folia\//);
    });

    it('falls back to plain lyrics, spread evenly over the song', async () => {
        fetchMock.mockResolvedValue(jsonResponse(200, entry({ syncedLyrics: null })));

        const result = await fetchLrclibLyrics(target);

        expect(result?.lyrics.lines.map(line => [line.fullText, line.startTime, line.endTime])).toEqual([
            ['The club isn\'t the best place', 0, 117],
            ['to find a lover', 117, 234],
        ]);
    });

    it('returns null when the service has no lyrics for the song', async () => {
        fetchMock.mockImplementation(async (url: string) => (
            url.includes('/api/search') ? jsonResponse(200, []) : jsonResponse(404, { message: 'not found' })
        ));

        await expect(fetchLrclibLyrics(target)).resolves.toBeNull();
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(fetchMock.mock.calls[1][0]).toContain('/api/search');
    });

    it('returns null on a non-200 without throwing', async () => {
        fetchMock.mockImplementation(async (url: string) => (
            url.includes('/api/search') ? jsonResponse(500, {}) : jsonResponse(500, {})
        ));

        await expect(fetchLrclibLyrics(target)).resolves.toBeNull();
    });

    it('returns null when the request itself fails', async () => {
        fetchMock.mockRejectedValue(new Error('network down'));

        await expect(fetchLrclibLyrics(target)).resolves.toBeNull();
    });

    it('returns null when the request times out, and passes a signal to the request', async () => {
        fetchMock.mockRejectedValue(new DOMException('The operation timed out.', 'TimeoutError'));

        await expect(fetchLrclibLyrics(target)).resolves.toBeNull();
        expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    });

    it('encodes special characters in the query', () => {
        const special = { title: 'Beyoncé & Jay-Z', artist: 'Café Tacvba', durationMs: 200000, album: 'A/B (Deluxe)' };
        const getParams = new URL(buildLrclibGetUrl(special)).searchParams;
        expect(getParams.get('track_name')).toBe('Beyoncé & Jay-Z');
        expect(getParams.get('artist_name')).toBe('Café Tacvba');
        expect(getParams.get('album_name')).toBe('A/B (Deluxe)');
        expect(getParams.get('duration')).toBe('200');
        const searchParams = new URL(buildLrclibSearchUrl(special)).searchParams;
        expect(searchParams.get('track_name')).toBe('Beyoncé & Jay-Z');
        expect(searchParams.get('artist_name')).toBe('Café Tacvba');
    });

    it('skips a nearer entry whose title does not match, and takes the matching one', async () => {
        fetchMock.mockImplementation(async (url: string) => {
            if (url.includes('/api/search')) {
                return jsonResponse(200, [
                    entry({ id: 1, trackName: 'Castle on the Hill', duration: 233, syncedLyrics: '[00:01.00]wrong song' }),
                    entry({ id: 2, duration: 236, syncedLyrics: '[00:01.00]near version' }),
                ]);
            }
            return jsonResponse(404, { message: 'not found' });
        });

        const result = await fetchLrclibLyrics(target);

        expect(result?.id).toBe(2);
        expect(result?.lyrics.lines[0]?.fullText).toBe('near version');
    });

    it('rejects every entry when the durations are far off, even with matching title and artist', async () => {
        fetchMock.mockImplementation(async (url: string) => {
            if (url.includes('/api/search')) {
                return jsonResponse(200, [
                    entry({ id: 1, duration: 300, syncedLyrics: '[00:01.00]wrong version' }),
                    entry({ id: 2, duration: 200, syncedLyrics: '[00:01.00]another version' }),
                ]);
            }
            return jsonResponse(404, { message: 'not found' });
        });

        const result = await fetchLrclibLyrics(target);

        expect(result).toBeNull();
    });

    it('rejects an entry with no duration instead of letting it inherit the target duration', async () => {
        fetchMock.mockImplementation(async (url: string) => {
            if (url.includes('/api/search')) {
                return jsonResponse(200, [
                    entry({ id: 1, duration: 0, syncedLyrics: '[00:01.00]no duration' }),
                ]);
            }
            return jsonResponse(404, { message: 'not found' });
        });

        const result = await fetchLrclibLyrics(target);

        expect(result).toBeNull();
    });

    it('returns null when no fuzzy entry matches the title and artist', async () => {
        fetchMock.mockImplementation(async (url: string) => {
            if (url.includes('/api/search')) {
                return jsonResponse(200, [
                    entry({ id: 1, trackName: 'Castle on the Hill', duration: 233, syncedLyrics: '[00:01.00]wrong song' }),
                    entry({ id: 2, trackName: 'Photograph', duration: 234, syncedLyrics: '[00:01.00]another wrong song' }),
                ]);
            }
            return jsonResponse(404, { message: 'not found' });
        });

        await expect(fetchLrclibLyrics(target)).resolves.toBeNull();
    });

    it('tries /api/search when /api/get misses, keeping the lyric nearest in duration', async () => {
        fetchMock.mockImplementation(async (url: string) => {
            if (url.includes('/api/search')) {
                return jsonResponse(200, [
                    entry({ id: 1, duration: 300, syncedLyrics: '[00:01.00]far version' }),
                    entry({ id: 2, duration: 233, syncedLyrics: '[00:01.00]near version' }),
                    entry({ id: 3, duration: 200, syncedLyrics: '[00:01.00]old version' }),
                ]);
            }
            return jsonResponse(404, { message: 'not found' });
        });

        const result = await fetchLrclibLyrics(target);

        expect(result?.id).toBe(2);
        expect(result?.lyrics.lines[0]?.fullText).toBe('near version');
    });

    it('asks the service once per song in a session', async () => {
        fetchMock.mockResolvedValue(jsonResponse(200, entry()));

        await fetchLrclibLyrics(target);
        await fetchLrclibLyrics(target);

        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('fetches by id, and refuses an invalid id without a request', async () => {
        fetchMock.mockResolvedValue(jsonResponse(200, entry()));

        const result = await fetchLrclibLyricsById(987);
        expect(result?.id).toBe(987);
        expect(fetchMock.mock.calls[0][0]).toContain('/api/get?id=987');

        await expect(fetchLrclibLyricsById(0)).resolves.toBeNull();
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('searches songs for the match windows, skipping entries without lyrics', async () => {
        fetchMock.mockResolvedValue(jsonResponse(200, [
            entry({ id: 11, duration: 234 }),
            entry({ id: 12, duration: 230, plainLyrics: null, syncedLyrics: null }),
            entry({ id: 13, duration: 240, syncedLyrics: null }),
        ]));

        const songs = await searchLrclibSongs(target);

        expect(songs.map(song => [song.id, song.name, song.durationMs])).toEqual([
            ['lrclib:11', 'Shape of You', 234000],
            ['lrclib:13', 'Shape of You', 240000],
        ]);
        expect(songs[0]?.artists).toEqual([{ id: 0, name: 'Ed Sheeran' }]);
        expect(songs[0]?.album).toEqual({ id: 0, name: 'Divide' });
    });

    it('fetches a match-window candidate again by its entry id', async () => {
        fetchMock.mockResolvedValue(jsonResponse(200, entry()));

        const result = await fetchLyricsForMatchSource('lrclib', {
            id: 'lrclib:987',
            name: 'Shape of You',
            artists: [{ id: 0, name: 'Ed Sheeran' }],
            album: { id: 0, name: 'Divide' },
            durationMs: 234000,
        });

        expect(result?.lyrics?.lines).toHaveLength(2);
        expect(fetchMock.mock.calls[0][0]).toContain('/api/get?id=987');
    });
});

describe('the automatic pick with LRCLIB', () => {
    const fetchMock = vi.fn();
    const fetchAmllDbLyricsMock = vi.mocked(fetchAmllDbLyrics);
    const searchQQLyricsMock = vi.mocked(searchQQLyrics);
    const fetchQQLyricsMock = vi.mocked(fetchQQLyrics);

    const lineLyrics = (wordByWord: boolean) => ({
        lines: [{ fullText: 'Test lyric', startTime: 0, endTime: 1, words: [] }],
        isWordByWord: wordByWord,
    });
    const ownSong = {
        id: 101,
        name: 'Shape of You',
        artists: [{ id: 1, name: 'Ed Sheeran' }],
        album: { id: 2, name: 'Divide' },
        durationMs: 234000,
        sourceRef: { kind: 'online' as const, providerId: 'netease', mediaId: '101' },
    };

    beforeEach(() => {
        vi.resetAllMocks();
        clearLrclibLyricsCache();
        fetchAmllDbLyricsMock.mockResolvedValue(null);
        vi.spyOn(getOnlineMusicProvider('kugou')!.search!, 'searchSongs')
            .mockResolvedValue({ items: [], hasMore: false, nextOffset: 0 });
        vi.stubGlobal('fetch', fetchMock);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('fills the gap when no other source has lyrics', async () => {
        fetchMock.mockResolvedValue(jsonResponse(200, entry()));

        const result = await autoMatchBestLyric('Shape of You', 'Ed Sheeran', 234000, {
            album: 'Divide',
            providerCandidate: {
                providerId: 'netease',
                song: ownSong,
                lyricsResult: { lyrics: null, isPureMusic: false },
            },
        });

        expect(result).toMatchObject({ source: 'lrclib', id: 'lrclib:987' });
        expect(result && 'lyrics' in result ? result.lyrics.lines : []).toHaveLength(2);
    });

    it('keeps an earlier line-level fallback ahead of it', async () => {
        fetchMock.mockResolvedValue(jsonResponse(200, entry()));

        const result = await autoMatchBestLyric('Shape of You', 'Ed Sheeran', 234000, {
            album: 'Divide',
            providerCandidate: {
                providerId: 'netease',
                song: ownSong,
                lyricsResult: { lyrics: lineLyrics(false), isPureMusic: false },
            },
        });

        expect(result).toMatchObject({ source: 'netease', id: 101 });
        expect(fetchMock).toHaveBeenCalled();
    });

    it('a failure stays silent and leaves the other sources alone', async () => {
        fetchMock.mockRejectedValue(new Error('network down'));

        const result = await autoMatchBestLyric('Shape of You', 'Ed Sheeran', 234000, {
            album: 'Divide',
            providerCandidate: {
                providerId: 'netease',
                song: ownSong,
                lyricsResult: { lyrics: lineLyrics(false), isPureMusic: false },
            },
        });

        expect(result).toMatchObject({ source: 'netease', id: 101 });
        expect(fetchMock).toHaveBeenCalled();
    });

    it('is not asked when a platform source already has word-level lyrics', async () => {
        searchQQLyricsMock.mockResolvedValue([{
            id: 201,
            name: 'Shape of You',
            artists: [{ id: 1, name: 'Ed Sheeran' }],
            album: { id: 2, name: 'Divide' },
            durationMs: 234000,
            qqMid: 'qq-mid',
        }]);
        fetchQQLyricsMock.mockResolvedValue(lineLyrics(true));

        const result = await autoMatchBestLyric('Shape of You', 'Ed Sheeran', 234000, {
            album: 'Divide',
            providerCandidate: {
                providerId: 'netease',
                song: ownSong,
                lyricsResult: { lyrics: null, isPureMusic: false },
            },
        });

        expect(result).toMatchObject({ source: 'qq', id: 201 });
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
