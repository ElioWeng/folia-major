import { afterEach, describe, expect, it, vi } from 'vitest';
import { qishuiCatalog } from '@/services/onlineMusic/qishui/qishuiCatalog';
import type { ProviderCollection } from '@/types/onlineMusic';

// test/unit/qishui/serverPlaylistPaging.test.ts
// A server playlist's tracks are cursor-paged from `/api/qishuiRecommend` (fetchQishuiPlaylistDetail,
// global fetch double here — no real upstream). The loop trusts the upstream's hasMore/nextCursor;
// when the cursor does not advance, or a page adds no tracks, it must stop instead of re-reading
// the same page — forever, when the first page is empty. The upstream never sends has_more, so a
// non-empty cursor plus a shortfall against the playlist's own track count also means more pages.

const serverCollection = (id: string): ProviderCollection => ({
    providerId: 'qishui',
    id,
    name: 'Server list',
    type: 'playlist',
    isOwned: false,
    providerData: { via: 'track-server' },
});

const serverTrack = (id: string) => ({
    id,
    name: `Song ${id}`,
    durationMs: 180000,
    artists: [{ id: `a${id}`, name: `Artist ${id}` }],
});

const recommendBody = (tracks: unknown[], hasMore: boolean, nextCursor: string, trackCount = tracks.length) => ({
    playlist: { id: 'p', title: 'Server list', trackCount },
    tracks,
    hasMore,
    nextCursor,
});
// NOTE: the default above is this page's size, not a playlist total — a
// multi-page test must pass the real total explicitly, or the loop stops at
// the declared total after page 1 and never reaches page 2.

afterEach(() => { vi.unstubAllGlobals(); });

// Web runtime (no Electron bridge) plus the localStorage the Cookie read touches:
// the node setup deletes global localStorage, so stubbing `window` alone would
// make the Cookie read throw and every read fail as a network error.
const stubWebRuntime = () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('localStorage', {
        getItem: () => null,
        setItem: () => undefined,
        removeItem: () => undefined,
        clear: () => undefined,
    });
};

describe('server playlist paging', () => {
    it('stops when the upstream says there is more but the cursor does not advance', async () => {
        stubWebRuntime();
        const fetch = vi.fn(async () => Response.json(recommendBody(
            [serverTrack('1'), serverTrack('2')], true, '')));
        vi.stubGlobal('fetch', fetch);
        const page = await qishuiCatalog.getPlaylistTracks!('stalled-cursor', 10, 0, serverCollection('stalled-cursor'));
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(page.items.map(song => song.id)).toEqual(['1', '2']);
        expect(page.hasMore).toBe(false);
    });

    it('stops when a page adds no tracks even though the upstream says there is more', async () => {
        stubWebRuntime();
        let calls = 0;
        const fetch = vi.fn(async () => {
            calls += 1;
            if (calls > 3) throw new Error('paging did not terminate: still fetching after 3 reads');
            return Response.json(recommendBody([], true, ''));
        });
        vi.stubGlobal('fetch', fetch);
        const page = await qishuiCatalog.getPlaylistTracks!('empty-page', 10, 0, serverCollection('empty-page'));
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(page.items).toEqual([]);
        expect(page.hasMore).toBe(false);
    });

    it('does not seed the cache from the detail read, so the tracks read starts from the top', async () => {
        stubWebRuntime();
        // The detail read pulls count=1, but count is a mixed-feed window, not
        // a track count: its cursor names a feed offset, so continuing from it
        // would re-read the first page almost whole. The tracks read must
        // start at the top instead of trusting that cursor.
        const fetch = vi.fn(async (raw: string) => {
            const params = new URL(raw, 'http://localhost').searchParams;
            if (Number(params.get('count')) === 1) {
                return Response.json(recommendBody([], true, '1', 3));
            }
            expect(params.get('cursor')).toBeNull();
            return Response.json(recommendBody([serverTrack('1'), serverTrack('2'), serverTrack('3')], false, ''));
        });
        vi.stubGlobal('fetch', fetch);
        const detail = await qishuiCatalog.getPlaylistDetail!('detail-then-tracks', serverCollection('detail-then-tracks'));
        expect(detail?.trackCount).toBe(3);
        expect(fetch).toHaveBeenCalledTimes(1);
        const page = await qishuiCatalog.getPlaylistTracks!('detail-then-tracks', 10, 0, serverCollection('detail-then-tracks'));
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(page.items.map(song => song.id)).toEqual(['1', '2', '3']);
    });

    it('deduplicates tracks when a later page re-reads tracks from an earlier page', async () => {
        stubWebRuntime();
        const fetch = vi.fn(async (raw: string) => {
            const cursor = new URL(raw, 'http://localhost').searchParams.get('cursor');
            return Response.json(cursor === 'c2'
                ? recommendBody([serverTrack('2'), serverTrack('3')], false, '', 3)
                : recommendBody([serverTrack('1'), serverTrack('2')], true, 'c2', 3));
        });
        vi.stubGlobal('fetch', fetch);
        const page = await qishuiCatalog.getPlaylistTracks!('overlapping-pages', 10, 0, serverCollection('overlapping-pages'));
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(page.items.map(song => song.id)).toEqual(['1', '2', '3']);
        expect(page.hasMore).toBe(false);
    });

    it('stops when a page adds only tracks that are already read', async () => {
        stubWebRuntime();
        const fetch = vi.fn(async (raw: string) => {
            const cursor = new URL(raw, 'http://localhost').searchParams.get('cursor');
            return Response.json(cursor === 'c2'
                ? recommendBody([serverTrack('1'), serverTrack('2')], true, 'c3', 4)
                : recommendBody([serverTrack('1'), serverTrack('2')], true, 'c2', 4));
        });
        vi.stubGlobal('fetch', fetch);
        const page = await qishuiCatalog.getPlaylistTracks!('duplicate-page', 10, 0, serverCollection('duplicate-page'));
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(page.items.map(song => song.id)).toEqual(['1', '2']);
        expect(page.hasMore).toBe(false);
    });

    it('deduplicates tracks repeated within a single page', async () => {
        stubWebRuntime();
        const fetch = vi.fn(async () => Response.json(recommendBody(
            [serverTrack('1'), serverTrack('2'), serverTrack('2'), serverTrack('3')], false, '')));
        vi.stubGlobal('fetch', fetch);
        const page = await qishuiCatalog.getPlaylistTracks!('same-page-dup', 10, 0, serverCollection('same-page-dup'));
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(page.items.map(song => song.id)).toEqual(['1', '2', '3']);
        expect(page.hasMore).toBe(false);
    });

    it('still pages forward while the cursor advances', async () => {
        stubWebRuntime();
        const fetch = vi.fn(async (raw: string) => {
            const cursor = new URL(raw, 'http://localhost').searchParams.get('cursor');
            return Response.json(cursor === 'c2'
                ? recommendBody([serverTrack('3')], false, '', 3)
                : recommendBody([serverTrack('1'), serverTrack('2')], true, 'c2', 3));
        });
        vi.stubGlobal('fetch', fetch);
        const page = await qishuiCatalog.getPlaylistTracks!('advancing-cursor', 10, 0, serverCollection('advancing-cursor'));
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(page.items.map(song => song.id)).toEqual(['1', '2', '3']);
        expect(page.hasMore).toBe(false);
        // A second read serves the cached pages without another request.
        const again = await qishuiCatalog.getPlaylistTracks!('advancing-cursor', 2, 2, serverCollection('advancing-cursor'));
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(again.items.map(song => song.id)).toEqual(['3']);
    });

    it('pages forward when hasMore is false but the cursor is non-empty and tracks are short of trackCount', async () => {
        stubWebRuntime();
        // The reported case: a 50-track list whose page 1 returns 43 distinct
        // tracks with hasMore false. The last 7 only come from page 2, and
        // reaching the declared total stops the read even though page 2 still
        // hands back a non-empty cursor.
        const page1 = Array.from({ length: 43 }, (_, i) => serverTrack(String(i + 1)));
        const page2 = Array.from({ length: 7 }, (_, i) => serverTrack(String(44 + i)));
        const fetch = vi.fn(async (raw: string) => {
            const cursor = new URL(raw, 'http://localhost').searchParams.get('cursor');
            return Response.json(cursor === 'c2'
                ? recommendBody(page2, false, 'c3', 50)
                : recommendBody(page1, false, 'c2', 50));
        });
        vi.stubGlobal('fetch', fetch);
        const page = await qishuiCatalog.getPlaylistTracks!('short-of-count', 50, 0, serverCollection('short-of-count'));
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(page.items).toHaveLength(50);
        expect(page.items.map(song => song.id)).toEqual(Array.from({ length: 50 }, (_, i) => String(i + 1)));
        expect(page.hasMore).toBe(false);
    });

    it('does not spend an extra read on a non-empty cursor when the first page is empty', async () => {
        stubWebRuntime();
        const fetch = vi.fn(async () => Response.json(recommendBody([], false, '44', 50)));
        vi.stubGlobal('fetch', fetch);
        const page = await qishuiCatalog.getPlaylistTracks!('empty-first-page', 10, 0, serverCollection('empty-first-page'));
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(page.items).toEqual([]);
        expect(page.hasMore).toBe(false);
    });

    it('stops when the cursor does not advance even though tracks are short of trackCount', async () => {
        stubWebRuntime();
        const fetch = vi.fn(async (raw: string) => {
            const cursor = new URL(raw, 'http://localhost').searchParams.get('cursor');
            return Response.json(cursor === 'c2'
                ? recommendBody([serverTrack('3')], false, 'c2', 10)
                : recommendBody([serverTrack('1'), serverTrack('2')], false, 'c2', 10));
        });
        vi.stubGlobal('fetch', fetch);
        const page = await qishuiCatalog.getPlaylistTracks!('stalled-with-shortfall', 10, 0, serverCollection('stalled-with-shortfall'));
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(page.items.map(song => song.id)).toEqual(['1', '2', '3']);
        expect(page.hasMore).toBe(false);
    });

    it('stops at the declared total even when the upstream claims more', async () => {
        stubWebRuntime();
        const fetch = vi.fn(async () => Response.json(recommendBody(
            [serverTrack('1'), serverTrack('2')], true, 'c2', 2)));
        vi.stubGlobal('fetch', fetch);
        const page = await qishuiCatalog.getPlaylistTracks!('count-reached', 10, 0, serverCollection('count-reached'));
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(page.items.map(song => song.id)).toEqual(['1', '2']);
        expect(page.hasMore).toBe(false);
    });
});
