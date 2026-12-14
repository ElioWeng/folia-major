import { OnlineProviderError } from '../../../types/onlineMusic';
import type { ProviderErrorCode } from '../../../types/onlineMusic';
import type { BodianOperation, BodianParams, BodianResult, BodianSession } from 'bodian-music-api';
import { readProviderSessionValue, removeProviderSessionValue, writeProviderSessionValue } from '../providerStorage';
import { withLoginRequestLimit } from '../login/loginRequestLimit';
import { withOnlineRequestLimit } from '../failure/onlineRequestLimit';

// src/services/onlineMusic/bodian/bodianTransport.ts

export type { BodianOperation, BodianParams } from 'bodian-music-api';
export type BodianBridgeResult = BodianResult;

// What the bridge itself failing looks like (the main process threw).
// bodianFailure.ts tells it apart from a missing backend by the sentence.
export const BODIAN_BRIDGE_FAILED = 'Bodian desktop request failed';

// The Web build has no Bodian backend configured: Bodian cannot be used there at all.
export const BODIAN_API_BASE_MISSING = 'VITE_BODIAN_API_BASE is not configured';

export const BODIAN_OPERATIONS = [
    'search', 'song_detail', 'audio', 'lyrics', 'login_qr_key', 'login_qr_create', 'login_qr_check',
    'login_qr_cancel', 'login_status', 'logout', 'user_playlists', 'user_albums', 'liked_songs',
    'playlist_detail', 'playlist_tracks', 'album_detail', 'album_tracks', 'artist_detail',
    'artist_songs', 'artist_albums', 'recommendations', 'home_module', 'ai_playlist_detail',
    'personal_fm', 'like_song', 'playlist_tracks_add', 'playlist_tracks_del',
] as const;

// The requests a sign-in waits for. They get the sign-in's time limit; no other request does.
const LOGIN_REQUESTS: ReadonlySet<BodianOperation> = new Set(['login_qr_key', 'login_qr_create', 'login_qr_check']);

// The limit of a search request. A search is user-facing and interactive — the search page waits
// on it — so it gets the 15 s the other search transports use: without any limit a stalled
// connection left the search page spinning forever, because nothing ever settled the request.
export const BODIAN_SEARCH_REQUEST_LIMIT_MS = 15_000;

// The limit of a lyric request ('lyrics'). Lyrics are user-facing and interactive too — the
// player holds autoplay on them — and a lyric answer is a few kilobytes that normally arrives
// in seconds, so it gets the same 15 s as a search: without any limit a stalled connection
// left the lyric load unsettled forever (2026-12-09, China Mobile 5G: no lyrics for the whole
// 30 s trial, and playback itself held at 00:00 for about 20 s waiting on the load), because
// nothing ever settled the request.
export const BODIAN_LYRIC_REQUEST_LIMIT_MS = 15_000;

const ENDPOINTS: Record<BodianOperation, string> = {
    search: '/search',
    song_detail: '/song/detail',
    audio: '/audio',
    lyrics: '/lyrics',
    login_qr_key: '/login/qr/key',
    login_qr_create: '/login/qr/create',
    login_qr_check: '/login/qr/check',
    login_qr_cancel: '/login/qr/cancel',
    login_status: '/login/status',
    logout: '/logout',
    user_playlists: '/user/playlists',
    user_albums: '/user/albums',
    liked_songs: '/liked/songs',
    playlist_detail: '/playlist/detail',
    playlist_tracks: '/playlist/tracks',
    album_detail: '/album/detail',
    album_tracks: '/album/tracks',
    artist_detail: '/artist/detail',
    artist_songs: '/artist/songs',
    artist_albums: '/artist/albums',
    recommendations: '/recommendations',
    home_module: '/home/module',
    ai_playlist_detail: '/ai/playlist/detail',
    personal_fm: '/personal/fm',
    like_song: '/like/song',
    playlist_tracks_add: '/playlist/tracks/add',
    playlist_tracks_del: '/playlist/tracks/del',
};

const getWebApiBase = (): string => {
    const viteValue = typeof import.meta !== 'undefined' && import.meta.env.MODE !== 'test'
        ? String((import.meta as ImportMeta & { env?: Record<string, string> }).env.VITE_BODIAN_API_BASE || '')
        : '';
    const processValue = typeof process !== 'undefined'
        ? process.env.VITE_BODIAN_API_BASE || ''
        : '';
    const value = viteValue || processValue;
    return value.trim().replace(/\/$/, '');
};

// 以 `/` 开头的 base 是本站的后端；其余是别人搭的实例，不带浏览器凭据过去：
// 跨域实例回 `Access-Control-Allow-Origin: *`，本来也带不上凭据。
const isSameOriginBase = (base: string): boolean => base.startsWith('/');

const isRecord = (value: unknown): value is Record<string, unknown> => (
    typeof value === 'object' && value !== null && !Array.isArray(value)
);

/** 后端信封里的会话：uid、token、user 全套才认，缺一项或对不上就按没有会话算。 */
const asBodianSession = (value: unknown): BodianSession | null => {
    if (!isRecord(value)) return null;
    const uid = value.uid;
    const token = value.token;
    const user = value.user;
    if (typeof uid !== 'string' || !/^[1-9]\d{0,19}$/.test(uid)) return null;
    if (typeof token !== 'string' || !token.trim()) return null;
    if (!isRecord(user) || user.id !== uid || typeof user.nickname !== 'string' || typeof user.avatarUrl !== 'string') return null;
    return { uid, token, user: { id: user.id, nickname: user.nickname, avatarUrl: user.avatarUrl } };
};

/** 存着的网页版会话：token、账号与公开资料分三个键放，缺一个就当没有。 */
const readWebSession = (): BodianSession | null => {
    const token = readProviderSessionValue('bodian', 'token');
    const userId = readProviderSessionValue('bodian', 'userid');
    const userJson = readProviderSessionValue('bodian', 'user');
    if (!token || !userId || !userJson) return null;
    let user: unknown;
    try {
        user = JSON.parse(userJson);
    } catch {
        return null;
    }
    return asBodianSession({ uid: userId, token, user });
};

/**
 * The one place the web session is written (registered for Dedicatus D604): the token and the
 * account id of a confirmed sign-in, as a whole pair, or the whole session cleared; the public
 * profile rides along under its own key. Only writes when the session actually changed, so a
 * QR poll that echoes the session back does not rewrite storage every two seconds.
 */
const rememberWebSession = (session: BodianSession | null): void => {
    const current = readWebSession();
    if (JSON.stringify(current) === JSON.stringify(session)) return;
    if (!session) {
        removeProviderSessionValue('bodian', 'token');
        removeProviderSessionValue('bodian', 'userid');
        removeProviderSessionValue('bodian', 'user');
        return;
    }
    writeProviderSessionValue('bodian', 'token', session.token);
    writeProviderSessionValue('bodian', 'userid', session.uid);
    writeProviderSessionValue('bodian', 'user', JSON.stringify(session.user));
};

// Reads a Web 429 Retry-After (delta seconds or HTTP date); anything unreadable is left out.
const readRetryAfterMs = (response: Response): number | undefined => {
    const raw = response.headers.get('Retry-After')?.trim();
    if (!raw) return undefined;
    if (/^\d+$/.test(raw)) {
        const ms = Number(raw) * 1000;
        return Number.isSafeInteger(ms) ? ms : undefined;
    }
    const date = Date.parse(raw);
    return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
};

/** 后端应答信封的形状：只读需要的字段，其余不管；不是对象时当作读不出。 */
interface BodianWebEnvelope {
    status?: unknown;
    body?: unknown;
    session?: unknown;
    error?: { code?: unknown; message?: unknown };
}

const asBodianWebEnvelope = (value: unknown): BodianWebEnvelope | null => (
    isRecord(value) ? value : null
);

/**
 * Turns a non-2xx Web answer into an OnlineProviderError. The wrapper only answers non-2xx
 * when the package did not answer at all (unknown operation, timeout, upstream down), so every
 * one of them stays `network`, its status in the sentence and the wait a 429 asks for.
 */
const toBodianWebHttpError = async (response: Response): Promise<OnlineProviderError> => {
    let responseBody: unknown;
    try {
        responseBody = await response.json();
    } catch {
        responseBody = undefined;
    }
    const error = asBodianWebEnvelope(responseBody)?.error;
    const code = typeof error?.code === 'string' ? error.code : undefined;
    return new OnlineProviderError(
        'network',
        `Bodian request failed: ${response.status}`,
        'bodian',
        code === undefined ? undefined : { errorCode: code },
        response.status,
        response.status === 429 ? readRetryAfterMs(response) : undefined,
    );
};

const BODIAN_WEB_ERROR_CODES: ReadonlySet<string> = new Set([
    'auth-required', 'unsupported', 'not-public', 'unavailable', 'not-playable', 'preview-only',
    'subscription-required', 'region-restricted', 'network', 'invalid-response',
]);

const asProviderErrorCode = (code: unknown): ProviderErrorCode => (
    typeof code === 'string' && BODIAN_WEB_ERROR_CODES.has(code) ? code as ProviderErrorCode : 'network'
);

/**
 * Routes one provider request through the Web backend. The session travels in the POST body,
 * never in the URL; the wrapper echoes the current session back in its envelope, and a null
 * there clears what is stored (the package dropped the session: the sign-in is gone).
 */
const requestBodianOnWeb = async <T = unknown>(operation: BodianOperation, params: BodianParams = {}): Promise<T> => {
    const base = getWebApiBase();
    if (!base) {
        throw new OnlineProviderError('unavailable', BODIAN_API_BASE_MISSING, 'bodian');
    }
    // Omni consumers request 150/1000-row batches; Bodian serves at most 100 and returns its own cursor.
    const boundedParams = Number.isSafeInteger(params.limit) && Number(params.limit) > 100
        ? { ...params, limit: 100 } : params;
    const send = async (signal?: AbortSignal): Promise<T> => {
        const response = await fetch(`${base}${ENDPOINTS[operation]}`, {
            method: 'POST',
            credentials: isSameOriginBase(base) ? 'same-origin' : 'omit',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ params: boundedParams, session: readWebSession() }),
            ...(signal ? { signal } : {}),
        });
        if (!response.ok) throw await toBodianWebHttpError(response);
        let payload: unknown;
        try {
            payload = await response.json();
        } catch (error) {
            throw new OnlineProviderError('invalid-response', `Bodian ${operation} returned an unreadable body`, 'bodian', error);
        }
        // A confirmation that arrives after the sign-in was stopped is dropped here, so
        // rememberWebSession below never writes (or clears) the session for it.
        signal?.throwIfAborted();
        const envelope = asBodianWebEnvelope(payload);
        if (!envelope) {
            throw new OnlineProviderError('invalid-response', `Bodian ${operation} returned an unreadable body`, 'bodian');
        }
        if (envelope.error) {
            rememberWebSession(asBodianSession(envelope.session));
            throw new OnlineProviderError(
                asProviderErrorCode(envelope.error.code),
                typeof envelope.error.message === 'string' ? envelope.error.message : 'Bodian request failed',
                'bodian',
            );
        }
        rememberWebSession(asBodianSession(envelope.session));
        return envelope.body as T;
    };
    // Every request made for a sign-in operation is limited, and so is a search: the search page
    // waits on it, and a stalled connection must fail with a retry instead of spinning forever.
    // So is a lyric request: the player holds autoplay on it.
    return LOGIN_REQUESTS.has(operation)
        ? withLoginRequestLimit(send)
        : operation === 'search' ? withOnlineRequestLimit(send, BODIAN_SEARCH_REQUEST_LIMIT_MS)
            : operation === 'lyrics' ? withOnlineRequestLimit(send, BODIAN_LYRIC_REQUEST_LIMIT_MS) : send();
};

export const getBodianTransportAvailability = () => {
    if (typeof window !== 'undefined' && typeof window.electron?.bodianRequest === 'function') {
        return { configured: true } as const;
    }
    return getWebApiBase()
        ? { configured: true } as const
        : { configured: false, reason: 'not-configured' as const };
};

export async function requestBodian<T = unknown>(operation: BodianOperation, params: BodianParams = {}): Promise<T> {
    if (typeof window !== 'undefined' && typeof window.electron?.bodianRequest === 'function') {
        // Omni consumers request 150/1000-row batches; Bodian serves at most 100 and returns its own cursor.
        const boundedParams = Number.isSafeInteger(params.limit) && Number(params.limit) > 100
            ? { ...params, limit: 100 } : params;
        // The bridge cannot be told to stop: past the limit its answer is no longer waited for.
        // A sign-in request gets the sign-in's limit, as on the Web: without one a hanging
        // desktop sign-in was waited for without end, and stopping the sign-in did not end
        // the wait either. Stopping or timing out only ends the wait here — the main process
        // runs the request to the end, and a confirmation that arrives after that is still
        // kept by its session repository; the account then shows at the next read of it.
        // Only a search gets the search limit: the search page waits on it. So does a lyric
        // request: the player holds autoplay on it.
        // The bridge is kept in a const so the closure below still sees the guard's narrowing.
        const bridge = window.electron;
        const send = async (): Promise<BodianBridgeResult> => {
            try { return await bridge.bodianRequest(operation, boundedParams); }
            catch (error) { throw new OnlineProviderError('network', BODIAN_BRIDGE_FAILED, 'bodian', error); }
        };
        const result = LOGIN_REQUESTS.has(operation)
            ? await withLoginRequestLimit(send)
            : operation === 'search'
                ? await withOnlineRequestLimit(send, BODIAN_SEARCH_REQUEST_LIMIT_MS)
                : operation === 'lyrics'
                    ? await withOnlineRequestLimit(send, BODIAN_LYRIC_REQUEST_LIMIT_MS)
                    : await send();
        // The package's code and sentence go on as they are: bodianFailure.ts says what they mean.
        if (!result.ok) throw new OnlineProviderError(result.error.code, result.error.message, 'bodian');
        return result.data as T;
    }
    return requestBodianOnWeb<T>(operation, params);
}
