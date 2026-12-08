// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    cancelSpotifyWebLogin,
    checkSpotifyWebLogin,
    clearSpotifyWebPkce,
    clearSpotifyWebSession,
    createSpotifyWebLogin,
    drainSpotifyWebRedirect,
    forceSpotifyWebTokenRefresh,
    getSpotifyWebAccessToken,
    getSpotifyWebAuthorizeUrl,
    getSpotifyWebClientId,
    openSpotifyWebLoginPage,
    readSpotifyWebSession,
} from '@/services/onlineMusic/spotifyWeb/spotifyWebAuth';
import { navigateThisTabTo } from '@/utils/system/outsideLink';
import { spotifyWebProvider } from '@/services/onlineMusic/spotifyWeb/spotifyWebProvider';
import { tokenResponse } from './fixtures';

// jsdom 的 window.location.assign 不能被 spy（不可配置的属性），所以同标签页
// 跳转走 `outsideLink` 的 `navigateThisTabTo`，这里只替掉它，其余保持原样。
vi.mock('@/utils/system/outsideLink', async (importOriginal) => {
    const original = await importOriginal<typeof import('@/utils/system/outsideLink')>();
    return { ...original, navigateThisTabTo: vi.fn() };
});

// Browser-direct PKCE: verifier/challenge generation, the authorize URL, the redirect
// drain and token refresh — all with a fake Client ID and mocked fetch, never a real
// request, login or account.
describe('Spotify Web browser-direct PKCE', () => {
    const seedSession = (overrides: Record<string, unknown> = {}) => {
        localStorage.setItem('online_provider:spotifyWeb:session', JSON.stringify({
            accessToken: 'fake-access-token',
            refreshToken: 'fake-refresh-token',
            expiresAtMs: Date.now() + 3_600_000,
            product: 'premium',
            ...overrides,
        }));
    };

    const jsonResponse = (status: number, body: unknown) => ({
        ok: status >= 200 && status < 300,
        status,
        text: async () => JSON.stringify(body),
        headers: { get: () => null },
    });

    beforeEach(() => {
        vi.stubEnv('VITE_SPOTIFY_CLIENT_ID', 'fake-client-id');
        vi.stubGlobal('fetch', vi.fn());
        vi.mocked(navigateThisTabTo).mockClear();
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

    it('reads the Client ID from the environment and refuses to start a login without one', async () => {
        expect(getSpotifyWebClientId()).toBe('fake-client-id');
        vi.stubEnv('VITE_SPOTIFY_CLIENT_ID', '');
        await expect(createSpotifyWebLogin()).rejects.toMatchObject({ code: 'unavailable', providerId: 'spotifyWeb' });
    });

    it('generates a verifier and challenge in the shape the PKCE tutorial specifies', async () => {
        const { key, challenge } = await createSpotifyWebLogin();
        expect(key).toMatch(/^[A-Za-z0-9]{32}$/);
        // SHA-256, base64url, no padding: 43 characters.
        expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
        const pkce = JSON.parse(localStorage.getItem('online_provider:spotifyWeb:pkce') ?? '{}') as { verifier: string; state: string };
        expect(pkce.verifier).toMatch(/^[A-Za-z0-9]{64}$/);
        expect(pkce.state).toBe(key);
        expect(checkSpotifyWebLogin(key)).toEqual({ state: 'waiting' });
        expect(checkSpotifyWebLogin('another-state')).toEqual({ state: 'expired' });
    });

    it('builds the authorize URL with the six scopes and this origin as the redirect URI', async () => {
        const { key, challenge } = await createSpotifyWebLogin();
        const url = new URL(getSpotifyWebAuthorizeUrl(key, challenge));
        expect(`${url.origin}${url.pathname}`).toBe('https://accounts.spotify.com/authorize');
        expect(url.searchParams.get('response_type')).toBe('code');
        expect(url.searchParams.get('client_id')).toBe('fake-client-id');
        expect(url.searchParams.get('scope')).toBe('streaming user-read-email user-read-private user-modify-playback-state playlist-read-private user-library-read');
        expect(url.searchParams.get('code_challenge_method')).toBe('S256');
        expect(url.searchParams.get('code_challenge')).toBe(challenge);
        // 回跳地址取运行时的 origin：PKCE 记录按 origin 存在 localStorage 里，
        // 回跳必须回到同一个 origin 才能换到 token。
        expect(url.searchParams.get('redirect_uri')).toBe(`${window.location.origin}/`);
        expect(url.searchParams.get('state')).toBe(key);
    });

    it('lets VITE_SPOTIFY_REDIRECT_URI override the no-window redirect fallback', async () => {
        // 后备值只在没有 window 的环境里用：模块加载时读一次环境变量。
        vi.stubEnv('VITE_SPOTIFY_REDIRECT_URI', 'https://music.example.com/');
        vi.resetModules();
        const fresh = await import('@/services/onlineMusic/spotifyWeb/spotifyWebAuth');
        expect(fresh.SPOTIFY_WEB_REDIRECT_URI).toBe('https://music.example.com/');
    });

    it('falls back to the production default when VITE_SPOTIFY_REDIRECT_URI is empty or blank', async () => {
        // 空串或纯空白都不算一次有效的覆盖：后备值沿用生产默认值。
        for (const stubbed of ['', '   ']) {
            vi.stubEnv('VITE_SPOTIFY_REDIRECT_URI', stubbed);
            vi.resetModules();
            const fresh = await import('@/services/onlineMusic/spotifyWeb/spotifyWebAuth');
            expect(fresh.SPOTIFY_WEB_REDIRECT_URI).toBe('https://folia-major-rho-topaz.vercel.app/');
        }
    });

    it('navigates this tab to the authorize page in the web build, and does not open a popup', async () => {
        const navigate = vi.mocked(navigateThisTabTo);
        const open = vi.fn();
        window.open = open as unknown as typeof window.open;
        const { key } = await createSpotifyWebLogin();
        await openSpotifyWebLoginPage(key);
        // 同标签页跳转：不需要手势、不会被 iOS Safari 的弹窗拦截挡掉。
        expect(navigate).toHaveBeenCalledTimes(1);
        expect(String(navigate.mock.calls[0]?.[0])).toContain('https://accounts.spotify.com/authorize?');
        expect(open).not.toHaveBeenCalled();
        await expect(openSpotifyWebLoginPage('another-state')).rejects.toMatchObject({ code: 'unavailable', providerId: 'spotifyWeb' });
        expect(navigate).toHaveBeenCalledTimes(1);
    });

    it('hands the authorize page to the system browser in the desktop build', async () => {
        const openExternalUrl = vi.fn().mockResolvedValue(undefined);
        (window as unknown as { electron: unknown }).electron = { openExternalUrl };
        const navigate = vi.mocked(navigateThisTabTo);
        const open = vi.fn();
        window.open = open as unknown as typeof window.open;
        try {
            const { key } = await createSpotifyWebLogin();
            await openSpotifyWebLoginPage(key);
            expect(openExternalUrl).toHaveBeenCalledTimes(1);
            expect(String(openExternalUrl.mock.calls[0]?.[0])).toContain('https://accounts.spotify.com/authorize?');
            expect(navigate).not.toHaveBeenCalled();
            expect(open).not.toHaveBeenCalled();
        } finally {
            delete (window as unknown as { electron?: unknown }).electron;
        }
    });

    it('ignores a page load that is not a Spotify callback', async () => {
        expect(await drainSpotifyWebRedirect()).toBe('none');
        expect(readSpotifyWebSession()).toBeNull();
    });

    it('reports a refused authorization and clears the PKCE record and the query', async () => {
        const { key } = await createSpotifyWebLogin();
        window.history.replaceState(null, '', `/?error=access_denied&state=${key}`);
        expect(await drainSpotifyWebRedirect()).toBe('denied');
        expect(window.location.search).toBe('');
        expect(localStorage.getItem('online_provider:spotifyWeb:pkce')).toBeNull();
        expect(readSpotifyWebSession()).toBeNull();
    });

    it('signals a refused authorization to the tab that started the login', async () => {
        const { key } = await createSpotifyWebLogin();
        window.history.replaceState(null, '', `/?error=access_denied&state=${key}`);
        expect(await drainSpotifyWebRedirect()).toBe('denied');
        expect(localStorage.getItem('online_provider:spotifyWeb:login-denied')).toBe(key);
        // The PKCE record lives in the shared localStorage, so the redirect tab
        // clearing it also ends the login in the tab that started it: no record
        // survives to read as waiting again.
        expect(localStorage.getItem('online_provider:spotifyWeb:pkce')).toBeNull();
        expect(checkSpotifyWebLogin(key)).toEqual({ state: 'expired' });
        expect(localStorage.getItem('online_provider:spotifyWeb:login-denied')).toBeNull();
        // The marker is consumed and the PKCE record is gone: the same login stays expired.
        expect(checkSpotifyWebLogin(key)).toEqual({ state: 'expired' });
    });

    it('declares a ten-minute login TTL so a slow browser round-trip still completes', () => {
        expect(spotifyWebProvider.auth?.getLoginTtlMs?.()).toBe(600000);
    });

    it('clears a stale login-denied marker when the login is cancelled', () => {
        localStorage.setItem('online_provider:spotifyWeb:login-denied', 'stale-state');
        cancelSpotifyWebLogin('stale-state');
        expect(localStorage.getItem('online_provider:spotifyWeb:login-denied')).toBeNull();
    });

    it('reports a callback whose state does not match the login that was started, instead of silently ignoring it', async () => {
        await createSpotifyWebLogin();
        window.history.replaceState(null, '', '/?code=fake-code&state=someone-elses-state');
        await expect(drainSpotifyWebRedirect()).rejects.toMatchObject({ code: 'invalid-response', providerId: 'spotifyWeb' });
        expect(window.location.search).toBe('');
        expect(readSpotifyWebSession()).toBeNull();
        expect(fetch).not.toHaveBeenCalled();
    });

    it('exchanges the callback code for tokens and stores the session', async () => {
        const { key } = await createSpotifyWebLogin();
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, tokenResponse()) as unknown as Response);
        window.history.replaceState(null, '', `/?code=fake-code&state=${key}`);
        expect(await drainSpotifyWebRedirect()).toBe('exchanged');
        expect(window.location.search).toBe('');
        expect(localStorage.getItem('online_provider:spotifyWeb:pkce')).toBeNull();
        const session = readSpotifyWebSession();
        expect(session).toMatchObject({ accessToken: 'fake-access-token', refreshToken: 'fake-refresh-token', product: null });
        expect(session!.expiresAtMs).toBeGreaterThan(Date.now());
        const call = vi.mocked(fetch).mock.calls[0];
        expect(call[0]).toBe('https://accounts.spotify.com/api/token');
        const body = new URLSearchParams(String(call[1]?.body ?? ''));
        expect(body.get('grant_type')).toBe('authorization_code');
        expect(body.get('code')).toBe('fake-code');
        expect(body.get('redirect_uri')).toBe(`${window.location.origin}/`);
        expect(body.get('client_id')).toBe('fake-client-id');
        expect(body.get('code_verifier')).toMatch(/^[A-Za-z0-9]{64}$/);
        expect(checkSpotifyWebLogin(key)).toEqual({ state: 'confirmed' });
    });

    it('still exchanges a code when the token answer carries the old four scopes', async () => {
        // 加 scope 不改换 token 的解析：旧账号在重新授权之前拿到的回答仍只有四个 scope，也要换成功。
        const { key } = await createSpotifyWebLogin();
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, tokenResponse({
            scope: 'streaming user-read-email user-read-private user-modify-playback-state',
        })) as unknown as Response);
        window.history.replaceState(null, '', `/?code=fake-code&state=${key}`);
        expect(await drainSpotifyWebRedirect()).toBe('exchanged');
        expect(readSpotifyWebSession()).toMatchObject({ accessToken: 'fake-access-token', refreshToken: 'fake-refresh-token' });
    });

    it('exchanges the callback code when the PKCE record came from another tab', async () => {
        // 回跳发生在新标签页：PKCE 记录只存在共享的 localStorage 里，发起登录那页的
        // sessionStorage 是空的——drain 只读共享存储也能换到 token。
        const { key } = await createSpotifyWebLogin();
        expect(sessionStorage.getItem('online_provider:spotifyWeb:pkce')).toBeNull();
        expect(localStorage.getItem('online_provider:spotifyWeb:pkce')).not.toBeNull();
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, tokenResponse()) as unknown as Response);
        window.history.replaceState(null, '', `/?code=fake-code&state=${key}`);
        expect(await drainSpotifyWebRedirect()).toBe('exchanged');
        expect(readSpotifyWebSession()).not.toBeNull();
        expect(localStorage.getItem('online_provider:spotifyWeb:pkce')).toBeNull();
    });

    it('keeps the login waiting while the code exchange is still in flight', async () => {
        // 回跳页换 token 的请求还没回来时，PKCE 记录还在：发起页的轮询读到
        // 'waiting'，不会因为记录没了而判 'expired'。
        const { key } = await createSpotifyWebLogin();
        let resolveExchange!: (value: unknown) => void;
        const exchangePending = new Promise(resolve => { resolveExchange = resolve; });
        vi.mocked(fetch).mockReturnValueOnce(exchangePending as unknown as Promise<Response>);
        window.history.replaceState(null, '', `/?code=fake-code&state=${key}`);
        const draining = drainSpotifyWebRedirect();
        expect(localStorage.getItem('online_provider:spotifyWeb:pkce')).not.toBeNull();
        expect(checkSpotifyWebLogin(key)).toEqual({ state: 'waiting' });
        resolveExchange(jsonResponse(200, tokenResponse()));
        expect(await draining).toBe('exchanged');
        expect(localStorage.getItem('online_provider:spotifyWeb:pkce')).toBeNull();
        expect(readSpotifyWebSession()).not.toBeNull();
        expect(checkSpotifyWebLogin(key)).toEqual({ state: 'confirmed' });
    });

    it('retries the code exchange once when the token service is briefly unreachable, then succeeds', async () => {
        const { key } = await createSpotifyWebLogin();
        vi.mocked(fetch)
            .mockRejectedValueOnce(new Error('fetch failed'))
            .mockResolvedValueOnce(jsonResponse(200, tokenResponse()) as unknown as Response);
        window.history.replaceState(null, '', `/?code=fake-code&state=${key}`);
        expect(await drainSpotifyWebRedirect()).toBe('exchanged');
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
        expect(readSpotifyWebSession()).toMatchObject({ accessToken: 'fake-access-token', refreshToken: 'fake-refresh-token' });
    });

    it('reports the exchange failure instead of silently returning none when the token service stays unreachable', async () => {
        const { key } = await createSpotifyWebLogin();
        vi.mocked(fetch).mockRejectedValue(new Error('fetch failed'));
        window.history.replaceState(null, '', `/?code=fake-code&state=${key}`);
        await expect(drainSpotifyWebRedirect()).rejects.toMatchObject({ code: 'network', providerId: 'spotifyWeb' });
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(3);
        expect(readSpotifyWebSession()).toBeNull();
        expect(localStorage.getItem('online_provider:spotifyWeb:pkce')).toBeNull();
    });

    it('does not retry the code exchange when Spotify refuses the authorization itself', async () => {
        const { key } = await createSpotifyWebLogin();
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(400, { error: 'invalid_grant' }) as unknown as Response);
        window.history.replaceState(null, '', `/?code=fake-code&state=${key}`);
        await expect(drainSpotifyWebRedirect()).rejects.toMatchObject({ code: 'auth-required', providerId: 'spotifyWeb' });
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
        expect(readSpotifyWebSession()).toBeNull();
    });

    it('keeps the last account read with the session', async () => {
        seedSession({ user: { id: 'spotify-user-id', nickname: 'Listener', avatarUrl: 'https://example.com/avatar.jpg' } });
        expect(readSpotifyWebSession()).toMatchObject({
            user: { id: 'spotify-user-id', nickname: 'Listener', avatarUrl: 'https://example.com/avatar.jpg' },
        });
        seedSession({ user: { nickname: 'No id here' } });
        expect(readSpotifyWebSession()?.user).toBeUndefined();
    });

    it('hands out the stored access token while it is valid, and null when signed out', async () => {
        expect(await getSpotifyWebAccessToken()).toBeNull();
        seedSession();
        expect(await getSpotifyWebAccessToken()).toBe('fake-access-token');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('refreshes an expiring token and keeps the old refresh token when none is returned', async () => {
        seedSession({ expiresAtMs: Date.now() + 10_000 });
        vi.mocked(fetch).mockResolvedValueOnce(
            jsonResponse(200, tokenResponse({ access_token: 'fresh-access-token', refresh_token: undefined })) as unknown as Response,
        );
        expect(await getSpotifyWebAccessToken()).toBe('fresh-access-token');
        const session = readSpotifyWebSession();
        expect(session).toMatchObject({ accessToken: 'fresh-access-token', refreshToken: 'fake-refresh-token' });
        const body = new URLSearchParams(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body ?? ''));
        expect(body.get('grant_type')).toBe('refresh_token');
        expect(body.get('refresh_token')).toBe('fake-refresh-token');
    });

    it('refreshes only once when a forced refresh races a token read', async () => {
        seedSession({ expiresAtMs: Date.now() + 10_000 });
        vi.mocked(fetch).mockResolvedValue(jsonResponse(200, tokenResponse({ access_token: 'fresh-access-token' })) as unknown as Response);
        const [forced, read] = await Promise.all([forceSpotifyWebTokenRefresh(), getSpotifyWebAccessToken()]);
        expect(forced).toBe('fresh-access-token');
        expect(read).toBe('fresh-access-token');
        const refreshCalls = vi.mocked(fetch).mock.calls.filter((call) => {
            const body = new URLSearchParams(String(call[1]?.body ?? ''));
            return body.get('grant_type') === 'refresh_token';
        });
        expect(refreshCalls).toHaveLength(1);
    });

    it('clears the session when the refresh token is dead, and keeps it when the token service is unreachable', async () => {
        seedSession({ expiresAtMs: Date.now() - 1_000 });
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(400, { error: 'invalid_grant' }) as unknown as Response);
        expect(await getSpotifyWebAccessToken()).toBeNull();
        expect(readSpotifyWebSession()).toBeNull();

        seedSession({ expiresAtMs: Date.now() - 1_000 });
        vi.mocked(fetch).mockRejectedValueOnce(new Error('fetch failed'));
        await expect(getSpotifyWebAccessToken()).rejects.toMatchObject({ code: 'network', providerId: 'spotifyWeb' });
        expect(readSpotifyWebSession()).not.toBeNull();
    });

    it('clears the session and the PKCE record on logout', async () => {
        seedSession();
        await createSpotifyWebLogin();
        clearSpotifyWebSession();
        clearSpotifyWebPkce();
        expect(readSpotifyWebSession()).toBeNull();
        expect(localStorage.getItem('online_provider:spotifyWeb:pkce')).toBeNull();
    });
});
