// api-ts/qishui.ts
//
// 汽水音乐（qishui-api）适配层：把 qishui-api 的匿名端点拼成 /api/track 的
// 一条曲目。只读、不登录、不解密：
//   /share/resolve  本地解析分享链接（不调上游、不跟随跳转）
//   /song/detail     曲目元信息 + audio_url + 内联歌词（Luna 逐字格式）
//   /lyric           歌词（data.lrc，Luna 逐字格式）
//   /audio/info      音频信息摘要：has_audio_url / spade_a / has_spade_a
//
// 播放状态三分法（实测 2026-12-04，track_id 6817324313184569345「起风了」，匿名）：
//   audio_url 有 + has_spade_a false → 全曲；
//   has_spade_a 非空 → 加密，直接判失败（绝不调 /decrypt/*、/download/*、/media/player）；
//   无 audio_url → 受限，audioUrl: null，绝不把试听当全曲。
// 上游不暴露曲目时长（detail 与 audio/info 都没有 duration 字段），
// durationMs 按 0（未知）下发，播放器以音频元数据为准。
//
// 地址不写死：QISHUI_API_BASE 从环境变量读；qishui-api 部署在 Vercel 新项目
// （ElioWeng/qishui-api 的 fork，serverless 包装见该仓库）。未配置时汽水的分支
// 回 503 qishui_api_not_configured，没有默认地址；本地开发须手动把 QISHUI_API_BASE
// 指向本地实例（如 http://localhost:3300，见 vite.config.ts 的 dev 中间件说明），鉴权见 QISHUI_API_TOKEN。

import type { TrackFetch, TrackWirePayload } from './track.js';

/** 默认的上游调用时限（毫秒）：留在平台默认函数时长之内。 */
export const DEFAULT_QISHUI_TIMEOUT_MS = 8000;

/** 分享链接解析的结果：曲目、视频分享，或认不出的链接。 */
export type QishuiShareResolution =
    | { kind: 'track'; trackId: string }
    | { kind: 'video'; videoId: string }
    | { kind: 'unknown' };

export type QishuiTrackResult =
    | { ok: true; payload: TrackWirePayload }
    | { ok: false; status: number; code: string; message: string };

export interface CreateQishuiClientOptions {
    base?: string;
    fetchImpl?: TrackFetch;
    timeoutMs?: number;
    now?: () => number;
    /**
     * 防滥用鉴权 token：设了值时，每个上游请求带 X-Qishui-Token 头；未设不带。
     * 只走服务端环境变量，不进客户端、不打日志。
     */
    token?: string;
}

// 与 track.ts 同款的最小类型守卫（api-ts 内各入口自带一份，见 deezer.ts 的先例）。
const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;

const toNonEmptyString = (value: unknown): string | undefined => {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
};

/**
 * qishui-api 地址：只认绝对 http(s) 地址。未配置时返回 undefined，
 * 调用方按 503 qishui_api_not_configured 处理。
 */
export const resolveQishuiApiBase = (envValue?: string): string | undefined => {
    const trimmed = envValue?.trim();
    if (trimmed && /^https?:\/\//i.test(trimmed)) {
        return trimmed.replace(/\/+$/, '');
    }
    return undefined;
};

/**
 * 落地页 URL → 分享类型：只读 URL 本身，不爬页面内容。ugc_video_id 在场
 * 就是视频分享（没有曲目）；track_id 在场就是曲目分享。
 */
export const parseQishuiLandingUrl = (landingUrl: string): QishuiShareResolution => {
    let parsed: URL;
    try {
        parsed = new URL(landingUrl);
    } catch {
        return { kind: 'unknown' };
    }
    const videoId = parsed.searchParams.get('ugc_video_id');
    if (videoId) {
        return { kind: 'video', videoId };
    }
    const trackId = parsed.searchParams.get('track_id');
    if (trackId) {
        return { kind: 'track', trackId };
    }
    return { kind: 'unknown' };
};

export const createQishuiClient = (options: CreateQishuiClientOptions = {}) => {
    const base = options.base;
    const fetchImpl: TrackFetch = options.fetchImpl ?? (async (url, init) => {
        const response = await fetch(url, init);
        return {
            ok: response.ok,
            status: response.status,
            url: response.url,
            json: () => response.json() as Promise<unknown>,
            text: () => response.text(),
        };
    });
    const timeoutMs = options.timeoutMs ?? DEFAULT_QISHUI_TIMEOUT_MS;
    const now = options.now ?? (() => Date.now());
    // 空白 token 视同未设：本地开发不带头，不影响联调。
    const token = options.token?.trim() || undefined;

    const fetchWithTimeout = async (url: string) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            return await fetchImpl(url, {
                signal: controller.signal,
                ...(token ? { headers: { 'X-Qishui-Token': token } } : {}),
            });
        } finally {
            clearTimeout(timer);
        }
    };

    const fetchJsonWithTimeout = async (url: string): Promise<unknown> => {
        const response = await fetchWithTimeout(url);
        return response.json();
    };

    const notConfigured = (): QishuiTrackResult => ({
        ok: false,
        status: 503,
        code: 'qishui_api_not_configured',
        message: 'QISHUI_API_BASE is not set: no qishui-api is reachable from this deployment',
    });

    /**
     * 分享链接 → 曲目或视频。先走 /share/resolve 本地解析（短链里没有数字
     * ID 时 ids 全空，不报错）；空了再跟随跳转拿落地页，只读最终 URL。
     */
    const resolveShare = async (shareUrl: string): Promise<QishuiShareResolution> => {
        if (!base) {
            throw Object.assign(new Error('QISHUI_API_BASE is not set'), { status: 503, code: 'qishui_api_not_configured' });
        }
        const resolved = await fetchJsonWithTimeout(
            `${base}/share/resolve?url=${encodeURIComponent(shareUrl)}`,
        ).catch(() => null);
        const ids = isRecord(resolved) && isRecord(resolved.data) ? resolved.data.ids : undefined;
        if (isRecord(ids)) {
            const trackId = toNonEmptyString(ids.track_id);
            if (trackId) {
                return { kind: 'track', trackId };
            }
            const videoId = toNonEmptyString(ids.video_id);
            if (videoId) {
                return { kind: 'video', videoId };
            }
        }
        // 短链跟随跳转：只读跟随后的最终 URL，不读、不爬页面内容。
        const landing = await fetchWithTimeout(shareUrl);
        return parseQishuiLandingUrl(landing.url);
    };

    const fetchTrack = async (trackId: string): Promise<QishuiTrackResult> => {
        if (!base) {
            return notConfigured();
        }
        const fetchedAt = now();
        const [detail, lyric, audioInfoResult] = await Promise.all([
            fetchJsonWithTimeout(`${base}/song/detail?track_id=${encodeURIComponent(trackId)}`),
            fetchJsonWithTimeout(`${base}/lyric?track_id=${encodeURIComponent(trackId)}`).catch(() => null),
            // /audio/info 是加密判定唯一的权威：它必须成功回答，
            // 否则整首歌按“无法确认未加密”处理，绝不降级用 detail 的直链。
            fetchJsonWithTimeout(`${base}/audio/info?track_id=${encodeURIComponent(trackId)}`).then(
                (value) => ({ failed: false, value }),
                () => ({ failed: true, value: null }),
            ),
        ]);
        // 不存在的曲目：上游照样回 code 0，但 name 与 audio_url 都为空
        // （上游 raw.status_code 1000091 "SEO页面歌曲未知"）。空名即不存在。
        if (!isRecord(detail)) {
            return { ok: false, status: 502, code: 'upstream_failed', message: 'qishui-api did not answer' };
        }
        const data = isRecord(detail.data) ? detail.data : null;
        if (!data) {
            return { ok: false, status: 502, code: 'upstream_failed', message: 'qishui-api did not answer' };
        }
        const title = toNonEmptyString(data.name);
        if (!title) {
            return { ok: false, status: 404, code: 'track_not_found', message: 'No such song on Qishui' };
        }
        const info = !audioInfoResult.failed
            && isRecord(audioInfoResult.value) && isRecord(audioInfoResult.value.data)
            ? audioInfoResult.value.data
            : null;
        if (!info) {
            return { ok: false, status: 502, code: 'upstream_failed', message: 'qishui-api did not answer the audio check' };
        }
        // 加密判定只看 /audio/info：spade_a 非空即加密，直接失败，绝不解密。
        const spadeA = toNonEmptyString(info?.spade_a);
        if (info?.has_spade_a === true || spadeA) {
            return { ok: false, status: 422, code: 'track_encrypted', message: 'This track is encrypted and cannot be played' };
        }
        const detailAudioUrl = toNonEmptyString(data.audio_url)?.replace(/^http:/, 'https:') ?? null;
        // 上游明确说没有音频时不回落到 detail.audio_url：
        // detail 的直链可能属于被加密或已下架的版本，拿它当全曲会撒谎。
        const audioUrl = info.has_audio_url === true
            ? (toNonEmptyString(info.audio_url)?.replace(/^http:/, 'https:') ?? detailAudioUrl)
            : null;
        const artists = Array.isArray(data.artists) ? data.artists : [];
        const artist = artists
            .map(entry => (isRecord(entry) ? toNonEmptyString(entry.name) : undefined))
            .filter((name): name is string => Boolean(name))
            .join(', ') || 'Unknown Artist';
        const album = isRecord(data.album) ? data.album : undefined;
        const lyricData = isRecord(lyric) && isRecord(lyric.data) ? lyric.data : null;
        const lrc = toNonEmptyString(lyricData?.lrc) ?? toNonEmptyString(data.lyric) ?? '';
        return {
            ok: true,
            payload: {
                trackId: String(data.track_id ?? trackId),
                providerId: 'qishui',
                title,
                artist,
                album: toNonEmptyString(album?.name),
                durationMs: 0,
                audioUrl,
                audioQuality: 'standard',
                // 无 audio_url 即受限：没有可播地址，preview 不谎报成有试听片段。
                preview: false,
                lyrics: {
                    lrc,
                    lyricFormat: 'luna',
                    isPureMusic: false,
                },
                fetchedAt,
            },
        };
    };

    return { resolveShare, fetchTrack };
};

export type QishuiClient = ReturnType<typeof createQishuiClient>;
