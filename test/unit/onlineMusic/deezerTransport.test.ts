import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEEZER_API_BASE_MISSING, requestDeezer } from '@/services/onlineMusic/deezer/deezerTransport';
import { listResponse, missingIdResponse, track } from './deezerFixtures';

// The transport against the same-origin middle layer (/api/deezer): every call is a
// mocked fetch with a fake base, never a real request and never a real key
// (the public API needs none).
describe('Deezer transport', () => {
    const jsonResponse = (status: number, body: unknown, retryAfter: string | null = null) => ({
        ok: status >= 200 && status < 300,
        status,
        text: async () => (body === null ? '' : JSON.stringify(body)),
        json: async () => body,
        headers: { get: (name: string) => (name === 'Retry-After' ? retryAfter : null) },
    });

    // The middle layer wraps every answered upstream status as HTTP 200 + `{ status, body }`.
    const envelopeResponse = (body: unknown, status = 200) => jsonResponse(200, { status, body });

    beforeEach(() => {
        vi.stubEnv('VITE_DEEZER_API_BASE', '/api/deezer');
        vi.stubGlobal('fetch', vi.fn());
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('refuses to call anything without a backend base', async () => {
        vi.stubEnv('VITE_DEEZER_API_BASE', '');
        await expect(requestDeezer('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'deezer', message: DEEZER_API_BASE_MISSING });
        expect(fetch).not.toHaveBeenCalled();
    });

    it('searches tracks through the middle layer, using index as the offset', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(envelopeResponse(listResponse([track()], null, 1)) as unknown as Response);
        const page = await requestDeezer<{ items: unknown[]; total?: number; hasMore: boolean; nextOffset: number }>(
            'search', { query: 'Adele', limit: 20, offset: 0 },
        );
        expect(page.items).toHaveLength(1);
        expect(page.total).toBe(1);
        expect(page.hasMore).toBe(false);
        expect(page.nextOffset).toBe(1);
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('/api/deezer/search?q=Adele&limit=20&index=0');
    });

    it('reads hasMore from next and advances the offset across pages', async () => {
        vi.mocked(fetch)
            .mockResolvedValueOnce(envelopeResponse(listResponse([track()], 'https://api.deezer.com/search?q=Adele&index=1&limit=1', 300)) as unknown as Response)
            .mockResolvedValueOnce(envelopeResponse(listResponse([track(3135557)], null, 300)) as unknown as Response);
        const first = await requestDeezer<{ items: unknown[]; hasMore: boolean; nextOffset: number }>(
            'search', { query: 'Adele', limit: 1, offset: 0 },
        );
        expect(first.hasMore).toBe(true);
        expect(first.nextOffset).toBe(1);
        const second = await requestDeezer<{ items: unknown[]; hasMore: boolean; nextOffset: number }>(
            'search', { query: 'Adele', limit: 1, offset: first.nextOffset },
        );
        expect(second.hasMore).toBe(true);
        expect(second.nextOffset).toBe(2);
        expect(vi.mocked(fetch).mock.calls[1]?.[0]).toBe('/api/deezer/search?q=Adele&limit=1&index=1');
    });

    it('searches albums and playlists from their own endpoints, and reads a track by id', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(envelopeResponse(listResponse([{ id: 273425942, title: '30' }], null, 1)) as unknown as Response);
        const albums = await requestDeezer<{ items: { id: number }[] }>('search_albums', { query: 'Adele', limit: 20, offset: 0 });
        expect(albums.items).toEqual([{ id: 273425942, title: '30' }]);
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('/api/deezer/search/albums?q=Adele&limit=20&index=0');

        vi.mocked(fetch).mockResolvedValueOnce(envelopeResponse(track()) as unknown as Response);
        const detail = await requestDeezer<{ id: number }>('track_detail', { id: '3135556' });
        expect(detail.id).toBe(3135556);
        expect(vi.mocked(fetch).mock.calls[1]?.[0]).toBe('/api/deezer/tracks/3135556');
    });

    it('reads an album track list and an artist top list with the requested paging', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(envelopeResponse(listResponse([track()], null, 14)) as unknown as Response);
        const tracks = await requestDeezer<{ items: unknown[] }>('album_tracks', { id: '302127', limit: 10, offset: 0 });
        expect(tracks.items).toHaveLength(1);
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('/api/deezer/albums/302127/tracks?limit=10&index=0');

        vi.mocked(fetch).mockResolvedValueOnce(envelopeResponse(listResponse([track()], null, 5)) as unknown as Response);
        await requestDeezer('artist_top_tracks', { id: '75798', limit: 5, offset: 0 });
        expect(vi.mocked(fetch).mock.calls[1]?.[0]).toBe('/api/deezer/artists/75798/top?limit=5&index=0');
    });

    it('turns a missing id (HTTP 200 + error object) into null, not a failure', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(envelopeResponse(missingIdResponse) as unknown as Response);
        await expect(requestDeezer('track_detail', { id: '0' })).resolves.toBeNull();
    });

    it('carries the Retry-After wait on a 429, and maps a 503 to a network failure', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(429, { error: 'rate limited' }, '5') as unknown as Response);
        await expect(requestDeezer('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'deezer', httpStatus: 429, retryAfterMs: 5000 });

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(503, { error: 'unavailable' }) as unknown as Response);
        await expect(requestDeezer('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'network', providerId: 'deezer', httpStatus: 503 });
    });

    it('maps 401 and 403 to unavailable (platform refusal, not auth)', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(403, { error: 'forbidden' }) as unknown as Response);
        await expect(requestDeezer('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'deezer', httpStatus: 403 });

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(401, { error: 'unauthorized' }) as unknown as Response);
        await expect(requestDeezer('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'deezer', httpStatus: 401 });
    });

    it('maps a wrapped non-2xx envelope to the same failure as the bare status', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(envelopeResponse({ error: { code: 800, message: 'no data' } }, 403) as unknown as Response);
        await expect(requestDeezer('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'deezer', httpStatus: 403 });
    });

    it('clamps the search limit to 1..50 before calling the backend', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(envelopeResponse(listResponse([track()], null, 1)) as unknown as Response);
        await requestDeezer('search', { query: 'Adele', limit: 100, offset: 0 });
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('/api/deezer/search?q=Adele&limit=50&index=0');

        vi.mocked(fetch).mockResolvedValueOnce(envelopeResponse(listResponse([track()], null, 1)) as unknown as Response);
        await requestDeezer('search', { query: 'Adele', limit: 0, offset: 0 });
        expect(vi.mocked(fetch).mock.calls[1]?.[0]).toBe('/api/deezer/search?q=Adele&limit=1&index=0');
    });

    it('maps a dropped connection to a network failure, and an unreadable body to invalid-response', async () => {
        vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'));
        await expect(requestDeezer('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'network', providerId: 'deezer', message: 'Deezer request failed: search' });

        vi.mocked(fetch).mockResolvedValueOnce({
            ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token'); },
            headers: { get: () => null },
        } as unknown as Response);
        await expect(requestDeezer('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'invalid-response', providerId: 'deezer' });
    });

    it('runs requests one at a time even when they are started together', async () => {
        let inFlight = 0;
        let maxInFlight = 0;
        vi.mocked(fetch).mockImplementation(async () => {
            inFlight += 1;
            maxInFlight = Math.max(maxInFlight, inFlight);
            await new Promise(resolve => setTimeout(resolve, 5));
            inFlight -= 1;
            return envelopeResponse(listResponse([track()], null, 1)) as unknown as Response;
        });
        await Promise.all([
            requestDeezer('search', { query: 'Adele', limit: 1, offset: 0 }),
            requestDeezer('search', { query: 'Daft Punk', limit: 1, offset: 0 }),
            requestDeezer('search', { query: 'Jay Chou', limit: 1, offset: 0 }),
        ]);
        expect(maxInFlight).toBe(1);
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(3);
    });
});
