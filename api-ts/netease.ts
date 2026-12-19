// api-ts/netease.ts
//
// Vercel 上的网易云 API 入口（Node Runtime，iad1）：同源 `/api/music-data/<路径>`
// （中性名，不含平台名；2026-12-15 自旧路径 /api/netease 改名，疑似大陆路径对
// 旧路径关键词过滤，见 src/services/onlineMusic/netease/netease.ts）由本函数
// 转发到 api-enhanced 上游，替代旧的 vercel.json 外部 rewrite。函数文件名不变：
// 浏览器不可见，改名只会白动 functions 配置与生成脚本。
//
// 为什么搬进来：2026-12-14 Ma 关 VPN 手机实测，网易云（外部 rewrite）二维码/搜歌/
// 首页长时间无响应，而走自有函数的酷狗/QQ/KKBOX/波点 1–4 秒正常；境外探针三条路
// 都正常，差异只在大陆手机到边缘的路径上。
//
// 为什么是 Node 不是 Edge：同日晚 Ma 关 VPN 中国移动 5G 无痕复测 Edge 版，
// 二维码 31 秒无响应、搜歌 14 秒假空，而酷狗/KKBOX 的 Node 函数 2–4 秒正常
// （QQ 的 Edge 入口也快）；境外探针带 iPhone UA 搜歌 1.6–2.9 秒、取码约 2.3 秒
// 同样正常，请求头不是差异。假设离 Ma 近的 Edge PoP 到上游慢/被限，故改 Node
// Runtime 并在 vercel.json 把本函数钉在 iad1，与酷狗/KKBOX/波点同路；Node 名额
// 靠汽水适配层改下划线 helper 腾出（见 api-ts/_qishui.ts），总数不超 12 上限。
// vercel.json 同时给本函数 maxDuration 30：Node 默认 10 秒会截断下面的 14 秒
// 重试预算。
//
// 扁平入口：vercel.json 先把 `/api/music-data/login/qr/key`（及旧路径同形，
// 客户端已不再请求）rewrite 成函数入口的 `?path=/login/qr/key`，本文件从
// `path` 还原后端路径（照抄 qq.ts 先例）。
// 其余 query（含前端带的 `cookie` 参数）原样透传。
//
// 防 SSRF：上游域名固定（可用服务端环境变量 NETEASE_API_BASE 换实例，只认 https），
// 路径只放行前端实际用到的白名单，方法只放行 GET（前端无 POST 调用），禁止任意 URL。
//
// 超时与重试：单次尝试 7 秒、两次总预算 14 秒真取消；只读 GET 遇到网络错/超时/502/503/504
// 自动重试一次（写操作全走 GET 且有副作用，不重试；POST 同样不重试）。客户端自己的限时（搜歌 15 秒、取码 20 秒）仍在，
// 本层重试主要救上游冷启动与瞬时抖动。
//
// 响应：状态码与 body 原样透传，content-type 与 set-cookie 保留；
// content-encoding/length 等传输头由运行时重算，不透传。

export const config = { runtime: 'nodejs' };

/** api-enhanced 上游默认地址（与 api-ts/track.ts 的默认值一致，换实例两处同步）。 */
export const DEFAULT_NETEASE_UPSTREAM = 'https://api-enhanced-pied-rho.vercel.app';

/** 单次上游尝试时限（毫秒）。 */
export const NETEASE_PROXY_ATTEMPT_TIMEOUT_MS = 7_000;

/** 两次尝试总预算：装进客户端最短的 15 秒限时（搜歌/歌词/首页）。 */
export const NETEASE_PROXY_TOTAL_BUDGET_MS = 14_000;

/** 前端实际用到的网易云路径白名单（src/services/onlineMusic/netease/ 的全部端点）。 */
export const NETEASE_PROXY_PATHS = new Set([
    '/album',
    '/album/detail/dynamic',
    '/album/new',
    '/album/sub',
    '/album/sublist',
    '/artist/album',
    '/artist/detail',
    '/artist/songs',
    '/artist/top/song',
    '/cloud/lyric/get',
    '/cloudsearch',
    '/daily_signin',
    '/fm_trash',
    '/history/recommend/songs',
    '/history/recommend/songs/detail',
    '/homepage/block/page',
    '/like',
    '/likelist',
    '/login',
    '/login/qr/check',
    '/login/qr/create',
    '/login/qr/key',
    '/login/status',
    '/logout',
    '/lyric/new',
    '/personal/fm/mode',
    '/personal_fm',
    '/personalized',
    '/playlist/detail',
    '/playlist/detail/dynamic',
    '/playlist/subscribe',
    '/playlist/track/all',
    '/playlist/tracks',
    '/recommend/category/configs',
    '/recommend/category/set',
    '/recommend/category/songs',
    '/recommend/resource',
    '/recommend/songs',
    '/recommend/songs/dislike',
    '/register/anonimous',
    '/scrobble/v1',
    '/search',
    '/simi/song',
    '/song/chorus',
    '/song/copyright/rcmd',
    '/song/detail',
    '/song/url/v1',
    '/top/playlist',
    '/top/song',
    '/toplist',
    '/user',
    '/user/account',
    '/user/cloud',
    '/user/cloud/detail',
    '/user/playlist',
    '/user/record',
    '/artist/desc',
    '/artist/sub',
    '/comment/hot',
    '/comment/music',
    '/follow',
    '/listen/data/realtime/report',
    '/listen/data/report',
    '/listen/data/song/play/rank',
    '/listen/data/today/song',
    '/listen/data/total',
    '/listen/data/year/report',
    '/lyric',
    '/playlist/create',
    '/playlist/desc/update',
    '/playlist/name/update',
    '/playlist/tags/update',
    '/recent/listen/list',
    '/record/recent/song',
    '/scrobble',
    '/song/like/check',
    '/song/wiki/summary',
    '/summary/annual',
    '/toplist/detail',
    '/user/detail',
    '/user/followeds',
    '/user/follows',
    '/user/level',
    '/user/subcount',
]);

/** 写操作路径（本平台写全走 GET）：失败不重试，避免重复执行。 */
const WRITE_PATHS = new Set([
    '/album/sub', '/daily_signin', '/fm_trash', '/follow', '/like', '/logout',
    '/playlist/create', '/playlist/desc/update', '/playlist/name/update',
    '/playlist/subscribe', '/playlist/tags/update', '/playlist/tracks',
    '/artist/sub', '/recommend/category/set', '/recommend/songs/dislike',
    '/scrobble', '/scrobble/v1',
]);

/** 上游保留参数：外部注入可改上游去向，转发前删掉。 */
const RESERVED_PARAMS = ['proxy', 'domain', 'headers', 'realIP', 'ua', 'crypto', 'e_r', 'timeout', 'checkToken'];

type FetchImpl = (input: string, init: RequestInit) => Promise<Response>;

const resolveUpstream = (envValue: string | undefined): string => {
    if (envValue) {
        try {
            const parsed = new URL(envValue);
            if (parsed.protocol === 'https:') return parsed.origin;
        } catch {
            // 环境变量写坏时回默认上游，不让整条网易云链陪葬。
        }
    }
    return DEFAULT_NETEASE_UPSTREAM;
};

const jsonError = (status: number, message: string): Response => new Response(
    JSON.stringify({ code: status, message }),
    { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } },
);

export const createNeteaseProxyHandler = (
    fetchImpl: FetchImpl = (input, init) => fetch(input, init),
    attemptTimeoutMs: number = NETEASE_PROXY_ATTEMPT_TIMEOUT_MS,
    upstreamEnv: string | undefined = typeof process !== 'undefined' ? process.env.NETEASE_API_BASE : undefined,
) => async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204 });
    if (request.method !== 'GET') {
        return jsonError(405, 'method not allowed');
    }

    const url = new URL(request.url);
    const params = new URLSearchParams(url.search);
    const rawPath = params.get('path') ?? '';
    params.delete('path');
    for (const key of [...params.keys()]) {
        if (RESERVED_PARAMS.some(name => key === name || key.startsWith(`${name}[`))) params.delete(key);
    }
    const path = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;

    // 聚合兜底子路由 `/api/music-data/gd`：并进本函数（12 个函数上限，不新增文件），
    // 转发公开聚合接口（GDStudio music-api）的匿名搜索/播放地址——会员歌在本平台
    // 只有试听或无地址时，前端靠它拿同名全曲（见 aggregateAudioFallback.ts）。
    // 参数白名单：types 只放行 search/url，source 只放行 netease/kuwo/joox；
    // 不转发 cookie 等任何凭据，上游域名固定，防 SSRF。
    const isAggregate = path === '/gd';
    if (isAggregate) {
        const types = params.get('types') ?? '';
        const source = params.get('source') ?? '';
        if (!['search', 'url'].includes(types) || !['netease', 'kuwo', 'joox'].includes(source)) {
            return jsonError(400, 'invalid aggregate request');
        }
        const clean = new URLSearchParams({ types, source });
        for (const key of ['name', 'id', 'count', 'br']) {
            const value = params.get(key);
            if (value !== null) {
                if (value.length > 200) return jsonError(400, 'invalid aggregate request');
                clean.set(key, value);
            }
        }
        params.delete('path');
        for (const key of [...params.keys()]) params.delete(key);
        for (const [key, value] of clean) params.set(key, value);
    } else if (!NETEASE_PROXY_PATHS.has(path)) {
        return jsonError(404, 'unknown netease path');
    }

    const search = params.toString();
    const target = isAggregate
        ? `https://music-api.gdstudio.xyz/api.php${search ? `?${search}` : ''}`
        : `${resolveUpstream(upstreamEnv)}${path}${search ? `?${search}` : ''}`;

    const headers = new Headers();
    for (const name of isAggregate ? ['accept', 'user-agent'] : ['accept', 'content-type', 'cookie', 'user-agent']) {
        const value = request.headers.get(name);
        if (value) headers.set(name, value);
    }

    const startedAt = Date.now();
    // 聚合上游负载时搜索实测 14-15 秒才答（2026-12-19），网易云的 7/14 秒
    // 预算会把答案掐在路上；聚合子路由单独给 16 秒单次预算（客户端同为
    // 16 秒、等待上限 25 秒），不影响网易云路径的客户端 15 秒限时。
    const budgetMs = isAggregate ? 16_000 : NETEASE_PROXY_TOTAL_BUDGET_MS;
    const attempt = async (): Promise<{ status: number; headers: Headers; body: ArrayBuffer }> => {
        const remaining = budgetMs - (Date.now() - startedAt);
        if (remaining <= 0) throw new Error('proxy budget exhausted');
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), Math.min(isAggregate ? budgetMs : attemptTimeoutMs, remaining));
        try {
            const res = await fetchImpl(target, {
                method: 'GET',
                headers,
                signal: controller.signal,
                redirect: 'manual',
            });
            // body 读取也在计时器内：慢滴/断流同样超时并走重试，不无限挂。
            const nullBody = res.status === 204 || res.status === 304;
            return { status: res.status, headers: res.headers, body: nullBody ? new ArrayBuffer(0) : await res.arrayBuffer() };
        } finally {
            clearTimeout(timer);
        }
    };

    let upstream: { status: number; headers: Headers; body: ArrayBuffer };
    try {
        upstream = await attempt();
        if (!WRITE_PATHS.has(path) && [502, 503, 504].includes(upstream.status)) {
            upstream = await attempt();
        }
    } catch {
        if (WRITE_PATHS.has(path)) return jsonError(502, 'netease upstream unreachable');
        try {
            upstream = await attempt();
        } catch {
            return jsonError(502, 'netease upstream unreachable');
        }
    }

    const responseHeaders = new Headers();
    const contentType = upstream.headers.get('content-type');
    if (contentType) responseHeaders.set('content-type', contentType);
    const setCookies = isAggregate ? [] : typeof upstream.headers.getSetCookie === 'function'
        ? upstream.headers.getSetCookie()
        : [upstream.headers.get('set-cookie')].filter((v): v is string => Boolean(v));
    for (const cookie of setCookies) responseHeaders.append('set-cookie', cookie);
    const location = upstream.headers.get('location');
    if (location) responseHeaders.set('location', location);
    responseHeaders.set('cache-control', 'no-store');

    const nullBody = upstream.status === 204 || upstream.status === 304;
    return new Response(nullBody ? null : upstream.body, {
        status: upstream.status,
        headers: responseHeaders,
    });
};

/** Node 入口的最小请求形状（与 track/bodian 同款，不引 @vercel/node 类型）。 */
export interface NeteaseHttpRequest {
    method?: string;
    url?: string;
    headers?: Record<string, string | string[] | undefined>;
}

/** Node 入口的最小响应形状。 */
export interface NeteaseHttpResponse {
    writeHead: (status: number, headers?: Record<string, string | string[]>) => void;
    end: (body?: string | Uint8Array) => void;
}

/**
 * Node Runtime 适配层：Vercel 的 Node 函数按 (req, res) 调用默认导出，
 * 直接挂上面的 Web handler 会因 req.url 是相对路径、headers 没有 .get 而崩
 * （2026-12-14 Preview 实测 FUNCTION_INVOCATION_FAILED）。这里把 Node 请求
 * 拼成 Web Request 交给代理核心，再把 Response 写回 res；代理的安全设计
 * （白名单/剥离/重试/透传）全在核心里，本层不增删语义。GET/OPTIONS 无 body，
 * 非 GET 由核心直接 405，不读请求体。
 */
export const createNeteaseNodeHandler = (
    webHandler: (request: Request) => Promise<Response> = createNeteaseProxyHandler(),
) => async (req: NeteaseHttpRequest, res: NeteaseHttpResponse): Promise<void> => {
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers ?? {})) {
        if (value === undefined) continue;
        headers.set(name, Array.isArray(value) ? value.join(name === 'cookie' ? '; ' : ', ') : value);
    }
    const host = headers.get('host') ?? 'localhost';
    const request = new Request(`https://${host}${req.url ?? '/'}`, {
        method: req.method ?? 'GET',
        headers,
    });
    const response = await webHandler(request);
    const responseHeaders: Record<string, string | string[]> = {};
    response.headers.forEach((value, name) => {
        if (name !== 'set-cookie') responseHeaders[name] = value;
    });
    const setCookies = typeof response.headers.getSetCookie === 'function'
        ? response.headers.getSetCookie()
        : [];
    if (setCookies.length > 0) responseHeaders['set-cookie'] = setCookies;
    res.writeHead(response.status, responseHeaders);
    const body = await response.arrayBuffer();
    res.end(body.byteLength > 0 ? new Uint8Array(body) : undefined);
};

export default createNeteaseNodeHandler();
