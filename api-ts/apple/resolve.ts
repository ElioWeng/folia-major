// api-ts/apple/resolve.ts

/**
 * Vercel 上的 Apple Music 歌曲信息入口：浏览器把一条 music.apple.com 分享链接发到
 * 同源的 `/api/apple/resolve?url=...`，本文件只把歌曲 id 和地区传给 Apple 的公开
 * Lookup，再把歌名、歌手、专辑、封面、时长和官方嵌入地址翻回来。
 *
 * 只识别歌曲，不提供全曲或歌词：返回的 previewUrl（有才给）只是 Lookup 自带的一小段
 * 试听地址，前端绝不把它传给播放器；不访问提交的网址本身，只读它的 id 和地区。
 *
 * 入口只认 `GET /api/apple/resolve`，链接形状与错误码和参考实现
 * （`~/workspace/user/files/apple-music-source.txt`）一致：400 invalid_song_url、
 * 404 song_not_found、405 method_not_allowed、502 lookup_failed/lookup_timeout。
 * 错误均为 `{ error: '<code>' }` 的 JSON，不带上游地址与原文。
 *
 * Node Runtime：只用全局 `fetch`，不依赖任何 npm 包，不读任何凭据。
 * 超时：上游调用时限默认 5 秒，可用 `APPLE_RESOLVE_TIMEOUT_MS` 覆盖，用
 * AbortController 真取消 fetch，同时用 Promise.race 兜底（仿 deezer.ts）。
 */

export const config = { runtime: 'nodejs' };

/** 默认的上游调用时限（毫秒）：参考实现定 5 秒。 */
export const DEFAULT_APPLE_RESOLVE_TIMEOUT_MS = 5000;

/** Apple 公开 Lookup 的入口：免 key，无需认证。 */
export const APPLE_LOOKUP_BASE_URL = 'https://itunes.apple.com/lookup';

/** 分享链接里只认的两种形状：单曲，或带 ?i= 挑一首的专辑。 */
const SHARE_LINK_PATTERN = /^https:\/\/music\.apple\.com\/([a-zA-Z]{2})\/(song|album)\/(?:([^/?#]+)\/)?([1-9][0-9]*)(?:\?([^#]*))?(?:#.*)?$/u;

/** 歌曲/专辑 id：正整数，不接受前导 0 与空串。 */
const POSITIVE_ID = /^[1-9][0-9]*$/;

export interface AppleResolveHttpRequest {
    method?: string;
    url?: string;
    headers?: Record<string, string | string[] | undefined>;
    body?: unknown;
}

export interface AppleResolveHttpResponse {
    writeHead: (status: number, headers?: Record<string, string | string[]>) => void;
    end: (body?: string) => void;
}

/** 上游 fetch 的最小形状：只认这一层，测试用替身代替时不用拼一个完整 Response。 */
export interface AppleResolveFetchResponse {
    status: number;
    ok: boolean;
    headers: { get: (name: string) => string | null };
    json: () => Promise<unknown>;
}

export type AppleResolveFetch = (
    url: string,
    init?: {
        method?: string;
        headers?: Record<string, string>;
        body?: string;
        signal?: AbortSignal;
        /** Upstream calls never follow a redirect: a 3xx is an upstream error, not a new address. */
        redirect?: 'error' | 'follow' | 'manual';
    },
) => Promise<AppleResolveFetchResponse>;

export interface AppleResolveHandlerOptions {
    /** 上游调用时限（毫秒）；不填时读 `APPLE_RESOLVE_TIMEOUT_MS`，再不填用默认值。 */
    timeoutMs?: number;
    /** 上游 fetch 实现；不填时用全局 fetch。测试注入替身，绝不发真实请求。 */
    fetchImpl?: AppleResolveFetch;
}

/** 识别到的一首歌：id 与地区是链接里读出来的，其余是 Lookup 答的。 */
export interface AppleResolvedTrack {
    id: string;
    storefront: string;
    title: string;
    artist: string;
    album: string | null;
    cover: string | null;
    durationMs: number | null;
    embedUrl: string;
    /** 公开试听地址（Lookup 自带的 30 秒试听）：没有时省略。只作信息展示，绝不进播放器。 */
    previewUrl?: string;
}

const resolveTimeoutMs = (options: AppleResolveHandlerOptions): number => {
    if (options.timeoutMs !== undefined && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0) {
        return Math.floor(options.timeoutMs);
    }
    const fromEnv = Number(process.env.APPLE_RESOLVE_TIMEOUT_MS);
    if (Number.isFinite(fromEnv) && fromEnv > 0) return Math.floor(fromEnv);
    return DEFAULT_APPLE_RESOLVE_TIMEOUT_MS;
};

class ResolveError extends Error {
    readonly status: number;
    readonly code: string;

    constructor(status: number, code: string) {
        super(code);
        this.name = 'ResolveError';
        this.status = status;
        this.code = code;
    }
}

const invalidSongUrl = (): ResolveError => new ResolveError(400, 'invalid_song_url');

const sendJson = (res: AppleResolveHttpResponse, status: number, body: unknown, headers: Record<string, string> = {}): void => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
    res.end(JSON.stringify(body));
};

/**
 * 从一条分享链接里读出地区与歌曲 id。先按字面检查 authority 与路径——URL 解析会
 * 把 :443 与 .. 归一化掉，那类链接必须在这里就拦下，而不是解析后再认。
 */
export const parseAppleShareLink = (raw: string): { storefront: string; id: string } => {
    if (!raw || raw.length > 4096 || /[\\\u0000-\u0020\u007f]/u.test(raw)) throw invalidSongUrl();
    const match = SHARE_LINK_PATTERN.exec(raw);
    if (!match) throw invalidSongUrl();
    if (match[3]) {
        let slug: string;
        try {
            slug = decodeURIComponent(match[3]);
        } catch {
            throw invalidSongUrl();
        }
        if (slug === '.' || slug === '..' || /[/\\\u0000-\u001f\u007f]/u.test(slug)) throw invalidSongUrl();
    }
    const ids = new URLSearchParams(match[5]).getAll('i');
    if (match[2] === 'album' && (ids.length !== 1 || !POSITIVE_ID.test(ids[0]))) throw invalidSongUrl();
    return { storefront: match[1].toLowerCase(), id: match[2] === 'song' ? match[4] : ids[0] };
};

/** 只留干净的 https 链接：带账号密码或别的协议一律不要。 */
const httpsLink = (value: unknown): string | null => {
    if (typeof value !== 'string') return null;
    try {
        const url = new URL(value);
        if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
    } catch {
        return null;
    }
    return null;
};

class UpstreamTimeoutError extends Error {
    constructor() {
        super('Apple lookup timed out');
        this.name = 'UpstreamTimeoutError';
    }
}

export const createAppleResolveHandler = (options: AppleResolveHandlerOptions = {}) => {
    const timeoutMs = resolveTimeoutMs(options);
    const fetchImpl: AppleResolveFetch = options.fetchImpl ?? fetch;

    /**
     * 带时限的上游调用：AbortController 让真 fetch 取消，同时用 Promise.race 兜底——
     * 不监听 signal 的调用（如挂起的上游）也不再等，超时后直接报超时（仿 deezer.ts）。
     */
    const fetchWithTimeout = async (url: string): Promise<AppleResolveFetchResponse> => {
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            return await Promise.race([
                fetchImpl(url, { signal: controller.signal, redirect: 'error' }),
                new Promise<never>((_resolve, reject) => {
                    timer = setTimeout(() => {
                        controller.abort();
                        reject(new UpstreamTimeoutError());
                    }, timeoutMs);
                }),
            ]);
        } catch (error) {
            if (error instanceof UpstreamTimeoutError) throw error;
            if (error instanceof Error && error.name === 'AbortError') throw new UpstreamTimeoutError();
            throw error;
        } finally {
            if (timer !== undefined) clearTimeout(timer);
        }
    };

    /**
     * 只把歌曲 id 与地区传给上游，在返回的行里找 wrapperType 为 track、kind 为
     * song、trackId 对得上的那一行：地区目录不同，曲目可能不可用，找不到就是 404。
     */
    const resolveTrack = async (storefront: string, id: string): Promise<AppleResolvedTrack> => {
        const url = new URL(APPLE_LOOKUP_BASE_URL);
        url.search = new URLSearchParams({ id, country: storefront.toUpperCase() }).toString();
        let results: unknown[];
        try {
            const response = await fetchWithTimeout(url.toString());
            if (!response.ok) throw new Error('Upstream answered with an error status');
            const body = await response.json();
            if (!body || typeof body !== 'object' || !Array.isArray((body as { results?: unknown }).results)) {
                throw new Error('Upstream answered without a results list');
            }
            results = (body as { results: unknown[] }).results;
        } catch (error) {
            if (error instanceof UpstreamTimeoutError) throw new ResolveError(502, 'lookup_timeout');
            throw new ResolveError(502, 'lookup_failed');
        }
        const track = (results as Array<Record<string, unknown> | null | undefined>).find(entry =>
            entry?.wrapperType === 'track' && entry.kind === 'song' && String(entry.trackId) === id);
        if (!track) throw new ResolveError(404, 'song_not_found');
        if (typeof track.trackName !== 'string' || typeof track.artistName !== 'string') {
            throw new ResolveError(502, 'lookup_failed');
        }
        const album = typeof track.collectionName === 'string' ? track.collectionName : null;
        const collection = String(track.collectionId);
        const embedPath = POSITIVE_ID.test(collection) ? `album/${collection}?i=${id}` : `song/${id}`;
        const previewUrl = httpsLink(track.previewUrl);
        return {
            id,
            storefront,
            title: track.trackName,
            artist: track.artistName,
            album,
            cover: httpsLink(track.artworkUrl100),
            durationMs: Number.isSafeInteger(track.trackTimeMillis) && (track.trackTimeMillis as number) >= 0
                ? track.trackTimeMillis as number
                : null,
            embedUrl: `https://embed.music.apple.com/${storefront}/${embedPath}`,
            ...(previewUrl ? { previewUrl } : {}),
        };
    };

    return async (req: AppleResolveHttpRequest, res: AppleResolveHttpResponse): Promise<void> => {
        try {
            const url = new URL(req.url ?? '/', 'http://localhost');
            if (url.pathname !== '/api/apple/resolve') {
                sendJson(res, 404, { error: 'route_not_found' });
                return;
            }
            if (req.method !== 'GET') {
                sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET' });
                return;
            }
            const urls = url.searchParams.getAll('url');
            if (urls.length !== 1) throw invalidSongUrl();
            const parsed = parseAppleShareLink(urls[0]);
            sendJson(res, 200, await resolveTrack(parsed.storefront, parsed.id));
        } catch (error) {
            if (error instanceof ResolveError) {
                sendJson(res, error.status, { error: error.code });
                return;
            }
            sendJson(res, 500, { error: 'internal_error' });
        }
    };
};

export default createAppleResolveHandler();
