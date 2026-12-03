import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ITUNES_API_BASE_URL, requestItunes } from '@/services/onlineMusic/itunes/itunesTransport';
import { album, artist, lookupResponse, missingIdResponse, searchResponse, track } from './itunesFixtures';

// The transport against the public API directly (no middle layer): every call is a
// mocked fetch, never a real request and never a real key (the public API needs none).
describe('iTunes transport', () => {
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

    it('calls the public API directly, with no backend base to configure', () => {
        expect(ITUNES_API_BASE_URL).toBe('https://itunes.apple.com');
    });

    it('searches songs through the public search, asking for offset + limit and slicing the page', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, searchResponse([track()])) as unknown as Response);
        const page = await requestItunes<{ items: unknown[]; hasMore: boolean; nextOffset: number }>(
            'search', { query: 'Adele', limit: 20, offset: 0 },
        );
        expect(page.items).toHaveLength(1);
        expect(page.hasMore).toBe(false);
        expect(page.nextOffset).toBe(1);
        expect(vi.mocked(fetch).mock.calls[0]?.[0])
            .toBe('https://itunes.apple.com/search?term=Adele&media=music&entity=song&limit=20&country=US');
    });

    it('pages a search by over-fetching: the second page asks for offset + limit', async () => {
        const twenty = Array.from({ length: 40 }, (_, i) => track(1544491998 + i));
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, searchResponse(twenty)) as unknown as Response);
        const page = await requestItunes<{ items: { trackId: number }[]; hasMore: boolean; nextOffset: number }>(
            'search', { query: 'Adele', limit: 20, offset: 20 },
        );
        expect(page.items).toHaveLength(20);
        expect(page.items[0]?.trackId).toBe(1544491998 + 20);
        expect(page.hasMore).toBe(true);
        expect(page.nextOffset).toBe(40);
        expect(vi.mocked(fetch).mock.calls[0]?.[0])
            .toBe('https://itunes.apple.com/search?term=Adele&media=music&entity=song&limit=40&country=US');
    });

    it('searches albums from their own entity, and reads a track by id', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, searchResponse([album()])) as unknown as Response);
        const albums = await requestItunes<{ items: { collectionId: number; collectionName: string }[] }>('search_albums', { query: '21', limit: 20, offset: 0 });
        expect(albums.items).toHaveLength(1);
        expect(albums.items[0]).toMatchObject({ collectionId: 1544491232, collectionName: '21' });
        expect(vi.mocked(fetch).mock.calls[0]?.[0])
            .toBe('https://itunes.apple.com/search?term=21&media=music&entity=album&limit=20&country=US');

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, lookupResponse([track()])) as unknown as Response);
        const detail = await requestItunes<{ trackId: number }>('track_detail', { id: '1544491998' });
        expect(detail.trackId).toBe(1544491998);
        expect(vi.mocked(fetch).mock.calls[1]?.[0]).toBe('https://itunes.apple.com/lookup?id=1544491998&country=US');
    });

    it('turns a lookup with zero results into null, not a failure', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, missingIdResponse) as unknown as Response);
        await expect(requestItunes('track_detail', { id: '0' })).resolves.toBeNull();
    });

    it('looks a track up in the store it is asked for, and in the US store when none is named', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, lookupResponse([track()])) as unknown as Response);
        const detail = await requestItunes<{ trackId: number }>('track_detail', { id: '1544491998', country: 'tw' });
        expect(detail.trackId).toBe(1544491998);
        expect(vi.mocked(fetch).mock.calls[0]?.[0])
            .toBe('https://itunes.apple.com/lookup?id=1544491998&country=TW');

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, lookupResponse([track()])) as unknown as Response);
        await requestItunes('track_detail', { id: '1544491998' });
        expect(vi.mocked(fetch).mock.calls[1]?.[0])
            .toBe('https://itunes.apple.com/lookup?id=1544491998&country=US');
    });

    it('reads album tracks from the store it is asked for, and falls back to the US store for a bad country', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, lookupResponse([album(), track()])) as unknown as Response);
        const tracks = await requestItunes<{ items: { trackId: number }[] }>(
            'album_tracks', { id: '1544491232', limit: 20, offset: 0, country: 'tw' },
        );
        expect(tracks.items.map(item => item.trackId)).toEqual([1544491998]);
        expect(vi.mocked(fetch).mock.calls[0]?.[0])
            .toBe('https://itunes.apple.com/lookup?id=1544491232&entity=song&limit=20&country=TW');

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, lookupResponse([album(), track()])) as unknown as Response);
        await requestItunes('album_tracks', { id: '1544491232', limit: 20, offset: 0, country: 'tw1' });
        expect(vi.mocked(fetch).mock.calls[1]?.[0])
            .toBe('https://itunes.apple.com/lookup?id=1544491232&entity=song&limit=20&country=US');
    });

    it('reads album tracks and artist songs from a lookup, skipping the resource itself', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, lookupResponse([album(), track(), track(1544491999)])) as unknown as Response);
        const tracks = await requestItunes<{ items: { trackId: number }[]; hasMore: boolean; nextOffset: number }>(
            'album_tracks', { id: '1544491232', limit: 20, offset: 0 },
        );
        expect(tracks.items.map(item => item.trackId)).toEqual([1544491998, 1544491999]);
        expect(tracks.hasMore).toBe(false);
        expect(vi.mocked(fetch).mock.calls[0]?.[0])
            .toBe('https://itunes.apple.com/lookup?id=1544491232&entity=song&limit=20&country=US');

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, lookupResponse([artist(), track()])) as unknown as Response);
        await requestItunes('artist_top_tracks', { id: '262836961', limit: 5, offset: 0 });
        expect(vi.mocked(fetch).mock.calls[1]?.[0])
            .toBe('https://itunes.apple.com/lookup?id=262836961&entity=song&limit=5&country=US');
    });

    it('counts a lookup limit over the associated items only: the header is extra, so a full page means more', async () => {
        // 25 songs behind one header: the first page asks for 20 and gets the header + 20
        // songs (the limit caps the answer), so hasMore is true; the second page asks for
        // 40 and gets the header + all 25, of which the last 5 are the page.
        const songs = Array.from({ length: 25 }, (_, i) => track(1544491998 + i));
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, lookupResponse([album(), ...songs.slice(0, 20)])) as unknown as Response);
        const first = await requestItunes<{ items: { trackId: number }[]; hasMore: boolean; nextOffset: number }>(
            'album_tracks', { id: '1544491232', limit: 20, offset: 0 },
        );
        expect(first.items).toHaveLength(20);
        expect(first.hasMore).toBe(true);
        expect(first.nextOffset).toBe(20);
        expect(vi.mocked(fetch).mock.calls[0]?.[0])
            .toBe('https://itunes.apple.com/lookup?id=1544491232&entity=song&limit=20&country=US');

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, lookupResponse([album(), ...songs])) as unknown as Response);
        const second = await requestItunes<{ items: { trackId: number }[]; hasMore: boolean; nextOffset: number }>(
            'album_tracks', { id: '1544491232', limit: 20, offset: 20 },
        );
        expect(second.items.map(item => item.trackId)).toEqual([1544491998 + 20, 1544491998 + 21, 1544491998 + 22, 1544491998 + 23, 1544491998 + 24]);
        expect(second.hasMore).toBe(false);
        expect(second.nextOffset).toBe(25);
        expect(vi.mocked(fetch).mock.calls[1]?.[0])
            .toBe('https://itunes.apple.com/lookup?id=1544491232&entity=song&limit=40&country=US');
    });

    it('carries the Retry-After wait on a 429, and maps a 503 to a network failure', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(429, { error: 'rate limited' }, '5') as unknown as Response);
        await expect(requestItunes('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'itunes', httpStatus: 429, retryAfterMs: 5000 });

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(503, { error: 'unavailable' }) as unknown as Response);
        await expect(requestItunes('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'network', providerId: 'itunes', httpStatus: 503 });
    });

    it('maps 401 and 403 to unavailable (platform refusal, not auth)', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(403, { error: 'forbidden' }) as unknown as Response);
        await expect(requestItunes('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'itunes', httpStatus: 403 });

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(401, { error: 'unauthorized' }) as unknown as Response);
        await expect(requestItunes('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'itunes', httpStatus: 401 });
    });
});
