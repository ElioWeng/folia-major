import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// test/unit/onlineMusic/neteaseSearchTimeout.test.ts
// cloudSearch 的时限：搜歌请求在 15 秒内没有回答就失败，而不是让搜索页一直转圈。
// 首访先调的匿名注册同样在 15 秒内没有回答就失败：它是这次搜歌的一部分。

// fetchWithCreds 读正文文本再解析（不是 JSON 时要报出状态码与正文开头），所以桩要有 text()。
const mockJsonResponse = (payload: unknown, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(payload),
    text: vi.fn().mockResolvedValue(JSON.stringify(payload)),
});

// 取出 cloudSearch 的拒绝值；意外 resolve 时让用例失败。
const rejectionOf = (promise: Promise<unknown>) => promise.then(
    () => { throw new Error('expected cloudSearch to reject'); },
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

describe('netease cloudSearch timeout', () => {
    beforeEach(() => {
        setup('mock-anon-cookie');
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    });

    it('gives up on a hanging search after the search limit and aborts it', async () => {
        vi.useFakeTimers();
        let signal: AbortSignal | undefined;
        vi.mocked(fetch).mockImplementation((_input: unknown, init?: RequestInit) => {
            signal = init?.signal ?? undefined;
            return new Promise(() => undefined);
        });
        const { neteaseApi, NETEASE_SEARCH_REQUEST_LIMIT_MS } = await import('@/services/onlineMusic/netease/netease');
        const { OnlineRequestTimeout } = await import('@/services/onlineMusic/failure/onlineRequestLimit');
        expect(NETEASE_SEARCH_REQUEST_LIMIT_MS).toBe(15_000);

        const pending = rejectionOf(neteaseApi.cloudSearch('一句再见'));
        await vi.advanceTimersByTimeAsync(NETEASE_SEARCH_REQUEST_LIMIT_MS - 1);
        expect(signal?.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);

        const error = await pending;
        expect(error).toBeInstanceOf(OnlineRequestTimeout);
        expect(error).toMatchObject({ code: 'network' });
        expect(signal?.aborted).toBe(true);
        expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain('/cloudsearch?keywords=%E4%B8%80%E5%8F%A5%E5%86%8D%E8%A7%81');
    });

    it('gives up on a hanging anonymous registration first, before the search itself', async () => {
        setup(null);
        vi.useFakeTimers();
        let signal: AbortSignal | undefined;
        vi.mocked(fetch).mockImplementation((_input: unknown, init?: RequestInit) => {
            signal = init?.signal ?? undefined;
            return new Promise(() => undefined);
        });
        const { neteaseApi, NETEASE_SEARCH_REQUEST_LIMIT_MS } = await import('@/services/onlineMusic/netease/netease');
        const { OnlineRequestTimeout } = await import('@/services/onlineMusic/failure/onlineRequestLimit');

        const pending = rejectionOf(neteaseApi.cloudSearch('一句再见'));
        // 注册超时只是记一条 warn、搜歌继续发：注册 15 秒 + 搜歌 15 秒，30 秒才失败。
        await vi.advanceTimersByTimeAsync(NETEASE_SEARCH_REQUEST_LIMIT_MS * 2);

        const error = await pending;
        expect(error).toBeInstanceOf(OnlineRequestTimeout);
        expect(error).toMatchObject({ code: 'network' });
        expect(signal?.aborted).toBe(true);
        // 注册卡住了，搜歌本身还是发了出去，只是它也卡住了。
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
        expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain('/register/anonimous');
        expect(String(vi.mocked(fetch).mock.calls[1]?.[0])).toContain('/cloudsearch?keywords=%E4%B8%80%E5%8F%A5%E5%86%8D%E8%A7%81');
    });

    it('still answers a search that comes back in time', async () => {
        vi.mocked(fetch).mockResolvedValue(mockJsonResponse({
            code: 200,
            result: { songs: [], songCount: 0 },
        }) as never);
        const { neteaseApi } = await import('@/services/onlineMusic/netease/netease');

        const result = await neteaseApi.cloudSearch('一句再见');

        expect(result).toMatchObject({ code: 200, result: { songs: [], songCount: 0 } });
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
        expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain('/cloudsearch?keywords=%E4%B8%80%E5%8F%A5%E5%86%8D%E8%A7%81');
    });
});
