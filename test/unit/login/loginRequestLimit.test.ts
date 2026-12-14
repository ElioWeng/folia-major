import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { abortLoginRequests, LOGIN_REQUEST_LIMIT_MS, LoginRequestTimeout, withLoginRequestLimit, withRegisteredLoginRequest } from '@/services/onlineMusic/login/loginRequestLimit';

// test/unit/login/loginRequestLimit.test.ts
// The time limit of the requests a sign-in makes, under fake timers. Which requests of which
// platform get it, and the case it ends in, is in test/unit/onlineMusic/loginFailurePlatforms.test.ts; what the
// sign-in does with it (aborts them when it stops, the no-answer case) is in
// test/unit/library/core/providerLoginSession.test.ts.

// A request that never answers. Like fetch, it ends only when it is aborted.
const neverAnswers = (signal: AbortSignal) => new Promise<never>((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')));
});

describe('the time limit of a sign-in request', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('ends a request that is not answered in 20 s: it fails with LoginRequestTimeout, is aborted, and leaves no timer', async () => {
        expect(LOGIN_REQUEST_LIMIT_MS).toBe(20_000);
        let signal: AbortSignal | undefined;
        const outcome = withLoginRequestLimit(given => { signal = given; return neverAnswers(given); }).catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(19_999);
        expect(signal!.aborted).toBe(false);
        expect(vi.getTimerCount()).toBe(1);
        await vi.advanceTimersByTimeAsync(1);
        const error = await outcome;
        expect(error).toBeInstanceOf(LoginRequestTimeout);
        expect(error).toMatchObject({ name: 'LoginRequestTimeout', message: 'The sign-in request was not answered in 20 s' });
        expect(signal!.aborted).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('says how long it waited when the caller passes its own budget', () => {
        expect(new LoginRequestTimeout().message).toBe('The sign-in request was not answered in 20 s');
        expect(new LoginRequestTimeout(25_000).message).toBe('The sign-in request was not answered in 25 s');
        expect(new LoginRequestTimeout(5_000).message).toBe('The sign-in request was not answered in 5 s');
    });

    it('stops waiting for a request that cannot be aborted', async () => {
        const outcome = withLoginRequestLimit(() => new Promise<never>(() => { })).catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(20_000);
        expect(await outcome).toBeInstanceOf(LoginRequestTimeout);
    });

    it('leaves a request that is answered in time as it is: its answer or its own error, and no timer', async () => {
        await expect(withLoginRequestLimit(async () => 'answer')).resolves.toBe('answer');
        const refused = new Error('refused');
        await expect(withLoginRequestLimit(async () => { throw refused; })).rejects.toBe(refused);
        expect(vi.getTimerCount()).toBe(0);

        let signal: AbortSignal | undefined;
        let answer: (value: string) => void = () => { };
        const late = withLoginRequestLimit(given => { signal = given; return new Promise<string>(resolve => { answer = resolve; }); });
        await vi.advanceTimersByTimeAsync(19_999);
        answer('just in time');
        await expect(late).resolves.toBe('just in time');
        expect(vi.getTimerCount()).toBe(0);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(signal!.aborted).toBe(false);
    });

    it('leaves no timer when the request throws at once instead of answering with a promise', async () => {
        const atOnce = new Error('thrown before anything was sent');
        await expect(withLoginRequestLimit(() => { throw atOnce; })).rejects.toBe(atOnce);
        expect(vi.getTimerCount()).toBe(0);
        await expect(withLoginRequestLimit((() => 'no promise') as never)).resolves.toBe('no promise');
        expect(vi.getTimerCount()).toBe(0);
    });

    it('aborts the requests still waiting when the sign-in is given up, instead of leaving them hanging', async () => {
        let signal: AbortSignal | undefined;
        const waiting = withLoginRequestLimit(given => { signal = given; return neverAnswers(given); })
            .catch((error: unknown) => error);
        const alsoWaiting = withLoginRequestLimit(() => new Promise<never>(() => { }))
            .catch((error: unknown) => error);
        expect(vi.getTimerCount()).toBe(2);
        abortLoginRequests();
        expect(vi.getTimerCount()).toBe(0);

        // Both waiters end at once with an abort. The one that honours the signal (web fetch)
        // really stops, so it no longer occupies the connection; the one that cannot be
        // aborted (desktop IPC) is only no longer waited for here — the main process runs it
        // to the end as before, which this layer cannot change.
        expect(signal!.aborted).toBe(true);
        expect(await waiting).toMatchObject({ name: 'AbortError' });
        expect(await alsoWaiting).toMatchObject({ name: 'AbortError' });

        // A request made after that is timed again, and aborting with none waiting is harmless.
        abortLoginRequests();
        const next = withLoginRequestLimit(neverAnswers).catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(20_000);
        expect(await next).toBeInstanceOf(LoginRequestTimeout);
    });

    // 发送前还要等别的东西的请求（桌面版等本地服务的端口、问主进程状态）从调用就登记：
    // 那段被取消时等它的人立刻失败，请求根本不发；时限仍从发送算起，等的那段不吃时限。
    it('aborts a registered request before it is sent, and never sends it', async () => {
        let releaseWait: () => void = () => { };
        const send = vi.fn(async () => 'answer');
        const outcome = withRegisteredLoginRequest(async (signal, startLimit) => {
            await new Promise<void>(resolve => { releaseWait = resolve; });
            signal.throwIfAborted();
            startLimit();
            return send();
        }).catch((error: unknown) => error);
        // 登记了但还没发送：没有计时器。
        expect(vi.getTimerCount()).toBe(0);

        abortLoginRequests();
        // 不必等发送前那段结束：当场以 AbortError 失败。
        expect(await outcome).toMatchObject({ name: 'AbortError' });

        // 发送前那段后来结束了：检查点挡住，请求不发，也不起计时器。
        releaseWait();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(send).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('starts the limit of a registered request at the send, not at the call', async () => {
        let releaseWait: () => void = () => { };
        let signal: AbortSignal | undefined;
        const outcome = withRegisteredLoginRequest(async (given, startLimit) => {
            signal = given;
            await new Promise<void>(resolve => { releaseWait = resolve; });
            given.throwIfAborted();
            startLimit();
            return neverAnswers(given);
        }).catch((error: unknown) => error);

        // 发送前等了远超 20 秒也不算超时。
        await vi.advanceTimersByTimeAsync(60_000);
        expect(signal!.aborted).toBe(false);
        expect(vi.getTimerCount()).toBe(0);

        releaseWait();
        await vi.advanceTimersByTimeAsync(19_999);
        expect(signal!.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(await outcome).toBeInstanceOf(LoginRequestTimeout);
        expect(signal!.aborted).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('leaves a registered request that is answered in time as it is, and no timer', async () => {
        await expect(withRegisteredLoginRequest(async (signal, startLimit) => {
            signal.throwIfAborted();
            startLimit();
            return 'answer';
        })).resolves.toBe('answer');
        expect(vi.getTimerCount()).toBe(0);
    });
});
