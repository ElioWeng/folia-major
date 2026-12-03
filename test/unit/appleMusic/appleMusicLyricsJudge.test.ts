import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LyricData, UnifiedSong } from '@/types';
import { parseAppleMusicLink } from '@/services/onlineMusic/appleMusic/appleMusicEmbed';

// test/unit/appleMusic/appleMusicLyricsJudge.test.ts
// The judge inside the lyric match: when the top two reliable answers sit close
// together, the model picks one; a clear winner never costs a request, and any
// failure of the judge falls back to the deterministic top answer. The lookup,
// the search, and the lyric fetch are mocked (as in appleMusicLyrics.test.ts);
// the endpoint call is a stubbed global fetch, so nothing here touches the
// network. Candidate ids differ per test because the judge caches one answer
// per song in memory — the same ids would reuse an earlier test's answer.

const omniMock = vi.hoisted(() => ({
    getSongDetail: vi.fn(),
    getCollectionTracks: vi.fn(),
    searchProviderSongs: vi.fn(),
    getLyrics: vi.fn(),
}));

vi.mock('@/services/onlineMusic/omni', () => ({ omni: omniMock }));

const { resolveAppleMusicLyrics } = await import('@/services/onlineMusic/appleMusic/appleMusicLyrics');

const SONG_LINK = 'https://music.apple.com/us/song/shape-of-you/1193701080';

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
    album: { id: '1193701079', name: 'Xposed', coverUrl: 'https://example.com/cover/600x600bb.jpg' },
    sourceRef: { kind: 'online', providerId: 'itunes', mediaId: '1193701080' },
    ...overrides,
});

const candidateSong = (overrides: Partial<UnifiedSong> = {}): UnifiedSong => ({
    id: '1',
    name: 'Shape of You',
    durationMs: 233000,
    artists: [{ id: '1', name: 'Ed Sheeran' }],
    album: { id: '1', name: 'Xposed', coverUrl: '' },
    sourceRef: { kind: 'online', providerId: 'netease', mediaId: '1' },
    ...overrides,
});

const timedLyrics = (): LyricData => ({
    lines: [
        { words: [], startTime: 0, endTime: 2, fullText: "The club isn't the best place to find a lover" },
        { words: [], startTime: 2, endTime: 5, fullText: 'So the bar is where I go' },
    ],
});

const resolveOnce = async () => resolveAppleMusicLyrics(targetOf(SONG_LINK));

describe('the lyric judge inside the match', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('asks the judge when the top two reliable answers are close, and plays its pick', async () => {
        // 100 vs 95 (two seconds longer): a five-point gap, too close to call.
        const first = candidateSong({ id: 'j1' });
        const second = candidateSong({ id: 'j2', durationMs: 235000 });
        const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ choice: 1 }) } as unknown as Response));
        vi.stubGlobal('fetch', fetchMock);
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs.mockResolvedValueOnce({ items: [first, second], hasMore: false, nextOffset: 2 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveOnce();

        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe('/api/lyrics-judge');
        expect(init.method).toBe('POST');
        const body = JSON.parse(String(init.body));
        expect(body.target).toEqual({ title: 'Shape of You', artist: 'Ed Sheeran', album: 'Xposed', durationMs: 233000 });
        expect(body.candidates).toHaveLength(2);
        expect(omniMock.getLyrics).toHaveBeenCalledWith(second);
        expect(resolved.status).toBe('ready');
        if (resolved.status !== 'ready') return;
        expect(resolved.matchedSong).toEqual(second);
    });

    it('does not ask the judge when the top two are far apart', async () => {
        // 100 vs 75 (five seconds longer): a twenty-five-point gap, a clear winner.
        const first = candidateSong({ id: 'k1' });
        const second = candidateSong({ id: 'k3', durationMs: 238000 });
        const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ choice: 1 }) } as unknown as Response));
        vi.stubGlobal('fetch', fetchMock);
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs.mockResolvedValueOnce({ items: [first, second], hasMore: false, nextOffset: 2 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveOnce();

        expect(fetchMock).not.toHaveBeenCalled();
        expect(omniMock.getLyrics).toHaveBeenCalledWith(first);
        expect(resolved.status).toBe('ready');
    });

    it('falls back to the deterministic top answer when the judge fails', async () => {
        const first = candidateSong({ id: 'm1' });
        const second = candidateSong({ id: 'm2', durationMs: 235000 });
        const fetchMock = vi.fn(async () => { throw new Error('judge down'); });
        vi.stubGlobal('fetch', fetchMock);
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs.mockResolvedValueOnce({ items: [first, second], hasMore: false, nextOffset: 2 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveOnce();

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(omniMock.getLyrics).toHaveBeenCalledWith(first);
        expect(resolved.status).toBe('ready');
    });

    it('falls back to the deterministic top answer when the judge answers out of range', async () => {
        const first = candidateSong({ id: 'n1' });
        const second = candidateSong({ id: 'n2', durationMs: 235000 });
        const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ choice: 9 }) } as unknown as Response));
        vi.stubGlobal('fetch', fetchMock);
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs.mockResolvedValueOnce({ items: [first, second], hasMore: false, nextOffset: 2 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveOnce();

        expect(omniMock.getLyrics).toHaveBeenCalledWith(first);
        expect(resolved.status).toBe('ready');
    });

    it('does not ask the judge for a single reliable answer', async () => {
        const only = candidateSong({ id: 'p1' });
        const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ choice: 0 }) } as unknown as Response));
        vi.stubGlobal('fetch', fetchMock);
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs.mockResolvedValueOnce({ items: [only], hasMore: false, nextOffset: 1 });
        omniMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveOnce();

        expect(fetchMock).not.toHaveBeenCalled();
        expect(omniMock.getLyrics).toHaveBeenCalledWith(only);
        expect(resolved.status).toBe('ready');
    });

    it('does not ask the judge when no answer is reliable', async () => {
        // Fifteen seconds longer: the duration guard refuses it, so there is
        // nothing reliable to choose between.
        const wrongLength = candidateSong({ id: 'r1', durationMs: 248000 });
        const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ choice: 0 }) } as unknown as Response));
        vi.stubGlobal('fetch', fetchMock);
        omniMock.getSongDetail.mockResolvedValueOnce(song());
        omniMock.searchProviderSongs
            .mockResolvedValueOnce({ items: [wrongLength], hasMore: false, nextOffset: 1 })
            .mockResolvedValueOnce({ items: [], hasMore: false, nextOffset: 0 });

        const resolved = await resolveOnce();

        expect(fetchMock).not.toHaveBeenCalled();
        expect(omniMock.getLyrics).not.toHaveBeenCalled();
        expect(resolved.status).toBe('no-lyrics');
    });

    it('asks the judge only once for the same song', async () => {
        const first = candidateSong({ id: 's1' });
        const second = candidateSong({ id: 's2', durationMs: 235000 });
        const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ choice: 1 }) } as unknown as Response));
        vi.stubGlobal('fetch', fetchMock);
        omniMock.getSongDetail.mockResolvedValue(song());
        omniMock.searchProviderSongs.mockResolvedValue({ items: [first, second], hasMore: false, nextOffset: 2 });
        omniMock.getLyrics.mockResolvedValue({ lyrics: timedLyrics(), isPureMusic: false });

        const firstResolved = await resolveOnce();
        const secondResolved = await resolveOnce();

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(firstResolved.status).toBe('ready');
        expect(secondResolved.status).toBe('ready');
        if (firstResolved.status !== 'ready' || secondResolved.status !== 'ready') return;
        expect(firstResolved.matchedSong).toEqual(second);
        expect(secondResolved.matchedSong).toEqual(second);
    });
});
