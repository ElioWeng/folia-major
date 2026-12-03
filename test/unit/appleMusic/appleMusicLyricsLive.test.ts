import { describe, expect, it, vi } from 'vitest';
import type { LyricData, UnifiedSong } from '@/types';
import type * as omniModule from '@/services/onlineMusic/omni';
import { parseAppleMusicLink } from '@/services/onlineMusic/appleMusic/appleMusicEmbed';
import { requestItunes } from '@/services/onlineMusic/itunes/itunesTransport';

// test/unit/appleMusic/appleMusicLyricsLive.test.ts
// Live check against the real iTunes Lookup API: the ?i= value on a share link is
// normally the store track id, but a pasted link can carry a stale id that Lookup
// cannot resolve, so this file proves the album-track-list fallback resolves a
// real pasted link end to end. It also proves the lookup reads the link's own
// store: a Taiwan-only track (Jay Chou's 稻香) answers nothing from the US store
// and resolves once the Taiwan storefront is handed to Lookup. NetEase search and
// lyric fetch stay mocked — only the iTunes side touches the network.
// Skipped unless LIVE_ITUNES_CHECK=1, so the normal suite and CI never touch the
// network. Run it with: LIVE_ITUNES_CHECK=1 npx vitest run test/unit/appleMusic/appleMusicLyricsLive.test.ts

const runLive = process.env.LIVE_ITUNES_CHECK === '1';

const neteaseMock = vi.hoisted(() => ({
    searchProviderSongs: vi.fn(),
    getLyrics: vi.fn(),
}));

vi.mock('@/services/onlineMusic/omni', async importOriginal => {
    const actual = (await importOriginal()) as unknown as typeof omniModule;
    return {
        omni: {
            ...actual.omni,
            searchProviderSongs: neteaseMock.searchProviderSongs,
            getLyrics: neteaseMock.getLyrics,
        },
    };
});

const { resolveAppleMusicLyrics } = await import('@/services/onlineMusic/appleMusic/appleMusicLyrics');

const targetOf = (link: string) => {
    const parsed = parseAppleMusicLink(link);
    if (!parsed.ok) throw new Error(`test link did not parse: ${link}`);
    return parsed.target;
};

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
    ],
});

describe.skipIf(!runLive)('Apple Music lyrics against the real iTunes API', () => {
    it('resolves the Shape of You share link whose ?i= is not a store track id', async () => {
        // The browser test pasted this link: ?i=1193701080 answers resultCount 0 on
        // the real Lookup. The album fallback must find track 1193701392 by slug.
        neteaseMock.searchProviderSongs.mockResolvedValueOnce({ items: [neteaseSong()], hasMore: false, nextOffset: 1 });
        neteaseMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(
            'https://music.apple.com/us/album/shape-of-you/1193701079?i=1193701080',
        ));
        expect(resolved.status).toBe('ready');
        if (resolved.status !== 'ready') return;
        expect(resolved.track.trackId).toBe('1193701392');
        expect(resolved.track.name).toBe('Shape of You');
        expect(resolved.track.artist).toBe('Ed Sheeran');
        expect(resolved.matchedSongName).toBe('Shape of You');
    }, 30000);

    it('still resolves directly when ?i= is a real store track id', async () => {
        neteaseMock.searchProviderSongs.mockResolvedValueOnce({
            items: [neteaseSong({ id: '999', name: 'Castle on the Hill', durationMs: 261000 })],
            hasMore: false,
            nextOffset: 1,
        });
        neteaseMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(
            'https://music.apple.com/us/album/castle-on-the-hill/1193701079?i=1193701328',
        ));
        expect(resolved.status).toBe('ready');
        if (resolved.status !== 'ready') return;
        expect(resolved.track.trackId).toBe('1193701328');
        expect(resolved.track.name).toBe('Castle on the Hill');
    }, 30000);

    it('resolves a /song/ link by its path id', async () => {
        neteaseMock.searchProviderSongs.mockResolvedValueOnce({ items: [neteaseSong()], hasMore: false, nextOffset: 1 });
        neteaseMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(
            'https://music.apple.com/us/song/shape-of-you/1193701392',
        ));
        expect(resolved.status).toBe('ready');
        if (resolved.status !== 'ready') return;
        expect(resolved.track.trackId).toBe('1193701392');
        expect(resolved.track.name).toBe('Shape of You');
    }, 30000);

    it('looks a Taiwan-only track up in the Taiwan store, and finds nothing in the US store', async () => {
        // Jay Chou's 稻香 is not in the US store: the Taiwan track id 1624001324
        // answers resultCount 0 without a country, and resolves with country=TW.
        const missing = await requestItunes<Record<string, unknown> | null>('track_detail', { id: '1624001324' });
        expect(missing).toBeNull();

        const detail = await requestItunes<Record<string, unknown> | null>(
            'track_detail', { id: '1624001324', country: 'tw' },
        );
        expect(detail).toMatchObject({ trackName: '稻香', artistName: '周杰倫', collectionName: '魔杰座' });
    }, 30000);

    it('resolves a Taiwan album link for 稻香 end to end', async () => {
        // The real NetEase answer for 稻香 (id 185709, 魔杰座, 223453ms) is what the
        // matcher scores against; the iTunes side is real, the NetEase side is mocked.
        neteaseMock.searchProviderSongs.mockResolvedValueOnce({
            items: [{
                id: '185709',
                name: '稻香',
                durationMs: 223453,
                artists: [{ id: '1', name: '周杰伦' }],
                album: { id: '1', name: '魔杰座', coverUrl: '' },
                sourceRef: { kind: 'online', providerId: 'netease', mediaId: '185709' },
            } satisfies UnifiedSong],
            hasMore: false,
            nextOffset: 1,
        });
        neteaseMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(
            'https://music.apple.com/tw/album/稻香/1624000713?i=1624001324',
        ));
        expect(resolved.status).toBe('ready');
        if (resolved.status !== 'ready') return;
        expect(resolved.track.trackId).toBe('1624001324');
        expect(resolved.track.name).toBe('稻香');
        expect(resolved.track.artist).toBe('周杰倫');
        expect(resolved.matchedSongName).toBe('稻香');
    }, 30000);

    it('resolves a Hong Kong album link for 泡沫 end to end', async () => {
        // Ma's own case: the Hong Kong link's ?i=6775779188 resolves in the HK
        // store as 泡沫 / 鄧紫棋 / Xposed, while the same id in the US store
        // answers 泡沫 / G.E.M. — so the artist name proves the HK store was
        // asked. The real NetEase answer for 泡沫 (id 233931, Xposed, 258866ms)
        // is what the matcher scores against; the iTunes side is real, the
        // NetEase side is mocked.
        neteaseMock.searchProviderSongs.mockResolvedValueOnce({
            items: [{
                id: '233931',
                name: '泡沫',
                durationMs: 258866,
                artists: [{ id: '1', name: 'G.E.M.邓紫棋' }],
                album: { id: '1', name: 'Xposed', coverUrl: '' },
                sourceRef: { kind: 'online', providerId: 'netease', mediaId: '233931' },
            } satisfies UnifiedSong],
            hasMore: false,
            nextOffset: 1,
        });
        neteaseMock.getLyrics.mockResolvedValueOnce({ lyrics: timedLyrics(), isPureMusic: false });

        const resolved = await resolveAppleMusicLyrics(targetOf(
            'https://music.apple.com/hk/album/%E6%B3%A1%E6%B2%AB/6775778892?i=6775779188',
        ));
        expect(resolved.status).toBe('ready');
        if (resolved.status !== 'ready') return;
        expect(resolved.track.trackId).toBe('6775779188');
        expect(resolved.track.name).toBe('泡沫');
        expect(resolved.track.artist).toBe('鄧紫棋');
        expect(resolved.matchedSongName).toBe('泡沫');
    }, 30000);
});
