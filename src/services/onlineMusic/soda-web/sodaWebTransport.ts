import { OnlineProviderError } from '../../../types/onlineMusic';
import type { LoginState, ProviderAvailability } from '../../../types/onlineMusic';
import { withLoginRequestLimit } from '../login/loginRequestLimit';
import { SODA_WEB_PROTECTED_ONLY, SODA_WEB_SIGNED_OUT } from './sodaWebFailure';
import { record } from './sodaWebNormalize';

// src/services/onlineMusic/soda-web/sodaWebTransport.ts
// The only place Soda Web requests are made. The backend is the guowenye service
// (an independent Node HTTP service, MIT, v1.0.0 — see UPSTREAMS.md): the browser
// never talks to the platform directly, it talks to that service at VITE_SODA_WEB_API_BASE,
// and the service talks to the platform's Luna / PC / share-page interfaces. No backend
// configured means every request still fails here with SODA_WEB_NEEDS_BACKEND and
// nothing is sent anywhere.
//
// Sessions: the backend keeps no account state — a login only returns a sessionid
// that the caller must present on every account call. That sessionid lives only in
// this module's memory (never localStorage, never logged); a page reload signs out.
// A server-side session bridge is still missing (see UPSTREAMS.md).
//
// Audio: the backend returns the audio address plus spade_a when the file is
// encrypted; Folia does not decrypt, so such a track fails as protected audio only
// (see sodaWebFailure.ts). The decrypt and download endpoints are never called.

// The operation names the backend must implement. Only the names are copied from the
// desktop adapter's operation table; no protocol, signing or session code comes with them.
export type SodaWebOperation =
    | 'search'
    | 'search_playlists'
    | 'song_detail'
    | 'audio'
    | 'lyrics'
    | 'check_tracks'
    | 'login_qr_key'
    | 'login_qr_create'
    | 'login_qr_check'
    | 'login_qr_cancel'
    | 'login_status'
    | 'logout';

export type SodaWebParams = Record<string, unknown>;

// What a request fails with while no backend is deployed. sodaWebFailure.ts tells it apart by this.
export const SODA_WEB_NEEDS_BACKEND = 'Soda Web needs a backend';

// The deployed backend's base URL, without a trailing slash. The Vite value is
// ignored while testing so the tests below decide it through process.env instead;
// the shape follows the sibling web transport.
export const getSodaWebApiBase = (): string => {
    const viteValue = typeof import.meta !== 'undefined' && import.meta.env?.MODE !== 'test'
        ? String((import.meta as ImportMeta & { env?: Record<string, string> }).env?.VITE_SODA_WEB_API_BASE || '')
        : '';
    const processValue = typeof process !== 'undefined'
        ? String(process.env?.VITE_SODA_WEB_API_BASE || '')
        : '';
    return (viteValue || processValue).trim().replace(/\/$/, '');
};

// Whether a backend is configured to try. A set address only says where to try, not
// that the service answers: the availability check is synchronous, so it cannot probe
// the backend's /health first. Same signal the sibling web transport uses.
export const getSodaWebTransportAvailability = (): ProviderAvailability => (
    getSodaWebApiBase()
        ? { configured: true }
        : { configured: false, reason: 'not-configured' }
);

// The sessionid the last confirmed QR login returned, and the QR codes this page
// created. Memory only: neither is persisted, and both are dropped on logout or reload.
let sodaWebSessionId: string | null = null;
const sodaWebQrCodes = new Map<string, { imageUrl: string }>();

const text = (value: unknown): string => value == null ? '' : String(value);
const stringParam = (params: SodaWebParams, key: string): string => text(params[key]);
const numberParam = (params: SodaWebParams, key: string, fallback: number): number => {
    const value = Number(params[key]);
    return Number.isFinite(value) ? value : fallback;
};

// The envelope the backend wraps every answer in: { code, message, data, trace_id }.
// code 0 is success; anything else arrives with a non-2xx HTTP status.
type SodaWebEnvelope = { code?: unknown; message?: unknown; data?: unknown };

const REQUEST_TIMEOUT_MS = 15000;

const networkError = (): OnlineProviderError => (
    new OnlineProviderError('network', 'Soda Web service could not be reached', 'soda-web')
);

// One request to the backend. Throws OnlineProviderError with the sentences
// sodaWebFailure.ts maps: 'Soda Web HTTP <status>' for HTTP failures, the signed-out
// sentence when the session is rejected, and the network sentence when the service
// cannot be reached at all.
async function fetchSodaWeb(path: string, init: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal } = {}): Promise<unknown> {
    const base = getSodaWebApiBase();
    if (!base) throw new OnlineProviderError('unavailable', SODA_WEB_NEEDS_BACKEND, 'soda-web');
    const controller = init.signal ? null : new AbortController();
    const timeout = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;
    let response: Response;
    try {
        response = await fetch(`${base}${path}`, {
            method: init.method ?? 'GET',
            headers: { 'Content-Type': 'application/json' },
            body: init.body === undefined ? undefined : JSON.stringify(init.body),
            signal: init.signal ?? controller?.signal,
        });
    } catch {
        throw networkError();
    } finally {
        if (timeout) clearTimeout(timeout);
    }
    let payload: SodaWebEnvelope;
    if (!response.ok) {
        // The status decides first: a non-JSON error body (an HTML page from a front
        // proxy, say) must not mask the status mapping by failing the parse below.
        if (response.status === 429) throw new OnlineProviderError('unavailable', 'Soda Web HTTP 429', 'soda-web', undefined, 429);
        if (response.status === 401 || response.status === 403) {
            sodaWebSessionId = null;
            throw new OnlineProviderError('auth-required', SODA_WEB_SIGNED_OUT, 'soda-web', undefined, response.status);
        }
        if (response.status >= 500) throw new OnlineProviderError('network', `Soda Web HTTP ${response.status}`, 'soda-web', undefined, response.status);
        throw new OnlineProviderError('invalid-response', `Soda Web HTTP ${response.status}`, 'soda-web', undefined, response.status);
    }
    try {
        payload = await response.json() as SodaWebEnvelope;
    } catch {
        throw new OnlineProviderError('invalid-response', 'Soda Web response was not usable', 'soda-web');
    }
    if (payload.code !== 0) {
        throw new OnlineProviderError('invalid-response', 'Soda Web request failed', 'soda-web', payload);
    }
    return payload.data;
}

const getPath = (path: string, query: Record<string, string>): string => {
    const params = new URLSearchParams(query);
    const suffix = params.toString();
    return suffix ? `${path}?${suffix}` : path;
};

// A page of the backend's normalized tracks or playlists, shaped like the provider
// layer expects. hasMore only trusts an explicit upstream flag; the backend's
// normalized search answers carry no cursor, so the next offset is just past this page.
const toPage = <T>(items: T[], offset: number, limit: number, upstream: unknown): { items: T[]; hasMore: boolean; nextOffset: number } => {
    const page = items.slice(0, Math.max(0, limit));
    return { items: page, hasMore: record(upstream).has_more === true, nextOffset: offset + page.length };
};

// Maps one provider operation onto the backend's REST endpoints. The endpoints the
// backend does not have stay unimplemented on purpose: check_tracks has no batch
// endpoint (per-track detail does not say whether a track plays), login_qr_cancel and
// logout are local only (the backend keeps no session to cancel).
export async function requestSodaWeb<T = unknown>(operation: SodaWebOperation, params: SodaWebParams = {}): Promise<T> {
    switch (operation) {
        case 'search': {
            // The plain /search answers with the raw PC body, whose shape the backend
            // does not document; /search/mixed is the same search, normalized.
            const data = record(await fetchSodaWeb(getPath('/search/mixed', {
                keywords: stringParam(params, 'query'), cursor: String(numberParam(params, 'offset', 0)),
            })));
            const tracks = Array.isArray(data.tracks) ? data.tracks : [];
            return toPage(tracks, numberParam(params, 'offset', 0), numberParam(params, 'limit', 30), data.upstream) as T;
        }
        case 'search_playlists': {
            const data = record(await fetchSodaWeb(getPath('/search/playlist', {
                keywords: stringParam(params, 'query'), cursor: String(numberParam(params, 'offset', 0)),
            })));
            const playlists = Array.isArray(data.playlists) ? data.playlists : [];
            return toPage(playlists, numberParam(params, 'offset', 0), numberParam(params, 'limit', 30), data.upstream) as T;
        }
        case 'song_detail': {
            return await fetchSodaWeb(getPath('/song/detail', { track_id: stringParam(params, 'id') })) as T;
        }
        case 'audio': {
            // /audio/info hands over the audio address plus spade_a when the file is
            // encrypted. Folia does not decrypt: an encrypted track fails here as
            // protected audio only, and the decrypt endpoints are never called.
            const data = record(await fetchSodaWeb(getPath('/audio/info', { track_id: stringParam(params, 'id') })));
            if (data.has_spade_a === true || (typeof data.spade_a === 'string' && data.spade_a !== '')) {
                throw new OnlineProviderError('unsupported', SODA_WEB_PROTECTED_ONLY, 'soda-web');
            }
            const url = typeof data.audio_url === 'string' ? data.audio_url : '';
            if (!url.startsWith('https://') && !url.startsWith('http://')) {
                throw new OnlineProviderError('not-playable', 'Soda Web gave no audio address for this song', 'soda-web');
            }
            return { url, fetchedAt: Date.now(), quality: stringParam(params, 'quality') || 'standard' } as T;
        }
        case 'lyrics': {
            return await fetchSodaWeb(getPath('/lyric', { track_id: stringParam(params, 'id') })) as T;
        }
        case 'check_tracks': {
            throw new OnlineProviderError('unsupported', 'Soda Web check_tracks has no endpoint in this backend', 'soda-web');
        }
        case 'login_qr_key': {
            // The QR code and its token come back together; the image is kept here,
            // keyed by the token, until createQr asks for it.
            const data = record(await withLoginRequestLimit(signal => fetchSodaWeb('/auth/qrcode', { signal })));
            const token = text(data.token);
            const qrcode = text(data.qrcode);
            if (!token || !qrcode) throw new OnlineProviderError('invalid-response', 'Soda Web QR code was not usable', 'soda-web');
            sodaWebQrCodes.set(token, { imageUrl: qrcode });
            return { key: token } as T;
        }
        case 'login_qr_create': {
            const cached = sodaWebQrCodes.get(stringParam(params, 'key'));
            if (!cached) throw new OnlineProviderError('invalid-response', 'Soda Web QR code was not created in this page session', 'soda-web');
            return { imageUrl: cached.imageUrl } as T;
        }
        case 'login_qr_check': {
            // The upstream status strings are not documented beyond 'new'; the
            // documented signal for a confirmed login is the sessionid that comes
            // back with it, so only that confirms. Anything else keeps waiting.
            const data = record(await withLoginRequestLimit(signal => fetchSodaWeb('/auth/qrcode/status', {
                method: 'POST', body: { token: stringParam(params, 'key') }, signal,
            })));
            const sessionid = text(record(data.auth).sessionid);
            if (sessionid) {
                sodaWebSessionId = sessionid;
                sodaWebQrCodes.delete(stringParam(params, 'key'));
                return { state: 'confirmed' } satisfies LoginState as T;
            }
            return { state: 'waiting' } satisfies LoginState as T;
        }
        case 'login_qr_cancel': {
            sodaWebQrCodes.delete(stringParam(params, 'key'));
            return undefined as T;
        }
        case 'login_status': {
            if (!sodaWebSessionId) return null as T;
            const data = record(await fetchSodaWeb('/auth/me', { method: 'POST', body: { sessionid: sodaWebSessionId } }));
            return (record(data.profile).id ? data.profile : null) as T;
        }
        case 'logout': {
            sodaWebSessionId = null;
            sodaWebQrCodes.clear();
            return undefined as T;
        }
    }
}
