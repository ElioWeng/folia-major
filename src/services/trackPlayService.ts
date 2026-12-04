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
// 回退要补的那条路。搜索与播放仍走 omni，本服务不碰播放、不碰搜索。
// 分享解析（resolveTrackShare）与转 SongResult 目前没有生产调用方：
// 粘贴分享链接的入口 UI 是后续分支的工作，这里先把解析与缓存能力留好。

import type { SongResult } from '../types';
import type { TrackPlayPayload, TrackPlayWirePayload } from '../types/trackPlay';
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

// A bare track id is a long digit run (汽水音乐 ids are 19 digits); short
// numbers (years, counts) must not match.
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
        isPureMusic: wire.lyrics.isPureMusic,
        fetchedAt: wire.fetchedAt,
    };
};

type FetchWireResult =
    | { kind: 'ok'; wire: TrackPlayWirePayload }
    | { kind: 'http-error'; status: number }
    | { kind: 'network-error' };

const fetchWire = async (
    url: string,
    options: TrackPlayServiceOptions,
): Promise<FetchWireResult> => {
    const fetchImpl = options.fetchImpl ?? fetch;
    const timeoutMs = options.timeoutMs ?? TRACK_PLAY_CLIENT_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetchImpl(url, { signal: controller.signal });
        const body: unknown = await response.json();
        if (!response.ok || !isRecord(body) || typeof body.trackId !== 'string') {
            return { kind: 'http-error', status: response.status };
        }
        return { kind: 'ok', wire: body as unknown as TrackPlayWirePayload };
    } catch {
        return { kind: 'network-error' };
    } finally {
        clearTimeout(timer);
    }
};

/**
 * Resolve one track to a playable payload. Cache-first: a fresh cached row
 * answers without a request (a row without an audio URL is fresh for the
 * same 15 minutes, then it is re-checked); a stale row re-fetches, falling
 * back to the cached row only when the network fails. Null means the track
 * does not resolve (unknown id, encrypted, unsupported provider, or the
 * server explicitly refused — a refusal never serves a stale cached link).
 */
export const resolveTrackPlay = async (
    input: ResolveTrackPlayInput,
    options: TrackPlayServiceOptions = {},
): Promise<TrackPlayPayload | null> => {
    const serverProviderId = toServerProviderId(input.providerId);
    if (!serverProviderId) {
        return null;
    }
    const cached = await readCachedTrack(serverProviderId, input.trackId).catch(() => null);
    if (cached && (Date.now() - cached.fetchedAt) < TRACK_AUDIO_URL_MAX_AGE_MS) {
        return mapWireToPayload(cached);
    }
    const params = new URLSearchParams({ provider: serverProviderId, id: input.trackId });
    if (input.quality) {
        params.set('quality', input.quality);
    }
    const result = await fetchWire(`${TRACK_PLAY_ENDPOINT}?${params.toString()}`, options);
    if (result.kind === 'ok') {
        await writeCachedTrack(result.wire).catch(() => undefined);
        maybeCleanupStaleTracks();
        return mapWireToPayload(result.wire);
    }
    if (result.kind === 'network-error') {
        return cached ? mapWireToPayload(cached) : null;
    }
    // http-error：服务端已明确拒绝（曲目不存在、已加密、未配置……），
    // 旧缓存不顶上去。
    return null;
};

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
        const payload = await resolveTrackPlay({ providerId: 'qishui', trackId: target.trackId }, options);
        return payload ? { kind: 'track', payload } : { kind: 'unsupported', reason: 'not-found' };
    }
    const fetchImpl = options.fetchImpl ?? fetch;
    const timeoutMs = options.timeoutMs ?? TRACK_PLAY_CLIENT_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetchImpl(
            `${TRACK_PLAY_ENDPOINT}?shareUrl=${encodeURIComponent(target.url)}`,
            { signal: controller.signal },
        );
        const body: unknown = await response.json();
        if (!response.ok) {
            if (isRecord(body) && body.error === 'video_share_no_track'
                && typeof body.videoId === 'string') {
                return { kind: 'video', videoId: body.videoId };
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
 * A resolved payload back into a `SongResult` for the normal play path.
 * Only NetEase today: it is the only payload provider the player can play
 * through omni. Apple Music payloads are trial clips (their own preview
 * mode plays them); Qishui has no registered provider yet, so its payloads
 * stay payloads until one is added — never faked into another provider.
 */
export const trackPlayPayloadToSongResult = (payload: TrackPlayPayload): SongResult | null => {
    if (payload.providerId !== 'netease') {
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
        sourceRef: { kind: 'online', providerId: 'netease', mediaId: payload.trackId },
    };
};
