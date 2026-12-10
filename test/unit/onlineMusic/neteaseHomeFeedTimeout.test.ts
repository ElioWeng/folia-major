import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// test/unit/onlineMusic/neteaseHomeFeedTimeout.test.ts
// 首页推荐请求（私人 FM、日推、推荐歌单）的时限：首页等三块都回来才显示内容，没有时限时
// 一个卡住的请求会让首页一直转圈（2026-12-10，中国移动 5G，无痕，5 秒以上还没有内容）。
// 首访先调的匿名注册同样在 15 秒内没有回答就失败：它是这次首页请求的一部分。

// fetchWithCreds 读正文文本再解析（不是 JSON 时要报出状态码与正文开头），所以桩要有 text()。
const mockJsonResponse = (payload: unknown, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(payload),
    text: vi.fn().mockResolvedValue(JSON.stringify(payload)),
});

// 取出首页请求的拒绝值；意外 resolve 时让用例失败。
const rejectionOf = (promise: Promise<unknown>) => promise.then(
    () => { throw new Error('expected the home feed request to reject'); },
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

describe('netease home feed timeout', () => {
    beforeEach(() => {
        setup('mock-anon-cookie');
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    });

    it('gives up on a hanging recommended-collections fetch after the home limit and aborts it', async () => {
        vi.useFakeTimers();
        let signal: AbortSignal | undefined;
        vi.mocked(fetch).mockImplementation((_input: unknown, init?: RequestInit) => {
            signal = init?.signal ?? undefined;
            return new Promise(() => undefined);
        });
        const { neteaseApi, NETEASE_HOME_REQUEST_LIMIT_MS } = await import('@/services/onlineMusic/netease/netease');
        const { OnlineRequestTimeout } = await import('@/services/onlineMusic/failure/onlineRequestLimit');
        expect(NETEASE_HOME_REQUEST_LIMIT_MS).toBe(15_000);

        const pending = rejectionOf(neteaseApi.getPersonalizedPlaylists(35));
        await vi.advanceTimersByTimeAsync(NETEASE_HOME_REQUEST_LIMIT_MS - 1);
        expect(signal?.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);

        const error = await pending;
        expect(error).toBeInstanceOf(OnlineRequestTimeout);
        expect(error).toMatchObject({ code: 'network' });
        expect(signal?.aborted).toBe(true);
        expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain('/personalized?limit=35');
    });

    it('gives up on a hanging daily-songs fetch after the home limit', async () => {
        vi.useFakeTimers();
        vi.mocked(fetch).mockImplementation(() => new Promise(() => undefined));
        const { neteaseApi, NETEASE_HOME_REQUEST_LIMIT_MS } = await import('@/services/onlineMusic/netease/netease');
        const { OnlineRequestTimeout } = await import('@/services/onlineMusic/failure/onlineRequestLimit');

        const pending = rejectionOf(neteaseApi.getDailyRecommendedSongs());
        await vi.advanceTimersByTimeAsync(NETEASE_HOME_REQUEST_LIMIT_MS);

        const error = await pending;
        expect(error).toBeInstanceOf(OnlineRequestTimeout);
        expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain('/recommend/songs');
    });

    it('gives up on a hanging personal-FM fetch after the home limit', async () => {
        vi.useFakeTimers();
        vi.mocked(fetch).mockImplementation(() => new Promise(() => undefined));
        const { neteaseApi, NETEASE_HOME_REQUEST_LIMIT_MS } = await import('@/services/onlineMusic/netease/netease');
        const { OnlineRequestTimeout } = await import('@/services/onlineMusic/failure/onlineRequestLimit');

        const pending = rejectionOf(neteaseApi.getPersonalFm());
        await vi.advanceTimersByTimeAsync(NETEASE_HOME_REQUEST_LIMIT_MS);

        const error = await pending;
        expect(error).toBeInstanceOf(OnlineRequestTimeout);
        expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain('/personal_fm');
    });

    it('fails a first-visit home feed request at the registration timeout instead of waiting twice', async () => {
        // 首访没有匿名 cookie：注册先调，注册卡住说明后端根本不通，同一后端的首页请求也不
        // 可能有回答——首页请求在注册的 15 秒就失败，不再为首页请求另等 15 秒。
        setup(null);
        vi.useFakeTimers();
        vi.mocked(fetch).mockImplementation(() => new Promise(() => undefined));
        const { neteaseApi, NETEASE_HOME_REQUEST_LIMIT_MS } = await import('@/services/onlineMusic/netease/netease');
        const { OnlineRequestTimeout } = await import('@/services/onlineMusic/failure/onlineRequestLimit');

        const pending = rejectionOf(neteaseApi.getPersonalizedPlaylists(35));
        await vi.advanceTimersByTimeAsync(NETEASE_HOME_REQUEST_LIMIT_MS);

        const error = await pending;
        expect(error).toBeInstanceOf(OnlineRequestTimeout);
        // 只有注册发了出去，首页请求没发。
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
        expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain('/register/anonimous');
    });

    it('still answers a home feed request that comes back in time', async () => {
        vi.mocked(fetch).mockResolvedValue(mockJsonResponse({
            code: 200,
            result: [{ id: 1, name: 'Playlist' }],
        }) as never);
        const { neteaseApi } = await import('@/services/onlineMusic/netease/netease');

        const result = await neteaseApi.getPersonalizedPlaylists(35);

        expect(result).toMatchObject({ code: 200 });
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
        expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain('/personalized?limit=35');
    });

    it('does not fall back to the default FM when the mode request times out', async () => {
        // 非默认模式超时说明后端根本不通，默认 FM 走同一后端也不可能有回答：
        // 直接失败，不再为默认 FM 另等一个 15 秒（否则首页这一块最长等约 30 秒）。
        vi.useFakeTimers();
        vi.mocked(fetch).mockImplementation(() => new Promise(() => undefined));
        const { neteaseApi, NETEASE_HOME_REQUEST_LIMIT_MS } = await import('@/services/onlineMusic/netease/netease');
        const { OnlineRequestTimeout } = await import('@/services/onlineMusic/failure/onlineRequestLimit');

        const pending = rejectionOf(neteaseApi.getPersonalFm({ mode: 'FAMILIAR' }));
        await vi.advanceTimersByTimeAsync(NETEASE_HOME_REQUEST_LIMIT_MS);

        const error = await pending;
        expect(error).toBeInstanceOf(OnlineRequestTimeout);
        // 只有模式请求发了出去，没有为默认 FM 再发一次。
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
        expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain('/personal/fm/mode');
    });

    it('still falls back to the default FM when the mode answers but is unsupported', async () => {
        // 模式有回答但 data 为空（该模式不支持）：回退默认 FM 仍要保留，超时才不回退。
        vi.mocked(fetch)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200, data: [] }) as never)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200, data: [{ id: 1 }] }) as never);
        const { neteaseApi } = await import('@/services/onlineMusic/netease/netease');

        const result = await neteaseApi.getPersonalFm({ mode: 'FAMILIAR' });

        expect(result).toMatchObject({ code: 200, data: [{ id: 1 }] });
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
        expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain('/personal/fm/mode');
        expect(String(vi.mocked(fetch).mock.calls[1]?.[0])).toContain('/personal_fm');
    });
});
