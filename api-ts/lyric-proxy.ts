import { URL } from 'url';

// 当前文件：Vercel 歌词请求代理函数的 TypeScript 源文件。
//
// 它同时托管封面图片代理（`?coverUrl=<encoded cover URL>`）：搜索结果的封面
// 先直接走 CDN，失败时由本函数在服务端代取。原来封面代理是单独的 /api/cover
// 函数，Vercel Hobby 计划一个部署最多 12 个 Serverless Function，多出的那
// 一个让部署失败，所以把它并进这个本来就是通用上游代理的函数里，不再单独占
// 一个函数名额。它同时托管试听音频代理（`?audioUrl=<encoded audio URL>`）：
// 试听片段不直接走音频 CDN，改由本函数在服务端代取、再以 audio/mpeg 交出去
// （原因见下面的音频分支注释）。歌词分支（`?url=`）的行为一点没变。

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,OPTIONS,PATCH,DELETE,POST,PUT',
  'Access-Control-Allow-Headers': [
    'X-CSRF-Token',
    'X-Requested-With',
    'Accept',
    'Accept-Version',
    'Content-Length',
    'Content-MD5',
    'Content-Type',
    'Date',
    'X-Api-Version',
    'KG-Rec',
    'KG-RC',
    'KG-CLIENTTIMEMS',
    'mid',
    'x-router',
  ].join(', '),
};

const IGNORED_FORWARD_HEADERS = [
  'host',
  'connection',
  'content-length',
  'origin',
  'referer',
  'cookie',
  'authorization',
  'proxy-authorization',
  'x-vercel-protection-bypass',
];

function isAllowedLyricProxyHost(hostname: string): boolean {
  return hostname === 'qq.com' || hostname.endsWith('.qq.com') ||
    hostname === 'y.gtimg.cn' ||
    hostname === 'kugou.com' || hostname.endsWith('.kugou.com') ||
    hostname === 'kgimg.com' || hostname.endsWith('.kgimg.com');
}

// ---- 封面图片代理（cover） ----
//
// `GET /api/lyric-proxy?coverUrl=<encoded cover URL>` 把一张封面图取回来原样交出去。
//
// 为什么需要它：搜索结果的封面直接走各平台 CDN（p*.music.126.net 等），但有些
// 客户端直连 CDN 不通（例如大陆经 VPN 访问时出口 IP 被 CDN 拒），封面就一直是
// 破损图的 "?"。同源代理在服务端代取（Vercel 出口能到 CDN），再交给浏览器，
// 封面就能显示。客户端先试直连，失败才走这里，所以平时不额外占函数调用。
//
// 只放行封面 CDN（网易云 / QQ / 酷狗 / 酷我），其余域名一律 403，不做通用代理。
// 只接受图片（content-type 必须以 image/ 开头）；带尺寸参数的地址取不到时，
// 再试一次去掉查询串的原图（CDN 的尺寸加工端点偶尔比原图先坏）。
// 封面 URL 自带内容哈希、内容不变，成功回答可长缓存（immutable）。
//
// 超时：两次尝试共用 8 秒总时限，超时回 504。错误：入参不合法 400；域名不在
// 白名单 403；非 GET 405；上游取不到图 502；超时 504。

/** 两次尝试共用的总时限（毫秒）：须留在 Hobby 函数 10 秒上限之内，与汽水搜索的 8 秒惯例一致。 */
export const DEFAULT_COVER_PROXY_TIMEOUT_MS = 8000;

/** 单张图的最大体积：Vercel 函数回答的上限之下，封面本就不该这么大。 */
export const MAX_COVER_PROXY_BYTES = 4 * 1024 * 1024;

export interface CoverProxyHttpRequest {
    method?: string;
    url?: string;
}

export interface CoverProxyHttpResponse {
    writeHead: (status: number, headers?: Record<string, string | string[]>) => void;
    end: (body?: string | Uint8Array) => void;
}

/** 上游 fetch 的最小形状：只认这一层，测试用替身代替时不用拼一个完整 Response。 */
export interface CoverProxyFetchResponse {
    ok: boolean;
    status: number;
    headers: { get: (name: string) => string | null };
    arrayBuffer: () => Promise<ArrayBuffer>;
}

export type CoverProxyFetch = (url: string, init?: { signal?: AbortSignal }) => Promise<CoverProxyFetchResponse>;

export interface CreateCoverHandlerOptions {
    fetchImpl?: CoverProxyFetch;
    timeoutMs?: number;
}

const isAllowedCoverHost = (hostname: string): boolean => {
    const host = hostname.toLowerCase();
    return host === 'music.126.net' || host.endsWith('.music.126.net')
        || host === 'y.gtimg.cn' || host === 'y.qq.com'
        || host === 'kugou.com' || host.endsWith('.kugou.com')
        || host === 'kgimg.com' || host.endsWith('.kgimg.com')
        || host === 'kuwo.cn' || host.endsWith('.kuwo.cn');
};

const stripImageSizeQuery = (target: URL): string => {
    const plain = new URL(target.toString());
    plain.search = '';
    plain.hash = '';
    return plain.toString();
};

type CoverFetchResult =
    | { ok: true; contentType: string; body: ArrayBuffer }
    | { ok: false; status: number; code: string; message: string };

const fetchCoverImage = async (
    targetUrl: string,
    fetchImpl: CoverProxyFetch,
    timeoutMs: number,
): Promise<CoverFetchResult> => {
    const attempts = [targetUrl];
    const stripped = stripImageSizeQuery(new URL(targetUrl));
    if (stripped !== targetUrl) attempts.push(stripped);

    // Both attempts share one total budget: each attempt only gets what is left
    // of it, so the whole fetch stays inside the Hobby function limit.
    const deadline = Date.now() + timeoutMs;
    let sawTooLarge = false;
    for (const attempt of attempts) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
            return { ok: false, status: 504, code: 'upstream_timeout', message: 'The cover host did not answer in time' };
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), remaining);
        try {
            const response = await fetchImpl(attempt, { signal: controller.signal });
            const contentType = response.headers.get('content-type') || '';
            if (!response.ok || !contentType.toLowerCase().startsWith('image/')) {
                continue;
            }
            const body = await response.arrayBuffer();
            if (body.byteLength > MAX_COVER_PROXY_BYTES) {
                // A huge resized answer (e.g. ?param=9999y9999) is not the end of it: the
                // plain original is usually much smaller, so try the next address.
                sawTooLarge = true;
                continue;
            }
            return { ok: true, contentType, body };
        } catch (error) {
            if (error instanceof Error && error.name === 'AbortError') {
                return { ok: false, status: 504, code: 'upstream_timeout', message: 'The cover host did not answer in time' };
            }
        } finally {
            clearTimeout(timer);
        }
    }
    if (sawTooLarge) {
        return { ok: false, status: 502, code: 'upstream_too_large', message: 'The upstream image is too large to proxy' };
    }
    return { ok: false, status: 502, code: 'upstream_failed', message: 'The cover host did not return an image' };
};

export const createCoverHandler = (options: CreateCoverHandlerOptions = {}) => {
    const fetchImpl: CoverProxyFetch = options.fetchImpl ?? (async (url, init) => {
        const response = await fetch(url, init);
        return {
            ok: response.ok,
            status: response.status,
            headers: { get: (name: string) => response.headers.get(name) },
            arrayBuffer: () => response.arrayBuffer(),
        };
    });
    const timeoutMs = options.timeoutMs ?? DEFAULT_COVER_PROXY_TIMEOUT_MS;

    return async (req: CoverProxyHttpRequest, res: CoverProxyHttpResponse): Promise<void> => {
        const sendError = (status: number, code: string, message: string) => {
            res.writeHead(status, {
                'Content-Type': 'application/json',
                'Cache-Control': 'no-store',
                'Access-Control-Allow-Origin': '*',
            });
            res.end(JSON.stringify({ error: code, message }));
        };

        try {
            if (req.method === 'OPTIONS') {
                res.writeHead(200, {
                    'Access-Control-Allow-Origin': '*',
                    'Access-Control-Allow-Methods': 'GET,OPTIONS',
                    'Cache-Control': 'no-store',
                });
                res.end();
                return;
            }
            if (req.method && req.method !== 'GET') {
                sendError(405, 'method_not_allowed', 'Only GET is supported');
                return;
            }
            const requestUrl = new URL(req.url ?? '/', 'http://localhost');
            const targetParam = requestUrl.searchParams.get('coverUrl')?.trim() || '';
            if (!targetParam) {
                sendError(400, 'invalid_request', 'A cover url is required');
                return;
            }
            let target: URL;
            try {
                target = new URL(targetParam);
            } catch {
                sendError(400, 'invalid_request', 'The cover url is not a valid URL');
                return;
            }
            if (target.protocol !== 'http:' && target.protocol !== 'https:') {
                sendError(400, 'invalid_request', 'Only http and https cover urls are supported');
                return;
            }
            if (!isAllowedCoverHost(target.hostname)) {
                sendError(403, 'forbidden_host', 'This cover host is not allowed');
                return;
            }

            const result = await fetchCoverImage(target.toString(), fetchImpl, timeoutMs);
            if (!result.ok) {
                sendError(result.status, result.code, result.message);
                return;
            }
            res.writeHead(200, {
                'Content-Type': result.contentType,
                'Cache-Control': 'public, max-age=86400, s-maxage=86400, immutable',
                'Access-Control-Allow-Origin': '*',
            });
            res.end(Buffer.from(result.body));
        } catch (error) {
            if (error instanceof Error && error.name === 'AbortError') {
                sendError(504, 'upstream_timeout', 'The cover host did not answer in time');
                return;
            }
            console.error('[cover] request failed:', error);
            sendError(502, 'upstream_failed', 'The cover host did not answer');
        }
    };
};

const coverHandler = createCoverHandler();

// ---- 试听音频代理（audio） ----
//
// `GET /api/lyric-proxy?audioUrl=<encoded audio URL>` 把一段试听音频取回来原样
// 交出去（Range 也原样转过去，浏览器可以边下边播、拖进度）。
//
// 为什么需要它：试听地址直接走音频 CDN 时，有些客户端到不了（例如大陆经 VPN
// 访问时出口 IP 被 CDN 拒，封面代理就是为这个建的），而且 CDN 给试听的
// Content-Type 会在 audio/mpeg 和 application/octet-stream 之间翻，后者有些
// 浏览器不认作音频、直接报播不了。同源代理在服务端代取（Vercel 出口能到
// CDN），再以 audio/mpeg 交出去，两边的问题一起解决。
//
// 只放行试听音频 CDN（music.126.net 与 cdnt-preview.dzcdn.net），其余域名一律 403，不做通用代理。只接受
// .mp3 地址；回答必须是音频（audio/mpeg 直接过，application/octet-stream
// 改写成 audio/mpeg，其余一律 502）；重定向不跟随（302 即 502），206 必须带
// Content-Range。试听一段约 481KB，体积上限 2MB，超过的一律 502，整曲永远
// 不走这里。成功回答不缓存（no-store）：地址带签名，本来就有有效期。
//
// 试听是边取边送的流式回答：上游一有第一块字节就发给客户端，客户端边下边播，
// 不用等整段 481KB 在服务端下完才收到第一个字节。原来整段下完才回，慢链路的
// 手机上首字节能拖几秒、整段下完就更久，播放器 15 秒收不到一个字节就当成死
// 地址报错。2MB 上限在流式中照样执行（上游报的总长先拦一道，流中途超了就
// 掐断回答）。
//
// 超时：等上游第一个字节 8 秒，之后每两块之间停满 8 秒也算超时，都回 504
//（头已发出时只能掐断回答，改不成错误码）。整段从处理开始 9 秒内必须送完，
// 超了也掐断：Hobby 函数 10 秒上限，慢速但不断流的传输不能无限拖下去，否则
// 平台在 10 秒时中途杀掉函数，客户端拿到的是与声明长度不符的截断音频。
// 错误：入参不合法 400；域名不在白名单 403；
// 非 GET 405；上游取不到音频 502；超时 504。

/** 等上游第一个字节、以及每两块之间停顿的时限（毫秒）。不是整段的总时限：整段的总预算见 TOTAL_AUDIO_PROXY_BUDGET_MS。 */
export const DEFAULT_AUDIO_PROXY_TIMEOUT_MS = 8000;

/** 一段试听从处理开始到送完的总预算（毫秒）：须留在 Hobby 函数 10 秒上限之内，留 1 秒余量。 */
export const TOTAL_AUDIO_PROXY_BUDGET_MS = 9000;

/** 单段试听的最大体积：试听一段约 481KB，整曲永远不走这里。 */
export const MAX_AUDIO_PROXY_BYTES = 2 * 1024 * 1024;

export interface AudioProxyHttpRequest {
    method?: string;
    url?: string;
    headers?: Record<string, string | string[] | undefined>;
}

export interface AudioProxyHttpResponse {
    writeHead: (status: number, headers?: Record<string, string | string[]>) => void;
    /** Sends one streamed chunk after writeHead; absent where the caller only takes a whole body. */
    write?: (chunk: Uint8Array) => void;
    /** Abandons a streamed answer already started; absent where the caller only takes a whole body. */
    destroy?: () => void;
    end: (body?: string | Uint8Array) => void;
}

/** 上游 fetch 的最小形状：只认这一层，测试用替身代替时不用拼一个完整 Response。 */
export interface AudioProxyFetchResponse {
    ok: boolean;
    status: number;
    headers: { get: (name: string) => string | null };
    arrayBuffer: () => Promise<ArrayBuffer>;
    /** The upstream body as a stream, where the runtime gives one; absent in doubles that only carry a whole body. */
    body?: ReadableStream<Uint8Array> | null;
}

export type AudioProxyFetch = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string>; redirect?: RequestRedirect }) => Promise<AudioProxyFetchResponse>;

export interface CreateAudioHandlerOptions {
    fetchImpl?: AudioProxyFetch;
    timeoutMs?: number;
    /** Whole-answer budget in ms; defaults to TOTAL_AUDIO_PROXY_BUDGET_MS. Tests pass a short one. */
    totalBudgetMs?: number;
}

const isAllowedAudioHost = (hostname: string): boolean => {
    const host = hostname.toLowerCase();
    return host === 'music.126.net' || host.endsWith('.music.126.net')
        || host === 'cdnt-preview.dzcdn.net';
};

type AudioFetchResult =
    | { ok: true; status: number; contentType: string; contentLength: number; contentRange: string | null; body: ArrayBuffer }
    | { ok: true; status: number; contentType: string; contentLength: number; contentRange: string | null; stream: ReadableStream<Uint8Array>; controller: AbortController }
    | { ok: false; status: number; code: string; message: string };

const fetchTrialAudio = async (
    targetUrl: string,
    range: string | undefined,
    fetchImpl: AudioProxyFetch,
    timeoutMs: number,
    deadlineAt?: number,
): Promise<AudioFetchResult> => {
    const controller = new AbortController();
    // The first-byte wait is the shorter of the per-chunk timeout and the
    // time left in the whole answer's budget.
    const firstByteBudgetMs = deadlineAt === undefined
        ? timeoutMs
        : Math.max(0, Math.min(timeoutMs, deadlineAt - Date.now()));
    const timer = setTimeout(() => controller.abort(), firstByteBudgetMs);
    try {
        const response = await fetchImpl(targetUrl, {
            signal: controller.signal,
            // Never follow a redirect off the allowlisted host: a trial address
            // that 302s elsewhere is not the audio asked for.
            redirect: 'manual',
            ...(range ? { headers: { Range: range } } : {}),
        });
        if (!response.ok) {
            return { ok: false, status: 502, code: 'upstream_failed', message: 'The audio host did not return audio' };
        }
        const contentType = (response.headers.get('content-type') || '').toLowerCase();
        const isAudioMpeg = contentType === 'audio/mpeg' || contentType.startsWith('audio/mpeg;');
        const isOctetStream = contentType === 'application/octet-stream' || contentType.startsWith('application/octet-stream;');
        if (!isAudioMpeg && !isOctetStream) {
            return { ok: false, status: 502, code: 'upstream_not_audio', message: 'The audio host did not return audio' };
        }
        // A 206 slice reports its total in Content-Range; a 200 answer in Content-Length.
        // A 206 without Content-Range is not a range the browser can use.
        const contentRange = response.headers.get('content-range');
        if (response.status === 206 && !contentRange) {
            return { ok: false, status: 502, code: 'upstream_failed', message: 'The audio host did not return a range' };
        }
        const totalMatch = contentRange?.match(/\/(\d+)\s*$/);
        const total = totalMatch ? Number(totalMatch[1]) : Number(response.headers.get('content-length') ?? NaN);
        if (Number.isFinite(total) && total > MAX_AUDIO_PROXY_BYTES) {
            return { ok: false, status: 502, code: 'upstream_too_large', message: 'The audio answer is larger than a trial clip' };
        }
        // The clip is streamed, not downloaded whole first: the first byte
        // reaches the client as soon as the upstream answers, and the rest
        // follows chunk by chunk. A client on a slow link starts buffering in
        // about a second instead of waiting for the whole clip (and the whole
        // 8 s budget) with zero bytes, which the player's stall watchdog reads
        // as a dead address. Streaming needs a length the client can trust (the
        // upstream's Content-Length, checked above against the trial cap) and a
        // body to read from; without either, the whole body is read first, as before.
        const stream = response.body ?? null;
        const headerLength = Number(response.headers.get('content-length') ?? NaN);
        if (stream && Number.isFinite(headerLength)) {
            // Headers are in: the first-byte wait is over. The caller owns the
            // wait from here (a stall timer per chunk); the controller stays
            // alive so it can abort a stalled stream.
            clearTimeout(timer);
            return {
                ok: true,
                status: response.status,
                contentType: 'audio/mpeg',
                contentLength: headerLength,
                contentRange,
                stream,
                controller,
            };
        }
        const body = await response.arrayBuffer();
        if (body.byteLength > MAX_AUDIO_PROXY_BYTES) {
            return { ok: false, status: 502, code: 'upstream_too_large', message: 'The audio answer is larger than a trial clip' };
        }
        return {
            ok: true,
            status: response.status,
            contentType: 'audio/mpeg',
            contentLength: body.byteLength,
            contentRange,
            body,
        };
    } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
            return { ok: false, status: 504, code: 'upstream_timeout', message: 'The audio host did not answer in time' };
        }
        throw error;
    } finally {
        clearTimeout(timer);
    }
};

/** What pumping an upstream audio body came to. */
type AudioPumpOutcome = 'complete' | 'stalled' | 'too-large';

/**
 * Reads an upstream audio body chunk by chunk, handing each chunk to `onChunk`
 * as it arrives. The wait is per chunk, not for the whole body: a slow but
 * moving transfer is never cut off for one quiet gap, while a stream that goes
 * quiet for `timeoutMs` is aborted. The whole answer still has a deadline
 * (`deadlineAt`, an absolute timestamp): a slow-but-steady transfer that would
 * run past the function's own time budget is cut off there instead of being
 * killed mid-body by the platform, so the failure stays deterministic and
 * logged. Returns whether the whole body arrived; a body that grows past the
 * trial cap aborts the same way (the header pre-check only catches an
 * upstream that tells the truth about its size).
 */
const pumpAudioStream = async (
    stream: ReadableStream<Uint8Array>,
    controller: AbortController,
    timeoutMs: number,
    onChunk: (chunk: Uint8Array) => void,
    deadlineAt?: number,
): Promise<AudioPumpOutcome> => {
    const reader = stream.getReader();
    let streamedBytes = 0;
    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    const abortPump = () => {
        controller.abort();
        void reader.cancel().catch(() => undefined);
    };
    const armStallTimer = () => {
        clearTimeout(stallTimer);
        // The wait is the shorter of the per-chunk timeout and the time left
        // in the whole answer's budget; nothing left means stop now.
        const remainingMs = deadlineAt === undefined ? timeoutMs : deadlineAt - Date.now();
        if (remainingMs <= 0) {
            abortPump();
            return;
        }
        stallTimer = setTimeout(abortPump, Math.min(timeoutMs, remainingMs));
    };
    try {
        armStallTimer();
        for (;;) {
            const { done, value } = await reader.read();
            // A cancelled read resolves as done: the signal is what tells a
            // stream aborted mid-body apart from one that really finished.
            if (controller.signal.aborted) {
                clearTimeout(stallTimer);
                return 'stalled';
            }
            if (done) {
                clearTimeout(stallTimer);
                return 'complete';
            }
            clearTimeout(stallTimer);
            streamedBytes += value.byteLength;
            if (streamedBytes > MAX_AUDIO_PROXY_BYTES) {
                abortPump();
                return 'too-large';
            }
            onChunk(value);
            armStallTimer();
        }
    } catch {
        // Aborted by the stall timer, or the upstream died mid-body: the
        // caller abandons the answer either way.
        clearTimeout(stallTimer);
        return 'stalled';
    } finally {
        try { reader.releaseLock(); } catch { /* already cancelled */ }
    }
};

export const createAudioHandler = (options: CreateAudioHandlerOptions = {}) => {
    const fetchImpl: AudioProxyFetch = options.fetchImpl ?? (async (url, init) => {
        const response = await fetch(url, init);
        return {
            ok: response.ok,
            status: response.status,
            headers: { get: (name: string) => response.headers.get(name) },
            arrayBuffer: () => response.arrayBuffer(),
            body: response.body,
        };
    });
    const timeoutMs = options.timeoutMs ?? DEFAULT_AUDIO_PROXY_TIMEOUT_MS;
    const totalBudgetMs = options.totalBudgetMs ?? TOTAL_AUDIO_PROXY_BUDGET_MS;

    return async (req: AudioProxyHttpRequest, res: AudioProxyHttpResponse): Promise<void> => {
        // The whole answer's budget runs from here, so a slow-but-steady
        // transfer cannot outlive the function's own time limit.
        const deadlineAt = Date.now() + totalBudgetMs;
        const sendError = (status: number, code: string, message: string) => {
            res.writeHead(status, {
                'Content-Type': 'application/json',
                'Cache-Control': 'no-store',
                'Access-Control-Allow-Origin': '*',
            });
            res.end(JSON.stringify({ error: code, message }));
        };

        try {
            if (req.method === 'OPTIONS') {
                res.writeHead(200, {
                    'Access-Control-Allow-Origin': '*',
                    'Access-Control-Allow-Methods': 'GET,OPTIONS',
                    'Cache-Control': 'no-store',
                });
                res.end();
                return;
            }
            if (req.method && req.method !== 'GET') {
                sendError(405, 'method_not_allowed', 'Only GET is supported');
                return;
            }
            const requestUrl = new URL(req.url ?? '/', 'http://localhost');
            const targetParam = requestUrl.searchParams.get('audioUrl')?.trim() || '';
            if (!targetParam) {
                sendError(400, 'invalid_request', 'An audio url is required');
                return;
            }
            let target: URL;
            try {
                target = new URL(targetParam);
            } catch {
                sendError(400, 'invalid_request', 'The audio url is not a valid URL');
                return;
            }
            if (target.protocol !== 'http:' && target.protocol !== 'https:') {
                sendError(400, 'invalid_request', 'Only http and https audio urls are supported');
                return;
            }
            if (!isAllowedAudioHost(target.hostname)) {
                sendError(403, 'forbidden_host', 'This audio host is not allowed');
                return;
            }
            if (!target.pathname.toLowerCase().endsWith('.mp3')) {
                sendError(400, 'invalid_request', 'Only mp3 audio urls are supported');
                return;
            }
            const rangeHeader = req.headers?.range;
            const range = Array.isArray(rangeHeader) ? rangeHeader[0] : rangeHeader;

            const result = await fetchTrialAudio(target.toString(), range, fetchImpl, timeoutMs, deadlineAt);
            if (!result.ok) {
                sendError(result.status, result.code, result.message);
                return;
            }
            const audioHeaders = {
                'Content-Type': result.contentType,
                'Content-Length': String(result.contentLength),
                ...(result.contentRange ? { 'Content-Range': result.contentRange } : {}),
                'Accept-Ranges': 'bytes',
                'Cache-Control': 'no-store',
                'Access-Control-Allow-Origin': '*',
            };
            if ('stream' in result && res.write) {
                // Streamed: headers go out now, the first chunk follows as soon
                // as the upstream sends it, and the client starts buffering
                // while the rest is still on its way. `res.write` is called on
                // `res`, not detached from it: detached, `this` is undefined
                // under ESM strict mode and the first chunk throws, which the
                // pump reads as a stalled stream and the answer dies with zero
                // bytes after headers already promised a body.
                res.writeHead(result.status, audioHeaders);
                const outcome = await pumpAudioStream(result.stream, result.controller, timeoutMs, chunk => { res.write?.(chunk); }, deadlineAt);
                if (outcome === 'complete') {
                    res.end();
                    return;
                }
                console.error('[audio] streamed answer abandoned:', outcome);
                try { res.destroy?.(); } catch { /* fall through to end */ }
                if (!res.destroy) res.end();
                return;
            }
            if ('stream' in result) {
                // A caller that only takes a whole body: collect the stream, then
                // answer as before. Headers are still unsent here, so a stalled
                // or oversized stream is still a clean error answer.
                const chunks: Uint8Array[] = [];
                const outcome = await pumpAudioStream(result.stream, result.controller, timeoutMs, chunk => chunks.push(chunk), deadlineAt);
                if (outcome !== 'complete') {
                    sendError(
                        outcome === 'too-large' ? 502 : 504,
                        outcome === 'too-large' ? 'upstream_too_large' : 'upstream_timeout',
                        outcome === 'too-large' ? 'The audio answer is larger than a trial clip' : 'The audio host did not answer in time',
                    );
                    return;
                }
                const body = Buffer.concat(chunks);
                res.writeHead(result.status, { ...audioHeaders, 'Content-Length': String(body.byteLength) });
                res.end(body);
                return;
            }
            res.writeHead(result.status, audioHeaders);
            res.end(Buffer.from(result.body));
        } catch (error) {
            if (error instanceof Error && error.name === 'AbortError') {
                sendError(504, 'upstream_timeout', 'The audio host did not answer in time');
                return;
            }
            console.error('[audio] request failed:', error);
            sendError(502, 'upstream_failed', 'The audio host did not answer');
        }
    };
};

const audioHandler = createAudioHandler();

/** 读音频分支的入参是否带了（哪怕是空的）：空 `?audioUrl=` 是音频分支的 400，不是歌词分支的。 */
const hasAudioUrlParam = (req: { url?: string }): boolean => {
    try {
        return new URL(req.url ?? '/', 'http://localhost').searchParams.has('audioUrl');
    } catch {
        return false;
    }
};

/** 读封面分支的入参：`?coverUrl=`，与歌词分支的 `?url=` 是两个名字，不会串。 */
const coverUrlParam = (req: { url?: string }): string | null => {
    try {
        return new URL(req.url ?? '/', 'http://localhost').searchParams.get('coverUrl');
    } catch {
        return null;
    }
};

export default async function handler(req: any, res: any) {
  // 封面分支先行：带 ?coverUrl= 的请求走封面代理，不会落到下面的歌词分支。
  // 封面代理用 writeHead/end 自己写回答，歌词分支的 CORS 头不在这里设。
  if (coverUrlParam(req as { url?: string })) {
    return coverHandler(req as CoverProxyHttpRequest, res as CoverProxyHttpResponse);
  }

  // 音频分支：带 ?audioUrl= 的请求走试听音频代理，不会落到下面的歌词分支。
  if (hasAudioUrlParam(req as { url?: string })) {
    return audioHandler(req as AudioProxyHttpRequest, res as AudioProxyHttpResponse);
  }

  // Allow CORS for the proxy
  Object.entries(CORS_HEADERS).forEach(([key, value]) => {
    res.setHeader(key, value);
  });

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const { url: targetUrlStr } = req.query;
  if (!targetUrlStr) {
    return res.status(400).json({ error: 'Missing url parameter' });
  }

  try {
    const targetUrl = new URL(targetUrlStr);
    const hostname = targetUrl.hostname;

    // Security check: only allow proxying to known lyric provider domains
    const isAllowed = isAllowedLyricProxyHost(hostname);

    if (!isAllowed) {
      return res.status(403).json({ error: 'Forbidden: Domain not allowed' });
    }

    // Filter headers to forward
    const headers: Record<string, string> = {};
    for (const key of Object.keys(req.headers)) {
      if (!IGNORED_FORWARD_HEADERS.includes(key.toLowerCase())) {
        headers[key] = req.headers[key] as string;
      }
    }

    if (hostname === 'u.y.qq.com') {
      headers.Cookie = 'tmeLoginType=-1;';
      headers['User-Agent'] = 'okhttp/3.14.9';
    }

    // Forward the method and body (if present and method is not GET/HEAD)
    const hasBody = ['POST', 'PUT', 'PATCH'].includes(req.method);
    const fetchOptions: RequestInit = {
      method: req.method,
      headers,
    };

    if (hasBody) {
      if (typeof req.body === 'object') {
        fetchOptions.body = JSON.stringify(req.body);
      } else {
        fetchOptions.body = req.body;
      }
    }

    const response = await fetch(targetUrl.toString(), fetchOptions);

    const contentType = response.headers.get('content-type') || '';

    // Forward response headers
    res.setHeader('Content-Type', contentType);

    if (contentType.includes('application/json')) {
      const json = await response.json();
      return res.status(response.status).json(json);
    } else {
      const buffer = await response.arrayBuffer();
      return res.status(response.status).send(Buffer.from(buffer));
    }
  } catch (error) {
    console.error('Proxy request failed:', error);
    return res.status(500).json({ error: 'Proxy request failed', details: String(error) });
  }
}
