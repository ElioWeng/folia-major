// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spotifyWebProvider } from '@/services/onlineMusic/spotifyWeb/spotifyWebProvider';
import { createSpotifyWebLogin, readSpotifyWebSession } from '@/services/onlineMusic/spotifyWeb/spotifyWebAuth';
import { OnlineProviderError } from '@/types/onlineMusic';
import { account, tokenResponse } from './fixtures';

// 回跳回来之后登录能不能立住：换 token 成功了、`/v1/me` 一时读不到，登录
// 不能跟着丢；回跳本身坏了也不能悄悄装作没登录过。全部用假 Client ID 与
// 模拟的 fetch，不发真实请求、不登真实账号。
describe('Spotify Web sign-in status after the authorize redirect', () => {
    const seedSession = (overrides: Record<string, unknown> = {}) => {
        localStorage.setItem('online_provider:spotifyWeb:session', JSON.stringify({
            accessToken: 'fake-access-token',
            refreshToken: 'fake-refresh-token',
            expiresAtMs: Date.now() + 3_600_000,
            product: null,
            ...overrides,
        }));
    };

    const jsonResponse = (status: number, body: unknown) => ({
        ok: status >= 200 && status < 300,
        status,
        text: async () => JSON.stringify(body),
        headers: { get: () => null },
    });

    /** 按地址分流：token 服务与 `/v1/me` 各走各的假回答。 */
    const routeFetch = (me: () => unknown) => {
        vi.mocked(fetch).mockImplementation(async (input) => {
            const url = String(input);
            if (url.startsWith('https://accounts.spotify.com/api/token')) {
                return jsonResponse(200, tokenResponse()) as unknown as Response;
            }
            if (url === 'https://api.spotify.com/v1/me') {
                const answer = me();
                if (answer instanceof Error) throw answer;
                return answer as Response;
            }
            throw new Error(`unexpected fetch: ${url}`);
        });
    };
    const meOk = () => jsonResponse(200, account());
    const meCalls = () => vi.mocked(fetch).mock.calls.filter(call => String(call[0]) === 'https://api.spotify.com/v1/me');

    beforeEach(() => {
        vi.stubEnv('VITE_SPOTIFY_CLIENT_ID', 'fake-client-id');
        vi.stubGlobal('fetch', vi.fn());
        window.history.replaceState(null, '', '/');
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        localStorage.clear();
        sessionStorage.clear();
        window.history.replaceState(null, '', '/');
    });

    it('answers signed out when there is no session and no callback', async () => {
        routeFetch(meOk);
        await expect(spotifyWebProvider.auth!.getLoginStatus!()).resolves.toBeNull();
        expect(fetch).not.toHaveBeenCalled();
    });

    it('reads the account from /v1/me and keeps it with the session', async () => {
        seedSession();
        routeFetch(meOk);
        const user = await spotifyWebProvider.auth!.getLoginStatus!();
        expect(user).toMatchObject({ id: 'spotify-user-id', nickname: 'Listener', avatarUrl: 'https://example.com/avatar.jpg' });
        expect(readSpotifyWebSession()).toMatchObject({
            product: 'premium',
            user: { id: 'spotify-user-id', nickname: 'Listener', avatarUrl: 'https://example.com/avatar.jpg' },
        });
        expect(meCalls()).toHaveLength(1);
    });

    it('retries /v1/me once when it briefly fails, and the sign-in still completes', async () => {
        seedSession();
        let attempts = 0;
        routeFetch(() => {
            attempts += 1;
            if (attempts === 1) return new Error('fetch failed');
            return meOk();
        });
        const user = await spotifyWebProvider.auth!.getLoginStatus!();
        expect(user).toMatchObject({ id: 'spotify-user-id', nickname: 'Listener' });
        expect(meCalls()).toHaveLength(2);
    });

    it('retries /v1/me when it answers a page that is not JSON, and the sign-in still completes', async () => {
        seedSession();
        let attempts = 0;
        routeFetch(() => {
            attempts += 1;
            if (attempts === 1) {
                return { ok: true, status: 200, text: async () => '<html><head><title>Blocked</title></head></html>', headers: { get: () => 'text/html' } };
            }
            return meOk();
        });
        const user = await spotifyWebProvider.auth!.getLoginStatus!();
        expect(user).toMatchObject({ id: 'spotify-user-id', nickname: 'Listener' });
        expect(meCalls()).toHaveLength(2);
    });

    it('surfaces the unusable /v1/me answer on a first sign-in when it never becomes JSON', async () => {
        seedSession();
        routeFetch(() => ({ ok: true, status: 200, text: async () => '<html><head><title>Blocked</title></head></html>', headers: { get: () => 'text/html' } }));
        await expect(spotifyWebProvider.auth!.getLoginStatus!()).rejects.toMatchObject({ code: 'invalid-response', providerId: 'spotifyWeb' });
        expect(meCalls()).toHaveLength(3);
        expect(readSpotifyWebSession()).not.toBeNull();
    });

    it('keeps the sign-in on the last account read when /v1/me stays unreachable', async () => {
        seedSession({ user: { id: 'spotify-user-id', nickname: 'Listener', avatarUrl: 'https://example.com/avatar.jpg' } });
        routeFetch(() => new Error('fetch failed'));
        const user = await spotifyWebProvider.auth!.getLoginStatus!();
        expect(user).toEqual({ id: 'spotify-user-id', nickname: 'Listener', avatarUrl: 'https://example.com/avatar.jpg' });
        expect(meCalls()).toHaveLength(3);
        expect(readSpotifyWebSession()).not.toBeNull();
    });

    it('surfaces the failure on a first sign-in when /v1/me stays unreachable and there is no account to fall back on', async () => {
        seedSession();
        routeFetch(() => new Error('fetch failed'));
        await expect(spotifyWebProvider.auth!.getLoginStatus!()).rejects.toMatchObject({ code: 'network', providerId: 'spotifyWeb' });
        expect(meCalls()).toHaveLength(3);
        expect(readSpotifyWebSession()).not.toBeNull();
    });

    it('names a 403 for an account that is not on the development-mode user list, and does not retry it', async () => {
        seedSession();
        routeFetch(() => jsonResponse(403, { error: { status: 403, message: 'User not registered in the Developer Dashboard' } }));
        await expect(spotifyWebProvider.auth!.getLoginStatus!()).rejects.toMatchObject({ code: 'not-registered', providerId: 'spotifyWeb' });
        expect(meCalls()).toHaveLength(1);
        expect(readSpotifyWebSession()).not.toBeNull();
    });

    it('names a not-registered account for the login window', () => {
        expect(spotifyWebProvider.auth!.describeLoginFailure!(
            'account',
            new OnlineProviderError('not-registered', 'Spotify Web HTTP 403: User not registered in the Developer Dashboard', 'spotifyWeb'),
        )).toEqual({ case: 'account-not-registered' });
    });

    it('answers signed out when the token is dead: /v1/me refuses it and the refresh is refused too', async () => {
        seedSession();
        vi.mocked(fetch).mockImplementation(async (input) => {
            const url = String(input);
            if (url === 'https://api.spotify.com/v1/me') {
                return jsonResponse(401, { error: { status: 401, message: 'The access token expired' } }) as unknown as Response;
            }
            if (url.startsWith('https://accounts.spotify.com/api/token')) {
                return jsonResponse(400, { error: 'invalid_grant' }) as unknown as Response;
            }
            throw new Error(`unexpected fetch: ${url}`);
        });
        await expect(spotifyWebProvider.auth!.getLoginStatus!()).resolves.toBeNull();
        expect(readSpotifyWebSession()).toBeNull();
    });

    it('keeps the signed-in account when the callback is broken but a session already exists', async () => {
        seedSession();
        await createSpotifyWebLogin();
        routeFetch(meOk);
        window.history.replaceState(null, '', '/?code=fake-code&state=someone-elses-state');
        const user = await spotifyWebProvider.auth!.getLoginStatus!();
        expect(user).toMatchObject({ id: 'spotify-user-id', nickname: 'Listener' });
        expect(window.location.search).toBe('');
    });

    it('surfaces a broken callback when there is no session to fall back on', async () => {
        await createSpotifyWebLogin();
        routeFetch(meOk);
        window.history.replaceState(null, '', '/?code=fake-code&state=someone-elses-state');
        await expect(spotifyWebProvider.auth!.getLoginStatus!()).rejects.toMatchObject({ code: 'invalid-response', providerId: 'spotifyWeb' });
        expect(fetch).not.toHaveBeenCalled();
    });
});
