// api-ts/track.ts
//
// Vercel 上的曲目聚合入口：`GET /api/track?provider=netease&id=<id>` 或
// `GET /api/track?shareUrl=<链接>`，返回可直接播放的流直链与原始歌词。
//
// 薄聚合层，不造上游：音频地址与歌词都从拥有该曲目的 provider 来——网易云
// 走 api-enhanced（与前端 netease.ts 用的同一后端），Apple Music 走公开的
// iTunes Lookup（与 api-ts/apple/resolve.ts 同款）。其他 provider 一律 501，
// 绝不编一个通用解析服务。Serverless 里不同步下载整首音频，只返回直链。
//
// 试听绝不当全曲：网易云 `freeTrialInfo` 对象在场即 `preview: true`，
// `clipStartMs` 是试听片段在整首里的起点；Apple Music 只给 30 秒 previewUrl，
// 同样标 `preview: true`。歌词一律以原始 LRC 字符串下发，前端经
// `src/utils/lyrics/trackLyricParser.ts` 解析一次（api-ts 不能 import src）。
//
// 密钥：本层不持有任何密钥、不读任何密钥环境变量。网易云后端地址只认
// `NETEASE_API_BASE`（绝对 http(s) 地址时）或默认的 api-enhanced 域名；
// `VITE_NETEASE_API_BASE` 是同源 rewrite 路径（`/api/netease`），服务端用不上。
// 汽水 Cookie：调用方经 `X-Qishui-Cookie` 头传来的用户绑定凭证，只原样交给
// qishui-api，不记日志、不回显、不进错误详情。
//
// 超时：上游调用时限默认 8 秒（仿 deezer.ts），超时回 504。
// 错误：入参不合法 400；曲目不存在 404；非 GET 405；不支持的 provider 501；
// 上游答不上话 502；超时 504。Cache-Control: private, max-age=60。

import { parseAppleShareLink } from './apple/resolve.js';
import { createQishuiClient, resolveQishuiApiBase } from './qishui.js';

export const config = { runtime: 'nodejs' };

/** 默认的上游调用时限（毫秒）：留在平台默认函数时长之内。 */
export const DEFAULT_TRACK_TIMEOUT_MS = 8000;

/**
 * 网易云后端（api-enhanced）默认地址：与 vercel.json 的 /api/netease rewrite 同源。
 * 服务端之间才连这个域名：浏览器只调同源 /api/netease，改自定义域名不用改这里；
 * 要换后端实例时 `NETEASE_API_BASE` 与 vercel.json 里 /api/netease 的 rewrite 目标同步改，
 * 只改一处会让同源 /api/netease 仍指旧实例（vercel.json 不支持环境变量插值）。
 */
export const DEFAULT_NETEASE_API_BASE = 'https://api-enhanced-pied-rho.vercel.app';

/** iTunes Lookup 基地址（公开接口，免 key）。 */
export const ITUNES_LOOKUP_BASE_URL = 'https://itunes.apple.com/lookup';

/** 本层支持的 provider：只有这三个有现成的官方/已有后端可走。 */
export const TRACK_PROVIDERS = ['netease', 'apple', 'qishui'] as const;
export type TrackProvider = (typeof TRACK_PROVIDERS)[number];

/** 与 src/types/trackPlay.ts 的 TrackPlayWirePayload 同形（api-ts 不能 import src）。 */
export interface TrackWireLyrics {
    lrc: string;
    translation?: string;
    wordByWord?: string;
    romanization?: string;
    /**
     * Which parser reads `lrc`: standard LRC/YRC (default) or the Luna
     * word-by-word format (`[startMs,durationMs]<offsetMs,durationMs,?>…`).
     */
    lyricFormat?: 'lrc' | 'luna';
    isPureMusic: boolean;
}

export interface TrackWirePayload {
    trackId: string;
    providerId: string;
    title: string;
    artist: string;
    album?: string;
    coverUrl?: string;
    durationMs: number;
    audioUrl: string | null;
    audioQuality?: string;
    preview: boolean;
    clipStartMs?: number;
    lyrics: TrackWireLyrics;
    fetchedAt: number;
}

export interface TrackHttpRequest {
    method?: string;
    url?: string;
    headers?: Record<string, string | string[] | undefined>;
}

export interface TrackHttpResponse {
    writeHead: (status: number, headers?: Record<string, string | string[]>) => void;
    end: (body?: string) => void;
}

/** 上游 fetch 的最小形状：只认这一层，测试用替身代替时不用拼一个完整 Response。 */
export interface TrackFetchResponse {
    ok: boolean;
    status: number;
    /** 跟随跳转后的最终 URL（分享链接解析读它，不读页面内容）。 */
    url: string;
    json: () => Promise<unknown>;
    text: () => Promise<string>;
}

export type TrackFetch = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<TrackFetchResponse>;

export interface CreateTrackHandlerOptions {
    fetchImpl?: TrackFetch;
    timeoutMs?: number;
    neteaseApiBase?: string;
    qishuiApiBase?: string;
    now?: () => number;
}

type TrackError = { status: number; code: string; message: string; details?: Record<string, unknown> };

const trackError = (status: number, code: string, message: string, details?: Record<string, unknown>): TrackError => ({
    status,
    code,
    message,
    ...(details ? { details } : {}),
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;

const toFiniteNumber = (value: unknown): number | undefined => {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : undefined;
};

const toNonEmptyString = (value: unknown): string | undefined => {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
};

/** 请求头里取值：Node 会把收到的头名转小写，但测试可能按原样传，大小写都认。 */
const readHeader = (headers: TrackHttpRequest['headers'], name: string): string | undefined => {
    if (!headers) return undefined;
    const wanted = name.toLowerCase();
    for (const [key, value] of Object.entries(headers)) {
        if (key.toLowerCase() !== wanted) continue;
        if (typeof value === 'string') return value.trim() || undefined;
        if (Array.isArray(value)) {
            const first = value.find(entry => typeof entry === 'string' && entry.trim());
            return first?.trim();
        }
        return undefined;
    }
    return undefined;
};

/**
 * 网易云后端地址：只认绝对 http(s) 地址。相对路径（Vercel 上的
 * VITE_NETEASE_API_BASE 是 `/api/netease`）在服务端没有意义，直接忽略。
 */
export const resolveNeteaseApiBase = (envValue?: string): string => {
    const trimmed = envValue?.trim();
    if (trimmed && /^https?:\/\//i.test(trimmed)) {
        return trimmed.replace(/\/+$/, '');
    }
    return DEFAULT_NETEASE_API_BASE;
};

/** `quality` 参数 → 网易云 /song/url/v1 的 level（与前端 neteaseProvider.ts 同款映射）。 */
export const mapTrackQuality = (quality?: string): string => {
    if (quality === 'high') return 'exhigh';
    if (quality === 'lossless') return 'lossless';
    return 'standard';
};

const fetchJsonWithTimeout = async (
    url: string,
    fetchImpl: TrackFetch,
    timeoutMs: number,
): Promise<unknown> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetchImpl(url, { signal: controller.signal });
        return await response.json();
    } finally {
        clearTimeout(timer);
    }
};

/** 分享链接 → provider + 曲目：只认网易云与 Apple Music 两种链接。 */
export const parseTrackShareUrl = (shareUrl: string): { provider: TrackProvider; id?: string; shareUrl?: string } | null => {
    let parsed: URL;
    try {
        parsed = new URL(shareUrl);
    } catch {
        return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (host === 'music.163.com' || host.endsWith('.music.163.com') || host === 'y.music.163.com') {
        // 网易云分享链接的 id 藏在 hash 里（#/song?id=…），不在 search 里。
        const hashQuery = parsed.hash.includes('?') ? parsed.hash.slice(parsed.hash.indexOf('?') + 1) : '';
        const id = parsed.searchParams.get('id') ?? new URLSearchParams(hashQuery).get('id');
        return id ? { provider: 'netease', id } : null;
    }
    if (host === 'music.apple.com' || host.endsWith('.music.apple.com')) {
        // parseAppleShareLink throws on a bad link instead of returning null.
        try {
            parseAppleShareLink(shareUrl);
            return { provider: 'apple', shareUrl };
        } catch {
            return null;
        }
    }
    // 汽水音乐分享链接：短链（qishui.douyin.com/s/…）与落地页
    // （music.douyin.com/qishui/share/…）都先认下，ID 由 qishui 适配层解析。
    if (host === 'qishui.douyin.com' || host.endsWith('.qishui.douyin.com')) {
        return { provider: 'qishui', shareUrl };
    }
    if ((host === 'music.douyin.com' || host.endsWith('.music.douyin.com'))
        && parsed.pathname.startsWith('/qishui/share/')) {
        return { provider: 'qishui', shareUrl };
    }
    return null;
};

interface NeteaseTrack {
    detail: Record<string, unknown>;
    url: Record<string, unknown> | null;
    lyric: Record<string, unknown> | null;
}

const fetchNeteaseTrack = async (
    id: string,
    quality: string,
    base: string,
    fetchImpl: TrackFetch,
    timeoutMs: number,
): Promise<NeteaseTrack> => {
    const detailUrl = `${base}/song/detail?ids=${encodeURIComponent(id)}`;
    const urlUrl = `${base}/song/url/v1?id=${encodeURIComponent(id)}&level=${encodeURIComponent(quality)}&randomCNIP=true&https=true`;
    const lyricUrl = `${base}/lyric/new?id=${encodeURIComponent(id)}`;
    const [detail, url, lyric] = await Promise.all([
        fetchJsonWithTimeout(detailUrl, fetchImpl, timeoutMs),
        fetchJsonWithTimeout(urlUrl, fetchImpl, timeoutMs).catch(() => null),
        fetchJsonWithTimeout(lyricUrl, fetchImpl, timeoutMs).catch(() => null),
    ]);
    if (!isRecord(detail)) {
        throw trackError(502, 'upstream_failed', 'NetEase did not answer');
    }
    return { detail, url: isRecord(url) ? url : null, lyric: isRecord(lyric) ? lyric : null };
};

const buildNeteasePayload = (id: string, quality: string, track: NeteaseTrack, fetchedAt: number): TrackWirePayload | TrackError => {
    const detailCode = toFiniteNumber(track.detail.code);
    if (detailCode !== undefined && detailCode !== 200) {
        return trackError(502, 'upstream_failed', 'NetEase refused the song detail request');
    }
    const songs = Array.isArray(track.detail.songs) ? track.detail.songs : [];
    // 只认请求的那首：上游没给它就 404，绝不拿 songs[0] 冒充。
    const raw = songs.find((song): song is Record<string, unknown> => isRecord(song) && String(song.id) === id);
    if (!raw) {
        return trackError(404, 'track_not_found', 'No such song on NetEase');
    }
    const artists = Array.isArray(raw.ar) ? raw.ar : [];
    const artist = artists
        .map(entry => (isRecord(entry) ? toNonEmptyString(entry.name) : undefined))
        .filter((name): name is string => Boolean(name))
        .join(', ') || 'Unknown Artist';
    const album = isRecord(raw.al) ? raw.al : undefined;
    const coverUrl = toNonEmptyString(album?.picUrl);
    const durationMs = toFiniteNumber(raw.dt) ?? 0;

    const urlData = Array.isArray(track.url?.data) ? track.url?.data : [];
    const urlEntry = urlData.find((entry): entry is Record<string, unknown> => isRecord(entry));
    const rawUrl = toNonEmptyString(urlEntry?.url)?.replace(/^http:/, 'https:') ?? null;
    // 与前端 neteaseProvider.ts 同款判定：freeTrialInfo 是对象即试听片段。
    const preview = typeof urlEntry?.freeTrialInfo === 'object' && urlEntry?.freeTrialInfo !== null;
    // freeTrialInfo.start 的单位未经上游文档确认：按秒计（与秒级时间戳同量级）。
    // 若实测证明是毫秒，这里要改成直接取用。
    const clipStartSec = preview && isRecord(urlEntry?.freeTrialInfo)
        ? toFiniteNumber(urlEntry.freeTrialInfo.start)
        : undefined;
    const clipStartMs = clipStartSec !== undefined ? Math.max(0, Math.round(clipStartSec * 1000)) : undefined;

    const lyric = track.lyric ?? {};
    const lrc = isRecord(lyric.lrc) ? lyric.lrc : {};
    const tlyric = isRecord(lyric.tlyric) ? lyric.tlyric : {};
    const yrc = isRecord(lyric.yrc) ? lyric.yrc : {};
    const ytlrc = isRecord(lyric.ytlrc) ? lyric.ytlrc : {};
    const romalrc = isRecord(lyric.romalrc) ? lyric.romalrc : {};
    const yromalrc = isRecord(lyric.yromalrc) ? lyric.yromalrc : {};
    const isPureMusic = Boolean(
        lyric.pureMusic
        || lrc.pureMusic
        || yrc.pureMusic
        || ytlrc.pureMusic
        || tlyric.pureMusic,
    );
    const wordByWord = toNonEmptyString(yrc.lyric)
        ?? toNonEmptyString(isRecord(lrc.yrc) ? lrc.yrc.lyric : undefined);
    const translation = wordByWord
        ? toNonEmptyString(ytlrc.lyric) ?? toNonEmptyString(isRecord(lrc.ytlrc) ? lrc.ytlrc.lyric : undefined)
        : toNonEmptyString(tlyric.lyric);
    const romanization = wordByWord
        ? toNonEmptyString(yromalrc.lyric) ?? toNonEmptyString(isRecord(lrc.yromalrc) ? lrc.yromalrc.lyric : undefined)
        : toNonEmptyString(romalrc.lyric);

    return {
        trackId: String(raw.id ?? id),
        providerId: 'netease',
        title: toNonEmptyString(raw.name) ?? 'Unknown Title',
        artist,
        album: toNonEmptyString(album?.name),
        coverUrl,
        durationMs,
        audioUrl: rawUrl,
        audioQuality: quality,
        preview,
        ...(clipStartMs !== undefined ? { clipStartMs } : {}),
        lyrics: {
            lrc: toNonEmptyString(lrc.lyric) ?? '',
            ...(translation ? { translation } : {}),
            ...(wordByWord ? { wordByWord } : {}),
            ...(romanization ? { romanization } : {}),
            isPureMusic,
        },
        fetchedAt,
    };
};

const fetchAppleTrack = async (
    id: string,
    storefront: string,
    fetchImpl: TrackFetch,
    timeoutMs: number,
    fetchedAt: number,
): Promise<TrackWirePayload | TrackError> => {
    const url = `${ITUNES_LOOKUP_BASE_URL}?id=${encodeURIComponent(id)}&country=${encodeURIComponent(storefront)}`;
    const data = await fetchJsonWithTimeout(url, fetchImpl, timeoutMs);
    if (!isRecord(data)) {
        return trackError(502, 'upstream_failed', 'iTunes did not answer');
    }
    const results = Array.isArray(data.results) ? data.results : [];
    const track = results.find((entry): entry is Record<string, unknown> =>
        isRecord(entry) && entry.wrapperType === 'track' && entry.kind === 'song'
        && String(entry.trackId) === id);
    if (!track) {
        return trackError(404, 'track_not_found', 'No such song on Apple Music');
    }
    const artwork = toNonEmptyString(track.artworkUrl100);
    return {
        trackId: String(track.trackId ?? id),
        providerId: 'apple',
        title: toNonEmptyString(track.trackName) ?? 'Unknown Title',
        artist: toNonEmptyString(track.artistName) ?? 'Unknown Artist',
        album: toNonEmptyString(track.collectionName),
        coverUrl: artwork ? artwork.replace('100x100bb.jpg', '600x600bb.jpg') : undefined,
        durationMs: toFiniteNumber(track.trackTimeMillis) ?? 0,
        // Apple Music 只给公开试听：previewUrl 是 30 秒片段，标成试听，绝不当全曲。
        audioUrl: toNonEmptyString(track.previewUrl) ?? null,
        audioQuality: 'preview',
        preview: true,
        // 歌词不在 iTunes Lookup 里：空歌词，前端走已有的 Apple Music 歌词匹配流程。
        lyrics: { lrc: '', isPureMusic: false },
        fetchedAt,
    };
};

export const createTrackHandler = (options: CreateTrackHandlerOptions = {}) => {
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
    const timeoutMs = options.timeoutMs ?? DEFAULT_TRACK_TIMEOUT_MS;
    const neteaseApiBase = resolveNeteaseApiBase(options.neteaseApiBase ?? process.env.NETEASE_API_BASE);
    const qishuiApiBase = resolveQishuiApiBase(options.qishuiApiBase ?? process.env.QISHUI_API_BASE);
    const qishuiClient = createQishuiClient({ base: qishuiApiBase, fetchImpl, timeoutMs, now: options.now, token: process.env.QISHUI_API_TOKEN });
    const now = options.now ?? (() => Date.now());

    return async (req: TrackHttpRequest, res: TrackHttpResponse): Promise<void> => {
        const send = (status: number, body: unknown) => {
            res.writeHead(status, {
                'Content-Type': 'application/json',
                'Cache-Control': 'private, max-age=60',
            });
            res.end(JSON.stringify(body));
        };
        const sendError = (error: TrackError) => {
            // 错误不缓存：503/422 被私缓存 60 秒会拖慢重试。
            res.writeHead(error.status, {
                'Content-Type': 'application/json',
                'Cache-Control': 'no-store',
            });
            res.end(JSON.stringify({ error: error.code, message: error.message, ...(error.details ?? {}) }));
        };

        try {
            if (req.method && req.method !== 'GET') {
                sendError(trackError(405, 'method_not_allowed', 'Only GET is supported'));
                return;
            }
            const requestUrl = new URL(req.url ?? '/', 'http://localhost');
            const shareUrl = requestUrl.searchParams.get('shareUrl') ?? undefined;
            const providerParam = requestUrl.searchParams.get('provider') ?? undefined;
            const idParam = requestUrl.searchParams.get('id') ?? undefined;
            const quality = mapTrackQuality(requestUrl.searchParams.get('quality') ?? undefined);
            const fetchedAt = now();

            let provider: TrackProvider | undefined;
            let id: string | undefined;
            let resolvedShareUrl: string | undefined;
            if (shareUrl) {
                const parsed = parseTrackShareUrl(shareUrl);
                if (!parsed) {
                    sendError(trackError(400, 'invalid_share_url', 'The share link names no supported track'));
                    return;
                }
                provider = parsed.provider;
                id = parsed.id;
                resolvedShareUrl = parsed.shareUrl;
            } else if (providerParam && idParam) {
                if (!(TRACK_PROVIDERS as readonly string[]).includes(providerParam)) {
                    sendError(trackError(501, 'unsupported_provider', `Provider ${providerParam} is not supported`));
                    return;
                }
                provider = providerParam as TrackProvider;
                id = idParam;
            } else {
                sendError(trackError(400, 'invalid_request', 'Pass provider + id, or shareUrl'));
                return;
            }

            if (provider === 'netease') {
                if (!id || !/^\d+$/.test(id)) {
                    sendError(trackError(400, 'invalid_request', 'A NetEase track id is a positive number'));
                    return;
                }
                const track = await fetchNeteaseTrack(id, quality, neteaseApiBase, fetchImpl, timeoutMs);
                const payload = buildNeteasePayload(id, quality, track, fetchedAt);
                if ('status' in payload) {
                    sendError(payload);
                    return;
                }
                send(200, payload);
                return;
            }

            // 汽水音乐：直给 track_id 走曲目；分享链接先解析再取曲目。
            // 未配 QISHUI_API_BASE 时整个分支持 503。
            if (provider === 'qishui') {
                if (!qishuiApiBase) {
                    sendError(trackError(503, 'qishui_api_not_configured', 'QISHUI_API_BASE is not set: no qishui-api is reachable from this deployment'));
                    return;
                }
                // 用户绑定的汽水 Cookie：只在这个分支读、只交给 qishui-api；
                // 没带就是匿名，和以前一样。
                const qishuiCookie = readHeader(req.headers, 'X-Qishui-Cookie');
                if (id) {
                    if (!/^\d+$/.test(id)) {
                        sendError(trackError(400, 'invalid_request', 'A Qishui track id is a positive number'));
                        return;
                    }
                    const result = await qishuiClient.fetchTrack(id, { cookie: qishuiCookie });
                    if (!result.ok) {
                        sendError(trackError(result.status, result.code, result.message));
                        return;
                    }
                    send(200, result.payload);
                    return;
                }
                const resolution = await qishuiClient.resolveShare(resolvedShareUrl ?? '', { cookie: qishuiCookie });
                if (resolution.kind === 'video') {
                    sendError(trackError(422, 'video_share_no_track', 'This Qishui link shares a video, not a song', { videoId: resolution.videoId }));
                    return;
                }
                if (resolution.kind !== 'track') {
                    sendError(trackError(422, 'unsupported_share', 'This Qishui link names no song'));
                    return;
                }
                const shared = await qishuiClient.fetchTrack(resolution.trackId, { cookie: qishuiCookie });
                if (!shared.ok) {
                    sendError(trackError(shared.status, shared.code, shared.message));
                    return;
                }
                send(200, shared.payload);
                return;
            }

            // Apple Music: shareUrl 优先；直接给 id 时用 storefront 查（默认 us）。
            if (!id) {
                const link = parseAppleShareLink(resolvedShareUrl ?? '');
                if (!link) {
                    sendError(trackError(400, 'invalid_share_url', 'The Apple Music link names no song'));
                    return;
                }
                const payload = await fetchAppleTrack(String(link.id), link.storefront, fetchImpl, timeoutMs, fetchedAt);
                if ('status' in payload) {
                    sendError(payload);
                    return;
                }
                send(200, payload);
                return;
            }
            if (!/^\d+$/.test(id)) {
                sendError(trackError(400, 'invalid_request', 'An Apple Music track id is a positive number'));
                return;
            }
            const storefront = requestUrl.searchParams.get('storefront')?.trim() || 'us';
            const payload = await fetchAppleTrack(id, storefront, fetchImpl, timeoutMs, fetchedAt);
            if ('status' in payload) {
                sendError(payload);
                return;
            }
            send(200, payload);
        } catch (error) {
            if (error instanceof Error && error.name === 'AbortError') {
                sendError(trackError(504, 'upstream_timeout', 'The upstream service did not answer in time'));
                return;
            }
            if (isRecord(error) && typeof error.status === 'number' && typeof error.code === 'string') {
                sendError(error as unknown as TrackError);
                return;
            }
            console.error('[track] request failed:', error);
            sendError(trackError(502, 'upstream_failed', 'The upstream service did not answer'));
        }
    };
};

const trackHandler = createTrackHandler();

export default trackHandler;
