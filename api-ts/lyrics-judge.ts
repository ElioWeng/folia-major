// api-ts/lyrics-judge.ts

/**
 * Vercel 上的歌词挑词裁判入口：浏览器把“目标歌 + 几个难分高下的候选”发到同源的
 * `/api/lyrics-judge`，本文件把它们拼成一道固定格式的选择题，发给 Cloudflare
 * Workers AI，再把模型答的序号翻回候选下标。
 *
 * 只做选择题，不生成歌词：提示词是本文件按固定模板拼的，调用方发来的任何
 * `prompt` 字段都不读、不转发，所以这个入口不能被当成免费的大模型中转站。
 * 候选只接受 2 到 5 个，标题、歌手、专辑各限 200 字，时长限一小时以内。
 *
 * 凭据只在服务端：`CLOUDFLARE_AI_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID` 都读环境
 * 变量（Vercel 上只配 Preview 范围），浏览器里永远看不到它们；报错里也不带
 * token、账号 id、上游地址和上游原文。
 *
 * 模型用 `@cf/ibm-granite/granite-4.0-h-micro`（定价页上最便宜的一档，
 * 一道选择题不到 1 Neuron，免费额度每天 10,000 Neurons）。原来用的
 * `@cf/meta/llama-3.2-1b-instruct` 已于 2026-11-20 被 Cloudflare 标为
 * Deprecated，2026-12-04 的一次实测回 502。请求体是
 * `{ messages: [{ role: 'system', ... }, { role: 'user', content: <选择题> }] }`，
 * 按该模型官方页上的 REST 例子（Worker/Python/curl 三例全是 messages）。
 * 返回结构按 Cloudflare Workers AI 的 REST API 文档：POST
 * `https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/run/{model}`，
 * `Authorization: Bearer {API_TOKEN}`，成功时答
 * `{ success: true, result: { response: "..." }, errors: [], messages: [] }`，
 * 答案在 `result.response` 里。granite-4.0-h-micro 实际回的却是 OpenAI 风格
 * 的 chat.completion：`result.choices[0].message.content` 里才是答案
 * （2026-12-04 实测：success=true、errors=[]，答案 "1." 在 choices 里，
 * 只读 result.response 会误判成答不上来），所以两种形状都认，
 * `result.response` 在先。
 *
 * Node Runtime：只用全局 `fetch`，不依赖任何 npm 包。
 *
 * 超时：上游调用时限默认 8 秒，可用 `LYRICS_JUDGE_TIMEOUT_MS` 覆盖，用
 * AbortController 真取消 fetch，超时回 504。
 *
 * 错误：没配凭据 → 503；限流 → 429 + Retry-After；鉴权失败 → 503；上游答了
 * 话但答的不是可用序号 → 502；没答上话（网络错、超时）→ 502/504。调用方
 * （歌词匹配）把任何非 200 都当作“裁判没答”，静默回落确定性结果，歌词
 * 绝不能因为裁判挂了就没有。
 *
 * 诊断日志：上游非 2xx、JSON 解析失败、答不上序号三处记 console.error，
 * 只记上游状态码、响应体前 500 字符与 JSON 顶层 key，绝不记凭据、账号 id、
 * 提示词；客户端返回的状态码与错误体一字不改，方便下次实测从 Vercel
 * 日志看上游到底回了什么。
 */

export const config = { runtime: 'nodejs' };

/** 默认的上游调用时限（毫秒）：留在平台默认函数时长之内。 */
export const DEFAULT_LYRICS_JUDGE_TIMEOUT_MS = 8000;

/** 裁判用的模型：定价页上最便宜的一档，够答一道选择题。 */
export const LYRICS_JUDGE_MODEL = '@cf/ibm-granite/granite-4.0-h-micro';

/** Workers AI 的 REST 入口。 */
export const LYRICS_JUDGE_API_BASE_URL = 'https://api.cloudflare.com/client/v4';

/** 一道题最少、最多个候选：少于两个没什么可挑，多了提示词变长、也贵。 */
export const LYRICS_JUDGE_MIN_CANDIDATES = 2;
export const LYRICS_JUDGE_MAX_CANDIDATES = 5;

/** 标题、歌手、专辑各限这么多字：再长也不是歌名，是灌进来的东西。 */
export const LYRICS_JUDGE_MAX_TEXT_LENGTH = 200;

/** 时长上限（毫秒）：一小时，再长也不是一首歌。 */
export const LYRICS_JUDGE_MAX_DURATION_MS = 3600000;

export interface LyricsJudgeHttpRequest {
    method?: string;
    url?: string;
    headers?: Record<string, string | string[] | undefined>;
    body?: unknown;
}

export interface LyricsJudgeHttpResponse {
    writeHead: (status: number, headers?: Record<string, string | string[]>) => void;
    end: (body?: string) => void;
}

/** 上游 fetch 的最小形状：只认这一层，测试用替身代替时不用拼一个完整 Response。 */
export interface LyricsJudgeFetchResponse {
    status: number;
    headers: { get: (name: string) => string | null };
    /** 响应体文本：先读一次，后面只对这份文本做判断，不重复消费 body。 */
    text: () => Promise<string>;
}

export type LyricsJudgeFetch = (
    url: string,
    init?: {
        method?: string;
        headers?: Record<string, string>;
        body?: string;
        signal?: AbortSignal;
    },
) => Promise<LyricsJudgeFetchResponse>;

export interface LyricsJudgeHandlerOptions {
    /** 上游调用时限（毫秒）；不填时读 `LYRICS_JUDGE_TIMEOUT_MS`，再不填用默认值。 */
    timeoutMs?: number;
    /** 上游 fetch 实现；不填时用全局 fetch。测试注入替身，绝不发真实请求。 */
    fetchImpl?: LyricsJudgeFetch;
}

const isRecord = (value: unknown): value is Record<string, unknown> => (
    typeof value === 'object' && value !== null && !Array.isArray(value)
);

/** 账号 id 只认字母、数字、下划线和横线：它是 URL 的一段，不合格式按没配凭据处理。 */
const ACCOUNT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

const resolveTimeoutMs = (options: LyricsJudgeHandlerOptions): number => {
    if (options.timeoutMs !== undefined && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0) {
        return Math.floor(options.timeoutMs);
    }
    const fromEnv = Number(process.env.LYRICS_JUDGE_TIMEOUT_MS);
    if (Number.isFinite(fromEnv) && fromEnv > 0) return Math.floor(fromEnv);
    return DEFAULT_LYRICS_JUDGE_TIMEOUT_MS;
};

const resolveCredentials = (): { token: string; accountId: string } | null => {
    const token = process.env.CLOUDFLARE_AI_TOKEN;
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    if (!token || !accountId || !ACCOUNT_ID_PATTERN.test(accountId)) return null;
    return { token, accountId };
};

class UpstreamTimeoutError extends Error {
    constructor() {
        super('Lyrics judge request timed out');
        this.name = 'UpstreamTimeoutError';
    }
}

const parseRetryAfterMs = (value: string | null): number | undefined => {
    if (value === null) return undefined;
    if (/^\d+$/.test(value.trim())) return Number(value.trim()) * 1000;
    const date = Date.parse(value);
    return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
};

const sendJson = (res: LyricsJudgeHttpResponse, status: number, body: unknown, headers: Record<string, string> = {}): void => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
    res.end(JSON.stringify(body));
};

const sendInvalidRequest = (res: LyricsJudgeHttpResponse, message: string): void => {
    sendJson(res, 400, { error: { code: 'invalid-request', message } });
};

/**
 * 读上游响应体文本：读不到时返回 null，调用处按“读不到”记一笔，不当成别的错。
 */
const readUpstreamText = async (upstream: LyricsJudgeFetchResponse): Promise<string | null> => {
    try {
        return await upstream.text();
    } catch {
        return null;
    }
};

/** 日志里的上游 body 片段：最多 500 字符，读不到就记读不到。 */
const upstreamBodySnippet = (body: string | null): string => (
    body === null ? '<unreadable>' : body.slice(0, 500)
);

interface ValidatedSong {
    title: string;
    artist: string;
    album?: string;
    durationMs: number;
}

interface ValidatedRequest {
    target: ValidatedSong;
    candidates: ValidatedSong[];
}

const isValidText = (value: unknown, required: boolean): value is string => {
    if (typeof value !== 'string') return false;
    if (value.length > LYRICS_JUDGE_MAX_TEXT_LENGTH) return false;
    return required ? value.trim() !== '' : true;
};

const isValidDurationMs = (value: unknown): value is number => (
    typeof value === 'number' && Number.isFinite(value)
    && value >= 0 && value <= LYRICS_JUDGE_MAX_DURATION_MS
);

/**
 * 入参校验：不合法直接回 400，不转发上游。只读登记过的字段，调用方多发的
 * 字段（包括 `prompt`）一律丢掉，提示词只由下面的固定模板拼。
 */
const validateRequest = (body: unknown): { request: ValidatedRequest } | { error: string } => {
    if (!isRecord(body)) return { error: 'Request body must be a JSON object' };
    const { target, candidates } = body;
    if (!isRecord(target)) return { error: 'Missing target song' };
    if (!isValidText(target.title, true)) return { error: 'Invalid target title' };
    if (!isValidText(target.artist, true)) return { error: 'Invalid target artist' };
    if (target.album !== undefined && !isValidText(target.album, false)) return { error: 'Invalid target album' };
    if (!isValidDurationMs(target.durationMs)) return { error: 'Invalid target duration' };
    if (!Array.isArray(candidates)) return { error: 'Missing candidates' };
    if (candidates.length < LYRICS_JUDGE_MIN_CANDIDATES || candidates.length > LYRICS_JUDGE_MAX_CANDIDATES) {
        return { error: 'Candidates must be between 2 and 5' };
    }
    const checked: ValidatedSong[] = [];
    for (const candidate of candidates) {
        if (!isRecord(candidate)) return { error: 'Invalid candidate' };
        if (!isValidText(candidate.name, true)) return { error: 'Invalid candidate name' };
        if (!isValidText(candidate.artist, true)) return { error: 'Invalid candidate artist' };
        if (candidate.album !== undefined && !isValidText(candidate.album, false)) return { error: 'Invalid candidate album' };
        if (!isValidDurationMs(candidate.durationMs)) return { error: 'Invalid candidate duration' };
        checked.push({
            title: candidate.name,
            artist: candidate.artist,
            ...(candidate.album !== undefined ? { album: candidate.album } : {}),
            durationMs: candidate.durationMs,
        });
    }
    return {
        request: {
            target: {
                title: target.title,
                artist: target.artist,
                ...(target.album !== undefined ? { album: target.album } : {}),
                durationMs: target.durationMs,
            },
            candidates: checked,
        },
    };
};

const secondsOf = (durationMs: number): number => Math.max(0, Math.round(durationMs / 1000));

/** 发给模型的固定系统指令：只答序号，不解释。 */
const LYRICS_JUDGE_SYSTEM_PROMPT = 'You are a lyric-matching judge. Reply with only the number of the best match, nothing else.';

const describeSong = (song: ValidatedSong): string => (
    `"${song.title}" by ${song.artist}${song.album ? `, album "${song.album}"` : ''}, ${secondsOf(song.durationMs)} seconds`
);

/**
 * 提示词按固定模板拼：目标歌在上，候选按序号排在下，只让模型答一个序号。
 * 时长以秒计——现场版、混音版、翻唱版的时长往往对不上，模型要把时长算进选择里。
 */
const buildPrompt = (request: ValidatedRequest): string => [
    'Pick the song that best matches the target song, so its lyrics fit the target timeline. Reply with only the number of the best match, nothing else.',
    '',
    `Target: ${describeSong(request.target)}.`,
    '',
    'Candidates:',
    ...request.candidates.map((candidate, index) => `${index + 1}. ${describeSong(candidate)}.`),
    '',
    'Pick the candidate whose title, artist, album and duration match the target best. A live, remix or cover version with a different duration is a worse match even when the title matches.',
].join('\n');

/**
 * 从上游的答里读出模型答的那串字：先认经典形状 `result.response`，再认
 * granite 实际回的 chat.completion 形状 `result.choices[0].message.content`
 * —— 两种形状都只是“答案在哪”，读到字之后再由同一套数字提取判序号。
 */
const extractAnswerText = (result: Record<string, unknown>): string | null => {
    if (typeof result.response === 'string') return result.response;
    const choices = result.choices;
    if (!Array.isArray(choices)) return null;
    const first: unknown = choices[0];
    if (!isRecord(first)) return null;
    const message = first.message;
    if (!isRecord(message)) return null;
    return typeof message.content === 'string' ? message.content : null;
};

/**
 * 从上游的答里读序号：整串去空白后就是单个数字的直接用它（啰嗦回答如
 * “There are 5 candidates, I pick 2” 先读到 5 会误选），否则取出现的第一个
 * 数字；1 到候选数之间才算数，答的不是序号、序号越界、或者上游自己说失败
 * 了，都读作答不上来。
 */
const parseChoice = (response: unknown, candidateCount: number): number | null => {
    if (!isRecord(response) || response.success !== true) return null;
    const result = response.result;
    if (!isRecord(result)) return null;
    const answer = extractAnswerText(result);
    if (answer === null) return null;
    const text = answer.trim();
    const whole = /^\d+$/.test(text) ? text : answer.match(/\d+/)?.[0];
    if (!whole) return null;
    const choice = Number(whole);
    if (!Number.isInteger(choice) || choice < 1 || choice > candidateCount) return null;
    return choice - 1;
};

export const createLyricsJudgeHandler = (options: LyricsJudgeHandlerOptions = {}) => {
    const timeoutMs = resolveTimeoutMs(options);
    const fetchImpl: LyricsJudgeFetch = options.fetchImpl ?? fetch;

    /**
     * 带时限的上游调用：AbortController 让真 fetch 取消，同时用 Promise.race 兜底——
     * 不监听 signal 的调用（如挂起的上游）也不再等，超时后直接回 504。
     */
    const fetchWithTimeout = async (
        url: string,
        init: { method?: string; headers?: Record<string, string>; body?: string },
    ): Promise<LyricsJudgeFetchResponse> => {
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            return await Promise.race([
                fetchImpl(url, { ...init, signal: controller.signal }),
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

    type UpstreamFailure = {
        httpStatus: number;
        body: unknown;
        headers?: Record<string, string>;
    };

    /**
     * 上游失败分四类：超时 → 504；限流 → 429 + Retry-After；鉴权失败 → 503
     * （凭据配错了，不是调用方的错）；其它没问到 → 502。答了话但答不上序号
     * 的，在调用处另算一类（judge-unparseable），这里不处理。
     */
    const classifyUpstreamFailure = (error: unknown): UpstreamFailure => {
        if (error instanceof UpstreamTimeoutError) {
            return { httpStatus: 504, body: { error: { code: 'judge-timeout', message: 'The lyric judge did not answer in time' } } };
        }
        return { httpStatus: 502, body: { error: { code: 'judge-unavailable', message: 'The lyric judge did not answer' } } };
    };

    const readRequestBody = (req: LyricsJudgeHttpRequest): unknown => {
        const body = req.body;
        if (typeof body === 'string') {
            try {
                return JSON.parse(body);
            } catch {
                return undefined;
            }
        }
        return body;
    };

    return async (req: LyricsJudgeHttpRequest, res: LyricsJudgeHttpResponse): Promise<void> => {
        if (req.method !== 'POST') {
            sendJson(res, 405, { error: { code: 'method-not-allowed', message: 'Method not allowed' } });
            return;
        }
        const validated = validateRequest(readRequestBody(req));
        if ('error' in validated) {
            sendInvalidRequest(res, validated.error);
            return;
        }
        const credentials = resolveCredentials();
        if (!credentials) {
            sendJson(res, 503, { error: { code: 'judge-unavailable', message: 'The lyric judge is not configured' } });
            return;
        }
        const { request } = validated;
        const url = `${LYRICS_JUDGE_API_BASE_URL}/accounts/${credentials.accountId}/ai/run/${LYRICS_JUDGE_MODEL}`;
        let upstream: LyricsJudgeFetchResponse;
        try {
            upstream = await fetchWithTimeout(url, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${credentials.token}`,
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                },
                body: JSON.stringify({
                    messages: [
                        { role: 'system', content: LYRICS_JUDGE_SYSTEM_PROMPT },
                        { role: 'user', content: buildPrompt(request) },
                    ],
                }),
            });
        } catch (error) {
            const failure = classifyUpstreamFailure(error);
            sendJson(res, failure.httpStatus, failure.body, failure.headers ?? {});
            return;
        }
        if (upstream.status === 429) {
            const retryAfterMs = parseRetryAfterMs(upstream.headers.get('retry-after'));
            sendJson(res, 429, {
                error: {
                    code: 'judge-rate-limited',
                    message: 'The lyric judge rate-limited the request',
                    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
                },
            }, retryAfterMs !== undefined ? { 'Retry-After': String(Math.ceil(retryAfterMs / 1000)) } : {});
            return;
        }
        if (upstream.status === 401 || upstream.status === 403) {
            sendJson(res, 503, { error: { code: 'judge-unavailable', message: 'The lyric judge is not configured' } });
            return;
        }
        if (upstream.status < 200 || upstream.status >= 300) {
            const bodyText = await readUpstreamText(upstream);
            console.error(`[lyrics-judge] upstream non-2xx: status=${upstream.status} body=${JSON.stringify(upstreamBodySnippet(bodyText))}`);
            sendJson(res, 502, { error: { code: 'judge-unavailable', message: 'The lyric judge did not answer' } });
            return;
        }
        const responseText = await readUpstreamText(upstream);
        let responseBody: unknown;
        try {
            responseBody = JSON.parse(responseText ?? '');
        } catch {
            console.error(`[lyrics-judge] upstream JSON parse failed: body=${JSON.stringify(upstreamBodySnippet(responseText))}`);
            sendJson(res, 502, { error: { code: 'judge-unavailable', message: 'The lyric judge did not answer' } });
            return;
        }
        const choice = parseChoice(responseBody, request.candidates.length);
        if (choice === null) {
            const keys = isRecord(responseBody) ? Object.keys(responseBody) : [];
            const result = isRecord(responseBody) ? responseBody.result : undefined;
            const resultResponse = isRecord(result) ? result.response : undefined;
            const resultResponseNote = typeof resultResponse === 'string'
                ? `present, first 200 chars: ${JSON.stringify(resultResponse.slice(0, 200))}`
                : 'absent or not a string';
            const successValue = isRecord(responseBody) ? responseBody.success : undefined;
            const successNote = successValue === undefined ? 'absent' : JSON.stringify(successValue);
            const errorsValue = isRecord(responseBody) ? responseBody.errors : undefined;
            const errorsNote = errorsValue === undefined ? 'absent' : JSON.stringify(errorsValue).slice(0, 500);
            const resultKeys = isRecord(result) ? Object.keys(result) : [];
            const resultNote = result === undefined ? 'absent' : JSON.stringify(result).slice(0, 300);
            console.error(`[lyrics-judge] upstream answer unparseable: keys=${JSON.stringify(keys)} result.response ${resultResponseNote} success=${successNote} errors=${errorsNote} resultKeys=${JSON.stringify(resultKeys)} result=${resultNote}`);
            sendJson(res, 502, { error: { code: 'judge-unparseable', message: 'The lyric judge did not answer with a choice' } });
            return;
        }
        sendJson(res, 200, { choice });
    };
};

export default createLyricsJudgeHandler();
