import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchQishuiSearchSongs } from '@/services/onlineMusic/qishui/qishuiServerCatalog';

// test/unit/qishui/serverSearch.test.ts
// Keyword search through `/api/qishuiSearch` (fetchQishuiSearchSongs, global
// fetch double here — no real upstream). The bound Cookie rides the same
// X-Qishui-Cookie header the other server reads use; an empty page is not an
// error; an expired binding becomes the provider's auth-expired error.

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
const stubWebRuntime = (cookie: string | null = null) => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('localStorage', {
        getItem: (key: string) => (key === 'folia_qishui_cookie' ? cookie : null),
        setItem: () => undefined,
        removeItem: () => undefined,
        clear: () => undefined,
    });
};

afterEach(() => { vi.unstubAllGlobals(); });

describe('fetchQishuiSearchSongs', () => {
    it('asks /api/qishuiSearch with the keyword and parses the tracks', async () => {
        stubWebRuntime();
        const seen: string[] = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            seen.push(url);
            return Response.json(searchBody([serverTrack('1'), serverTrack('2')]));
        }));
        const page = await fetchQishuiSearchSongs('起风了', 20);
        expect(seen[0]).toContain('/api/qishuiSearch?q=%E8%B5%B7%E9%A3%8E%E4%BA%86&limit=20');
        expect(page.tracks.map(track => track.id)).toEqual(['1', '2']);
        expect(page.hasMore).toBe(false);
    });

    it('sends the bound Cookie on the search request, and the cursor when paging', async () => {
        stubWebRuntime('sessionid=test-value-for-search');
        const seen: Array<{ url: string; headers?: Record<string, string> }> = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { headers?: Record<string, string> }) => {
            seen.push({ url, headers: init?.headers });
            return Response.json(searchBody([serverTrack('3')]));
        }));
        await fetchQishuiSearchSongs('起风了', 20, 20);
        expect(seen[0].url).toContain('cursor=20');
        expect(seen[0].headers?.['X-Qishui-Cookie']).toBe('sessionid=test-value-for-search');
    });

    it('answers an empty page without throwing', async () => {
        stubWebRuntime();
        vi.stubGlobal('fetch', vi.fn(async () => Response.json(searchBody([]))));
        const page = await fetchQishuiSearchSongs('no-such-song', 20);
        expect(page).toEqual({ tracks: [], hasMore: false, nextCursor: '' });
    });

    it('maps an expired binding to the auth-expired error', async () => {
        stubWebRuntime('sessionid=test-value-for-search');
        vi.stubGlobal('fetch', vi.fn(async () => Response.json(
            { error: 'qishui_auth_expired', message: 'Qishui login has expired' },
            { status: 401 },
        )));
        await expect(fetchQishuiSearchSongs('起风了', 20)).rejects.toMatchObject({ code: 'auth-expired' });
    });

    it('stops the request when the caller aborts (a lost fallback race)', async () => {
        stubWebRuntime();
        let requestSignal: AbortSignal | undefined;
        vi.stubGlobal('fetch', vi.fn((_url: string, init?: { signal?: AbortSignal }) => new Promise((_resolve, reject) => {
            requestSignal = init?.signal;
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        })));
        const caller = new AbortController();
        const pending = fetchQishuiSearchSongs('起风了', 20, 0, { signal: caller.signal });
        caller.abort();
        await expect(pending).rejects.toMatchObject({ code: 'network' });
        expect(requestSignal?.aborted).toBe(true);
    });
});
