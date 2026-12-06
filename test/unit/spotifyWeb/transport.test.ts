// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestSpotifyWeb } from '@/services/onlineMusic/spotifyWeb/spotifyWebTransport';
import { account, searchResponse, tokenResponse, track } from './fixtures';

// The browser-direct transport against https://api.spotify.com/v1: every call is a
// mocked fetch with a fake Client ID and a seeded session, never a real request.
describe('Spotify Web transport', () => {
    const seedSession = (overrides: Record<string, unknown> = {}) => {
        localStorage.setItem('online_provider:spotifyWeb:session', JSON.stringify({
            accessToken: 'fake-access-token',
            refreshToken: 'fake-refresh-token',
            expiresAtMs: Date.now() + 3_600_000,
            product: 'premium',
            ...overrides,
        }));
    };

    const jsonResponse = (status: number, body: unknown, retryAfter: string | null = null) => ({
        ok: status >= 200 && status < 300,
        status,
        text: async () => (body === null ? '' : JSON.stringify(body)),
        headers: { get: (name: string) => (name === 'Retry-After' ? retryAfter : null) },
    });

    beforeEach(() => {
        vi.stubEnv('VITE_SPOTIFY_CLIENT_ID', 'fake-client-id');
        vi.stubGlobal('fetch', vi.fn());
        seedSession();
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        localStorage.clear();
        sessionStorage.clear();
    });

    it('refuses to call anything without a Client ID, and without a session', async () => {
        vi.stubEnv('VITE_SPOTIFY_CLIENT_ID', '');
        await expect(requestSpotifyWeb('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'spotifyWeb' });
        expect(fetch).not.toHaveBeenCalled();

        vi.stubEnv('VITE_SPOTIFY_CLIENT_ID', 'fake-client-id');
        localStorage.clear();
        await expect(requestSpotifyWeb('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'auth-required', providerId: 'spotifyWeb' });
        expect(fetch).not.toHaveBeenCalled();
    });

    it('searches tracks with a Bearer token and unwraps the paging object', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, searchResponse([track()], null)) as unknown as Response);
        const page = await requestSpotifyWeb<{ items: unknown[]; hasMore: boolean; nextOffset: number }>(
            'search', { query: 'test', limit: 20, offset: 0 },
        );
        expect(page.items).toHaveLength(1);
        expect(page.hasMore).toBe(false);
        expect(page.nextOffset).toBe(1);
        const call = vi.mocked(fetch).mock.calls[0];
        expect(call[0]).toBe('https://api.spotify.com/v1/search?q=test&type=track&limit=20&offset=0');
        expect((call[1]?.headers as Record<string, string>).Authorization).toBe('Bearer fake-access-token');
    });

    it('reads hasMore from the paging next link, and the track detail from /tracks/{id}', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(
            jsonResponse(200, searchResponse([track()], 'https://api.spotify.com/v1/search?offset=20')) as unknown as Response,
        );
        const page = await requestSpotifyWeb<{ hasMore: boolean; nextOffset: number }>(
            'search', { query: 'test', limit: 20, offset: 0 },
        );
        expect(page.hasMore).toBe(true);
        expect(page.nextOffset).toBe(1);

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, track()) as unknown as Response);
        const detail = await requestSpotifyWeb<{ id: string }>('song_detail', { id: '4uLU6hMCjMI75M1A2tKUQC' });
        expect(detail.id).toBe('4uLU6hMCjMI75M1A2tKUQC');
        expect(vi.mocked(fetch).mock.calls[1]?.[0]).toBe('https://api.spotify.com/v1/tracks/4uLU6hMCjMI75M1A2tKUQC');
    });

    it('reads the account from /v1/me', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, account()) as unknown as Response);
        const me = await requestSpotifyWeb<{ id: string; product: string }>('me');
        expect(me).toMatchObject({ id: 'spotify-user-id', product: 'premium' });
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('https://api.spotify.com/v1/me');
    });

    it('retries once after a 401, refreshing the token first', async () => {
        vi.mocked(fetch)
            .mockResolvedValueOnce(jsonResponse(401, { error: { status: 401, message: 'The access token expired' } }) as unknown as Response)
            .mockResolvedValueOnce(jsonResponse(200, tokenResponse({ access_token: 'fresh-access-token' })) as unknown as Response)
            .mockResolvedValueOnce(jsonResponse(200, searchResponse()) as unknown as Response);
        const page = await requestSpotifyWeb<{ items: unknown[] }>('search', { query: 'test', limit: 20, offset: 0 });
        expect(page.items).toHaveLength(1);
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(3);
        expect(vi.mocked(fetch).mock.calls[1]?.[0]).toBe('https://accounts.spotify.com/api/token');
        expect((vi.mocked(fetch).mock.calls[2]?.[1]?.headers as Record<string, string>).Authorization).toBe('Bearer fresh-access-token');
    });

    it('gives up as signed out when the refresh fails after a 401', async () => {
        vi.mocked(fetch)
            .mockResolvedValueOnce(jsonResponse(401, { error: { status: 401, message: 'The access token expired' } }) as unknown as Response)
            .mockResolvedValueOnce(jsonResponse(400, { error: 'invalid_grant' }) as unknown as Response);
        await expect(requestSpotifyWeb('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'auth-required', providerId: 'spotifyWeb' });
        expect(localStorage.getItem('online_provider:spotifyWeb:session')).toBeNull();
    });

    it('names a 403 for an account that is not on the development-mode user list', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(
            jsonResponse(403, { error: { status: 403, message: 'User not registered in the Developer Dashboard' } }) as unknown as Response,
        );
        const error = await requestSpotifyWeb('me').catch((caught: unknown) => caught);
        expect(error).toMatchObject({ code: 'not-registered', providerId: 'spotifyWeb', httpStatus: 403 });
        const message = error instanceof Error ? error.message : '';
        expect(message).toContain('Spotify Web HTTP 403');
        expect(message).toContain('User not registered in the Developer Dashboard');
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    });

    it('names a 403 for an insufficient scope as an invalid response, with Spotify’s own words', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(
            jsonResponse(403, { error: { status: 403, message: 'Insufficient client scope' } }) as unknown as Response,
        );
        const error = await requestSpotifyWeb('me').catch((caught: unknown) => caught);
        expect(error).toMatchObject({ code: 'invalid-response', providerId: 'spotifyWeb', httpStatus: 403 });
        const message = error instanceof Error ? error.message : '';
        expect(message).toContain('Spotify Web HTTP 403: Insufficient client scope');
    });

    it('names a 403 block page as an invalid response, and says what actually came back', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(rawResponse(403, blockPage, 'text/html') as unknown as Response);
        const error = await requestSpotifyWeb('me').catch((caught: unknown) => caught);
        expect(error).toMatchObject({ code: 'invalid-response', providerId: 'spotifyWeb', httpStatus: 403 });
        const message = error instanceof Error ? error.message : '';
        expect(message).toContain('HTTP 403 (text/html)');
        expect(message).toContain('Blocked');
    });

    it('says what a 5xx answer said, instead of only its status', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(
            jsonResponse(503, { error: { status: 503, message: 'Service unavailable' } }) as unknown as Response,
        );
        const error = await requestSpotifyWeb('me').catch((caught: unknown) => caught);
        expect(error).toMatchObject({ code: 'network', providerId: 'spotifyWeb', httpStatus: 503 });
        const message = error instanceof Error ? error.message : '';
        expect(message).toContain('Spotify Web HTTP 503: Service unavailable');
    });

    it('names a PREMIUM_REQUIRED 403 as subscription-required', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(
            jsonResponse(403, { error: { status: 403, message: 'Player command failed: Premium required', reason: 'PREMIUM_REQUIRED' } }) as unknown as Response,
        );
        await expect(requestSpotifyWeb('player_play', { deviceId: 'fake-device', uri: 'spotify:track:4uLU6hMCjMI75M1A2tKUQC', positionMs: 0 }))
            .rejects.toMatchObject({ code: 'subscription-required', providerId: 'spotifyWeb', httpStatus: 403 });
        const call = vi.mocked(fetch).mock.calls[0];
        expect(call[0]).toBe('https://api.spotify.com/v1/me/player/play?device_id=fake-device');
        expect(call[1]?.method).toBe('PUT');
        expect(JSON.parse(String(call[1]?.body ?? '{}'))).toEqual({ uris: ['spotify:track:4uLU6hMCjMI75M1A2tKUQC'], position_ms: 0 });
    });

    it('queues a track with a POST and no body', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(204, null) as unknown as Response);
        await expect(requestSpotifyWeb('player_queue', { deviceId: 'fake-device', uri: 'spotify:track:4uLU6hMCjMI75M1A2tKUQC' }))
            .resolves.toBeNull();
        const call = vi.mocked(fetch).mock.calls[0];
        expect(call[0]).toBe('https://api.spotify.com/v1/me/player/queue?uri=spotify%3Atrack%3A4uLU6hMCjMI75M1A2tKUQC&device_id=fake-device');
        expect(call[1]?.method).toBe('POST');
    });

    it('carries the Retry-After wait on a 429, and maps a 503 to a network failure', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(429, { error: { status: 429, message: 'API rate limit exceeded' } }, '5') as unknown as Response);
        await expect(requestSpotifyWeb('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'spotifyWeb', httpStatus: 429, retryAfterMs: 5000 });

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(503, { error: { status: 503, message: 'Service unavailable' } }) as unknown as Response);
        await expect(requestSpotifyWeb('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'network', providerId: 'spotifyWeb', httpStatus: 503 });
    });

    it('maps a dropped connection to a network failure', async () => {
        vi.mocked(fetch).mockRejectedValueOnce(new Error('fetch failed'));
        await expect(requestSpotifyWeb('search', { query: 'test', limit: 20, offset: 0 }))
            .rejects.toMatchObject({ code: 'network', providerId: 'spotifyWeb' });
    });

    /** 不是 JSON 的 body：可能是拦截页、代理报错页替 Spotify 答的话。 */
    const rawResponse = (status: number, text: string, contentType: string | null = null, retryAfter: string | null = null) => ({
        ok: status >= 200 && status < 300,
        status,
        text: async () => text,
        headers: { get: (name: string) => (name === 'Retry-After' ? retryAfter : name === 'Content-Type' ? contentType : null) },
    });
    const blockPage = '<html><head><title>Blocked</title></head><body>Access denied</body></html>';

    it('names a 200 answer that is not JSON, and says what actually came back', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(rawResponse(200, blockPage, 'text/html') as unknown as Response);
        const error = await requestSpotifyWeb('me').catch((caught: unknown) => caught);
        expect(error).toMatchObject({ code: 'invalid-response', providerId: 'spotifyWeb' });
        const message = error instanceof Error ? error.message : '';
        expect(message).toContain('HTTP 200, text/html');
        expect(message).toContain('Blocked');
    });

    it('does not let a non-JSON body hide a 401: the token is dead, the sign-in is over', async () => {
        vi.mocked(fetch)
            .mockResolvedValueOnce(rawResponse(401, blockPage, 'text/html') as unknown as Response)
            .mockResolvedValueOnce(jsonResponse(400, { error: 'invalid_grant' }) as unknown as Response);
        await expect(requestSpotifyWeb('me'))
            .rejects.toMatchObject({ code: 'auth-required', providerId: 'spotifyWeb' });
        expect(localStorage.getItem('online_provider:spotifyWeb:session')).toBeNull();
    });

    it('maps a non-JSON 503 to a network failure, and a non-JSON 429 to unavailable with its wait', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(rawResponse(503, blockPage, 'text/html') as unknown as Response);
        await expect(requestSpotifyWeb('me'))
            .rejects.toMatchObject({ code: 'network', providerId: 'spotifyWeb', httpStatus: 503 });

        vi.mocked(fetch).mockResolvedValueOnce(rawResponse(429, blockPage, 'text/html', '5') as unknown as Response);
        await expect(requestSpotifyWeb('me'))
            .rejects.toMatchObject({ code: 'unavailable', providerId: 'spotifyWeb', httpStatus: 429, retryAfterMs: 5000 });
    });
});
