// src/services/onlineMusic/spotifyWeb/spotifyWebAuth.ts
// Spotify Web 的浏览器直连 PKCE 授权（路线 B）：没有后端，token 直接放在浏览器里。
//
// 流程：`createSpotifyWebLogin` 用 WebCrypto 生成 PKCE verifier / challenge 与一个
// state，verifier 只放 sessionStorage；`openSpotifyWebLoginPage` 打开 Spotify 的授权页；
// Spotify 回跳到部署域名根路径并带 `?code=…&state=…`，应用启动时
// `drainSpotifyWebRedirect` 读到它并向 `accounts.spotify.com/api/token` 换 token。
// access token（1 小时）与 refresh token 经 storagePrimitives 存 localStorage，
// token 的值绝不写进日志；换不到新 token 时回到未登录。
//
// 信任边界：Client ID 是公开标识（不是密钥），可以出现在构建产物里；但 access /
// refresh token 在浏览器里，任何能读 localStorage 的页面脚本都能拿到——这是浏览器
// 直连路线的代价，换后端加密存放才能消除，见 `src/services/onlineMusic/README.md`。

import type { LoginState } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';
import { getStoredString, removeStoredKey, setStoredString } from '../../../stores/storagePrimitives';
import { openOutsideLink } from '../../../utils/system/outsideLink';

/** Spotify 授权端点（accounts.spotify.com）。 */
export const SPOTIFY_WEB_ACCOUNTS_BASE = 'https://accounts.spotify.com';
/** 固定回跳地址：部署域名根路径，须与 Spotify 开发者应用里登记的一致。 */
export const SPOTIFY_WEB_REDIRECT_URI = 'https://folia-major-rho-topaz.vercel.app/';

/**
 * 权限最小集：播放（Web Playback SDK 需要 `streaming`，启动播放的 Web API
 * 调用需要 `user-modify-playback-state`）、读邮箱与账号类型。歌单/曲库不在
 * 框架的能力里，所以不申请 `playlist-*` / `user-library-*`。
 */
export const SPOTIFY_WEB_SCOPES = 'streaming user-read-email user-read-private user-modify-playback-state';

export const SPOTIFY_WEB_NEEDS_CLIENT_ID = 'Spotify Web needs a Client ID';

/** PKCE 与会话在存储里的键：沿用 providerStorage 的键形状。 */
const SESSION_STORAGE_KEY = 'online_provider:spotifyWeb:session';
const PKCE_STORAGE_KEY = 'online_provider:spotifyWeb:pkce';
/** 跨标签页的拒绝登录标记：回跳页写，发起登录的标签页在轮询里读到并消费。 */
const LOGIN_DENIED_STORAGE_KEY = 'online_provider:spotifyWeb:login-denied';

/** access token 提前 60 秒续期，避免临界过期。 */
const TOKEN_REFRESH_MARGIN_MS = 60_000;
/** PKCE verifier 按官方教程取 64 个字符；state 取 32 个字符。 */
const VERIFIER_LENGTH = 64;
const STATE_LENGTH = 32;

export interface SpotifyWebSession {
    accessToken: string;
    refreshToken: string;
    /** access token 的过期时间戳（毫秒）。 */
    expiresAtMs: number;
    /** `/v1/me` 返回的账号类型；没读到之前为 null。 */
    product: 'premium' | 'free' | null;
}

interface SpotifyWebPkce {
    verifier: string;
    state: string;
}

interface SpotifyWebTokenResponse {
    accessToken: string;
    refreshToken: string | null;
    expiresInSeconds: number;
}

const base64UrlEncode = (buffer: ArrayBuffer): string => {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    bytes.forEach((byte) => {
        binary += String.fromCharCode(byte);
    });
    return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
};

const readSessionStorage = (key: string): string | null => {
    if (typeof sessionStorage === 'undefined') return null;
    try {
        return sessionStorage.getItem(key);
    } catch {
        return null;
    }
};

const writeSessionStorage = (key: string, value: string): void => {
    if (typeof sessionStorage === 'undefined') return;
    try {
        sessionStorage.setItem(key, value);
    } catch {
        // sessionStorage 不可用（隐私模式等）：登录流程随后会因为读不到记录而过期。
    }
};

const clearSessionStorage = (key: string): void => {
    if (typeof sessionStorage === 'undefined') return;
    try {
        sessionStorage.removeItem(key);
    } catch {
        // 同上：清不掉也无妨，记录过期后会被忽略。
    }
};

const readTokenPayload = async (response: Response): Promise<unknown> => {
    const text = await response.text();
    if (!text) return null;
    try {
        return JSON.parse(text) as unknown;
    } catch {
        return null;
    }
};

const parseTokenResponse = (payload: unknown): SpotifyWebTokenResponse => {
    const record = (value: unknown): Record<string, unknown> =>
        typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
    const body = record(payload);
    const accessToken = typeof body.access_token === 'string' ? body.access_token : '';
    const refreshToken = typeof body.refresh_token === 'string' ? body.refresh_token : null;
    const expiresInSeconds = typeof body.expires_in === 'number' ? body.expires_in : 0;
    if (!accessToken || expiresInSeconds <= 0) {
        throw new OnlineProviderError(
            'invalid-response',
            'Spotify Web sign-in response was not usable',
            'spotifyWeb',
        );
    }
    return { accessToken, refreshToken, expiresInSeconds };
};

const postToken = async (body: Record<string, string>): Promise<SpotifyWebTokenResponse> => {
    let response: Response;
    try {
        response = await fetch(`${SPOTIFY_WEB_ACCOUNTS_BASE}/api/token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams(body),
        });
    } catch {
        throw new OnlineProviderError('network', 'Spotify Web sign-in could not be reached', 'spotifyWeb');
    }
    const payload = await readTokenPayload(response);
    if (!response.ok) {
        // 5xx 是授权服务自己出问题；其他 4xx 是授权被拒绝（比如 code 已用过）。
        throw new OnlineProviderError(
            response.status >= 500 ? 'network' : 'auth-required',
            response.status >= 500
                ? 'Spotify Web sign-in could not be reached'
                : 'Spotify Web sign-in was refused',
            'spotifyWeb',
            undefined,
            response.status,
        );
    }
    return parseTokenResponse(payload);
};

export const getSpotifyWebClientId = (): string =>
    typeof import.meta.env.VITE_SPOTIFY_CLIENT_ID === 'string'
        ? import.meta.env.VITE_SPOTIFY_CLIENT_ID.trim()
        : '';

export const isSpotifyWebConfigured = (): boolean => getSpotifyWebClientId().length > 0;

export const readSpotifyWebSession = (): SpotifyWebSession | null => {
    const raw = getStoredString(SESSION_STORAGE_KEY, '');
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw) as Partial<SpotifyWebSession>;
        if (typeof parsed.accessToken !== 'string' || !parsed.accessToken) return null;
        if (typeof parsed.refreshToken !== 'string' || !parsed.refreshToken) return null;
        if (typeof parsed.expiresAtMs !== 'number' || parsed.expiresAtMs <= 0) return null;
        return {
            accessToken: parsed.accessToken,
            refreshToken: parsed.refreshToken,
            expiresAtMs: parsed.expiresAtMs,
            product: parsed.product === 'premium' || parsed.product === 'free' ? parsed.product : null,
        };
    } catch {
        return null;
    }
};

const writeSpotifyWebSession = (session: SpotifyWebSession): void => {
    setStoredString(SESSION_STORAGE_KEY, JSON.stringify(session));
};

export const clearSpotifyWebSession = (): void => {
    removeStoredKey(SESSION_STORAGE_KEY);
};

export const noteSpotifyWebAccountProduct = (product: 'premium' | 'free' | null): void => {
    const session = readSpotifyWebSession();
    if (!session || session.product === product) return;
    writeSpotifyWebSession({ ...session, product });
};

const readSpotifyWebPkce = (): SpotifyWebPkce | null => {
    const raw = readSessionStorage(PKCE_STORAGE_KEY);
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw) as Partial<SpotifyWebPkce>;
        if (typeof parsed.verifier !== 'string' || !parsed.verifier) return null;
        if (typeof parsed.state !== 'string' || !parsed.state) return null;
        return { verifier: parsed.verifier, state: parsed.state };
    } catch {
        return null;
    }
};

const writeSpotifyWebPkce = (pkce: SpotifyWebPkce): void => {
    writeSessionStorage(PKCE_STORAGE_KEY, JSON.stringify(pkce));
};

export const clearSpotifyWebPkce = (): void => {
    clearSessionStorage(PKCE_STORAGE_KEY);
};

const generateSpotifyWebRandomString = (length: number): string => {
    if (typeof crypto === 'undefined' || typeof crypto.getRandomValues !== 'function') {
        throw new OnlineProviderError('unavailable', 'Spotify Web sign-in needs WebCrypto', 'spotifyWeb');
    }
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const values = new Uint8Array(length);
    crypto.getRandomValues(values);
    let result = '';
    values.forEach((value) => {
        result += alphabet[value % alphabet.length];
    });
    return result;
};

const spotifyWebCodeChallenge = async (verifier: string): Promise<string> => {
    if (typeof crypto === 'undefined' || !crypto.subtle || typeof crypto.subtle.digest !== 'function') {
        throw new OnlineProviderError('unavailable', 'Spotify Web sign-in needs WebCrypto', 'spotifyWeb');
    }
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    return base64UrlEncode(digest);
};

export const getSpotifyWebAuthorizeUrl = (state: string, challenge: string): string => {
    const params = new URLSearchParams({
        response_type: 'code',
        client_id: getSpotifyWebClientId(),
        scope: SPOTIFY_WEB_SCOPES,
        code_challenge_method: 'S256',
        code_challenge: challenge,
        redirect_uri: SPOTIFY_WEB_REDIRECT_URI,
        state,
    });
    return `${SPOTIFY_WEB_ACCOUNTS_BASE}/authorize?${params.toString()}`;
};

/**
 * 开始一次登录：生成 PKCE 记录并返回会话 key（即 state）。登录会话由
 * `providerLoginSession` 轮询 `checkSpotifyWebLogin(key)` 推进。
 */
export const createSpotifyWebLogin = async (): Promise<{ key: string; challenge: string }> => {
    if (!isSpotifyWebConfigured()) {
        throw new OnlineProviderError('unavailable', SPOTIFY_WEB_NEEDS_CLIENT_ID, 'spotifyWeb');
    }
    const verifier = generateSpotifyWebRandomString(VERIFIER_LENGTH);
    const challenge = await spotifyWebCodeChallenge(verifier);
    const state = generateSpotifyWebRandomString(STATE_LENGTH);
    writeSpotifyWebPkce({ verifier, state });
    return { key: state, challenge };
};

/** 打开 Spotify 授权页：只在 `startLogin` 刚建好的那次登录上有效。 */
export const openSpotifyWebLoginPage = async (key: string): Promise<void> => {
    if (!isSpotifyWebConfigured()) {
        throw new OnlineProviderError('unavailable', SPOTIFY_WEB_NEEDS_CLIENT_ID, 'spotifyWeb');
    }
    const pkce = readSpotifyWebPkce();
    if (!pkce || pkce.state !== key) {
        throw new OnlineProviderError('unavailable', 'Spotify Web sign-in session is missing', 'spotifyWeb');
    }
    // The challenge is derived from the stored verifier, so it is recomputed here
    // rather than stored alongside it.
    const challenge = await spotifyWebCodeChallenge(pkce.verifier);
    await openOutsideLink(getSpotifyWebAuthorizeUrl(key, challenge));
};

/** Clear a stale login-denied marker left behind when a login round ends
 *  without the polling tab consuming it (logout / cancel). */
export const clearSpotifyWebLoginDenied = (): void => {
    removeStoredKey(LOGIN_DENIED_STORAGE_KEY);
};

export const checkSpotifyWebLogin = (key: string): LoginState => {
    if (readSpotifyWebSession()) return { state: 'confirmed' };
    // The refusal lands in the tab the redirect came back to, whose sessionStorage
    // the tab that started the login cannot read: the redirect tab leaves a marker
    // in localStorage, and this tab consumes it once it matches its own login.
    const denied = getStoredString(LOGIN_DENIED_STORAGE_KEY, '');
    if (denied && denied === key) {
        removeStoredKey(LOGIN_DENIED_STORAGE_KEY);
        return { state: 'expired' };
    }
    const pkce = readSpotifyWebPkce();
    if (!pkce || pkce.state !== key) return { state: 'expired' };
    return { state: 'waiting' };
};

export const cancelSpotifyWebLogin = (key: string): void => {
    const pkce = readSpotifyWebPkce();
    if (pkce && pkce.state === key) clearSpotifyWebPkce();
    clearSpotifyWebLoginDenied();
};

const refreshSpotifyWebSession = async (session: SpotifyWebSession): Promise<SpotifyWebSession | null> => {
    let refreshed: SpotifyWebTokenResponse;
    try {
        refreshed = await postToken({
            grant_type: 'refresh_token',
            refresh_token: session.refreshToken,
            client_id: getSpotifyWebClientId(),
        });
    } catch (error) {
        if (error instanceof OnlineProviderError && error.code === 'auth-required') {
            // refresh token 已死（被撤销或过期）：清掉会话，回到未登录。
            clearSpotifyWebSession();
            return null;
        }
        throw error;
    }
    const next: SpotifyWebSession = {
        accessToken: refreshed.accessToken,
        // 续期时 refresh token 可能不返回：沿用旧的。
        refreshToken: refreshed.refreshToken ?? session.refreshToken,
        expiresAtMs: Date.now() + refreshed.expiresInSeconds * 1000,
        product: session.product,
    };
    writeSpotifyWebSession(next);
    return next;
};

let refreshTask: Promise<SpotifyWebSession | null> | null = null;

/**
 * 续期的单次飞行：强制续期与过期续期共享同一次请求，失败时清空以便下次重试。
 */
const refreshSpotifyWebAccessToken = (session: SpotifyWebSession): Promise<SpotifyWebSession | null> => {
    if (!refreshTask) {
        refreshTask = refreshSpotifyWebSession(session).finally(() => {
            refreshTask = null;
        });
    }
    return refreshTask;
};

/** 强制续期一次：API 返回 401 时用，忽略过期时间。 */
export const forceSpotifyWebTokenRefresh = async (): Promise<string | null> => {
    const session = readSpotifyWebSession();
    if (!session) return null;
    const refreshed = await refreshSpotifyWebAccessToken(session);
    return refreshed ? refreshed.accessToken : null;
};

/**
 * 拿一个能用的 access token：没过期直接用，快过期或已过期时用 refresh token
 * 换一张；并发调用共享同一次续期。返回 null 表示未登录。
 */
export const getSpotifyWebAccessToken = async (): Promise<string | null> => {
    const session = readSpotifyWebSession();
    if (!session) return null;
    if (session.expiresAtMs - Date.now() > TOKEN_REFRESH_MARGIN_MS) return session.accessToken;
    const refreshed = await refreshSpotifyWebAccessToken(session);
    return refreshed ? refreshed.accessToken : null;
};

const exchangeSpotifyWebCode = async (code: string, verifier: string): Promise<void> => {
    const exchanged = await postToken({
        grant_type: 'authorization_code',
        code,
        redirect_uri: SPOTIFY_WEB_REDIRECT_URI,
        client_id: getSpotifyWebClientId(),
        code_verifier: verifier,
    });
    const session: SpotifyWebSession = {
        accessToken: exchanged.accessToken,
        refreshToken: exchanged.refreshToken ?? '',
        expiresAtMs: Date.now() + exchanged.expiresInSeconds * 1000,
        product: null,
    };
    if (!session.refreshToken) {
        // 授权码换 token 必须带 refresh token，否则下次打开页面就得重新登录。
        throw new OnlineProviderError('invalid-response', 'Spotify Web sign-in response was not usable', 'spotifyWeb');
    }
    writeSpotifyWebSession(session);
};

const clearRedirectQuery = (): void => {
    if (typeof window === 'undefined' || !window.history || typeof window.history.replaceState !== 'function') return;
    window.history.replaceState(null, '', window.location.pathname + window.location.hash);
};

/**
 * 应用启动时处理 Spotify 的授权回跳：读 URL 上的 `code` / `error` / `state`，
 * 无论成败都先把查询串清掉（code 只用一次，留在地址栏里会被刷新时重放）。
 * 返回 `'exchanged'`（已换到 token）、`'denied'`（用户在 Spotify 拒绝了授权）
 * 或 `'none'`（不是回跳，或回跳对不上这次登录）。
 */
export const drainSpotifyWebRedirect = async (): Promise<'exchanged' | 'denied' | 'none'> => {
    if (typeof window === 'undefined') return 'none';
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const error = params.get('error');
    const state = params.get('state');
    if (!code && !error) return 'none';
    clearRedirectQuery();
    if (error) {
        clearSpotifyWebPkce();
        // The tab that started the login cannot see this tab's sessionStorage: leave
        // the refusal where its poll can find it, keyed by the state it started with.
        if (state) setStoredString(LOGIN_DENIED_STORAGE_KEY, state);
        console.warn('[SpotifyWeb] Sign-in was refused at Spotify', error);
        return 'denied';
    }
    if (!code || !state) return 'none';
    const pkce = readSpotifyWebPkce();
    if (!pkce || pkce.state !== state) {
        console.warn('[SpotifyWeb] The sign-in callback did not match the sign-in that was started');
        return 'none';
    }
    clearSpotifyWebPkce();
    try {
        await exchangeSpotifyWebCode(code, pkce.verifier);
    } catch (exchangeError) {
        console.warn('[SpotifyWeb] The sign-in code could not be exchanged', exchangeError);
        return 'none';
    }
    return 'exchanged';
};
