import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KKBOX_API_BASE_MISSING, requestKkbox } from '@/services/onlineMusic/kkbox/kkboxTransport';
import { listResponse, playlist, searchResponse, track } from './fixtures';

// The transport against the same-origin middle layer (/api/kkbox): every call is a
// mocked fetch with a fake base, never a real request and never a real KKBOX key.
describe('KKBOX transport', () => {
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
        vi.stubEnv('VITE_KKBOX_API_BASE', '/api/kkbox');
        vi.stubGlobal('fetch', vi.fn());
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('refuses to call anything without a backend base', async () => {
        vi.stubEnv('VITE_KKBOX_API_BASE', '');
        await expect(requestKkbox('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'kkbox', message: KKBOX_API_BASE_MISSING });
        expect(fetch).not.toHaveBeenCalled();
    });

    it('searches tracks through the middle layer, in the default territory', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(envelopeResponse(searchResponse([track()])) as unknown as Response);
        const page = await requestKkbox<{ items: unknown[]; total?: number; hasMore: boolean; nextOffset: number }>(
            'search', { query: 'YOASOBI', limit: 20, offset: 0 },
        );
        expect(page.items).toHaveLength(1);
        expect(page.total).toBe(1);
        expect(page.hasMore).toBe(false);
        expect(page.nextOffset).toBe(1);
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('/api/kkbox/search?q=YOASOBI&type=track&territory=TW&limit=20&offset=0');
    });

    it('reads hasMore from paging.next and advances the offset across pages', async () => {
        vi.mocked(fetch)
            .mockResolvedValueOnce(envelopeResponse(searchResponse([track()], 'https://api.kkbox.com/v1.1/search?offset=20')) as unknown as Response)
            .mockResolvedValueOnce(envelopeResponse(searchResponse([track('4qD8v9Z9Z9Z9Z9Z8')], null)) as unknown as Response);
        const first = await requestKkbox<{ items: unknown[]; hasMore: boolean; nextOffset: number }>(
            'search', { query: 'YOASOBI', limit: 1, offset: 0 },
        );
        expect(first.hasMore).toBe(true);
        expect(first.nextOffset).toBe(1);
        const second = await requestKkbox<{ items: unknown[]; hasMore: boolean; nextOffset: number }>(
            'search', { query: 'YOASOBI', limit: 1, offset: first.nextOffset },
        );
        expect(second.hasMore).toBe(false);
        expect(second.nextOffset).toBe(2);
        expect(vi.mocked(fetch).mock.calls[1]?.[0]).toBe('/api/kkbox/search?q=YOASOBI&type=track&territory=TW&limit=1&offset=1');
    });

    it('searches albums and playlists from their own groups, and reads a track by id', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(envelopeResponse({
            tracks: listResponse([], null, 0),
            albums: listResponse([{ id: 'a1', name: 'Album' }], null, 1),
            artists: listResponse([], null, 0),
            playlists: listResponse([], null, 0),
        }) as unknown as Response);
        const albums = await requestKkbox<{ items: { id: string }[] }>('search_albums', { query: 'THE BOOK', limit: 20, offset: 0 });
        expect(albums.items).toEqual([{ id: 'a1', name: 'Album' }]);
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('/api/kkbox/search?q=THE+BOOK&type=album&territory=TW&limit=20&offset=0');

        vi.mocked(fetch).mockResolvedValueOnce(envelopeResponse(track()) as unknown as Response);
        const detail = await requestKkbox<{ id: string }>('track_detail', { id: '4qD8v9Z9Z9Z9Z9Z9' });
        expect(detail.id).toBe('4qD8v9Z9Z9Z9Z9Z9');
        expect(vi.mocked(fetch).mock.calls[1]?.[0]).toBe('/api/kkbox/tracks/4qD8v9Z9Z9Z9Z9Z9?territory=TW');
    });

    it('reads a playlist list and a chart track list with the requested territory', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(envelopeResponse(listResponse([playlist()], null, 1)) as unknown as Response);
        const lists = await requestKkbox<{ items: unknown[] }>('featured_playlists', { limit: 20, offset: 0, territory: 'HK' });
        expect(lists.items).toHaveLength(1);
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('/api/kkbox/featured-playlists?territory=HK&limit=20&offset=0');

        vi.mocked(fetch).mockResolvedValueOnce(envelopeResponse(listResponse([track()], null, 1)) as unknown as Response);
        await requestKkbox('chart_tracks', { id: 'chart-1', limit: 10, offset: 0 });
        expect(vi.mocked(fetch).mock.calls[1]?.[0]).toBe('/api/kkbox/charts/chart-1/tracks?territory=TW&limit=10&offset=0');
    });

    it('carries the Retry-After wait on a 429, and maps a 401 to unavailable, not to a user sign-in', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(429, { error: 'rate limited' }, '5') as unknown as Response);
        await expect(requestKkbox('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'kkbox', httpStatus: 429, retryAfterMs: 5000 });

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(401, { error: 'invalid token' }) as unknown as Response);
        await expect(requestKkbox('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'kkbox', httpStatus: 401 });
    });

    it('maps a 503 to a network failure, a dropped connection to a network failure, and an unreadable body to invalid-response', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(503, { error: 'unavailable' }) as unknown as Response);
        await expect(requestKkbox('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'network', providerId: 'kkbox', httpStatus: 503 });

        vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'));
        await expect(requestKkbox('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'network', providerId: 'kkbox', message: 'KKBOX request failed: search' });

        vi.mocked(fetch).mockResolvedValueOnce({
            ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token'); },
            headers: { get: () => null },
        } as unknown as Response);
        await expect(requestKkbox('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'invalid-response', providerId: 'kkbox' });
    });

    // R1-L4: the middle layer's 502 carries `{ error: { code } }` (api-ts/kkbox.ts);
    // the transport keeps that code in the cause so a missing deployment credential
    // can be told apart from the upstream being down.
    it('keeps the backend error code on a 502, direct and inside an envelope', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(
            jsonResponse(502, { error: { code: 'kkbox-credentials-missing', message: 'KKBOX credentials are not configured' } }) as unknown as Response,
        );
        await expect(requestKkbox('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'network', providerId: 'kkbox', httpStatus: 502, cause: { errorCode: 'kkbox-credentials-missing' } });

        vi.mocked(fetch).mockResolvedValueOnce(
            envelopeResponse({ error: { code: 'kkbox-credentials-rejected', message: 'KKBOX credentials were rejected' } }, 502) as unknown as Response,
        );
        await expect(requestKkbox('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'network', providerId: 'kkbox', httpStatus: 502, cause: { errorCode: 'kkbox-credentials-rejected' } });
    });

    it('leaves the cause empty on a 502 without a readable code', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(
            jsonResponse(502, { error: { message: 'no code here' } }) as unknown as Response,
        );
        let threw = false;
        try {
            await requestKkbox('search', { query: 'test', limit: 20, offset: 0 });
        } catch (error) {
            threw = true;
            expect(error).toMatchObject({ code: 'network', providerId: 'kkbox', httpStatus: 502 });
            expect((error as { cause?: unknown }).cause).toBeUndefined();
        }
        expect(threw).toBe(true);
    });

    // H1: the middle layer wraps every answered upstream status as HTTP 200 +
    // `{ status, body }` (api-ts/kkbox.ts); the transport must unwrap it.
    it('unwraps a backend {status, body} envelope on search', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(
            envelopeResponse(searchResponse([track()])) as unknown as Response,
        );
        const page = await requestKkbox<{ items: unknown[] }>('search', { query: 'YOASOBI', limit: 20, offset: 0 });
        expect(page.items).toHaveLength(1);
    });

    it('throws on an upstream 404 carried inside a backend {status, body} envelope', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(
            envelopeResponse({ error: { message: 'not found' } }, 404) as unknown as Response,
        );
        await expect(requestKkbox('track_detail', { id: '4qD8v9Z9Z9Z9Z9Z9' }))
            .rejects.toMatchObject({ code: 'invalid-response', providerId: 'kkbox', httpStatus: 404, message: 'KKBOX HTTP 404' });
    });

    // M2: search_artists is a search type variant, not a detail endpoint: it stays,
    // and its group is `artists`.
    it('searches artists through the artists group', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(envelopeResponse({
            tracks: listResponse([], null, 0),
            albums: listResponse([], null, 0),
            artists: listResponse([{ id: '8aB8v9Z9Z9Z9Z9Z9', name: 'YOASOBI' }], null, 1),
            playlists: listResponse([], null, 0),
        }) as unknown as Response);
        const page = await requestKkbox<{ items: { id: string }[] }>('search_artists', { query: 'YOASOBI', limit: 20, offset: 0 });
        expect(page.items).toEqual([{ id: '8aB8v9Z9Z9Z9Z9Z9', name: 'YOASOBI' }]);
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('/api/kkbox/search?q=YOASOBI&type=artist&territory=TW&limit=20&offset=0');
    });

    // L2: a lowercase territory is upper-cased like the backend does, not silently
    // fallen back to the default.
    it('upper-cases a lowercase territory instead of falling back to TW', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(envelopeResponse(listResponse([playlist()], null, 1)) as unknown as Response);
        await requestKkbox('featured_playlists', { limit: 20, offset: 0, territory: 'hk' });
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('/api/kkbox/featured-playlists?territory=HK&limit=20&offset=0');
    });

    // L3: limit is clamped to 1..50, the backend's KKBOX_MAX_LIMIT, instead of being
    // forwarded as-is and refused with 400.
    it('clamps limit to 1..50 before calling the backend', async () => {
        vi.mocked(fetch)
            .mockResolvedValueOnce(envelopeResponse(searchResponse([track()])) as unknown as Response)
            .mockResolvedValueOnce(envelopeResponse(searchResponse([track()])) as unknown as Response);
        await requestKkbox('search', { query: 'YOASOBI', limit: 100, offset: 0 });
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toContain('limit=50');
        await requestKkbox('search', { query: 'YOASOBI', limit: 0, offset: 0 });
        expect(vi.mocked(fetch).mock.calls[1]?.[0]).toContain('limit=1');
    });
});
