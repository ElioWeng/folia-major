import { NoCopyrightRecommendation, SongPrivilege, SongResult } from "../../../types";
import { readProviderSessionValue, removeProviderSessionValue, writeProviderSessionValue } from '../providerStorage';
import { OnlineProviderError } from '../../../types/onlineMusic';
import type { PersonalFmRequestOptions, ProviderSongAvailability } from '../../../types/onlineMusic';
import { withRegisteredLoginRequest } from '../login/loginRequestLimit';
import { OnlineRequestTimeout, withOnlineRequestLimit } from '../failure/onlineRequestLimit';
import { errorFields } from '../../../utils/errorText';

type UnavailableSongReplacement = {
  replacementSong: SongResult;
  replacementSongId: number;
  typeDesc?: string;
};

// What a search answer (`cloudSearch`, `legacySearch`) carries, as far as the provider
// reads it. A real empty answer is `result: { songCount: 0 }` with no songs list
// (measured 2026-12-11); a missing result object is a different, untrusted shape.
export interface NeteaseSearchAnswer {
  code?: unknown;
  privileges?: unknown;
  result?: {
    songs?: unknown[];
    albums?: unknown[];
    playlists?: unknown[];
    songCount?: unknown;
    albumCount?: unknown;
    playlistCount?: unknown;
    privileges?: unknown;
  } | null;
}

// Robustly check for environment variable, falling back if undefined
let API_BASE: string | null = null;
let songCopyrightRecommendationApiSupported: boolean | null = null;

const getElectronBridge = () => {
  if (typeof window === 'undefined' || !window) {
    return null;
  }

  return (window as any).electron ?? null;
};

const isElectronRuntime = () =>
  Boolean(getElectronBridge() && typeof getElectronBridge()?.getNeteasePort === 'function');

// 网页版同源代理的浏览器可见路径：中性名，不含平台名。2026-12-15 Ma 关 VPN
// 中国移动 5G 无痕多次实测旧路径 /api/netease 的二维码/搜歌无响应假空，而
// 其他平台快；外部 rewrite、Edge PoP、iad1 区域、请求头、排队、限时
// 都已排除，疑似大陆路径对旧路径关键词过滤，故改名验证。服务端旧路径
// rewrite 保留兼容（vercel.json），客户端不再请求它。
export const NETEASE_SAME_ORIGIN_API_BASE = '/api/music-data';

// 旧同源路径，只作下面映射的匹配字面量，客户端不再请求它。
const LEGACY_SAME_ORIGIN_API_BASE = '/api/netease';

// 同源代理转发的上游实例（api-ts/netease.ts 的 DEFAULT_NETEASE_UPSTREAM）。
// 2026-12-15 部署后查线上包发现 Preview 的 VITE_NETEASE_API_BASE 实际是这个
// 上游的绝对地址、不是旧同源路径：不映射的话浏览器直连上游域名、根本不走
// 同源代理，改名对手机实测毫无作用。故把这个确切地址也映射为同源新路径
// （后端不变，代理本就转发到它）；其他自建实例地址原样保留。
const PROXY_UPSTREAM_ORIGIN = 'https://api-enhanced-pied-rho.vercel.app';

/**
 * 把配置的 VITE_NETEASE_API_BASE 折算成实际请求地址：
 * 未配置时默认同源 /api/music-data；旧同源路径（带尾斜杠、首尾空白、或同源
 * 绝对地址的路径部分）与代理上游的确切地址映射为新路径——部署环境变量里
 * 可能还留着旧值（2026-12-01 曾改），不改环境变量也要走新路径；其余值（桌面/本地的
 * http://localhost:3000、Playwright 的 mock 地址、自建实例）原样保留，
 * 只去掉尾斜杠，免得拼出双斜杠。
 */
export const resolveNeteaseClientApiBase = (configured: string | null | undefined): string => {
  const value = typeof configured === 'string' ? configured.trim().replace(/\/+$/, '') : '';
  if (!value) return NETEASE_SAME_ORIGIN_API_BASE;
  if (value === LEGACY_SAME_ORIGIN_API_BASE) return NETEASE_SAME_ORIGIN_API_BASE;
  try {
    const url = new URL(value);
    if (url.pathname.replace(/\/+$/, '') === LEGACY_SAME_ORIGIN_API_BASE) {
      return `${url.origin}${NETEASE_SAME_ORIGIN_API_BASE}`;
    }
    if (url.origin === PROXY_UPSTREAM_ORIGIN && url.pathname.replace(/\/+$/, '') === '') {
      return NETEASE_SAME_ORIGIN_API_BASE;
    }
  } catch {
    // 不是绝对地址：相对路径原样用。
  }
  return value;
};

const getConfiguredApiBase = (): string => {
  const viteEnv = typeof import.meta !== 'undefined'
    ? (import.meta as { env?: Record<string, unknown> }).env
    : undefined;
  if (viteEnv && typeof viteEnv.VITE_NETEASE_API_BASE === 'string' && viteEnv.VITE_NETEASE_API_BASE) {
    return resolveNeteaseClientApiBase(viteEnv.VITE_NETEASE_API_BASE);
  }

  if (typeof process !== 'undefined' && typeof process.env.VITE_NETEASE_API_BASE === 'string' && process.env.VITE_NETEASE_API_BASE) {
    return resolveNeteaseClientApiBase(process.env.VITE_NETEASE_API_BASE);
  }

  return resolveNeteaseClientApiBase(null);
};

/** 网页版实际请求的远端 API 地址（自检与诊断报告用）；桌面版走内嵌后端，返回 null。 */
export const getNeteaseRemoteApiBase = (): string | null => (isElectronRuntime() ? null : getConfiguredApiBase());

// Thrown (as the error's `code`, and at the start of its message) when the Electron backend is not
// listening, so it stays distinguishable from an ordinary request failure. The message carries the
// backend's own status and error, which is what the QR login timeline needs to say why.
export const NETEASE_API_UNAVAILABLE = 'NETEASE_API_UNAVAILABLE';

// Marked the error when the web build had no API base configured (VITE_NETEASE_API_BASE). Since
// 2026-12-15 an unset base defaults to the same-origin proxy (`resolveNeteaseClientApiBase`), so nothing
// throws this any more; the code stays so failure classification still recognises it in older
// diagnostics.
export const NETEASE_API_BASE_MISSING = 'NETEASE_API_BASE_MISSING';

/** The Electron backend is not listening (`getApiBase`). */
export const isNeteaseApiUnavailable = (error: unknown): boolean => (
  (error as { code?: unknown } | null)?.code === NETEASE_API_UNAVAILABLE
);

/** The request never reached the API: `fetchWithCreds` marks such an error; a bare fetch throws a TypeError. */
export const isNeteaseNetworkFailure = (error: unknown): boolean => (
  (error as { networkFailure?: unknown } | null)?.networkFailure === true
  || (error instanceof TypeError && /fetch/i.test(error.message))
);

// Thrown when the Electron backend could not start because the network is down (it had no stored key
// to start without). Read as "cannot reach NetEase", not as a stopped service: the backend starts
// again when a request next needs it, so restarting Folia is not the way out.
export const NETEASE_API_OFFLINE = 'NETEASE_API_OFFLINE';

// Thrown for a sign-in request the local backend answered with an HTTP error, so the sign-in stops at
// that step. The backend answers 502 when it cannot reach NetEase; `answer` holds NetEase's code and words.
export class NeteaseLoginHttpError extends Error {
  constructor(readonly httpStatus: number, readonly answer: unknown) {
    super(`The NetEase API answered the sign-in request with HTTP ${httpStatus}`);
    this.name = 'NeteaseLoginHttpError';
  }
}

// The HTTP status of each answer that came with an error status. The local backend answers 502 when it
// could not reach NetEase (util/request.js); NetEase's own code 502 comes with 200, so only the status
// tells the two apart. The answer itself is still what the caller reads.
const errorStatuses = new WeakMap<object, number>();
export const httpErrorStatusOf = (answer: unknown): number | undefined => (
  typeof answer === 'object' && answer !== null ? errorStatuses.get(answer) : undefined
);

// Whether each answer's request carried a session (a stored login cookie or a fresh anonymous
// one). A search that went out without one and came back empty says nothing about whether
// songs exist: the request may have gone out unidentified because the anonymous registration
// just before it failed, and the backend may have refused it for want of an identity. The
// provider reads this back before calling an empty answer "no results". Answers that did not
// come from fetchWithCreds have no entry, which reads as unknown, not as "no session".
const answerHadSession = new WeakMap<object, boolean>();
export const neteaseAnswerHadSession = (answer: unknown): boolean | undefined => (
  typeof answer === 'object' && answer !== null ? answerHadSession.get(answer) : undefined
);

// The limit of the requests for a song's address and a collection's tracks. The local backend gives its
// own calls to NetEase no time limit (util/request.js sets one only when a request asks for it), and a
// playlist page is two of them in a row (module/playlist_track_all.js: playlist/detail, then song/detail).
// There is no worst case of its own to stay above, so each of the two gets half a minute.
export const NETEASE_ONLINE_REQUEST_LIMIT_MS = 60_000;

// The limit of a search request (`cloudSearch`) together with the anonymous registration it may
// need first: the two share it, so a slow registration leaves the request only what is left.
// A search is user-facing and interactive — the search page waits on it — so it gets the 15 s the
// other search transports use, not the 60 s above: without any limit a stalled connection left the
// search page spinning forever (2026-12-09, China Mobile 5G, 70+ s with no result and no error),
// because nothing ever settled the request.
export const NETEASE_SEARCH_REQUEST_LIMIT_MS = 15_000;

// The limit of a lyric request (`getLyric`, `getChorus`, `getCloudLyric`) and the anonymous
// registration it may need first. Lyrics are user-facing and interactive too — the player holds
// autoplay on them — and a lyric answer is a few kilobytes that normally arrives in about 2 s,
// so it gets the same 15 s as a search: without any limit a stalled connection left the lyric
// load unsettled forever (2026-12-09, China Mobile 5G: no lyrics for the whole 30 s trial, and
// playback itself held at 00:00 for about 20 s waiting on the load), because nothing ever
// settled the request.
export const NETEASE_LYRICS_REQUEST_LIMIT_MS = 15_000;

// The limit of the home feed's requests (personal FM, daily songs, recommended collections),
// the explore page's (home blocks, daily playlists, charts, new songs and albums, hot
// playlists, similar songs), together with the anonymous registration they may need first:
// the wait for it and the request share the limit. The home
// page waits on them — `omni.getHomeFeed` settles only once all three have, and the explore
// page's first page only once its parts have — so a stalled one left the page spinning with
// nothing shown (2026-12-10, China Mobile 5G, 5+ s and still nothing; 2026-12-14, no VPN:
// the explore requests had no limit at all and the whole page waited on the slowest), because
// nothing ever settled the request. With the limit, a part that does not answer fails and
// the page shows the parts that did. Same 15 s as a search: home content is user-facing and
// interactive, and its answers normally arrive in about 2 s.
export const NETEASE_HOME_REQUEST_LIMIT_MS = 15_000;

const NETEASE_PORT_POLL_INTERVAL_MS = 250;
// Backstop only. The main process bounds every startup network call, so `starting` always resolves
// well inside this; the deadline exists so a wedged backend cannot hang a request forever.
const NETEASE_PORT_WAIT_TIMEOUT_MS = 45000;

const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

// The Electron backend no longer blocks window creation, so the renderer can outrun it. Wait while
// it is still starting, but return null the moment it reports a failure — the login modal turns
// that into a restart button rather than another opaque request error. A failure the main process
// marks as the network's (`offline`) is asked to start again, once per request: the network may be
// back by now. Whether a start is due is the main process's to decide (startsAgainWhenNeeded in
// electron/netease/neteaseApiStartup.cjs); still down, the port is 'offline'. `status` is the
// backend's own state where it gave no port, for the error to say why.
const waitForNeteasePort = async (bridge: any): Promise<{ port: number | 'offline' | null; status: ElectronNeteaseApiStatus | null }> => {
  const deadline = Date.now() + NETEASE_PORT_WAIT_TIMEOUT_MS;
  let askedAgain = false;

  for (;;) {
    const port = await bridge.getNeteasePort();
    if (Number.isInteger(port) && port > 0) return { port, status: null };

    let status = typeof bridge.getNeteaseApiStatus === 'function'
      ? await bridge.getNeteaseApiStatus()
      : null;
    if (status?.status === 'error' && status.offline === true) {
      if (askedAgain || typeof bridge.restartNeteaseApi !== 'function') return { port: 'offline', status };
      askedAgain = true;
      status = await bridge.restartNeteaseApi('needed');
      if (status?.status === 'error') return { port: status.offline === true ? 'offline' : null, status };
      // Running: the port is read again above. Starting (another start is under way): waited for.
      continue;
    }
    if (status?.status !== 'starting' || Date.now() >= deadline) return { port: null, status };

    await delay(NETEASE_PORT_POLL_INTERVAL_MS);
  }
};

const getApiBase = async (): Promise<string> => {
  // Deliberately uncached under Electron: the local server starts asynchronously and can be
  // restarted from the login modal on a fresh port. Caching the first answer used to pin the
  // renderer to the dead default port for the rest of the session, so every online feature kept
  // failing with a bare network error long after the backend recovered.
  if (isElectronRuntime()) {
    const { port, status } = await waitForNeteasePort(getElectronBridge());
    if (port === 'offline') {
      throw new Error(NETEASE_API_OFFLINE);
    }
    if (port === null) {
      const state = status?.status ?? 'unknown';
      throw Object.assign(
        new Error(`${NETEASE_API_UNAVAILABLE}: local NetEase API is ${state}${status?.error ? ` (${status.error})` : ''}`),
        { code: NETEASE_API_UNAVAILABLE },
      );
    }
    // 必须是 127.0.0.1 而不是 localhost：本地 API 只监听 IPv4 回环（见 electron/main.cjs 的 startApi），
    // 有公网 IPv6 的机器上 localhost 会先解析到 ::1。
    return `http://127.0.0.1:${port}`;
  }

  if (API_BASE) return API_BASE;

  // 未配置 VITE_NETEASE_API_BASE 时默认同源代理（resolveNeteaseClientApiBase），不再报“未配置”。
  API_BASE = getConfiguredApiBase();
  return API_BASE;
};

// A signal that aborts when either does: the caller's own (`options.signal`) and the time limit's.
const eitherSignal = (caller: AbortSignal | null | undefined, limit: AbortSignal): AbortSignal => {
  if (!caller) return limit;
  if (caller.aborted) return caller;
  const controller = new AbortController();
  const abort = (from: AbortSignal) => () => controller.abort(from.reason);
  caller.addEventListener('abort', abort(caller), { once: true });
  limit.addEventListener('abort', abort(limit), { once: true });
  return controller.signal;
};

// The anonymous registrations in flight, one per API base, each shared by every request to
// that base that needs an identity while it runs. Without sharing, a first visit's home feed,
// explore page and search each registered their own identity side by side (2026-12-14, China
// Mobile 5G, no VPN: the home page spun, the QR code took 32 s, a search found nothing in
// 13 s, while another platform answered at once) — several registrations queueing on one slow
// connection, each then writing its own cookie over the others'. One flight serves them all:
// the cookie is written once, by the flight itself, and every waiter carries the same
// identity. Keyed by base because the desktop backend can be restarted onto a fresh port
// (`getApiBase` is uncached there): a request to the new base must register through it at
// once, not wait on a flight to the old, possibly dead, one. No single waiter's abort or time
// limit cancels its flight (see `awaitAnonymousRegistration`): a search that loses a race, or
// one whose 15 s run out, stops waiting, and the registration still lands for the requests
// behind it instead of the next one starting the same slow registration from zero. A flight
// itself is bounded by the online limit, so it cannot hang without end; once it settles —
// landed, answered without a cookie, or failed — the next request to that base that still has
// no identity registers anew.
const anonymousRegistrations = new Map<string, Promise<string | null>>();
// Flights are numbered as they start, and only a flight newer than the last one that wrote
// may write: after a restart the old base's flight can still land late, and its identity must
// not replace the new base's one already stored. Its waiters still carry the cookie it got.
let anonymousRegistrationSeq = 0;
let anonymousRegistrationWrittenSeq = 0;

const registerAnonymousIdentity = (base: string): Promise<string | null> => {
  let flight = anonymousRegistrations.get(base);
  if (!flight) {
    anonymousRegistrationSeq += 1;
    const seq = anonymousRegistrationSeq;
    flight = (async (): Promise<string | null> => {
      const answer = await withOnlineRequestLimit(
        signal => fetch(`${base}/register/anonimous?timestamp=${Date.now()}`, { signal }).then(r => r.json()),
        NETEASE_ONLINE_REQUEST_LIMIT_MS,
      );
      if (answer && typeof answer.cookie === 'string' && answer.cookie) {
        const cookie: string = answer.cookie;
        if (seq > anonymousRegistrationWrittenSeq) {
          anonymousRegistrationWrittenSeq = seq;
          anonymousIdentityWriteCount += 1;
          writeProviderSessionValue('netease', 'anonymous_cookie', cookie);
        }
        return cookie;
      }
      return null;
    })();
    anonymousRegistrations.set(base, flight);
    const clear = () => { if (anonymousRegistrations.get(base) === flight) anonymousRegistrations.delete(base); };
    flight.then(clear, clear);
  }
  return flight;
};

// One waiter's wait for the shared registration: its own abort and its own time limit end the
// wait, never the flight. A wait that times out fails with OnlineRequestTimeout, as the
// registration's own limit used to; `reportedLimitMs` is the shared total `limitMs` is the
// remainder of, for the seconds that error names. The flight's own failure is handed over as
// it is.
const awaitAnonymousRegistration = (
  flight: Promise<string | null>,
  callerSignal: AbortSignal | null | undefined,
  limitMs: number | undefined,
  reportedLimitMs: number | undefined = limitMs,
): Promise<string | null> => {
  if (!callerSignal && limitMs === undefined) return flight;
  return new Promise<string | null>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      if (timer !== undefined) clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onAbort);
    };
    const abortReason = (): Error => (callerSignal?.reason instanceof Error
      ? callerSignal.reason
      : new DOMException('The operation was aborted.', 'AbortError'));
    const onAbort = () => { cleanup(); reject(abortReason()); };
    if (callerSignal?.aborted) { reject(abortReason()); return; }
    callerSignal?.addEventListener('abort', onAbort, { once: true });
    if (limitMs !== undefined) {
      timer = setTimeout(() => { cleanup(); reject(new OnlineRequestTimeout(reportedLimitMs ?? limitMs)); }, limitMs);
    }
    flight.then(
      cookie => { cleanup(); resolve(cookie); },
      (error: unknown) => { cleanup(); reject(error instanceof Error ? error : new Error(String(error))); },
    );
  });
};

// `limit`: the time limit the request gets; the wait for the local backend's port above is not
// counted. 'sign-in': one of the requests a sign-in waits for, with the sign-in's limit; an HTTP
// error answer to it throws NeteaseLoginHttpError instead of being read as an answer. 'online': a
// song's address or a collection's tracks, with the limit of online requests. 'search': a search
// request (`cloudSearch`), with the search limit above. 'lyrics': a lyric request (`getLyric`,
// `getChorus`, `getCloudLyric`), with the lyrics limit above. 'home': a home feed or explore
// request, with the home limit above. For 'search' and 'home' the wait for the anonymous
// registration the request may need first and the request itself share that one limit — a slow
// registration leaves the request only what is left of it, instead of the two stacking to about
// 30 s on a first visit. For 'lyrics' and 'online' each still gets its limit on its own.
// `searchBudgetMs` (search only): replaces the search limit as that shared total, for the
// empty-result retry in the provider, whose whole search is capped.
// A 'sign-in' request is registered from the call (withRegisteredLoginRequest), before the
// wait for the local backend's port: stopping the sign-in during that wait fails it at once
// and the request is never sent, instead of going out after the stop and a late 803 writing
// the cookie. The 20 s limit still starts at the send, so the port wait stays uncounted.
const fetchWithCreds = (endpoint: string, options: RequestInit = {}, limit?: 'sign-in' | 'online' | 'search' | 'lyrics' | 'home', searchBudgetMs?: number) => (
  limit === 'sign-in'
    ? withRegisteredLoginRequest((signal, startLimit) => fetchWithCredsInner(endpoint, options, limit, searchBudgetMs, signal, startLimit))
    : fetchWithCredsInner(endpoint, options, limit, searchBudgetMs)
);

const fetchWithCredsInner = async (endpoint: string, options: RequestInit, limit?: 'sign-in' | 'online' | 'search' | 'lyrics' | 'home', searchBudgetMs?: number, loginSignal?: AbortSignal, startLoginLimit?: () => void) => {
  const base = await getApiBase();
  // Stopped while waiting for the port above: nothing is sent.
  loginSignal?.throwIfAborted();
  // The shared deadline of a 'search' or 'home' request, from here (the base is known; the port
  // wait above is not counted) until its answer: registration wait plus send, one total.
  const sharedLimitMs = limit === 'search'
    ? searchBudgetMs ?? NETEASE_SEARCH_REQUEST_LIMIT_MS
    : limit === 'home' ? NETEASE_HOME_REQUEST_LIMIT_MS : undefined;
  const sharedStartedAt = Date.now();
  const sharedLeftMs = () => Math.max(1, (sharedLimitMs ?? 0) - (Date.now() - sharedStartedAt));
  const url = `${base}${endpoint}`;
  // Ensure we send credentials to persist session (cookies)
  const defaultOptions: RequestInit = {
    ...options,
    mode: 'cors',
  };

  // Selective Timestamp: Only for login, user, and playlist detail endpoints
  // as per request to avoid caching issues on dynamic user data, but keep content cacheable.
  const needsTimestamp =
    endpoint.includes('/login') ||
    endpoint.includes('/user') ||
    endpoint.includes('/playlist/detail');

  let finalUrl = url;
  if (needsTimestamp) {
    const separator = finalUrl.includes('?') ? '&' : '?';
    finalUrl = `${finalUrl}${separator}timestamp=${Date.now()}`;
  }

  // Note: For Vercel hosted APIs, we rely on the `cookie` query param if cross-site cookies are blocked,
  // or `credentials: 'include'` if the server allows it. 

  const storedCookie = readProviderSessionValue('netease', 'cookie', ['netease_cookie']);

  let cookieToUse = storedCookie;

  if (!cookieToUse) {
    const isLoginOrStatusEndpoint =
      endpoint.startsWith('/login') ||
      endpoint.startsWith('/user/account') ||
      endpoint.startsWith('/logout');

    if (!isLoginOrStatusEndpoint) {
      let anonCookie = readProviderSessionValue('netease', 'anonymous_cookie', ['netease_anonymous_cookie']);
      if (!anonCookie && !endpoint.startsWith('/register/anonimous')) {
        try {
          // The registration is shared (`registerAnonymousIdentity`): this request only waits
          // for it, under its own limit and its own abort (`options.signal`), and neither
          // cancels the registration the other waiting requests still need. A caller already
          // aborted starts no registration at all.
          options.signal?.throwIfAborted();
          const waitLimitMs = sharedLimitMs !== undefined
            ? sharedLeftMs()
            : limit === 'lyrics'
            ? NETEASE_LYRICS_REQUEST_LIMIT_MS
            : limit === 'online' ? NETEASE_ONLINE_REQUEST_LIMIT_MS : undefined;
          anonCookie = await awaitAnonymousRegistration(
            registerAnonymousIdentity(base), options.signal, waitLimitMs, sharedLimitMs ?? waitLimitMs,
          );
        } catch (e) {
          // A registration that answers with an error still lets the request go out: the
          // backend is reachable, and the request may answer without a fresh cookie. A
          // registration that times out proves the backend is not reachable at all, and a
          // request to the same backend cannot answer either — so for an interactive request
          // (lyrics, search, home) the timeout fails the load at once instead of waiting
          // out a second limit for an answer that cannot come: a lyric load holds autoplay
          // and its trial is only 30 s, a search page waits on the answer, and the home page
          // waits on its feed. Waiting out both limits left the search spinning about 30 s
          // and then showing "no results" for a query that has results (2026-12-10, China
          // Mobile 5G, incognito). Only 'online' keeps the old behaviour (it tries anyway
          // and so fails after both limits): those are a song's address or a collection's
          // tracks, and this fix does not touch them.
          if ((limit === 'lyrics' || limit === 'search' || limit === 'home') && e instanceof OnlineRequestTimeout) throw e;
          // The caller's abort is not a registration failure to shrug off: the request it
          // was registering for is not wanted any more either.
          if (options.signal?.aborted) throw e;
          console.warn('Failed to fetch anonymous cookie', e);
        }
      }
      cookieToUse = anonCookie;
    }
  }

  if (cookieToUse) {
    // Append cookie to URL
    const sep = finalUrl.includes('?') ? '&' : '?';
    finalUrl = `${finalUrl}${sep}cookie=${encodeURIComponent(cookieToUse)}`;
  }

  const target = endpoint.split('?')[0];
  const send = async (signal?: AbortSignal) => {
    let res: Response;
    try {
      res = await fetch(finalUrl, { ...defaultOptions, credentials: 'include', signal: signal ? eitherSignal(options.signal, signal) : options.signal });
    } catch (error) {
      // The API itself could not be reached (the local backend has exited, a remote API is down): not a
      // failure of NetEase's. The error names the route, keeps the fetch's own error as its cause, and
      // is marked as the network's (`isNeteaseNetworkFailure`).
      throw Object.assign(
        new Error(`NetEase API request ${target} failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error }),
        { networkFailure: true },
      );
    }
    // An error comes as JSON with a code like any answer; a body that is not JSON is told of with its
    // HTTP status and how it starts, not as a SyntaxError that says nothing of where it came from.
    const text = await res.text();
    let body: any;
    try {
      body = JSON.parse(text);
    } catch {
      throw Object.assign(
        new Error(`NetEase API ${target} returned HTTP ${res.status} without a JSON body: ${text.slice(0, 200) || '(empty)'}`),
        { httpStatus: res.status },
      );
    }
    if (limit === 'sign-in' && !res.ok) throw new NeteaseLoginHttpError(res.status, body);
    if (!res.ok && typeof body === 'object' && body !== null) errorStatuses.set(body, res.status);
    return body;
  };
  // A 'search' or 'home' request gets what is left of its shared limit after any registration
  // wait above. A 'sign-in' request starts its limit here, at the send, and is checked once
  // more first: stopped at any point above, it does not go out.
  loginSignal?.throwIfAborted();
  startLoginLimit?.();
  const data = await (limit === 'sign-in' ? send(loginSignal)
    : sharedLimitMs !== undefined ? withOnlineRequestLimit(send, sharedLeftMs(), sharedLimitMs)
    : limit === 'lyrics' ? withOnlineRequestLimit(send, NETEASE_LYRICS_REQUEST_LIMIT_MS)
    : limit === 'online' ? withOnlineRequestLimit(send, NETEASE_ONLINE_REQUEST_LIMIT_MS) : send());
  // A confirmation that arrives after the sign-in was stopped is dropped here, so the
  // provider never sees the 803 and never writes its cookie.
  loginSignal?.throwIfAborted();

  // Only the identity this request actually carried may be dropped: a concurrent
  // search may have refreshed it meanwhile, and its fresh identity is not this
  // answer's to delete.
  if (!storedCookie && cookieToUse && (data?.code === 301 || data?.code === 401 || data?.code === 403)
    && readProviderSessionValue('netease', 'anonymous_cookie', ['netease_anonymous_cookie']) === cookieToUse) {
    removeProviderSessionValue('netease', 'anonymous_cookie', ['netease_anonymous_cookie']);
  }

  // Whether this answer's request went out with a session: read back by the provider before
  // it calls an empty search answer "no results". Recorded as of the send, not as of now —
  // the removal above does not change that the request itself carried the cookie.
  const answer: unknown = data;
  if (typeof answer === 'object' && answer !== null) answerHadSession.set(answer, Boolean(cookieToUse));

  return data;
};

/**
 * One request of the platform's raw endpoints (neteaseRaw.ts): `route` is the local backend's route
 * (`/user/record`), `query` the parameters already written as a query string. The session is added like
 * for every other request; it gets the limit of online requests, and `signal` aborts it as well.
 */
export const requestNeteaseRoute = (route: string, query: string, signal: AbortSignal) => (
  fetchWithCreds(query ? `${route}?${query}` : route, { signal }, 'online')
);

const toHttps = (url?: unknown) => {
  if (typeof url !== 'string' || !url) return '';
  return url.replace(/^http:/, 'https:');
};

const normalizeArtistName = (value: any): string => {
  if (typeof value === 'string') return value;
  if (value && typeof value.name === 'string') return value.name;
  return '';
};

const stringListOf = (value: unknown): string[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const list = value.filter((item): item is string => typeof item === 'string' && item.trim() !== '');
  return list.length > 0 ? list : undefined;
};

const recordOf = (value: unknown): Record<string, unknown> => (
  value && typeof value === 'object' ? value as Record<string, unknown> : {}
);

const numberOrUndefined = (value: unknown): number | undefined => (
  typeof value === 'number' && Number.isFinite(value) ? value : undefined
);

// cloudsearch 附在歌手上的译名（`tns`）和别名（`alias`）要留下来：搜索重排按它们匹配，
// 歌词匹配也靠它们认另一种写法（neteaseProvider 的 otherArtistNamesOf）。剥掉的话
// 生产路径上这些信号全是空的，单测里 mock 的原始形态却看不出来。
const normalizeArtists = (source: any): { id: number; name: string; tns?: string[]; alias?: string[] }[] => {
  if (!source) return [];
  if (Array.isArray(source)) {
    return source
      .map((artist: any, index: number) => {
        const artistRecord = recordOf(artist);
        const tns = stringListOf(artistRecord.tns);
        const alias = stringListOf(artistRecord.alias);
        return {
          id: Number(artist?.id ?? index),
          name: normalizeArtistName(artist),
          ...(tns ? { tns } : {}),
          ...(alias ? { alias } : {}),
        };
      })
      .filter((artist) => artist.name);
  }

  if (typeof source === 'string') {
    return source
      .split(/[\/,]/)
      .map((name) => name.trim())
      .filter(Boolean)
      .map((name, index) => ({ id: index, name }));
  }

  return [];
};

const getCloudCoverFallback = (raw: any) =>
  raw?.simpleSong?.al?.picUrl ||
  raw?.simpleSong?.album?.coverUrl ||
  raw?.simpleSong?.album?.picUrl ||
  raw?.al?.picUrl ||
  raw?.album?.coverUrl ||
  raw?.album?.picUrl ||
  raw?.cover;

const normalizeSongPrivilege = (raw: any): SongPrivilege | undefined => {
  if (!raw || typeof raw !== 'object') {
    return undefined;
  }

  return {
    id: typeof raw.id === 'number' ? raw.id : undefined,
    fee: typeof raw.fee === 'number' ? raw.fee : undefined,
    payed: typeof raw.payed === 'number' ? raw.payed : undefined,
    st: typeof raw.st === 'number' ? raw.st : undefined,
    pl: typeof raw.pl === 'number' ? raw.pl : undefined,
    dl: typeof raw.dl === 'number' ? raw.dl : undefined,
    flag: typeof raw.flag === 'number' ? raw.flag : undefined,
    cs: typeof raw.cs === 'boolean' ? raw.cs : undefined,
  };
};

const normalizeNoCopyrightRecommendation = (raw: any): NoCopyrightRecommendation | null => {
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  return {
    type: typeof raw.type === 'number' ? raw.type : undefined,
    typeDesc: typeof raw.typeDesc === 'string' ? raw.typeDesc : undefined,
    songId: typeof raw.songId === 'string' || typeof raw.songId === 'number' ? raw.songId : undefined,
    thirdPartySong: raw.thirdPartySong ?? null,
    expInfo: raw.expInfo ?? null,
  };
};

const applyPrivilegeToSong = (song: SongResult, privilege?: SongPrivilege): SongResult => {
  if (!privilege) {
    return song;
  }

  return {
    ...song,
    privilege,
  };
};

const mergeSongsWithPrivileges = (songs: any, privileges: any): SongResult[] => {
  const normalizedSongs = Array.isArray(songs)
    ? songs.map((song: any) => normalizeSongResult(song))
    : [];

  if (!Array.isArray(privileges) || privileges.length === 0 || normalizedSongs.length === 0) {
    return normalizedSongs;
  }

  const normalizedPrivileges = privileges.map((privilege: any) => normalizeSongPrivilege(privilege));
  const privilegeById = new Map<number, SongPrivilege>();

  normalizedPrivileges.forEach((privilege) => {
    if (typeof privilege?.id === 'number') {
      privilegeById.set(privilege.id, privilege);
    }
  });

  return normalizedSongs.map((song, index) => {
    const alignedPrivilege = normalizedPrivileges[index];
    const privilege = alignedPrivilege?.id === song.id
      ? alignedPrivilege
      : privilegeById.get(Number(song.id)) ?? alignedPrivilege;

    if (!privilege) {
      return song;
    }

    return {
      ...song,
      privilege,
    };
  });
};

const normalizeSongResult = (raw: any): SongResult => {
  const base = raw?.simpleSong || raw;
  const tValue = Number(base?.t ?? raw?.t ?? 0) as 0 | 1 | 2;
  const sourceType: SongResult['sourceType'] = tValue === 1 || tValue === 2 ? 'cloud' : 'netease';

  const artists = normalizeArtists(
    base?.ar ||
    base?.artists
  );

  const albumName =
    base?.al?.name ||
    base?.album?.name ||
    'Unknown Album';

  const albumId = Number(
    base?.al?.id ??
    base?.album?.id ??
    raw?.al?.id ??
    raw?.album?.id ??
    0
  );

  const picUrl = toHttps(getCloudCoverFallback(raw));
  const duration = Number(
    base?.durationMs ??
    base?.dt ??
    base?.duration ??
    raw?.duration ??
    raw?.songLength ??
    0
  );

  return {
    id: Number(base?.id ?? raw?.id ?? 0),
    name: base?.name || raw?.songName || raw?.fileName || 'Unknown Song',
    artists,
    album: {
      id: albumId,
      name: albumName,
      coverUrl: picUrl || undefined,
    },
    durationMs: duration,
    aliases: stringListOf(recordOf(base).alia) ?? stringListOf(recordOf(base).aliases) ?? [],
    translatedNames: stringListOf(recordOf(base).tns) ?? stringListOf(recordOf(base).translatedNames) ?? [],
    // 搜索重排要用的热度与原唱/翻唱标记（cloudsearch 实测字段）：正规化时保留，
    // 否则 provider 拿到的已是剥过的形态，重排读不到、原唱救不回来。
    pop: numberOrUndefined(recordOf(base).pop ?? recordOf(raw).pop),
    originCoverType: numberOrUndefined(recordOf(base).originCoverType ?? recordOf(raw).originCoverType),
    t: tValue,
    sourceType,
    sourceRef: {
      kind: 'online',
      providerId: 'netease',
      mediaId: String(Number(base?.id ?? raw?.id ?? 0)),
      ...(sourceType === 'cloud' ? { variant: 'cloud' } : {}),
    },
    fee: typeof (base?.fee ?? raw?.fee) === 'number' ? Number(base?.fee ?? raw?.fee) : undefined,
    noCopyrightRcmd: normalizeNoCopyrightRecommendation(base?.noCopyrightRcmd ?? raw?.noCopyrightRcmd),
    resourceState: typeof (base?.resourceState ?? raw?.resourceState) === 'boolean'
      ? Boolean(base?.resourceState ?? raw?.resourceState)
      : undefined,
    privilege: normalizeSongPrivilege(base?.privilege ?? raw?.privilege),
  };
};

export const isSongMarkedUnavailable = (
  song?: Pick<SongResult, 'privilege'> | null
): boolean => {
  if (!song) {
    return false;
  }

  return typeof song.privilege?.st === 'number' && song.privilege.st < 0;
};

// privilege.st -200 is NetEase's mark of a song taken down (community issue #899, and the replacement
// it offers); another negative st says only that the song is greyed out, for a reason not given.
const NETEASE_TAKEN_DOWN_ST = -200;

/**
 * Whether a NetEase song can be played, from its privilege alone: taken down only where st is -200,
 * no level plays (pl is 0 or less) and it is not in the cloud disk. Any other negative st is a
 * restriction the request for its address tells about. What a request answers never changes this.
 */
export const resolveNeteaseSongAvailability = (
  song: Pick<SongResult, 'privilege' | 'noCopyrightRcmd'> | null | undefined,
): ProviderSongAvailability => {
  const privilege = song?.privilege;
  const st = privilege?.st;
  if (typeof st !== 'number' || st >= 0) return { state: 'playable' };

  const hasPlayableLevel = typeof privilege?.pl === 'number' && privilege.pl > 0;
  if (st === NETEASE_TAKEN_DOWN_ST && !hasPlayableLevel && privilege?.cs !== true) {
    const typeDesc = song?.noCopyrightRcmd?.typeDesc;
    return {
      state: 'unavailable',
      reason: 'taken-down',
      ...(typeof typeDesc === 'string' ? { label: typeDesc } : {}),
    };
  }

  return { state: 'unknown', reason: 'restricted' };
};

export const getSongUnavailableTagText = (
  song: Pick<SongResult, 'privilege' | 'noCopyrightRcmd'> | null | undefined,
  fallbackLabel: string
): string => {
  if (!isSongMarkedUnavailable(song)) {
    return fallbackLabel;
  }

  const typeDesc = song?.noCopyrightRcmd?.typeDesc;
  return typeof typeDesc === 'string' && typeDesc.trim()
    ? typeDesc.trim()
    : fallbackLabel;
};

export const getSongAlternativeVersionId = (
  song?: Pick<SongResult, 'privilege' | 'noCopyrightRcmd'> | null
): number | null => {
  if (!song || !isSongMarkedUnavailable(song)) {
    return null;
  }

  const candidate = song.noCopyrightRcmd?.songId;
  if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0) {
    return candidate;
  }

  if (typeof candidate === 'string' && candidate.trim()) {
    const parsed = Number(candidate);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }

  return null;
};

const getReplacementSongFromDetailResponse = (
  response: any,
  replacementSongId: number
): SongResult | null => {
  const replacementSong = response?.songs?.find((candidate: SongResult) => candidate.id === replacementSongId)
    || response?.songs?.[0];

  if (!replacementSong || isSongMarkedUnavailable(replacementSong)) {
    return null;
  }

  return replacementSong;
};

const normalizeUnavailableSongReplacement = (response: any): UnavailableSongReplacement | null => {
  if (response?.code !== 200) {
    return null;
  }

  const rawReplacementSong = response?.data?.rcmd;
  if (!rawReplacementSong || typeof rawReplacementSong !== 'object') {
    return null;
  }

  const replacementSong = applyPrivilegeToSong(
    normalizeSongResult(rawReplacementSong),
    normalizeSongPrivilege(response?.data?.sp)
  );

  if (!replacementSong.id || isSongMarkedUnavailable(replacementSong)) {
    return null;
  }

  const typeDesc = typeof response?.data?.originSong?.noCopyrightRcmd?.typeDesc === 'string'
    ? response.data.originSong.noCopyrightRcmd.typeDesc
    : undefined;

  return {
    replacementSong,
    replacementSongId: Number(replacementSong.id),
    typeDesc,
  };
};

const getSongDetail = async (ids: number[] | number) => {
  const idParam = Array.isArray(ids) ? ids.join(',') : String(ids);
  const res = await fetchWithCreds(`/song/detail?ids=${idParam}`);
  res.songs = mergeSongsWithPrivileges(res.songs, res.privileges);
  return res;
};

// The local backend's answer where one of its modules threw without a body (server.js): `{ code: 404,
// msg: 'Not Found', data: null }`. Not NetEase's word.
export const isNeteaseRouteMissingResponse = (raw: unknown): boolean => {
  const answer = raw as { code?: unknown; msg?: unknown; data?: unknown } | null;
  return Number(answer?.code) === 404 && answer?.msg === 'Not Found' && answer?.data === null;
};

// Only a missing route means this API build has no such lookup (`routeMissing`). It is missing in two
// ways: a deployment without the route answers Express's own HTML 404, which `fetchWithCreds` throws
// with the status on it, and the local backend answers its Not Found JSON. The local backend answering
// 502 could not reach NetEase: the lookup failed, it did not find that there is no other version.
const getSongCopyrightRecommendation = async (
  songId: number
): Promise<{ replacement: UnavailableSongReplacement | null; routeMissing: boolean }> => {
  let result: any;
  try {
    result = await fetchWithCreds(`/song/copyright/rcmd?songid=${songId}`);
  } catch (error) {
    if ((error as { httpStatus?: unknown } | null)?.httpStatus === 404) {
      return { replacement: null, routeMissing: true };
    }
    throw error;
  }
  if (isNeteaseRouteMissingResponse(result)) {
    return { replacement: null, routeMissing: true };
  }
  if (httpErrorStatusOf(result) === 502) {
    const said = result?.msg || result?.message;
    throw new OnlineProviderError('network', 'The NetEase API could not reach NetEase for the replacement', 'netease', {
      code: Number(result?.code), ...(said ? { message: String(said) } : {}), httpStatus: 502,
    });
  }

  return { replacement: normalizeUnavailableSongReplacement(result), routeMissing: false };
};

// Resolves an alternate playable song while keeping legacy APIs as the primary path.
const getUnavailableSongReplacement = async (
  song?: Pick<SongResult, 'id' | 'privilege' | 'noCopyrightRcmd'> | null
): Promise<UnavailableSongReplacement | null> => {
  if (!song || !isSongMarkedUnavailable(song)) {
    return null;
  }

  const fallbackTypeDesc = typeof song.noCopyrightRcmd?.typeDesc === 'string'
    ? song.noCopyrightRcmd.typeDesc
    : undefined;
  const replacementSongId = getSongAlternativeVersionId(song);
  let detailError: unknown = null;

  if (replacementSongId) {
    try {
      const detailResponse = await getSongDetail(replacementSongId);
      const replacementSong = getReplacementSongFromDetailResponse(detailResponse, replacementSongId);
      if (replacementSong) {
        return {
          replacementSong,
          replacementSongId,
          typeDesc: fallbackTypeDesc,
        };
      }
    } catch (error) {
      detailError = error;
    }
  }

  if (songCopyrightRecommendationApiSupported === false) {
    if (detailError) {
      throw detailError;
    }
    return null;
  }

  let recommendationError: unknown = null;
  try {
    const { replacement, routeMissing } = await getSongCopyrightRecommendation(Number(song.id));
    if (replacement) {
      songCopyrightRecommendationApiSupported = true;
      return {
        ...replacement,
        typeDesc: replacement.typeDesc || fallbackTypeDesc,
      };
    }

    // 只有路由缺失才在本会话内关掉这个查询；一次网络失败或没有替代版本都不算接口不支持。
    if (routeMissing && !isElectronRuntime()) {
      songCopyrightRecommendationApiSupported = false;
    }
  } catch (error) {
    recommendationError = error;
  }

  if (detailError) {
    throw detailError;
  }

  if (recommendationError) {
    throw recommendationError;
  }

  return null;
};

export const isCloudSong = (song?: Pick<SongResult, 't'> | null): boolean =>
  Boolean(song && (song.t === 1 || song.t === 2));

export const getOnlineSongCacheKey = (
  kind: 'audio' | 'lyric' | 'cover',
  song: Pick<SongResult, 'id' | 't'>
) => {
  if (isCloudSong(song)) {
    return `${kind}_cloud_${song.id}`;
  }
  return `${kind}_${song.id}`;
};

const getProcessedLyricPayload = (response: any) => {
  if (!response) return { type: 'netease' as const };
  if (response.lrc || response.yrc || response.tlyric || response.ytlrc || response.romalrc || response.yromalrc) {
    return { type: 'netease' as const, ...response };
  }
  if (response.data && (response.data.lrc || response.data.yrc || response.data.tlyric || response.data.ytlrc || response.data.romalrc || response.data.yromalrc)) {
    return { type: 'netease' as const, ...response.data };
  }

  const lyricText = response.lyric || response.data?.lyric || response.data?.lrc || response.data?.lyrics;
  if (typeof lyricText === 'string') {
    return {
      type: 'netease' as const,
      lrc: { lyric: lyricText },
    };
  }

  return { type: 'netease' as const, ...response };
};

// Bumped by every anonymous-identity refresh begun in this page; a refresh's
// restore step runs only while it is still the latest one (see below).
let anonymousIdentityRefreshGeneration = 0;
// Bumped whenever a registration writes a fresh anonymous identity. A refresh's
// restore step compares it with the value at its start: if a fresh identity was
// written since — even if a 301/401/403 answer then deleted it again — the
// suspected previous identity must not come back.
let anonymousIdentityWriteCount = 0;

export const neteaseApi = {
  // --- Login ---
  // The cookie is read here, before the first wait: the caller drops it as soon as this is called.
  logout: async () => {
    const cookie = readProviderSessionValue('netease', 'cookie', ['netease_cookie']);
    return fetchWithCreds(cookie ? `/logout?cookie=${encodeURIComponent(cookie)}` : `/logout`);
  },

  getQrKey: async () => {
    return fetchWithCreds(`/login/qr/key`, {}, 'sign-in');
  },

  createQr: async (key: string) => {
    return fetchWithCreds(`/login/qr/create?key=${key}&qrimg=true`, {}, 'sign-in');
  },

  checkQr: async (key: string) => {
    return fetchWithCreds(`/login/qr/check?key=${key}`, {}, 'sign-in');
  },

  getLoginStatus: async () => {
    const res = await fetchWithCreds(`/login/status`);
    if (res.data?.profile) {
      res.data.profile.avatarUrl = toHttps(res.data.profile.avatarUrl);
      res.data.profile.backgroundUrl = toHttps(res.data.profile.backgroundUrl);
    }
    return res;
  },

  getUserAccount: async () => {
    const res = await fetchWithCreds(`/user/account`);
    if (res.profile) {
      res.profile.avatarUrl = toHttps(res.profile.avatarUrl);
      res.profile.backgroundUrl = toHttps(res.profile.backgroundUrl);
    }
    return res;
  },

  // --- User Data ---
  likeSong: async (id: number, like = true) => {
    return fetchWithCreds(`/like?id=${id}&like=${like}`);
  },

  /**
   * 听歌打卡 (NCBL 加密日志版)。写用户账号，只应在真实播放之后调用一次。
   *
   * `sourceid` 是可选的，这里刻意不发：应用里没有"这条队列来自哪个歌单"的记录，凑一个来源等于
   * 上报假数据。`source` 同样留给服务端默认值。
   */
  scrobbleV1: async (params: {
    id: number;
    time: number;
    name?: string;
    artist?: string;
    level?: string;
    bitrate?: number;
    total?: number;
  }) => {
    const query = new URLSearchParams({ id: String(params.id), time: String(params.time) });
    if (params.name) query.set('name', params.name);
    if (params.artist) query.set('artist', params.artist);
    if (params.level) query.set('level', params.level);
    if (params.bitrate) query.set('bitrate', String(params.bitrate));
    if (params.total) query.set('total', String(params.total));
    return fetchWithCreds(`/scrobble/v1?${query.toString()}`);
  },

  // The timestamp is there because the API server answers a repeated address from its cache for
  // two minutes: without it a like made in NetEase's own app would not be in the answer for that long.
  getLikedSongs: async (uid: number) => {
    return fetchWithCreds(`/likelist?uid=${uid}&timestamp=${Date.now()}`);
  },

  getUserPlaylists: async (uid: number, limit = 50, offset = 0) => {
    const res = await fetchWithCreds(`/user/playlist?uid=${uid}&limit=${limit}&offset=${offset}`);
    if (res.playlist) {
      res.playlist.forEach((p: any) => {
        p.coverImgUrl = toHttps(p.coverImgUrl);
        if (p.creator) p.creator.avatarUrl = toHttps(p.creator.avatarUrl);
      });
    }
    return res;
  },

  // --- Playlist Data ---
  getPlaylistTracks: async (id: number, limit = 50, offset = 0) => {
    const res = await fetchWithCreds(`/playlist/track/all?id=${id}&limit=${limit}&offset=${offset}`, {}, 'online');
    res.songs = mergeSongsWithPrivileges(res.songs, res.privileges);
    return res;
  },

  getPlaylistDetail: async (id: number) => {
    const res = await fetchWithCreds(`/playlist/detail?id=${id}`);
    if (res.playlist) {
      res.playlist.coverImgUrl = toHttps(res.playlist.coverImgUrl);
      if (res.playlist.creator) res.playlist.creator.avatarUrl = toHttps(res.playlist.creator.avatarUrl);
      if (res.playlist.tracks) {
        res.playlist.tracks = mergeSongsWithPrivileges(res.playlist.tracks, res.privileges);
      }
    }
    return res;
  },

  updatePlaylistTracks: async (op: 'add' | 'del', pid: number, tracks: number[] | number) => {
    const trackParam = Array.isArray(tracks) ? tracks.join(',') : String(tracks);
    return fetchWithCreds(`/playlist/tracks?op=${op}&pid=${pid}&tracks=${trackParam}&timestamp=${Date.now()}`);
  },

  getAlbum: async (id: number) => {
    const res = await fetchWithCreds(`/album?id=${id}`, {}, 'online');
    if (res.album) {
      res.album.picUrl = toHttps(res.album.picUrl);
    }
    if (res.songs) {
      res.songs = mergeSongsWithPrivileges(res.songs, res.privileges);
    }
    return res;
  },

  getSongDetail: async (ids: number[] | number) => {
    return getSongDetail(ids);
  },

  getFavoriteAlbums: async (limit = 25, offset = 0) => {
    const res = await fetchWithCreds(`/album/sublist?limit=${limit}&offset=${offset}`);
    if (res.data) {
      res.data.forEach((a: any) => {
        a.picUrl = toHttps(a.picUrl);
        // Map artist info if needed, ensuring picUrl is https
      });
    }
    return res;
  },

  // --- Artist Data ---
  getArtistDetail: async (id: number) => {
    const res = await fetchWithCreds(`/artist/detail?id=${id}`);
    if (res.data && res.data.artist) {
      res.data.artist.cover = toHttps(res.data.artist.cover);
      res.data.artist.avatar = toHttps(res.data.artist.avatar);
    }
    return res;
  },

  getArtistAlbums: async (id: number, limit = 30, offset = 0) => {
    const res = await fetchWithCreds(`/artist/album?id=${id}&limit=${limit}&offset=${offset}`);
    if (res.hotAlbums) {
      res.hotAlbums.forEach((a: any) => {
        a.picUrl = toHttps(a.picUrl);
      });
    }
    return res;
  },

  getAllArtistAlbums: async (id: number) => {
    const limit = 50;
    const albums: any[] = [];
    const seenIds = new Set<string>();

    // Follow the API's `more` flag while guarding against malformed repeated pages.
    for (let page = 0; page < 200; page++) {
      const res = await neteaseApi.getArtistAlbums(id, limit, page * limit);
      const pageAlbums = Array.isArray(res?.hotAlbums) ? res.hotAlbums : [];
      let added = 0;
      for (const album of pageAlbums) {
        const key = String(album?.id ?? `${page}:${added}`);
        if (seenIds.has(key)) continue;
        seenIds.add(key);
        albums.push(album);
        added++;
      }
      if (!res?.more || pageAlbums.length === 0 || added === 0) break;
    }

    return albums;
  },

  getArtistTopSongs: async (id: number) => {
    const res = await fetchWithCreds(`/artist/top/song?id=${id}`);
    res.songs = mergeSongsWithPrivileges(res.songs, res.privileges);
    return res;
  },

  getArtistSongs: async (id: number, limit = 50, offset = 0, order = 'hot') => {
    const res = await fetchWithCreds(`/artist/songs?id=${id}&limit=${limit}&offset=${offset}&order=${order}`);
    res.songs = mergeSongsWithPrivileges(res.songs, res.privileges);
    return res;
  },

  // --- Song Data ---
  getSongUrl: async (id: number, level: string = 'exhigh') => {
    // Use exhigh (320k) by default to ensure VIP songs have a valid signed URL.
    // 'standard' often returns null or invalid links for VIP content even if logged in.
    // randomCNIP=true added to improve success rate for some restricted tracks
    // https=true ensures URLs are returned with HTTPS protocol to avoid mixed content issues
    return fetchWithCreds(`/song/url/v1?id=${id}&level=${level}&randomCNIP=true&https=true`, {}, 'online');
  },

  getLyric: async (id: number) => {
    return fetchWithCreds(`/lyric/new?id=${id}`, {}, 'lyrics');
  },

  getChorus: async (id: number) => {
    return fetchWithCreds(`/song/chorus?id=${id}`, {}, 'lyrics');
  },

  getCloudLyric: async (uid: number, sid: number) => {
    return fetchWithCreds(`/cloud/lyric/get?uid=${uid}&sid=${sid}`, {}, 'lyrics');
  },

  // The account's listening ranking (`/user/record`): type 1 is the last week (`weekData`), 0 all
  // time (`allData`), each row `{ playCount, score, song }`. It comes whole, without pages.
  getUserRecord: async (uid: number, type: 0 | 1) => {
    return fetchWithCreds(`/user/record?uid=${uid}&type=${type}`);
  },

  getUserCloud: async (limit = 200, offset = 0) => {
    const res = await fetchWithCreds(`/user/cloud?limit=${limit}&offset=${offset}`);
    const normalizedSongs = (res.data || []).map((item: any) => normalizeSongResult({
      ...item,
      t: item?.t ?? 1,
      simpleSong: item?.simpleSong
        ? { ...item.simpleSong, t: item.simpleSong.t ?? item?.t ?? 1 }
        : item.simpleSong,
    }));
    return {
      ...res,
      songs: normalizedSongs,
    };
  },

  getUserCloudDetail: async (ids: number[] | number) => {
    const idParam = Array.isArray(ids) ? ids.join(',') : String(ids);
    const res = await fetchWithCreds(`/user/cloud/detail?id=${idParam}`);
    return {
      ...res,
      songs: (res.data || []).map((item: any) => normalizeSongResult({
        ...item,
        t: item?.t ?? 1,
        simpleSong: item?.simpleSong
          ? { ...item.simpleSong, t: item.simpleSong.t ?? item?.t ?? 1 }
          : item.simpleSong,
      })),
    };
  },

  normalizeSongResult,
  getProcessedLyricPayload,
  getUnavailableSongReplacement,

  // --- Search ---
  // Begin refreshing the anonymous identity: snapshot the stored one and drop it, so the
  // next request registers a fresh one. Answers the restore step for afterwards, or null
  // when there is nothing to refresh: while a sign-in cookie is stored this touches
  // nothing at all (requests carry the sign-in, so a fresh anonymous identity would not
  // be used, and the sign-in itself is never touched here), and an already-aborted
  // caller (the loser of a fallback race) causes no churn either.
  //
  // The restore step puts the snapshot back only where no fresh identity was written in
  // the meantime — the refresh's registration failed, answered without a cookie, or the
  // ask failed before one landed — so a failed refresh does not leave the next search
  // identity-less. A fresh identity that did land (or another search's, written meanwhile)
  // is kept. The anonymous cookie is not an account credential
  // (dev/dedicatus/credentialWriters.mjs), and its value is never logged.
  beginAnonymousIdentityRefresh: (signal?: AbortSignal): (() => void) | null => {
    if (signal?.aborted) return null;
    if (readProviderSessionValue('netease', 'cookie', ['netease_cookie'])) return null;
    const previous = readProviderSessionValue('netease', 'anonymous_cookie', ['netease_anonymous_cookie']);
    removeProviderSessionValue('netease', 'anonymous_cookie', ['netease_anonymous_cookie']);
    // A concurrent search refreshing too (the search page and the Soda tab's
    // fallback can both ask) supersedes this refresh: its restore step must not
    // write the suspected identity back over the other's work.
    anonymousIdentityRefreshGeneration += 1;
    const generation = anonymousIdentityRefreshGeneration;
    const writesAtStart = anonymousIdentityWriteCount;
    return () => {
      if (!previous) return;
      if (generation !== anonymousIdentityRefreshGeneration) return;
      if (anonymousIdentityWriteCount !== writesAtStart) return;
      if (readProviderSessionValue('netease', 'cookie', ['netease_cookie'])) return;
      if (readProviderSessionValue('netease', 'anonymous_cookie', ['netease_anonymous_cookie'])) return;
      writeProviderSessionValue('netease', 'anonymous_cookie', previous);
      console.log('[Netease] The fresh anonymous identity did not take; the previous one is restored');
    };
  },

  // `type`: 1 songs (the default, left out of the URL), 10 albums, 1000 playlists.
  // `budgetMs` caps the anonymous registration and the request together, as
  // `legacySearch`'s does, for the provider's empty-result retry under its total cap.
  cloudSearch: async (keywords: string, limit = 30, offset = 0, type: 1 | 10 | 1000 = 1, budgetMs?: number, signal?: AbortSignal): Promise<NeteaseSearchAnswer> => {
    const typeParam = type === 1 ? '' : `&type=${type}`;
    const res = await fetchWithCreds(`/cloudsearch?keywords=${encodeURIComponent(keywords)}&limit=${limit}&offset=${offset}${typeParam}`, { signal }, 'search', budgetMs) as NeteaseSearchAnswer;
    if (res.result && type === 1) {
      res.result.songs = mergeSongsWithPrivileges(res.result.songs, res.result.privileges ?? res.privileges);
    }
    return res;
  },

  // The older song search (`/search`), same answer shape as `cloudSearch` type 1
  // (result.songs / result.songCount, measured 2026-12-11). Only the provider's
  // empty-result retry uses it: when `cloudSearch` answers 0 songs for a query that
  // has songs (2026-12-11, China Mobile 5G: "一句再见" empty after about 14 s while
  // the backend answered 352), the older route is a second, independent upstream
  // path for the same query. `budgetMs` caps registration plus request together.
  legacySearch: async (keywords: string, limit = 30, offset = 0, budgetMs?: number, signal?: AbortSignal): Promise<NeteaseSearchAnswer> => {
    const res = await fetchWithCreds(`/search?keywords=${encodeURIComponent(keywords)}&limit=${limit}&offset=${offset}&type=1`, { signal }, 'search', budgetMs) as NeteaseSearchAnswer;
    if (res.result) {
      res.result.songs = mergeSongsWithPrivileges(res.result.songs, res.result.privileges ?? res.privileges);
    }
    return res;
  },

  // --- Radio ---
  // `/personal/fm/mode` only exists on newer NeteaseCloudMusicApi builds, and this app talks to
  // whatever instance the user configured. The default mode keeps using the long-standing
  // `/personal_fm`, and an instance that cannot serve a mode falls back to it instead of leaving
  // the radio empty.
  //
  // Do not add `limit`: the module accepts one and forwards it, but the upstream radio ignores it
  // and returns 3 tracks either way (measured). The queue controller's near-end refill is what
  // keeps the stream going, exactly as it does for the plain FM endpoint.
  getPersonalFm: async (options?: PersonalFmRequestOptions) => {
    const fetchDefaultFm = () => fetchWithCreds(`/personal_fm?timestamp=${Date.now()}`, {}, 'home');
    const mode = options?.mode;
    if (!mode || mode === 'DEFAULT') {
      return fetchDefaultFm();
    }

    const params = new URLSearchParams({ mode });
    if (mode === 'SCENE_RCMD' && options?.submode) {
      params.set('submode', options.submode);
    }

    try {
      const res = await fetchWithCreds(`/personal/fm/mode?${params.toString()}&timestamp=${Date.now()}`, {}, 'home');
      if (Array.isArray(res?.data) && res.data.length > 0) {
        return res;
      }
      console.warn('[Netease] personal fm mode unsupported, falling back', { mode, code: res?.code });
    } catch (error) {
      // A timeout means the backend is not answering at all, and the default FM goes to
      // the same backend: falling back would only wait out a second 15-second limit for
      // an answer that cannot come. Only an answered-but-unsupported mode falls back.
      if (error instanceof OnlineRequestTimeout) {
        throw error;
      }
      console.warn('[Netease] personal fm mode request failed, falling back', { mode, ...errorFields(error) });
    }
    return fetchDefaultFm();
  },

  getDailyRecommendedSongs: async (afresh = false) => {
    const res = await fetchWithCreds(`/recommend/songs?afresh=${afresh}&timestamp=${Date.now()}`, {}, 'home');
    const rawSongs = res.data?.dailySongs || res.data?.songs || res.recommendData?.dailySongs || res.songs || [];
    return {
      ...res,
      songs: mergeSongsWithPrivileges(rawSongs, res.data?.privileges || res.privileges),
    };
  },

  dislikeDailyRecommendedSong: async (songId: number) => {
    const res = await fetchWithCreds(`/recommend/songs/dislike?id=${songId}&timestamp=${Date.now()}`);
    return {
      ...res,
      song: res.data ? normalizeSongResult(res.data) : null,
    };
  },

  getDailyRecommendationHistoryDates: async () => {
    const res = await fetchWithCreds(`/history/recommend/songs?timestamp=${Date.now()}`);
    const rawDates = res.data?.dates || res.dates || res.data || [];
    return {
      ...res,
      dates: Array.isArray(rawDates)
        ? rawDates
          .map((item: unknown) => typeof item === 'string' ? item : (item as { date?: string })?.date)
          .filter((date: unknown): date is string => typeof date === 'string' && date.length > 0)
        : [],
    };
  },

  getDailyRecommendationHistoryDetail: async (date: string) => {
    const res = await fetchWithCreds(`/history/recommend/songs/detail?date=${encodeURIComponent(date)}&timestamp=${Date.now()}`);
    const rawSongs = res.data?.dailySongs || res.data?.songs || res.recommendData?.dailySongs || res.songs || [];
    return {
      ...res,
      songs: mergeSongsWithPrivileges(rawSongs, res.data?.privileges || res.privileges),
    };
  },

  // Style recommendations (#938): another 30 daily songs, for the styles the account picked. The styles
  // come in groups (genre, mood, scene, language, theme) and a pick is some tags of one group; it is kept
  // on the account (a guest has one too), and the songs answer names the pick in `data.tags`.
  // (Measured 2026-11-01 as a guest: all three answer code 200, songs in the old format with their
  // privilege inside; a pick naming a tag of another group is answered saveSuccess as well.)
  getDailyStyleConfigs: async () => fetchWithCreds(`/recommend/category/configs?timestamp=${Date.now()}`),

  getDailyStyleSongs: async () => {
    const res = await fetchWithCreds(`/recommend/category/songs?timestamp=${Date.now()}`);
    return {
      ...res,
      songs: mergeSongsWithPrivileges(res.data?.dailySongs || [], res.data?.privileges),
    };
  },

  setDailyStyle: async (categoryId: number, tagIds: number[]) => (
    fetchWithCreds(`/recommend/category/set?category=${categoryId}&tags=${tagIds.join(',')}&timestamp=${Date.now()}`)
  ),

  getPersonalizedPlaylists: async (limit = 35) => {
    return fetchWithCreds(`/personalized?limit=${limit}`, {}, 'home');
  },

  // --- Explore ---
  // Whether requests carry an account's session rather than the guest one. The recommendation
  // endpoints answer a guest as well, with lists that are the same for everyone (measured
  // 2026-10-08: `/recommend/songs` 3 songs, `/recommend/resource` 6 playlists, both code 200).
  hasAccountSession: () => Boolean(readProviderSessionValue('netease', 'cookie', ['netease_cookie'])),

  // The home page of NetEase's mobile client: blocks of playlists, songs and albums (a guest gets
  // three). The first page is asked with `refresh`, NetEase's own flag for another pick; the
  // timestamp is there because the API server answers a repeated address from its cache for two
  // minutes. `cursor` is the one a previous answer gave, for the blocks after its own.
  // (Measured 2026-10-09 as a guest, six answers in 12 seconds: no effect of `refresh` was seen.
  // As true, the string or the boolean, and as false alike, one block had other songs in every
  // answer, one the same entries in every answer, and one changed once, between two asks with true.)
  getHomeBlocks: async (cursor?: string) => {
    const params = new URLSearchParams({ refresh: String(!cursor), timestamp: String(Date.now()) });
    if (cursor) params.set('cursor', cursor);
    const res = await fetchWithCreds(`/homepage/block/page?${params.toString()}`, {}, 'home');
    (Array.isArray(res.data?.blocks) ? res.data.blocks : []).forEach((block: any) => {
      (block?.creatives || []).forEach((creative: any) => {
        (creative?.resources || []).forEach((resource: any) => {
          if (resource?.uiElement?.image) {
            resource.uiElement.image.imageUrl = toHttps(resource.uiElement.image.imageUrl);
          }
        });
      });
    });
    return res;
  },

  getDailyRecommendedPlaylists: async () => {
    const res = await fetchWithCreds(`/recommend/resource?timestamp=${Date.now()}`, {}, 'home');
    if (Array.isArray(res.recommend)) {
      res.recommend.forEach((p: any) => {
        p.picUrl = toHttps(p.picUrl);
        if (p.creator) p.creator.avatarUrl = toHttps(p.creator.avatarUrl);
      });
    }
    return res;
  },

  getToplists: async () => {
    const res = await fetchWithCreds(`/toplist`, {}, 'home');
    if (Array.isArray(res.list)) {
      res.list.forEach((p: any) => {
        p.coverImgUrl = toHttps(p.coverImgUrl);
      });
    }
    return res;
  },

  // 新歌速递: 100 songs in one answer, each in the old song format with its privilege inside it.
  getNewSongs: async (areaId = 0) => {
    const res = await fetchWithCreds(`/top/song?type=${areaId}`, {}, 'home');
    return {
      ...res,
      songs: (Array.isArray(res.data) ? res.data : []).map((song: any) => normalizeSongResult(song)),
    };
  },

  getNewAlbums: async (limit = 30, offset = 0) => {
    const res = await fetchWithCreds(`/album/new?limit=${limit}&offset=${offset}`, {}, 'home');
    if (Array.isArray(res.albums)) {
      res.albums.forEach((a: any) => {
        a.picUrl = toHttps(a.picUrl);
      });
    }
    return res;
  },

  getHotPlaylists: async (limit = 30, offset = 0) => {
    const res = await fetchWithCreds(`/top/playlist?order=hot&limit=${limit}&offset=${offset}`, {}, 'home');
    if (Array.isArray(res.playlists)) {
      res.playlists.forEach((p: any) => {
        p.coverImgUrl = toHttps(p.coverImgUrl);
        if (p.creator) p.creator.avatarUrl = toHttps(p.creator.avatarUrl);
      });
    }
    return res;
  },

  // No `limit` and no `offset`: the answer is the same 5 songs whatever is asked for (measured as
  // a guest, 2026-10-08 with limit=50 and 2026-10-09 with offset=5).
  getSimilarSongs: async (id: number) => {
    const res = await fetchWithCreds(`/simi/song?id=${id}`, {}, 'home');
    return {
      ...res,
      songs: (Array.isArray(res.songs) ? res.songs : []).map((song: any) => normalizeSongResult(song)),
    };
  },

  fmTrash: async (songId: number) => {
    return fetchWithCreds(`/fm_trash?id=${songId}&timestamp=${Date.now()}`);
  },

  subscribePlaylist: async (id: number, subscribe = true) => {
    const t = subscribe ? 1 : 2;
    return fetchWithCreds(`/playlist/subscribe?t=${t}&id=${id}&timestamp=${Date.now()}`);
  },

  subscribeAlbum: async (id: number, subscribe = true) => {
    const t = subscribe ? 1 : 2;
    return fetchWithCreds(`/album/sub?t=${t}&id=${id}&timestamp=${Date.now()}`);
  },

  getPlaylistDetailDynamic: async (id: number) => {
    return fetchWithCreds(`/playlist/detail/dynamic?id=${id}`);
  },

  getAlbumDetailDynamic: async (id: number) => {
    return fetchWithCreds(`/album/detail/dynamic?id=${id}`);
  },
};
