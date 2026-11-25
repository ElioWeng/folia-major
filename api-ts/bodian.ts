import { randomBytes } from 'node:crypto';
import { createBodianApi } from 'bodian-music-api';
import type { BodianApi, BodianErrorCode, BodianOperation, BodianParams, BodianRequestFactory, BodianResult, BodianSession, BodianSessionStore } from 'bodian-music-api';

// api-ts/bodian.ts

/**
 * Vercel 上的波点音乐 API 入口：把同源的 `/api/bodian/<操作>` 还原成 bodian-music-api 的一次调用。
 *
 * 扁平入口：`vercel.json` 先把 `/api/bodian/search` rewrite 成 `/api/bodian?path=/search`，再由本文件
 * 从 `path` 里还原出后端路径（照抄 `api-ts/kugou.ts` 的先例）。只暴露 `BODIAN_PATH_TO_OPERATION`
 * 里登记的操作，不把包的 27 个操作无差别全暴露——表本身就是全部 27 个，但多一个操作要先在这里
 * 登记，前端 transport 的操作表也要同步（serverless 测试双向核对）。
 *
 * Node Runtime：包用 `node:https`、包内 `qrcode`，Edge 跑不了。
 *
 * 会话：Serverless 无状态，登录会话不在服务端留存。前端每次 POST 都在 body 里带上会话
 * （`{ uid, token, user }` 全套：包的 `login_status` 要 user 才认，见包的 auth.cjs），本文件按
 * 请求建一个内存 store 种子给包用；应答信封里回当前会话，包清掉它（鉴权被拒）时回 null，
 * 前端跟着清。会话只走 POST body，不进 URL。token 绝不写进日志行。
 *
 * 扫码：`login_qr_key` 发出的码存在包实例的内存 Map 里，`login_qr_check` 要同一个实例才认。
 * 所以扫码的四个操作走容器内单例 api（`qrApi`），数据操作每次建新实例。轮询打到同一暖容器
 * 时成立——与酷狗包装层“设备身份容器内只生成一次”是同一假设；冷启动或换实例时轮询会看到
 * expired，前端重取码即可。确认登录后立刻把会话读进信封并清空单例里的会话，不让别人的
 * token 留在容器内存里；扫码调用超时或抛错时也清空，确认进单例的会话不滞留。
 *
 * 设备标识：容器内只生成一次（32 位小写 hex，包的 createBodianApi 只认这个格式），
 * `BODIAN_DEVICE_ID` 环境变量合规时用它。桌面端是持久化设备标识，服务端没有可持久化的
 * 地方，容器回收即换——与酷狗的设备身份同一取舍。
 *
 * 超时：包内单次 HTTP 15 秒，`audio` 一次操作要连调两次（checkRight 再 audioUrl），所以它
 * 单独给 20 秒（`DEFAULT_AUDIO_TIMEOUT_MS`）；其余操作默认 8 秒，可用 `BODIAN_API_TIMEOUT_MS`
 * 覆盖，留在平台默认函数时长之内，超时后回 504。超时的那次上游调用本身停不下来（库不支持
 * 取消），只不再等它。写操作超时后前端不自动重试：调用可能已在服务端生效，重试会重复写入。
 *
 * 错误：包自己答了话（含 code）时 HTTP 200 透传 `{ error: { code, message } }`（仅做 JSON
 * 安全化），这样前端已有的失败分类（bodianFailure.ts）跑得到；没答上话（网络错、超时）
 * 才回 502/504。上游限流被包折成 200 + `network`，不在这里回 429。
 */

export const config = { runtime: 'nodejs' };

/** 默认的上游调用时限（毫秒）：留在平台默认函数时长之内。 */
export const DEFAULT_BODIAN_TIMEOUT_MS = 8000;

/** `audio` 的上游调用时限（毫秒）：一次操作连调两次，默认 8 秒装不下，单独放宽到 20 秒。 */
export const DEFAULT_AUDIO_TIMEOUT_MS = 20000;

/** 前端 transport 的操作路径 → bodian-music-api 的操作名；与 transport 的 ENDPOINTS 双向核对。 */
export const BODIAN_PATH_TO_OPERATION: Record<string, BodianOperation | undefined> = {
    '/search': 'search',
    '/song/detail': 'song_detail',
    '/audio': 'audio',
    '/lyrics': 'lyrics',
    '/login/qr/key': 'login_qr_key',
    '/login/qr/create': 'login_qr_create',
    '/login/qr/check': 'login_qr_check',
    '/login/qr/cancel': 'login_qr_cancel',
    '/login/status': 'login_status',
    '/logout': 'logout',
    '/user/playlists': 'user_playlists',
    '/user/albums': 'user_albums',
    '/liked/songs': 'liked_songs',
    '/playlist/detail': 'playlist_detail',
    '/playlist/tracks': 'playlist_tracks',
    '/album/detail': 'album_detail',
    '/album/tracks': 'album_tracks',
    '/artist/detail': 'artist_detail',
    '/artist/songs': 'artist_songs',
    '/artist/albums': 'artist_albums',
    '/recommendations': 'recommendations',
    '/home/module': 'home_module',
    '/ai/playlist/detail': 'ai_playlist_detail',
    '/personal/fm': 'personal_fm',
    '/like/song': 'like_song',
    '/playlist/tracks/add': 'playlist_tracks_add',
    '/playlist/tracks/del': 'playlist_tracks_del',
};

/** 扫码的四个操作：要同一个包实例才认得发出的码，走容器内单例。 */
const QR_OPERATIONS: ReadonlySet<BodianOperation> = new Set([
    'login_qr_key', 'login_qr_create', 'login_qr_check', 'login_qr_cancel',
]);

/** 包的 request 形状：只认这一层，不碰包内部的其它导出。 */
export type BodianHandlerApi = Pick<BodianApi, 'request'>;

export interface BodianHttpRequest {
    method?: string;
    url?: string;
    headers?: Record<string, string | string[] | undefined>;
    body?: unknown;
}

export interface BodianHttpResponse {
    writeHead: (status: number, headers?: Record<string, string | string[]>) => void;
    end: (body?: string) => void;
}

export interface BodianHandlerOptions {
    /** 上游调用时限（毫秒）；不填时读 `BODIAN_API_TIMEOUT_MS`，再不填用默认值。 */
    timeoutMs?: number;
    /** 数据操作的包实例工厂（测试注入替身；默认接真的 createBodianApi）。 */
    apiFactory?: (sessions: BodianSessionStore) => BodianHandlerApi;
    /** 扫码操作的包实例（测试注入替身；默认本 handler 内单例）。 */
    qrApi?: BodianHandlerApi;
    /** 扫码实例的会话 store（测试注入可控的 store；默认与单例一起建）。 */
    qrSessions?: BodianSessionStore;
    /**
     * 包发请求的工厂（测试注入替身，照桌面桥注入 Electron net.request 的同款缝）；
     * 不填时包用自己的 node:https。生产不传。
     */
    requestFactory?: BodianRequestFactory;
}

const isRecord = (value: unknown): value is Record<string, unknown> => (
    typeof value === 'object' && value !== null && !Array.isArray(value)
);

/** 包的会话 store（接口见 bodian-music-api 的 index.d.cts）：只在内存里放本次请求的会话。 */
class MemoryBodianSessions implements BodianSessionStore {
    private value: BodianSession | null = null;
    private rev = 0;

    get revision(): number {
        return this.rev;
    }

    get(): BodianSession | null {
        return this.value;
    }

    set(session: BodianSession): void {
        this.value = session;
        this.rev += 1;
    }

    clear(): void {
        this.value = null;
        this.rev += 1;
    }
}

/** 本容器（一次冷启动）的设备标识：包只认 32 位小写 hex，环境变量合规时用它。 */
let deviceId: string | undefined;

const getDeviceId = (): string => {
    if (deviceId) return deviceId;
    const env = process.env.BODIAN_DEVICE_ID ?? '';
    deviceId = /^[a-f0-9]{32}$/.test(env) ? env : randomBytes(16).toString('hex');
    return deviceId;
};

/** 前端带来的会话：uid、token、user 全套才认，缺一项或对不上就按匿名算，不报错。 */
const readSession = (value: unknown): BodianSession | null => {
    if (!isRecord(value)) return null;
    const uid = value.uid;
    const token = value.token;
    const user = value.user;
    if (typeof uid !== 'string' || !/^[1-9]\d{0,19}$/.test(uid)) return null;
    if (typeof token !== 'string' || !token.trim()) return null;
    if (!isRecord(user) || user.id !== uid || typeof user.nickname !== 'string' || typeof user.avatarUrl !== 'string') return null;
    return { uid, token, user: { id: user.id, nickname: user.nickname, avatarUrl: user.avatarUrl } };
};

/** 会话出信封的样子：只留包认的三个字段，不把前端多带的东西原样送回去。 */
const toSessionJson = (session: BodianSession | null): BodianSession | null => (
    session ? { uid: session.uid, token: session.token, user: { ...session.user } } : null
);

const resolveTimeoutMs = (options: BodianHandlerOptions): number => {
    if (options.timeoutMs !== undefined && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0) {
        return Math.floor(options.timeoutMs);
    }
    const fromEnv = Number(process.env.BODIAN_API_TIMEOUT_MS);
    if (Number.isFinite(fromEnv) && fromEnv > 0) return Math.floor(fromEnv);
    return DEFAULT_BODIAN_TIMEOUT_MS;
};

class UpstreamTimeoutError extends Error {
    constructor() {
        super('Bodian request timed out');
        this.name = 'UpstreamTimeoutError';
    }
}

const withTimeout = async <T>(promise: Promise<T>, timeoutMs: number): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            promise,
            new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => reject(new UpstreamTimeoutError()), timeoutMs);
            }),
        ]);
    } finally {
        if (timer !== undefined) clearTimeout(timer);
    }
};

/** 只留能进 JSON 的东西：Error 只留一句话，函数和 undefined 丢掉，不把上游内部细节带出去。 */
const toJsonSafe = (value: unknown): unknown => {
    if (value instanceof Error) {
        const text = value.message;
        return text.length > 200 ? `${text.slice(0, 200)}...` : text;
    }
    if (Array.isArray(value)) return value.map(entry => toJsonSafe(entry));
    if (isRecord(value)) {
        return Object.fromEntries(
            Object.entries(value)
                .filter(([, entry]) => entry !== undefined && typeof entry !== 'function')
                .map(([key, entry]) => [key, toJsonSafe(entry)]),
        );
    }
    return value;
};

const sendJson = (res: BodianHttpResponse, status: number, body: unknown, headers: Record<string, string> = {}): void => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
    res.end(JSON.stringify(body));
};

/** POST 的 JSON 体：Vercel 已解析时直接取，否则从请求流里读一次。 */
const readJsonBody = async (req: BodianHttpRequest): Promise<Record<string, unknown>> => {
    if (req.body !== undefined && req.body !== null) {
        if (typeof req.body === 'string') {
            try {
                const parsed: unknown = JSON.parse(req.body);
                return isRecord(parsed) ? parsed : {};
            } catch {
                return {};
            }
        }
        return isRecord(req.body) ? req.body : {};
    }
    const asyncIterable = req as unknown as AsyncIterable<Uint8Array>;
    if (typeof asyncIterable[Symbol.asyncIterator] !== 'function') return {};
    const chunks: Uint8Array[] = [];
    for await (const chunk of asyncIterable) {
        chunks.push(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk);
    }
    if (chunks.length === 0) return {};
    try {
        const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        return isRecord(parsed) ? parsed : {};
    } catch {
        return {};
    }
};

type UpstreamFailure = {
    httpStatus: number;
    body: unknown;
    headers?: Record<string, string>;
};

/**
 * 包没有答话的失败：超时 → 504；其余（网络错、工厂抛错）→ 502。包答了话的失败不走这里，
 * 由调用处按 `{ ok: false }` 以 HTTP 200 透传。
 */
const classifyTransportFailure = (error: unknown): UpstreamFailure => {
    if (error instanceof UpstreamTimeoutError) {
        return { httpStatus: 504, body: { error: { code: 'upstream-timeout', message: 'Bodian did not answer in time' } } };
    }
    return { httpStatus: 502, body: { error: { code: 'upstream-unavailable', message: 'Bodian did not answer' } } };
};

const BODIAN_ERROR_CODES: ReadonlySet<string> = new Set([
    'unsupported', 'invalid-response', 'auth-required', 'unavailable', 'network', 'not-playable', 'region-restricted',
]);

const asBodianErrorCode = (code: unknown): BodianErrorCode => (
    typeof code === 'string' && BODIAN_ERROR_CODES.has(code) ? code as BodianErrorCode : 'network'
);

export const createBodianHandler = (options: BodianHandlerOptions = {}) => {
    const timeoutMs = resolveTimeoutMs(options);
    // `audio` 一次操作连调两次上游，时限不低于 20 秒；其余操作用默认时限。
    const audioTimeoutMs = Math.max(timeoutMs, DEFAULT_AUDIO_TIMEOUT_MS);
    const requestFactory = options.requestFactory;
    const defaultApiFactory = (sessions: BodianSessionStore): BodianHandlerApi => (
        requestFactory
            ? createBodianApi({ deviceId: getDeviceId(), sessions, requestFactory })
            : createBodianApi({ deviceId: getDeviceId(), sessions })
    );
    const apiFactory = options.apiFactory ?? defaultApiFactory;
    // 扫码单例：本 handler 第一次扫码操作时建，之后复用（生产只有一个默认 handler，
    // 就是容器内单例）；测试注入 qrApi/qrSessions 时用注入的。
    let lazyQrSessions: BodianSessionStore | undefined;
    let lazyQrApi: BodianHandlerApi | undefined;
    const getQrSessions = (): BodianSessionStore => {
        if (options.qrSessions) return options.qrSessions;
        if (!lazyQrSessions) lazyQrSessions = new MemoryBodianSessions();
        return lazyQrSessions;
    };
    const getQrApi = (): BodianHandlerApi => {
        if (options.qrApi) return options.qrApi;
        if (!lazyQrApi) lazyQrApi = defaultApiFactory(getQrSessions());
        return lazyQrApi;
    };
    return async (req: BodianHttpRequest, res: BodianHttpResponse): Promise<void> => {
        if (req.method !== 'GET' && req.method !== 'POST') {
            sendJson(res, 405, { error: { code: 'method-not-allowed', message: 'Method not allowed' } });
            return;
        }
        const url = new URL(req.url ?? '/', 'http://localhost');
        // rewrite 注入的 `path` 是后端路径；没有它时（如本地直连）从路径里去掉 `/api/bodian` 前缀。
        const rewritten = url.searchParams.get('path');
        const rawPath = rewritten ?? url.pathname.replace(/^\/api\/bodian/, '');
        const path = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
        const operation = BODIAN_PATH_TO_OPERATION[path];
        if (!operation) {
            sendJson(res, 404, { error: { code: 'unknown-operation', message: 'Unknown Bodian operation' } });
            return;
        }
        // 扫码操作只认 POST：GET 的 key 会进访问日志的 URL，会话只走 POST body。
        if (QR_OPERATIONS.has(operation) && req.method !== 'POST') {
            sendJson(res, 405, { error: { code: 'method-not-allowed', message: 'Method not allowed' } });
            return;
        }
        const queryParams: Record<string, unknown> = {};
        for (const [key, value] of url.searchParams) {
            if (key !== 'path') queryParams[key] = value;
        }
        const bodyParams = req.method === 'POST' ? await readJsonBody(req) : {};
        // 会话只从 POST body 里取，不进 URL；params 里混进来的 session 键去掉，不送进包。
        const { params: bodyOperationParams, session: bodySession, ...restBody } = bodyParams;
        const operationParams: Record<string, unknown> = {
            ...queryParams,
            ...(isRecord(bodyOperationParams) ? bodyOperationParams : {}),
            ...restBody,
        };
        delete operationParams.session;
        const session = req.method === 'POST' ? readSession(bodySession) : null;
        const isQr = QR_OPERATIONS.has(operation);
        // 数据操作每次建新实例、按请求种会话，两个并发请求不串会话；扫码走单例才认得码。
        const sessions = isQr ? null : new MemoryBodianSessions();
        if (session && sessions) sessions.set(session);
        const api = isQr ? getQrApi() : apiFactory(sessions as BodianSessionStore);
        const bodianParams: BodianParams = Object.fromEntries(
            Object.entries(operationParams).filter(([, value]) => ['string', 'number', 'boolean'].includes(typeof value) || value === undefined),
        ) as BodianParams;
        let result: BodianResult;
        try {
            result = await withTimeout(api.request(operation, bodianParams), operation === 'audio' ? audioTimeoutMs : timeoutMs);
        } catch (error) {
            // 扫码调用没跑完也可能已把确认的会话写进单例：清掉，不让它滞留在容器内存里。
            if (isQr) getQrSessions().clear();
            const failure = classifyTransportFailure(error);
            sendJson(res, failure.httpStatus, failure.body, failure.headers ?? {});
            return;
        }
        if (!result.ok) {
            // 包答了话的失败：HTTP 200 透传 code 与包自己的句子，让前端的失败分类跑到。
            // 数据操作里会话被包清掉时回 null，前端跟着清掉存着的会话；扫码操作原样回前端
            // 带来的会话（轮询等待时不能把已登录的会话清掉），只在确认时换新的。
            const currentSession = isQr ? toSessionJson(session) : (sessions ? toSessionJson(sessions.get()) : null);
            sendJson(res, 200, {
                error: { code: asBodianErrorCode(result.error.code), message: result.error.message },
                session: currentSession,
            });
            return;
        }
        if (isQr && operation === 'login_qr_check' && isRecord(result.data) && result.data.state === 'confirmed') {
            // 确认的登录：会话刚写进单例的 store，读出来放进信封，立刻清空，不留在容器里。
            const confirmed = toSessionJson(getQrSessions().get());
            getQrSessions().clear();
            sendJson(res, 200, { status: 200, body: toJsonSafe(result.data), session: confirmed });
            return;
        }
        sendJson(res, 200, {
            status: 200,
            body: toJsonSafe(result.data),
            // 扫码操作（除确认外）原样回前端带来的会话，轮询不碰已登录的会话。
            session: isQr ? toSessionJson(session) : (sessions ? toSessionJson(sessions.get()) : null),
        });
    };
};

export default createBodianHandler();
