// src/services/onlineMusic/spotifyWeb/spotifyWebAuth.ts
// Spotify Web 的浏览器直连 PKCE 授权（路线 B）：没有后端，token 直接放在浏览器里。
//
// 流程：`createSpotifyWebLogin` 用 WebCrypto 生成 PKCE verifier / challenge 与一个
// state，verifier 存在 localStorage；`openSpotifyWebLoginPage` 打开 Spotify 的授权页
// （桌面版交给系统浏览器，网页版直接在本标签页跳转——`window.open` 在 iOS Safari
// 上会被弹窗拦截挡掉，见 `openSpotifyWebLoginPage`）；Spotify 回跳到这次运行的
// origin 根路径并带 `?code=…&state=…`，应用启动时 `drainSpotifyWebRedirect` 读到它
// 并向 `accounts.spotify.com/api/token` 换 token。回跳地址取运行时的 origin（不是
// 写死的生产地址），因为 PKCE 记录按 origin 存在 localStorage 里，回跳必须回到
// 同一个 origin 才能换到 token；用前须把该 origin 登记进 Spotify 开发者应用。
// access token（1 小时）与 refresh token 经 storagePrimitives 存 localStorage，
// token 的值绝不写进日志；换不到新 token 时回到未登录。
//
// 信任边界：Client ID 是公开标识（不是密钥），可以出现在构建产物里；但 access /
// refresh token 在浏览器里，任何能读 localStorage 的页面脚本都能拿到——这是浏览器
// 直连路线的代价，换后端加密存放才能消除，见 `src/services/onlineMusic/README.md`。
// PKCE 的 verifier 也在 localStorage 里，但它单独换不到 token：换 token 还要一次
// 性授权码与匹配的 state，废弃的记录留在存储里也无害。

import type { LoginState } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';
import { getStoredString, removeStoredKey, setStoredString } from '../../../stores/storagePrimitives';
import { navigateThisTabTo, openOutsideLink, opensThroughDesktopApp } from '../../../utils/system/outsideLink';

/** Spotify 授权端点（accounts.spotify.com）。 */
export const SPOTIFY_WEB_ACCOUNTS_BASE = 'https://accounts.spotify.com';
/**
 * 回跳地址的后备值：只在没有 `window` 的环境（测试、服务端）里用。浏览器里
 * 回跳地址永远取当前页面的 origin（见 `getSpotifyWebRedirectUri`），换自定义
 * 域名不用改代码，但要把新域名的根路径登记进 Spotify 开发者应用的 Redirect
 * URIs，否则登录回跳会被 Spotify 拒绝。`VITE_SPOTIFY_REDIRECT_URI` 能改这个
 * 后备值；不设时沿用旧的生产域名。
 */
const readSpotifyWebRedirectUriFallback = (): string => {
    const viteEnv = typeof import.meta !== 'undefined' ? (import.meta as unknown as { env?: Record<string, string | undefined> }).env : undefined;
    const fromVite = viteEnv?.VITE_SPOTIFY_REDIRECT_URI?.trim();
    if (fromVite) return fromVite;
    if (typeof process !== 'undefined' && typeof process.env.VITE_SPOTIFY_REDIRECT_URI === 'string' && process.env.VITE_SPOTIFY_REDIRECT_URI.trim()) {
        return process.env.VITE_SPOTIFY_REDIRECT_URI.trim();
    }
    return 'https://folia-major-rho-topaz.vercel.app/';
};

export const SPOTIFY_WEB_REDIRECT_URI = readSpotifyWebRedirectUriFallback();

/**
 * 这次运行的回跳地址：当前页面的 origin 根路径。Spotify 只认开发者应用里
 * 登记过的回跳地址，且回跳必须回到 PKCE 记录所在的那一个 origin（localStorage
 * 按 origin 隔离）——写死生产地址时，在预览站上登录会回跳到生产站，那边的
 * localStorage 里没有这次登录的 PKCE 记录，换 token 换不到，登录永远等不到
 * 结果。所以用运行时的 origin，使用前须把该地址登记进 Spotify 开发者应用
 * （例如自定义域名或预览站的根路径）。
 */
export const getSpotifyWebRedirectUri = (): string => {
    if (typeof window !== 'undefined' && window.location?.origin) {
        return `${window.location.origin}/`;
    }
    return SPOTIFY_WEB_REDIRECT_URI;
};

/**
 * 权限：播放（Web Playback SDK 需要 `streaming`，启动播放的 Web API
 * 调用需要 `user-modify-playback-state`）、读邮箱与账号类型，再加只读的
 * 歌单与喜欢列表（`playlist-read-private`、`user-library-read`）。喜欢的
 * 歌写入另有 scope，本次只读，不申请。加 scope 后旧 token 不自动升级，
 * 账号须重新授权才有新权限。
 */
export const SPOTIFY_WEB_SCOPES = 'streaming user-read-email user-read-private user-modify-playback-state playlist-read-private user-library-read';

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
    /** `/v1/me` 上次读到的账号：`/v1/me` 一时读不到时拿它顶一下，登录不断。 */
    user?: SpotifyWebAccountUser;
}

/** 存在会话里的账号快照：只有 `/v1/me` 给过的 id、昵称和头像。 */
export interface SpotifyWebAccountUser {
    id: string;
    nickname: string;
    avatarUrl?: string;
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

const readSpotifyWebAccountUser = (value: unknown): SpotifyWebAccountUser | undefined => {
    if (typeof value !== 'object' || value === null) return undefined;
    const record = value as Record<string, unknown>;
    if (typeof record.id !== 'string' || !record.id) return undefined;
    return {
        id: record.id,
        nickname: typeof record.nickname === 'string' && record.nickname ? record.nickname : record.id,
        ...(typeof record.avatarUrl === 'string' && record.avatarUrl.startsWith('https://') ? { avatarUrl: record.avatarUrl } : {}),
    };
};

export const readSpotifyWebSession = (): SpotifyWebSession | null => {
    const raw = getStoredString(SESSION_STORAGE_KEY, '');
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw) as Partial<SpotifyWebSession>;
        if (typeof parsed.accessToken !== 'string' || !parsed.accessToken) return null;
        if (typeof parsed.refreshToken !== 'string' || !parsed.refreshToken) return null;
        if (typeof parsed.expiresAtMs !== 'number' || parsed.expiresAtMs <= 0) return null;
        const user = readSpotifyWebAccountUser(parsed.user);
        return {
            accessToken: parsed.accessToken,
            refreshToken: parsed.refreshToken,
            expiresAtMs: parsed.expiresAtMs,
            product: parsed.product === 'premium' || parsed.product === 'free' ? parsed.product : null,
            ...(user ? { user } : {}),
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

/** 把刚读到的账号记进会话：`/v1/me` 下次读不到时，登录还能靠它顶一下。 */
export const noteSpotifyWebAccountUser = (user: SpotifyWebAccountUser): void => {
    const session = readSpotifyWebSession();
    if (!session) return;
    writeSpotifyWebSession({ ...session, user });
};

const readSpotifyWebPkce = (): SpotifyWebPkce | null => {
    const raw = getStoredString(PKCE_STORAGE_KEY, '');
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
    setStoredString(PKCE_STORAGE_KEY, JSON.stringify(pkce));
};

export const clearSpotifyWebPkce = (): void => {
    removeStoredKey(PKCE_STORAGE_KEY);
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
        redirect_uri: getSpotifyWebRedirectUri(),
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
    const url = getSpotifyWebAuthorizeUrl(key, challenge);
    if (opensThroughDesktopApp()) {
        // 桌面版：把地址交给系统浏览器（普通链接会在应用自己的窗口里打开）。
        await openOutsideLink(url);
        return;
    }
    // 网页版：直接在本标签页跳转到 Spotify。`window.open` 在 iOS Safari 上会被
    // 弹窗拦截挡掉——从点登录到这里经过两次 WebCrypto 异步计算，早已不在点的
    // 那个手势里，`window.open` 返回 null，登录窗口就会报「无法打开浏览器」。
    // 同标签页跳转不需要手势、不会被拦截；PKCE 记录在 localStorage 里，回跳
    // 回来还在，`drainSpotifyWebRedirect` 会在启动时换 token。
    navigateThisTabTo(url);
};

/** Clear a stale login-denied marker left behind when a login round ends
 *  without the polling tab consuming it (logout / cancel). */
export const clearSpotifyWebLoginDenied = (): void => {
    removeStoredKey(LOGIN_DENIED_STORAGE_KEY);
};

export const checkSpotifyWebLogin = (key: string): LoginState => {
    if (readSpotifyWebSession()) return { state: 'confirmed' };
    // The refusal lands in the tab the redirect came back to: the redirect tab leaves
    // a marker in localStorage, and this tab consumes it once it matches its own login.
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

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

/** 换 token 时网络层瞬时失败（取不到授权服务、5xx）可以重试：授权码还没被用掉。4xx 是授权本身被拒，重试没有意义。 */
const isRetryableTokenError = (error: unknown): boolean =>
    error instanceof OnlineProviderError && error.code === 'network';
const EXCHANGE_ATTEMPTS = 3;
const EXCHANGE_RETRY_GAP_MS = 500;

const exchangeSpotifyWebCode = async (code: string, verifier: string): Promise<void> => {
    let lastError: unknown = null;
    for (let attempt = 0; attempt < EXCHANGE_ATTEMPTS; attempt += 1) {
        try {
            const exchanged = await postToken({
                grant_type: 'authorization_code',
                code,
                redirect_uri: getSpotifyWebRedirectUri(),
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
            return;
        } catch (error) {
            lastError = error;
            if (!isRetryableTokenError(error) || attempt === EXCHANGE_ATTEMPTS - 1) throw error;
            await sleep(EXCHANGE_RETRY_GAP_MS);
        }
    }
    throw lastError;
};

const clearRedirectQuery = (): void => {
    if (typeof window === 'undefined' || !window.history || typeof window.history.replaceState !== 'function') return;
    window.history.replaceState(null, '', window.location.pathname + window.location.hash);
};

/**
 * 应用启动时处理 Spotify 的授权回跳：读 URL 上的 `code` / `error` / `state`，
 * 无论成败都先把查询串清掉（code 只用一次，留在地址栏里会被刷新时重放）。
 * 返回 `'exchanged'`（已换到 token）、`'denied'`（用户在 Spotify 拒绝了授权）
 * 或 `'none'`（不是回跳）。回跳来了却完成不了（对不上这次登录、换 token 失败）
 * 时抛错，不悄悄回 `'none'`：调用方（账号层）会把失败记下来，登录窗口说得出
 * 卡在哪，而不是装作没登录过。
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
        // Leave the refusal in localStorage where the polling tab can find it,
        // keyed by the state it started with.
        if (state) setStoredString(LOGIN_DENIED_STORAGE_KEY, state);
        console.warn('[SpotifyWeb] Sign-in was refused at Spotify', error);
        return 'denied';
    }
    if (!code || !state) {
        throw new OnlineProviderError('invalid-response', 'Spotify Web sign-in callback was not usable', 'spotifyWeb');
    }
    const pkce = readSpotifyWebPkce();
    if (!pkce || pkce.state !== state) {
        console.warn('[SpotifyWeb] The sign-in callback did not match the sign-in that was started');
        throw new OnlineProviderError('invalid-response', 'Spotify Web sign-in callback did not match the sign-in that was started', 'spotifyWeb');
    }
    // 先换 token 再清 PKCE 记录：发起页每 2 秒轮询 checkLogin，换 token 的网络
    // 请求还没回来时记录还在，轮询读到 'waiting'；要是先清了，轮询会读到
    // 'expired'，登录明明要成了却被判失败。
    try {
        await exchangeSpotifyWebCode(code, pkce.verifier);
    } catch (exchangeError) {
        clearSpotifyWebPkce();
        console.warn('[SpotifyWeb] The sign-in code could not be exchanged', exchangeError);
        throw exchangeError;
    }
    clearSpotifyWebPkce();
    return 'exchanged';
};
