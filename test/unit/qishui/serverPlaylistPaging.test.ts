import { afterEach, describe, expect, it, vi } from 'vitest';
import { qishuiCatalog } from '@/services/onlineMusic/qishui/qishuiCatalog';
import type { ProviderCollection } from '@/types/onlineMusic';

// test/unit/qishui/serverPlaylistPaging.test.ts
// A server playlist's tracks are cursor-paged from `/api/qishuiRecommend` (fetchQishuiPlaylistDetail,
// global fetch double here — no real upstream). The loop trusts the upstream's hasMore/nextCursor;
// when the cursor does not advance, or a page adds no tracks, it must stop instead of re-reading
// the same page — forever, when the first page is empty.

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

    it('continues from the detail read instead of re-reading the first page', async () => {
        stubWebRuntime();
        // Cursors name the next track: after the count=1 detail read the cursor
        // is 'c2' (track 2 on), so the tracks read must start there, not at the top.
        const fetch = vi.fn(async (raw: string) => {
            const params = new URL(raw, 'http://localhost').searchParams;
            if (Number(params.get('count')) === 1) {
                return Response.json(recommendBody([serverTrack('1')], true, 'c2', 3));
            }
            if (params.get('cursor') === 'c2') {
                return Response.json(recommendBody([serverTrack('2'), serverTrack('3')], false, ''));
            }
            return Response.json(recommendBody([serverTrack('1'), serverTrack('2')], true, 'c3'));
        });
        vi.stubGlobal('fetch', fetch);
        const detail = await qishuiCatalog.getPlaylistDetail!('detail-then-tracks', serverCollection('detail-then-tracks'));
        expect(detail?.trackCount).toBe(3);
        expect(fetch).toHaveBeenCalledTimes(1);
        const page = await qishuiCatalog.getPlaylistTracks!('detail-then-tracks', 10, 0, serverCollection('detail-then-tracks'));
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(page.items.map(song => song.id)).toEqual(['1', '2', '3']);
    });

    it('still pages forward while the cursor advances', async () => {
        stubWebRuntime();
        const fetch = vi.fn(async (raw: string) => {
            const cursor = new URL(raw, 'http://localhost').searchParams.get('cursor');
            return Response.json(cursor === 'c2'
                ? recommendBody([serverTrack('3')], false, '')
                : recommendBody([serverTrack('1'), serverTrack('2')], true, 'c2'));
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
});
