// src/services/trackPlayService.ts
//
// The browser side of `/api/track`: resolve a track (provider + id, or a
// pasted share text) into a `TrackPlayPayload`, cache-first in Dexie.
//
// Cache rule: lyrics are stable and reused as-is; a cached row (with or
// without an audio URL) is fresh for TRACK_AUDIO_URL_MAX_AGE_MS, then the
// audio URL is re-fetched. Only a network failure falls back to the cached
// row — when the server explicitly refuses (404/422/501/503) the cached row
// is not served, so a deleted or encrypted track never plays a stale link.
// This service never touches a platform's raw API: the server does the
// aggregating, the browser only asks the same-origin endpoint (the
// `/api/apple/resolve` precedent).
//
// 例外说明（相对 AGENTS.md 的 omni 路由规则）：本服务是 SyncedLyrics 歌词
// 回退的专用通道，直接问同源 /api/track 薄聚合层，不经过 omni——omni 没有
// “问服务端聚合层拿结构化歌词”这一能力项，而各平台自己的歌词拉取器正是
// 回退要补的那条路。汽水音乐在网页上也没有桥：它的 provider 适配器同样经
// 这里解析音频与歌词（见 qishuiWebPlayback.ts），因为那是同一层服务端聚合，
// 不是平台原始接口；桌面端仍走 Electron 桥。搜索仍走 omni，本服务不碰搜索。
// 分享解析（resolveTrackShare）与转 UnifiedSong（trackPlayPayloadToSongResult）的生产调用方
// 是粘贴分享链接的入口 UI（QishuiLinkPaste.tsx）：粘贴播放入口经这里解析与缓存。

import type { UnifiedSong } from '../types';
import type { TrackPlayPayload, TrackPlayWirePayload } from '../types/trackPlay';
import { getQishuiCookie, isQishuiCookieLike } from '../stores/useQishuiCookieStore';
import { parseLrc, parseLunaLyrics } from '../utils/lyrics/trackLyricParser';
import { deleteStaleCachedTracks, readCachedTrack, writeCachedTrack } from './repositories/trackCacheRepository';

/** The same-origin endpoint the app asks. */
export const TRACK_PLAY_ENDPOINT = '/api/track';

/** Client-side wait cap (milliseconds): the server answers within 8 seconds upstream. */
export const TRACK_PLAY_CLIENT_TIMEOUT_MS = 10000;

/** A cached audio URL older than this is re-fetched (signatures go stale). */
export const TRACK_AUDIO_URL_MAX_AGE_MS = 15 * 60 * 1000;

export interface TrackPlayServiceOptions {
    /** fetch implementation; tests inject a double, the app uses the global fetch. */
    fetchImpl?: typeof fetch;
    /** Wait cap in milliseconds; defaults to TRACK_PLAY_CLIENT_TIMEOUT_MS. */
    timeoutMs?: number;
    /**
     * The cached row is passed over: the address it holds just failed to play, so asking the
     * server again mints a fresh signed URL instead of replaying the refused one. A network
     * failure then answers null rather than falling back to that same row.
     */
    bypassCache?: boolean;
}

export interface ResolveTrackPlayInput {
    providerId: string;
    trackId: string;
    quality?: string;
}

/** What a pasted share text resolves to: a track, a video share, or nothing usable. */
export type TrackShareResolution =
    | { kind: 'track'; payload: TrackPlayPayload }
    | { kind: 'video'; videoId: string }
    | { kind: 'unsupported'; reason: string };

type ShareTarget =
    | { kind: 'url'; url: string }
    | { kind: 'trackId'; trackId: string }
    | { kind: 'none' };

// 汽水 Cookie 绑定：设置里粘贴的 Cookie 只经 X-Qishui-Cookie 头传给同源 /api/track，
// 再由服务端原样交给汽水上游；只对汽水 provider 的请求带这个头，别的不带。
// 服务端说凭证已失效时的错误码：调用方据此提示重新绑定，与“没有音频”分开。
// 匿名时上游拒掉是缺登录（qishui_auth_required），前端提示绑定而不是“凭证已过期”。
export const QISHUI_AUTH_EXPIRED_CODE = 'qishui_auth_expired';
export const QISHUI_AUTH_REQUIRED_CODE = 'qishui_auth_required';

/** 只对汽水 provider 的 /api/track 请求带 X-Qishui-Cookie：没绑定就不带，匿名和以前一样。 */
const qishuiHeaders = (serverProviderId: string): Record<string, string> | undefined => {
    if (serverProviderId !== 'qishui') return undefined;
    return qishuiCookieHeader();
};

/**
 * 已绑定的汽水 Cookie，包成同源请求用的 X-Qishui-Cookie 头：没绑定、或值里有
 * 非法空白时不带头（旧版本存下的值可能含换行等非法空白：真实 fetch 在构造
 * Headers 时会直接抛 TypeError，整首请求都失败。这样的值视同未绑定）。
 * 汽水服务端聚合的调用方（/api/track 与 /api/qishuiRecommend）共用这一条。
 */
export const qishuiCookieHeader = (): Record<string, string> | undefined => {
    const cookie = getQishuiCookie();
    if (!cookie || !isQishuiCookieLike(cookie)) return undefined;
    return { 'X-Qishui-Cookie': cookie };
};

/** 分享链接是不是汽水的：短链域名，或 music.douyin.com 下的汽水分享路径。 */
export const isQishuiShareUrl = (url: string): boolean => {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return false;
    }
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname;
    return host === 'qishui.douyin.com' || host.endsWith('.qishui.douyin.com')
        || ((host === 'music.douyin.com' || host.endsWith('.music.douyin.com')) && pathname.startsWith('/qishui/share/'));
};
const BARE_TRACK_ID_PATTERN = /\b\d{15,}\b/;
const URL_PATTERN = /https?:\/\/[^\s"'<>]+/i;

/**
 * Pull the share target out of a pasted text: the first URL wins (any
 * provider's share link — the server routes by host); with no URL, a bare
 * long-digit track id is a Qishui track id.
 */
export const extractShareTarget = (text: string): ShareTarget => {
    const trimmed = text.trim();
    const urlMatch = trimmed.match(URL_PATTERN);
    if (urlMatch) {
        return { kind: 'url', url: urlMatch[0].replace(/[.,;!?)]+$/, '') };
    }
    const idMatch = trimmed.match(BARE_TRACK_ID_PATTERN);
    if (idMatch) {
        return { kind: 'trackId', trackId: idMatch[0] };
    }
    return { kind: 'none' };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

// 服务端只认 netease/apple/qishui 三个 id；应用内 Apple Music 的 provider id
// 是 'appleMusic'，这里映射过去。不支持的 provider 直接返回 null，
// 不发一次注定 501 的请求。
const SERVER_PROVIDER_IDS: Record<string, string> = { appleMusic: 'apple' };

const toServerProviderId = (providerId: string): string | null => {
    if (providerId === 'netease' || providerId === 'apple' || providerId === 'qishui') {
        return providerId;
    }
    return SERVER_PROVIDER_IDS[providerId] ?? null;
};

/** cachedTracks 只增不减：写缓存后顺手清一次 24 小时以上的过期行（每小时最多一次）。 */
const STALE_TRACK_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const STALE_CLEANUP_MIN_INTERVAL_MS = 60 * 60 * 1000;
let lastStaleCleanupAt = 0;

const maybeCleanupStaleTracks = (): void => {
    const now = Date.now();
    if (now - lastStaleCleanupAt < STALE_CLEANUP_MIN_INTERVAL_MS) {
        return;
    }
    lastStaleCleanupAt = now;
    void deleteStaleCachedTracks(STALE_TRACK_MAX_AGE_MS).catch(() => undefined);
};

/** Map one wire payload to the app's shape: raw lyric strings → parsed `Line[]`. */
export const mapWireToPayload = (wire: TrackPlayWirePayload): TrackPlayPayload => {
    const lyrics = wire.lyrics.lyricFormat === 'luna'
        ? parseLunaLyrics(wire.lyrics.lrc, wire.lyrics.translation ?? '')
        : parseLrc({
            lrc: wire.lyrics.lrc,
            translation: wire.lyrics.translation,
            wordByWord: wire.lyrics.wordByWord,
            romanization: wire.lyrics.romanization,
        });
    return {
        trackId: wire.trackId,
        providerId: wire.providerId,
        title: wire.title,
        artist: wire.artist,
        album: wire.album,
        coverUrl: wire.coverUrl,
        durationMs: wire.durationMs,
        audioUrl: wire.audioUrl,
        audioQuality: wire.audioQuality,
        preview: wire.preview,
        clipStartMs: wire.clipStartMs,
        lyrics: lyrics.lines,
        lyricsWordByWord: lyrics.isWordByWord === true,
        isPureMusic: wire.lyrics.isPureMusic,
        fetchedAt: wire.fetchedAt,
    };
};

/** 服务端明确拒绝一次 /api/track 请求时说的事：状态码与错误码（只取 error 字段，不取别的）。 */
export interface TrackPlayFailure {
    status: number;
    code?: string;
}

type FetchWireResult =
    | { kind: 'ok'; wire: TrackPlayWirePayload }
    | { kind: 'http-error'; failure: TrackPlayFailure }
    | { kind: 'network-error' };

const fetchWire = async (
    url: string,
    options: TrackPlayServiceOptions,
    headers?: Record<string, string>,
): Promise<FetchWireResult> => {
    const fetchImpl = options.fetchImpl ?? fetch;
    const timeoutMs = options.timeoutMs ?? TRACK_PLAY_CLIENT_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetchImpl(url, { signal: controller.signal, ...(headers ? { headers } : {}) });
        const body: unknown = await response.json();
        if (!response.ok || !isRecord(body) || typeof body.trackId !== 'string') {
            return {
                kind: 'http-error',
                failure: {
                    status: response.status,
                    ...(isRecord(body) && typeof body.error === 'string' ? { code: body.error } : {}),
                },
            };
        }
        return { kind: 'ok', wire: body as unknown as TrackPlayWirePayload };
    } catch {
        return { kind: 'network-error' };
    } finally {
        clearTimeout(timer);
    }
};

/** `resolveTrackPlay` 的完整回答：曲目，和服务端明确拒绝时才有的失败（状态码与错误码）。 */
export interface ResolveTrackPlayOutcome {
    payload: TrackPlayPayload | null;
    /** 服务端明确拒绝时才有；断网、缓存命中或未知 provider 时没有。 */
    failure?: TrackPlayFailure;
}

/**
 * Resolve one track to a playable payload. Cache-first: a fresh cached row
 * answers without a request (a row without an audio URL is fresh for the
 * same 15 minutes, then it is re-checked); a stale row re-fetches, falling
 * back to the cached row only when the network fails. Null means the track
 * does not resolve (unknown id, encrypted, unsupported provider, or the
 * server explicitly refused — a refusal never serves a stale cached link).
 * `options.bypassCache` passes the fresh row over and re-asks the server: the
 * media-error recovery's way of minting a fresh signed URL for an address the
 * media element already refused, instead of replaying it.
 * 汽水请求带上已绑定的 Cookie（有才带）；服务端说凭证已失效时，`failure.code`
 * 是 `qishui_auth_expired`，调用方据此提示重新绑定。
 */
export const resolveTrackPlayDetailed = async (
    input: ResolveTrackPlayInput,
    options: TrackPlayServiceOptions = {},
): Promise<ResolveTrackPlayOutcome> => {
    const serverProviderId = toServerProviderId(input.providerId);
    if (!serverProviderId) {
        return { payload: null };
    }
    const cached = await readCachedTrack(serverProviderId, input.trackId).catch(() => null);
    if (!options.bypassCache && cached && (Date.now() - cached.fetchedAt) < TRACK_AUDIO_URL_MAX_AGE_MS) {
        return { payload: mapWireToPayload(cached) };
    }
    const params = new URLSearchParams({ provider: serverProviderId, id: input.trackId });
    if (input.quality) {
        params.set('quality', input.quality);
    }
    const result = await fetchWire(`${TRACK_PLAY_ENDPOINT}?${params.toString()}`, options, qishuiHeaders(serverProviderId));
    if (result.kind === 'ok') {
        await writeCachedTrack(result.wire).catch(() => undefined);
        maybeCleanupStaleTracks();
        return { payload: mapWireToPayload(result.wire) };
    }
    if (result.kind === 'network-error') {
        // The cached row is the address that just failed to play where the caller passed it
        // over (`bypassCache`): falling back to it would replay the refused URL.
        return { payload: !options.bypassCache && cached ? mapWireToPayload(cached) : null };
    }
    // http-error：服务端已明确拒绝（曲目不存在、已加密、凭证已失效、未配置……），
    // 旧缓存不顶上去。
    return { payload: null, failure: result.failure };
};

export const resolveTrackPlay = async (
    input: ResolveTrackPlayInput,
    options: TrackPlayServiceOptions = {},
): Promise<TrackPlayPayload | null> => (await resolveTrackPlayDetailed(input, options)).payload;

/**
 * Resolve a pasted share text: extract the link (or bare track id) and ask
 * the server. A video share is not a track — it comes back as
 * `{ kind: 'video', videoId }`, never as a fabricated track.
 */
export const resolveTrackShare = async (
    text: string,
    options: TrackPlayServiceOptions = {},
): Promise<TrackShareResolution> => {
    const target = extractShareTarget(text);
    if (target.kind === 'none') {
        return { kind: 'unsupported', reason: 'no-link-or-id' };
    }
    if (target.kind === 'trackId') {
        const { payload, failure } = await resolveTrackPlayDetailed(
            { providerId: 'qishui', trackId: target.trackId },
            options,
        );
        if (payload) return { kind: 'track', payload };
        return {
            kind: 'unsupported',
            reason: failure?.code === QISHUI_AUTH_EXPIRED_CODE ? 'auth-expired'
                : failure?.code === QISHUI_AUTH_REQUIRED_CODE ? 'auth-required' : 'not-found',
        };
    }
    const fetchImpl = options.fetchImpl ?? fetch;
    const timeoutMs = options.timeoutMs ?? TRACK_PLAY_CLIENT_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        // 汽水分享链接也带上已绑定的 Cookie（有才带）；别的 provider 的链接不带。
        const shareHeaders = isQishuiShareUrl(target.url) ? qishuiHeaders('qishui') : undefined;
        const response = await fetchImpl(
            `${TRACK_PLAY_ENDPOINT}?shareUrl=${encodeURIComponent(target.url)}`,
            { signal: controller.signal, ...(shareHeaders ? { headers: shareHeaders } : {}) },
        );
        const body: unknown = await response.json();
        if (!response.ok) {
            if (isRecord(body) && body.error === 'video_share_no_track'
                && typeof body.videoId === 'string') {
                return { kind: 'video', videoId: body.videoId };
            }
            if (isRecord(body) && body.error === QISHUI_AUTH_EXPIRED_CODE) {
                return { kind: 'unsupported', reason: 'auth-expired' };
            }
            if (isRecord(body) && body.error === QISHUI_AUTH_REQUIRED_CODE) {
                return { kind: 'unsupported', reason: 'auth-required' };
            }
            if (response.status === 404) {
                return { kind: 'unsupported', reason: 'not-found' };
            }
            if (response.status === 422 && isRecord(body) && body.error === 'track_encrypted') {
                return { kind: 'unsupported', reason: 'encrypted' };
            }
            return { kind: 'unsupported', reason: 'unreachable' };
        }
        if (!isRecord(body) || typeof body.trackId !== 'string') {
            return { kind: 'unsupported', reason: 'not-found' };
        }
        const wire = body as unknown as TrackPlayWirePayload;
        await writeCachedTrack(wire).catch(() => undefined);
        maybeCleanupStaleTracks();
        return { kind: 'track', payload: mapWireToPayload(wire) };
    } catch {
        return { kind: 'unsupported', reason: 'unreachable' };
    } finally {
        clearTimeout(timer);
    }
};

/**
 * A resolved payload back into a `UnifiedSong` for the normal play path.
 * NetEase, and Qishui on the web: both resolve through `/api/track`, and the
 * Qishui provider's web playback adapter plays exactly this `sourceRef`
 * through omni. Apple Music payloads are trial clips (their own preview
 * mode plays them), so they stay payloads — never faked into another provider.
 * The result is a `UnifiedSong`: the payload always carries its `sourceRef`.
 */
export const trackPlayPayloadToSongResult = (payload: TrackPlayPayload): UnifiedSong | null => {
    if (payload.providerId !== 'netease' && payload.providerId !== 'qishui') {
        return null;
    }
    return {
        id: payload.trackId,
        name: payload.title,
        artists: payload.artist.split(', ').filter(Boolean).map(name => ({ id: name, name })),
        album: {
            id: payload.album ?? '',
            name: payload.album ?? '',
            ...(payload.coverUrl ? { coverUrl: payload.coverUrl } : {}),
        },
        durationMs: payload.durationMs,
        sourceRef: { kind: 'online', providerId: payload.providerId, mediaId: payload.trackId },
    };
};
