import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// test/unit/onlineMusic/neteaseLyricsTimeout.test.ts
// getLyric / getChorus / getCloudLyric 的时限：歌词请求在 15 秒内没有回答就失败，而不是让播放器
// 一直等下去——播放器要等歌词到了才起播（2026-12-09，中国移动 5G，歌词没来、进度在 00:00 卡了约
// 20 秒）。首访先调的匿名注册同样在 15 秒内没有回答就失败：它是这次歌词请求的一部分。

// fetchWithCreds 读正文文本再解析（不是 JSON 时要报出状态码与正文开头），所以桩要有 text()。
const mockJsonResponse = (payload: unknown, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(payload),
    text: vi.fn().mockResolvedValue(JSON.stringify(payload)),
});

// 取出歌词请求的拒绝值；意外 resolve 时让用例失败。
const rejectionOf = (promise: Promise<unknown>) => promise.then(
    () => { throw new Error('expected the lyric request to reject'); },
    (caught: unknown) => caught,
);

const setup = (anonCookie: string | null) => {
    vi.resetModules();
    vi.restoreAllMocks();
    vi.stubEnv('VITE_NETEASE_API_BASE', 'http://127.0.0.1:3000');
    vi.stubGlobal('localStorage', {
        getItem: vi.fn((key: string) => (key === 'netease_anonymous_cookie' ? anonCookie : null)),
        setItem: vi.fn(),
        removeItem: vi.fn(),
    });
    vi.stubGlobal('window', {});
    vi.stubGlobal('fetch', vi.fn());
};

describe('netease lyric timeout', () => {
    beforeEach(() => {
        setup('mock-anon-cookie');
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    });

    it('gives up on a hanging lyric fetch after the lyrics limit and aborts it', async () => {
        vi.useFakeTimers();
        let signal: AbortSignal | undefined;
        vi.mocked(fetch).mockImplementation((_input: unknown, init?: RequestInit) => {
            signal = init?.signal ?? undefined;
            return new Promise(() => undefined);
        });
        const { neteaseApi, NETEASE_LYRICS_REQUEST_LIMIT_MS } = await import('@/services/onlineMusic/netease/netease');
        const { OnlineRequestTimeout } = await import('@/services/onlineMusic/failure/onlineRequestLimit');
        expect(NETEASE_LYRICS_REQUEST_LIMIT_MS).toBe(15_000);

        const pending = rejectionOf(neteaseApi.getLyric(548556869));
        await vi.advanceTimersByTimeAsync(NETEASE_LYRICS_REQUEST_LIMIT_MS - 1);
        expect(signal?.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);

        const error = await pending;
        expect(error).toBeInstanceOf(OnlineRequestTimeout);
        expect(error).toMatchObject({ code: 'network' });
        expect(signal?.aborted).toBe(true);
        expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain('/lyric/new?id=548556869');
    });

    it('fails a first-visit lyric fetch at the registration timeout instead of waiting twice', async () => {
        // 首访没有匿名 cookie：注册先调，注册卡住说明后端根本不通，同一后端的歌词请求也不
        // 可能有回答——歌词加载在注册的 15 秒就失败，不再为歌词请求另等 15 秒。歌词加载
        // 门住自动起播，而它所属的试听只有 30 秒，所以这里不能等满两个时限（搜歌和首页
        // 请求也一样，注册超时就直接失败）。
        setup(null);
        vi.useFakeTimers();
        vi.mocked(fetch).mockImplementation(() => new Promise(() => undefined));
        const { neteaseApi, NETEASE_LYRICS_REQUEST_LIMIT_MS } = await import('@/services/onlineMusic/netease/netease');
        const { OnlineRequestTimeout } = await import('@/services/onlineMusic/failure/onlineRequestLimit');

        const pending = rejectionOf(neteaseApi.getLyric(548556869));
        await vi.advanceTimersByTimeAsync(NETEASE_LYRICS_REQUEST_LIMIT_MS);

        const error = await pending;
        expect(error).toBeInstanceOf(OnlineRequestTimeout);
        // 只有注册发了出去，歌词请求没发。
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
        expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain('/register/anonimous');
    });

    it('gives up on a hanging chorus fetch after the lyrics limit', async () => {
        vi.useFakeTimers();
        let signal: AbortSignal | undefined;
        vi.mocked(fetch).mockImplementation((_input: unknown, init?: RequestInit) => {
            signal = init?.signal ?? undefined;
            return new Promise(() => undefined);
        });
        const { neteaseApi, NETEASE_LYRICS_REQUEST_LIMIT_MS } = await import('@/services/onlineMusic/netease/netease');
        const { OnlineRequestTimeout } = await import('@/services/onlineMusic/failure/onlineRequestLimit');

        const pending = rejectionOf(neteaseApi.getChorus(548556869));
        await vi.advanceTimersByTimeAsync(NETEASE_LYRICS_REQUEST_LIMIT_MS);

        const error = await pending;
        expect(error).toBeInstanceOf(OnlineRequestTimeout);
        expect(signal?.aborted).toBe(true);
        expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain('/song/chorus?id=548556869');
    });

    it('still answers a lyric fetch that comes back in time', async () => {
        vi.mocked(fetch).mockResolvedValue(mockJsonResponse({
            code: 200,
            lrc: { lyric: '[00:01.00]test\n' },
        }) as never);
        const { neteaseApi } = await import('@/services/onlineMusic/netease/netease');

        const result = await neteaseApi.getLyric(548556869);

        expect(result).toMatchObject({ code: 200 });
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
        expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain('/lyric/new?id=548556869');
    });
});
