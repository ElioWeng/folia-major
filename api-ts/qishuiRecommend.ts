// api-ts/qishuiRecommend.ts
//
// Vercel 上的汽水推荐歌单入口：
//   `GET /api/qishuiRecommend?count=20&cursor=…` 列推荐歌单；
//   `GET /api/qishuiRecommend?playlistId=<id>&count=20&cursor=…` 读一个歌单的曲目。
//
// 只读、不登录、不解密：上游是 qishui-api 的 /recommend/playlist 与
// /playlist/detail（见 api-ts/_qishui.ts），前端只调这个同源入口，不直接碰
// qishui-api 裸域名。Cookie 只经 X-Qishui-Cookie 头透传给上游（与 /api/track
// 的汽水分支同款规则：只透传，不记日志、不回显、不进错误详情）；匿名时行为不变。
// 上游 401/403 同样分两态：带了 Cookie 是凭证失效（qishui_auth_expired），
// 匿名是缺登录（qishui_auth_required）。
//
// 超时：上游调用时限默认 8 秒（仿 track.ts），超时回 504。
// 错误：入参不合法 400；歌单不存在 404；非 GET 405；上游答不上话 502；超时 504。
// Cache-Control: private, max-age=60。

import { createQishuiClient, resolveQishuiApiBase } from './_qishui.js';

export const config = { runtime: 'nodejs' };

/** 默认的上游调用时限（毫秒）：留在平台默认函数时长之内。 */
export const DEFAULT_QISHUI_RECOMMEND_TIMEOUT_MS = 8000;

export interface QishuiRecommendHttpRequest {
    method?: string;
    url?: string;
    headers?: Record<string, string | string[] | undefined>;
}

export interface QishuiRecommendHttpResponse {
    writeHead: (status: number, headers?: Record<string, string | string[]>) => void;
    end: (body?: string) => void;
}

/** 上游 fetch 的最小形状：只认这一层，测试用替身代替时不用拼一个完整 Response。 */
export interface QishuiRecommendFetchResponse {
    ok: boolean;
    status: number;
    /** 跟随跳转后的最终 URL（分享链接解析读它，不读页面内容）。 */
    url: string;
    json: () => Promise<unknown>;
    text: () => Promise<string>;
}

export type QishuiRecommendFetch = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<QishuiRecommendFetchResponse>;

export interface CreateQishuiRecommendHandlerOptions {
    fetchImpl?: QishuiRecommendFetch;
    timeoutMs?: number;
    qishuiApiBase?: string;
}

type RecommendError = { status: number; code: string; message: string };

const recommendError = (status: number, code: string, message: string): RecommendError => ({
    status,
    code,
    message,
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;

/** 请求头里取值：Node 会把收到的头名转小写，但测试可能按原样传，大小写都认。 */
const readHeader = (headers: QishuiRecommendHttpRequest['headers'], name: string): string | undefined => {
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

export const createQishuiRecommendHandler = (options: CreateQishuiRecommendHandlerOptions = {}) => {
    const fetchImpl: QishuiRecommendFetch = options.fetchImpl ?? (async (url, init) => {
        const response = await fetch(url, init);
        return {
            ok: response.ok,
            status: response.status,
            url: response.url,
            json: () => response.json() as Promise<unknown>,
            text: () => response.text(),
        };
    });
    const timeoutMs = options.timeoutMs ?? DEFAULT_QISHUI_RECOMMEND_TIMEOUT_MS;
    const qishuiApiBase = resolveQishuiApiBase(options.qishuiApiBase ?? process.env.QISHUI_API_BASE);
    const qishuiClient = createQishuiClient({ base: qishuiApiBase, fetchImpl, timeoutMs, token: process.env.QISHUI_API_TOKEN });

    return async (req: QishuiRecommendHttpRequest, res: QishuiRecommendHttpResponse): Promise<void> => {
        const send = (status: number, body: unknown) => {
            res.writeHead(status, {
                'Content-Type': 'application/json',
                'Cache-Control': 'private, max-age=60',
            });
            res.end(JSON.stringify(body));
        };
        const sendError = (error: RecommendError) => {
            // 错误不缓存：503/422 被私缓存 60 秒会拖慢重试。
            res.writeHead(error.status, {
                'Content-Type': 'application/json',
                'Cache-Control': 'no-store',
            });
            res.end(JSON.stringify({ error: error.code, message: error.message }));
        };

        try {
            if (req.method && req.method !== 'GET') {
                sendError(recommendError(405, 'method_not_allowed', 'Only GET is supported'));
                return;
            }
            if (!qishuiApiBase) {
                sendError(recommendError(503, 'qishui_api_not_configured', 'QISHUI_API_BASE is not set: no qishui-api is reachable from this deployment'));
                return;
            }
            const requestUrl = new URL(req.url ?? '/', 'http://localhost');
            const countParam = requestUrl.searchParams.get('count') ?? undefined;
            const count = countParam === undefined ? 20 : Number(countParam);
            const cursor = requestUrl.searchParams.get('cursor') ?? undefined;
            const playlistId = requestUrl.searchParams.get('playlistId') ?? undefined;
            // 用户绑定的汽水 Cookie：只读一次、只交给 qishui-api；没带就是匿名，和以前一样。
            const qishuiCookie = readHeader(req.headers, 'X-Qishui-Cookie');

            if (playlistId !== undefined) {
                if (!/^\d+$/.test(playlistId)) {
                    sendError(recommendError(400, 'invalid_request', 'A Qishui playlist id is a positive number'));
                    return;
                }
                const playlistTypeParam = requestUrl.searchParams.get('playlistType') ?? undefined;
                const playlistType = playlistTypeParam !== undefined && /^\d+$/.test(playlistTypeParam)
                    ? Number(playlistTypeParam)
                    : undefined;
                const result = await qishuiClient.fetchPlaylistDetail(
                    playlistId,
                    Number.isFinite(count) ? count : 20,
                    cursor,
                    { cookie: qishuiCookie, ...(playlistType !== undefined ? { playlistType } : {}) },
                );
                if (!result.ok) {
                    sendError(recommendError(result.status, result.code, result.message));
                    return;
                }
                send(200, {
                    playlist: result.playlist,
                    tracks: result.tracks,
                    hasMore: result.hasMore,
                    nextCursor: result.nextCursor,
                });
                return;
            }

            const result = await qishuiClient.fetchRecommendedPlaylists(
                Number.isFinite(count) ? count : 20,
                cursor,
                { cookie: qishuiCookie },
            );
            if (!result.ok) {
                sendError(recommendError(result.status, result.code, result.message));
                return;
            }
            send(200, {
                playlists: result.playlists,
                hasMore: result.hasMore,
                nextCursor: result.nextCursor,
            });
        } catch (error) {
            if (error instanceof Error && error.name === 'AbortError') {
                sendError(recommendError(504, 'upstream_timeout', 'The upstream service did not answer in time'));
                return;
            }
            if (isRecord(error) && typeof error.status === 'number' && typeof error.code === 'string') {
                sendError(error as unknown as RecommendError);
                return;
            }
            console.error('[qishuiRecommend] request failed:', error);
            sendError(recommendError(502, 'upstream_failed', 'The upstream service did not answer'));
        }
    };
};

const qishuiRecommendHandler = createQishuiRecommendHandler();

export default qishuiRecommendHandler;
