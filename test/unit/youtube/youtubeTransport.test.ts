import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OnlineProviderError } from '@/types/onlineMusic';
import { getYoutubeTransportAvailability, requestYoutubeOembed, YOUTUBE_OEMBED_ENDPOINT } from '@/services/onlineMusic/youtube/youtubeTransport';

// The transport against YouTube's public oEmbed endpoint directly: every call
// is a mocked fetch, never a real request and never a real key (oEmbed needs none).
describe('YouTube transport', () => {
    const jsonResponse = (status: number, body: unknown, retryAfter: string | null = null) => ({
        ok: status >= 200 && status < 300,
        status,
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

    it('calls the public oEmbed endpoint with the watch page, asking for JSON', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, {
            title: 'Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)',
            author_name: 'Rick Astley',
            author_url: 'https://www.youtube.com/@RickAstleyYT',
            thumbnail_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
        }) as unknown as Response);
        const answer = await requestYoutubeOembed('dQw4w9WgXcQ');
        expect(answer.title).toContain('Never Gonna Give You Up');
        expect(answer.authorName).toBe('Rick Astley');
        expect(answer.thumbnailUrl).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe(
            `${YOUTUBE_OEMBED_ENDPOINT}?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ&format=json`,
        );
        expect(YOUTUBE_OEMBED_ENDPOINT).toBe('https://www.youtube.com/oembed');
    });

    it('reports a missing video (400) and an unembeddable one (401) with their status', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(400, {}) as unknown as Response);
        const missing = await requestYoutubeOembed('dQw4w9WgXcQ').catch(error => error);
        expect(missing).toBeInstanceOf(OnlineProviderError);
        expect((missing as OnlineProviderError).httpStatus).toBe(400);

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(401, {}) as unknown as Response);
        const refused = await requestYoutubeOembed('dQw4w9WgXcQ').catch(error => error);
        expect(refused).toBeInstanceOf(OnlineProviderError);
        expect((refused as OnlineProviderError).httpStatus).toBe(401);
        expect((refused as OnlineProviderError).code).toBe('unavailable');
    });

    it('carries a 429 Retry-After wait, and a 5xx as a network failure', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(429, {}, '30') as unknown as Response);
        const limited = await requestYoutubeOembed('dQw4w9WgXcQ').catch(error => error);
        expect((limited as OnlineProviderError).httpStatus).toBe(429);
        expect((limited as OnlineProviderError).retryAfterMs).toBe(30_000);

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(503, {}) as unknown as Response);
        const down = await requestYoutubeOembed('dQw4w9WgXcQ').catch(error => error);
        expect((down as OnlineProviderError).code).toBe('network');
        expect((down as OnlineProviderError).httpStatus).toBe(503);
    });

    it('refuses an unreadable body and an answer without a title', async () => {
        vi.mocked(fetch).mockResolvedValueOnce({
            ok: true, status: 200, json: async () => { throw new Error('not json'); }, headers: { get: () => null },
        } as unknown as Response);
        const unreadable = await requestYoutubeOembed('dQw4w9WgXcQ').catch(error => error);
        expect((unreadable as OnlineProviderError).code).toBe('invalid-response');

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, { author_name: 'Rick Astley' }) as unknown as Response);
        const untitled = await requestYoutubeOembed('dQw4w9WgXcQ').catch(error => error);
        expect((untitled as OnlineProviderError).code).toBe('invalid-response');
    });

    it('is always available: no key, no sign-in, no backend to configure', () => {
        expect(getYoutubeTransportAvailability()).toEqual({ configured: true });
    });
});
