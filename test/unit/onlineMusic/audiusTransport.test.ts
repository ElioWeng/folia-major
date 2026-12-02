import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUDIUS_API_BASE_URL, AUDIUS_APP_NAME, requestAudius } from '@/services/onlineMusic/audius/audiusTransport';
import { detailResponse, listResponse, missingIdResponse, missingPlaylistResponse, playlistDetailResponse, track } from './audiusFixtures';

// The transport against the public API directly (no middle layer): every call is a
// mocked fetch, never a real request and never a real key (the public API needs none).
describe('Audius transport', () => {
    const jsonResponse = (status: number, body: unknown, retryAfter: string | null = null) => ({
        ok: status >= 200 && status < 300,
        status,
        text: async () => (body === null ? '' : JSON.stringify(body)),
        json: async () => body,
        headers: { get: (name: string) => (name === 'Retry-After' ? retryAfter : null) },
    });

    beforeEach(() => {
        vi.stubGlobal('fetch', vi.fn());
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('calls the public API directly, always with the same app_name', () => {
        expect(AUDIUS_API_BASE_URL).toBe('https://api.audius.co/v1');
        expect(AUDIUS_APP_NAME).toBe('Folia');
    });

    it('searches tracks through the public API, using offset as the offset', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, listResponse([track()])) as unknown as Response);
        const page = await requestAudius<{ items: unknown[]; hasMore: boolean; nextOffset: number }>(
            'search', { query: 'Adele', limit: 20, offset: 0 },
        );
        expect(page.items).toHaveLength(1);
        // No total is published: a page shorter than the limit is the last page.
        expect(page.hasMore).toBe(false);
        expect(page.nextOffset).toBe(1);
        expect(vi.mocked(fetch).mock.calls[0]?.[0])
            .toBe('https://api.audius.co/v1/tracks/search?query=Adele&limit=20&offset=0&app_name=Folia');
    });

    it('reads hasMore from a full page, and searches playlists from their own endpoint', async () => {
        const full = listResponse(Array.from({ length: 20 }, (_, i) => track(`id${i}`)));
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, full) as unknown as Response);
        const page = await requestAudius<{ items: unknown[]; hasMore: boolean; nextOffset: number }>(
            'search', { query: 'chill', limit: 20, offset: 0 },
        );
        expect(page.hasMore).toBe(true);
        expect(page.nextOffset).toBe(20);

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, listResponse([])) as unknown as Response);
        await requestAudius('search_playlists', { query: 'chill', limit: 20, offset: 0 });
        expect(vi.mocked(fetch).mock.calls[1]?.[0])
            .toBe('https://api.audius.co/v1/playlists/search?query=chill&limit=20&offset=0&app_name=Folia');
    });

    it('reads a track by id, and unwraps a one-element playlist detail list', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, detailResponse(track())) as unknown as Response);
        const detail = await requestAudius<{ id: string }>('track_detail', { id: '2GpX6' });
        expect(detail.id).toBe('2GpX6');
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('https://api.audius.co/v1/tracks/2GpX6?app_name=Folia');

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, playlistDetailResponse({ playlist_id: 63514 })) as unknown as Response);
        const playlist = await requestAudius<{ playlist_id: number }>('playlist_detail', { id: '63514' });
        expect(playlist.playlist_id).toBe(63514);
    });

    it('turns an unknown id (HTTP 400 upstream) into null, not a failure', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(400, missingIdResponse) as unknown as Response);
        await expect(requestAudius('track_detail', { id: 'ZZZZZZZ' })).resolves.toBeNull();
    });

    it('turns an unknown playlist id (HTTP 404 upstream) into null, not a failure', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(404, missingPlaylistResponse) as unknown as Response);
        await expect(requestAudius('playlist_detail', { id: '999999999' })).resolves.toBeNull();
    });

    it('does not turn a 400 on a search into null: only a detail id can be unknown', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(400, missingIdResponse) as unknown as Response);
        await expect(requestAudius('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'invalid-response', providerId: 'audius', httpStatus: 400 });
    });

    it('reads a playlist track list and a user track list with the requested paging', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, listResponse([track()])) as unknown as Response);
        const tracks = await requestAudius<{ items: unknown[] }>('playlist_tracks', { id: '63514', limit: 10, offset: 0 });
        expect(tracks.items).toHaveLength(1);
        expect(vi.mocked(fetch).mock.calls[0]?.[0])
            .toBe('https://api.audius.co/v1/playlists/63514/tracks?limit=10&offset=0&app_name=Folia');

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, listResponse([track()])) as unknown as Response);
        await requestAudius('artist_top_tracks', { id: 'E7NM7', limit: 5, offset: 0 });
        expect(vi.mocked(fetch).mock.calls[1]?.[0])
            .toBe('https://api.audius.co/v1/users/E7NM7/tracks?limit=5&offset=0&app_name=Folia');
    });

    it('carries the Retry-After wait on a 429, and maps a 503 to a network failure', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(429, { error: 'rate limited' }, '5') as unknown as Response);
        await expect(requestAudius('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'audius', httpStatus: 429, retryAfterMs: 5000 });

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(503, { error: 'unavailable' }) as unknown as Response);
        await expect(requestAudius('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'network', providerId: 'audius', httpStatus: 503 });
    });

    it('maps 401 and 403 to unavailable (platform refusal, not auth)', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(403, { error: 'forbidden' }) as unknown as Response);
        await expect(requestAudius('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'audius', httpStatus: 403 });

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(401, { error: 'unauthorized' }) as unknown as Response);
        await expect(requestAudius('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'audius', httpStatus: 401 });
    });
});
