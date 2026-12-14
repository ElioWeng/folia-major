// src/services/onlineMusic/login/loginRequestLimit.ts
// 登录要发的请求里，自己没有时限的那些在这里得到一个：20 秒没有回答就算失败。
// 哪些请求用它，由各平台的 transport 自己决定；这里不认识任何平台。

export const LOGIN_REQUEST_LIMIT_MS = 20_000;

// 请求在时限内没有回答。loginFailureCase.ts 把它分成「没有回应」。
export class LoginRequestTimeout extends Error {
    // limitMs 是这次等了多久才判定没有回应：默认是登录请求的时限；会话层用取码阶段的预算
    // 传进来，时间线里记下的秒数才和实际等的时间一致。
    constructor(limitMs: number = LOGIN_REQUEST_LIMIT_MS) {
        super(`The sign-in request was not answered in ${limitMs / 1000} s`);
        this.name = 'LoginRequestTimeout';
    }
}

// 还在等回答的登录请求：各自的中止开关和失败出口，登录停下时一起中止（见下）。
// 计时器在真正发送时才有（withRegisteredLoginRequest 发送前那段不计时），所以可以没有。
type WaitingLoginRequest = {
    timer: ReturnType<typeof setTimeout> | undefined;
    controller: AbortController;
    reject: (error: unknown) => void;
};
const waiting = new Set<WaitingLoginRequest>();

// 一次登录请求的登记：从调用这一刻起就在 waiting 里，登录停下时立刻以 AbortError 失败，
// 不必等它发出去。`run` 拿到的 signal 交给 fetch；`startLimit` 在真正发送前调，20 秒
// 时限从那时算起。`limitAtOnce` 的请求调用即发送，时限当场开始。
const runLoginRequest = <T>(
    run: (signal: AbortSignal, startLimit: () => void) => Promise<T>,
    limitAtOnce: boolean,
): Promise<T> => {
    const controller = new AbortController();
    return new Promise<T>((resolve, reject) => {
        const entry: WaitingLoginRequest = { timer: undefined, controller, reject };
        const startLimit = (): void => {
            // 已经计着时、已经被中止、或者已经结算（不在 waiting 里）都不再起计时器：
            // 发送前被取消的请求走到这里时什么都不该发生。
            if (entry.timer !== undefined || controller.signal.aborted || !waiting.has(entry)) return;
            entry.timer = setTimeout(() => {
                waiting.delete(entry);
                reject(new LoginRequestTimeout());
                controller.abort();
            }, LOGIN_REQUEST_LIMIT_MS);
        };
        waiting.add(entry);
        if (limitAtOnce) startLimit();
        // `run` 当场抛错也走同一条路：以它的错失败，计时器清掉。
        new Promise<T>(settle => settle(run(controller.signal, startLimit))).then(resolve, reject).finally(() => {
            if (entry.timer !== undefined) clearTimeout(entry.timer);
            waiting.delete(entry);
        });
    });
};

/**
 * 给登录的一个请求加上时限，调用即发送的那种。`run` 拿到的 signal 交给 fetch：到点时请求
 * 被中止，并以 LoginRequestTimeout 失败；不认 signal 的请求（IPC）到点后只是不再等它。
 * 在时限内有了结果的，成功和失败都原样交出去。
 */
export const withLoginRequestLimit = <T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> => (
    runLoginRequest(signal => run(signal), true)
);

/**
 * 登录请求在发送之前还要等别的东西时用这个（桌面版等本地服务的端口、问主进程状态）：
 * 从调用这一刻起登记，登录停下时立刻以 AbortError 失败，不必等发送才被中止；20 秒时限
 * 仍从真正发送算起——`run` 在发送前调 `startLimit()` 开始计时，发送前等的那段时间不算
 * （等本地服务启动不该吃掉请求的时限）。`run` 在每个 await 之后、发送之前都要检查
 * signal（throwIfAborted）：中止时等它的人已经失败，但 `run` 本身还会跑到下一个检查点，
 * 不检查就会把没人要的请求照样发出去，晚到的确认还会把会话写下来。回答回来之后、写
 * 会话之前同样要检查：晚到的确认丢掉，不写。
 */
export const withRegisteredLoginRequest = <T>(
    run: (signal: AbortSignal, startLimit: () => void) => Promise<T>,
): Promise<T> => runLoginRequest(run, false);

// 登录被取消或者重新开始时调用：此刻还在等回答的登录请求（应用里同时只有一次登录）以
// AbortError 失败，不再等它。以前这里只清掉计时器、让请求照原样跑完，理由是晚到的二维码会话
// 还要还给后端；代价是慢连接上一个没人要的取码请求无限期占着连接，后面的请求排在它后面
// （2026-12-14 关 VPN 实测：二维码 32 秒未出码）。
// 登记从调用开始（withRegisteredLoginRequest），发送前那段（等本地服务的端口、问主进程
// 状态）也在内：那时取消，请求根本不会发出去，也就没有晚到的确认可写。已经发出去的
// fetch 被真的中止，检查登录的晚到确认不会再把 cookie 写下来，因为等它的人已经以
// AbortError 失败、根本看不到那个回答，transport 在写会话前还会再查一次 signal。
// 桌面 IPC 不认 signal：这里只是不再等它，主进程那边的请求照原样跑完，晚到的确认仍
// 可能被主进程保留、下次读账号时才出现（各桌面 transport 的注释）；
// 已经发到桌面本地后端的检查同理，后端那边的会话不归渲染进程管。那是既有行为，
// 这里不改桌面。这之后才发出去的请求照常计时、到点中止（桌面同样只是不再等）。
export const abortLoginRequests = (): void => {
    const entries = [...waiting];
    waiting.clear();
    entries.forEach(entry => {
        if (entry.timer !== undefined) clearTimeout(entry.timer);
        entry.reject(new DOMException('The sign-in was stopped.', 'AbortError'));
        entry.controller.abort();
    });
};
