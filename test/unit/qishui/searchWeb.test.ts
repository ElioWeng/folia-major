import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';

// test/unit/qishui/searchWeb.test.ts
// Qishui keyword search on the web: no Electron bridge, so the provider's
// search goes through the same-origin `/api/qishuiSearch` entry (global fetch
// double here — no real upstream). An empty page is not an error; an empty
// query asks nothing.

import { qishuiProvider } from '@/services/onlineMusic/qishui/qishuiProvider';

const searchBody = (tracks: unknown[]) => ({
    tracks,
    hasMore: false,
    nextCursor: '',
});

const serverTrack = (id: string) => ({
    id,
    name: `Song ${id}`,
    durationMs: 180000,
    artists: [{ id: `a${id}`, name: `Artist ${id}` }],
});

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

afterEach(() => { vi.unstubAllGlobals(); });

describe('Qishui web search', () => {
    it('searches songs through /api/qishuiSearch and returns playable songs', async () => {
        stubWebRuntime();
        const seen: string[] = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            seen.push(url);
            return Response.json(searchBody([serverTrack('6817324313184569345'), serverTrack('2')]));
        }));
        const page = await qishuiProvider.search!.searchSongs('起风了', 20, 0);
        expect(seen[0]).toContain('/api/qishuiSearch?q=%E8%B5%B7%E9%A3%8E%E4%BA%86&limit=20');
        expect(page.items.map(song => song.id)).toEqual(['6817324313184569345', '2']);
        expect(page.items[0].sourceRef).toEqual({ kind: 'online', providerId: 'qishui', mediaId: '6817324313184569345' });
        expect(page.hasMore).toBe(false);
    });

    it('asks nothing for a blank query', async () => {
        stubWebRuntime();
        const fetch = vi.fn(async () => Response.json(searchBody([])));
        vi.stubGlobal('fetch', fetch);
        const page = await qishuiProvider.search!.searchSongs('   ', 20, 0);
        expect(fetch).not.toHaveBeenCalled();
        expect(page).toEqual({ items: [], hasMore: false, nextOffset: 0 });
    });
});
