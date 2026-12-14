// api-ts/qishuiSearch.ts
//
// Vercel 上的汽水关键词搜索入口：
//   `GET /api/qishuiSearch?q=起风了&limit=20&cursor=…` 搜曲目。
//
// 只读、不登录、不解密：上游是 qishui-api 的 /search（Luna PC 关键词搜索，
// 见 api-ts/_qishui.ts），前端只调这个同源入口，不直接碰 qishui-api 裸域名。
// Cookie 只经 X-Qishui-Cookie 头透传给上游（与 /api/track、/api/qishuiRecommend
// 同款规则：只透传，不记日志、不回显、不进错误详情）；匿名时行为不变。
// 上游 401/403 同样分两态：带了 Cookie 是凭证失效（qishui_auth_expired），
// 匿名是缺登录（qishui_auth_required）。
//
// 上游搜索的回答形状不固定：空结果时 data 是空对象，有结果时曲目可能在
// data.result_groups（混合搜索同款结构）、data.tracks、data.list 里，或
// data 本身就是数组；解析时几种都认，认不出的条目跳过，绝不编造曲目。
// 搜不到不是错：空结果回 200 + 空数组，前端据此走另一家平台兜底。
//
// 超时：上游调用时限默认 8 秒（仿 qishuiRecommend），超时回 504。
// 错误：入参不合法 400；非 GET 405；上游答不上话 502；超时 504。
// Cache-Control: private, max-age=60。

import { authFailure, parseRecommendTrack, resolveQishuiApiBase } from './_qishui.js';
import type { QishuiFailure, QishuiRecommendTrack } from './_qishui.js';
import type { TrackFetch } from './track.js';

export const config = { runtime: 'nodejs' };

/** 默认的上游调用时限（毫秒）：留在平台默认函数时长之内。 */
export const DEFAULT_QISHUI_SEARCH_TIMEOUT_MS = 8000;

export interface QishuiSearchHttpRequest {
    method?: string;
    url?: string;
    headers?: Record<string, string | string[] | undefined>;
}

export interface QishuiSearchHttpResponse {
    writeHead: (status: number, headers?: Record<string, string | string[]>) => void;
    end: (body?: string) => void;
}

/** 上游 fetch 的最小形状：只认这一层，测试用替身代替时不用拼一个完整 Response。 */
export interface QishuiSearchFetchResponse {
    ok: boolean;
    status: number;
    /** 跟随跳转后的最终 URL。 */
    url: string;
    json: () => Promise<unknown>;
    text: () => Promise<string>;
}

export type QishuiSearchFetch = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<QishuiSearchFetchResponse>;

export interface CreateQishuiSearchHandlerOptions {
    fetchImpl?: QishuiSearchFetch;
    timeoutMs?: number;
    qishuiApiBase?: string;
}

type SearchError = { status: number; code: string; message: string };

const searchError = (status: number, code: string, message: string): SearchError => ({
    status,
    code,
    message,
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;

/** 请求头里取值：Node 会把收到的头名转小写，但测试可能按原样传，大小写都认。 */
const readHeader = (headers: QishuiSearchHttpRequest['headers'], name: string): string | undefined => {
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

/** 上游一页的条数，夹在上游接受的范围里（最多 50）。 */
const clampPageCount = (count: number | undefined, fallback: number): number => {
    if (count === undefined || !Number.isFinite(count)) return fallback;
    return Math.min(50, Math.max(1, Math.floor(count)));
};

/**
 * 混合搜索同款结构里的一条资源取曲目：entity.track_wrapper.track、
 * entity.track、或资源本身就是曲目。别的类型（歌单、视频）没有曲目，返回 null。
 */
const trackFromMixedResource = (resource: unknown): unknown => {
    if (!isRecord(resource)) return null;
    const entity = isRecord(resource.entity) ? resource.entity : null;
    if (entity) {
        if (isRecord(entity.track_wrapper) && isRecord(entity.track_wrapper.track)) return entity.track_wrapper.track;
        if (isRecord(entity.track)) return entity.track;
        return null;
    }
    return resource;
};

/**
 * 上游搜索回答里抠曲目：几种回答形状都认（result_groups、tracks、list、
 * 数组、单条），每条走同一支曲目解析；认不出的跳过，不让一条坏数据拖垮整页。
 * 空回答（上游搜不到时 data 是空对象）就是空数组，不是错。
 */
export const parseSearchTracks = (body: unknown): QishuiRecommendTrack[] => {
    const data = isRecord(body) && isRecord(body.data) ? body.data : null;
    if (!data && !Array.isArray(body)) return [];
    const candidates: unknown[] = [];
    if (Array.isArray(data)) {
        candidates.push(...data);
    } else if (isRecord(data)) {
        if (Array.isArray(data.result_groups)) {
            for (const group of data.result_groups) {
                if (!isRecord(group) || !Array.isArray(group.data)) continue;
                for (const resource of group.data) candidates.push(trackFromMixedResource(resource));
            }
        }
        if (Array.isArray(data.tracks)) candidates.push(...data.tracks);
        if (Array.isArray(data.list)) candidates.push(...data.list);
        if (isRecord(data.track)) candidates.push(data.track);
    }
    if (Array.isArray(body)) candidates.push(...body);
    return candidates
        .map(item => parseRecommendTrack(item))
        .filter((entry): entry is QishuiRecommendTrack => entry !== null);
};

export type QishuiSearchResult =
    | { ok: true; tracks: QishuiRecommendTrack[]; hasMore: boolean; nextCursor: string }
    | QishuiFailure;

/**
 * 关键词搜曲目：上游 /search，Cookie 原样透传。游标是上游的数字偏移，
 * 空串即第一页；回来的曲目已解析成曲目卡片要的形状。
 */
export const fetchUpstreamSearchTracks = async (
    base: string | undefined,
    query: string,
    limit: number,
    cursor: string | undefined,
    options: {
        fetchImpl?: QishuiSearchFetch;
        timeoutMs?: number;
        token?: string;
        cookie?: string;
    } = {},
): Promise<QishuiSearchResult> => {
    if (!base) {
        return { ok: false, status: 503, code: 'qishui_api_not_configured', message: 'QISHUI_API_BASE is not set: no qishui-api is reachable from this deployment' };
    }
    const fetchImpl: QishuiSearchFetch = options.fetchImpl ?? (async (url, init) => {
        const response = await fetch(url, init);
        return {
            ok: response.ok,
            status: response.status,
            url: response.url,
            json: () => response.json() as Promise<unknown>,
            text: () => response.text(),
        };
    });
    const timeoutMs = options.timeoutMs ?? DEFAULT_QISHUI_SEARCH_TIMEOUT_MS;
    const token = options.token?.trim() || undefined;
    const cookie = options.cookie?.trim() || undefined;
    const params = new URLSearchParams({ keywords: query });
    if (cursor) params.set('cursor', cursor);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetchImpl(`${base}/search?${params.toString()}`, {
            signal: controller.signal,
            // X-Qishui-Token 是服务端自己的防滥用鉴权（环境变量），Cookie 是用户绑定的
            // 汽水登录凭证：两个头用途不同，都带上，互不覆盖。都没有时不带 headers。
            ...(token || cookie ? {
                headers: {
                    ...(token ? { 'X-Qishui-Token': token } : {}),
                    ...(cookie ? { Cookie: cookie } : {}),
                },
            } : {}),
        });
        const body: unknown = await response.json().catch(() => null);
        if (response.status === 401 || response.status === 403) {
            return authFailure(response.status, cookie);
        }
        if (!response.ok || !isRecord(body)) {
            return { ok: false, status: response.status >= 400 ? response.status : 502, code: 'upstream_failed', message: 'qishui-api did not answer the search' };
        }
        const tracks = parseSearchTracks(body);
        // 上游的游标是数字偏移：满页回来就可能还有下一页，下一页的偏移就是这一页的条数；
        // 不满页即最后一页。
        const limitValue = clampPageCount(limit, 20);
        const hasMore = tracks.length >= limitValue;
        const nextCursor = hasMore ? String((cursor ? Number(cursor) || 0 : 0) + tracks.length) : '';
        return { ok: true, tracks, hasMore, nextCursor };
    } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
            return { ok: false, status: 504, code: 'upstream_timeout', message: 'qishui-api did not answer in time' };
        }
        return { ok: false, status: 502, code: 'upstream_failed', message: 'qishui-api did not answer the search' };
    } finally {
        clearTimeout(timer);
    }
};

export const createQishuiSearchHandler = (options: CreateQishuiSearchHandlerOptions = {}) => {
    const fetchImpl: QishuiSearchFetch = options.fetchImpl ?? (async (url, init) => {
        const response = await fetch(url, init);
        return {
            ok: response.ok,
            status: response.status,
            url: response.url,
            json: () => response.json() as Promise<unknown>,
            text: () => response.text(),
        };
    });
    const timeoutMs = options.timeoutMs ?? DEFAULT_QISHUI_SEARCH_TIMEOUT_MS;
    const qishuiApiBase = resolveQishuiApiBase(options.qishuiApiBase ?? process.env.QISHUI_API_BASE);
    const token = process.env.QISHUI_API_TOKEN;

    return async (req: QishuiSearchHttpRequest, res: QishuiSearchHttpResponse): Promise<void> => {
        const send = (status: number, body: unknown) => {
            res.writeHead(status, {
                'Content-Type': 'application/json',
                'Cache-Control': 'private, max-age=60',
            });
            res.end(JSON.stringify(body));
        };
        const sendError = (error: SearchError) => {
            // 错误不缓存：503/422 被私缓存 60 秒会拖慢重试。
            res.writeHead(error.status, {
                'Content-Type': 'application/json',
                'Cache-Control': 'no-store',
            });
            res.end(JSON.stringify({ error: error.code, message: error.message }));
        };

        try {
            if (req.method && req.method !== 'GET') {
                sendError(searchError(405, 'method_not_allowed', 'Only GET is supported'));
                return;
            }
            if (!qishuiApiBase) {
                sendError(searchError(503, 'qishui_api_not_configured', 'QISHUI_API_BASE is not set: no qishui-api is reachable from this deployment'));
                return;
            }
            const requestUrl = new URL(req.url ?? '/', 'http://localhost');
            const query = requestUrl.searchParams.get('q')?.trim() || undefined;
            if (!query) {
                sendError(searchError(400, 'invalid_request', 'A search keyword is required'));
                return;
            }
            const countParam = requestUrl.searchParams.get('limit') ?? undefined;
            const limit = countParam === undefined ? 20 : Number(countParam);
            const cursor = requestUrl.searchParams.get('cursor') ?? undefined;
            // 用户绑定的汽水 Cookie：只读一次、只交给 qishui-api；没带就是匿名，和以前一样。
            const qishuiCookie = readHeader(req.headers, 'X-Qishui-Cookie');

            const result = await fetchUpstreamSearchTracks(
                qishuiApiBase,
                query,
                Number.isFinite(limit) ? limit : 20,
                cursor,
                { fetchImpl, timeoutMs, token, cookie: qishuiCookie },
            );
            if (!result.ok) {
                sendError(searchError(result.status, result.code, result.message));
                return;
            }
            send(200, {
                tracks: result.tracks,
                hasMore: result.hasMore,
                nextCursor: result.nextCursor,
            });
        } catch (error) {
            if (error instanceof Error && error.name === 'AbortError') {
                sendError(searchError(504, 'upstream_timeout', 'The upstream service did not answer in time'));
                return;
            }
            if (isRecord(error) && typeof error.status === 'number' && typeof error.code === 'string') {
                sendError(error as unknown as SearchError);
                return;
            }
            console.error('[qishuiSearch] request failed:', error);
            sendError(searchError(502, 'upstream_failed', 'The upstream service did not answer'));
        }
    };
};

const qishuiSearchHandler = createQishuiSearchHandler();

export default qishuiSearchHandler;
