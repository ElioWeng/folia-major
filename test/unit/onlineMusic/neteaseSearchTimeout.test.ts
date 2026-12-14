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

    it('fails a first-visit search at the registration timeout instead of waiting twice', async () => {
        // 首访没有匿名 cookie：注册先调，注册卡住说明后端根本不通，同一后端的搜歌请求也不
        // 可能有回答——搜歌在注册的 15 秒就失败，不再为搜歌请求另等 15 秒。等满两个时限
        // 才失败时，搜索页转约 30 秒，最后还可能把一次没身份的空回答当成“没找到相关结果”
        // （2026-12-10，中国移动 5G，无痕）。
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
        await vi.advanceTimersByTimeAsync(NETEASE_SEARCH_REQUEST_LIMIT_MS);

        const error = await pending;
        expect(error).toBeInstanceOf(OnlineRequestTimeout);
        expect(error).toMatchObject({ code: 'network' });
        // 注册是单飞共用的：这一搜不等了，注册本身不中止（它有自己的上限），
        // 后面的请求还能等它落地，不用从头再注册一次。
        expect(signal?.aborted).toBe(false);
        // 只有注册发了出去，搜歌请求没发。
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
        expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain('/register/anonimous');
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

    it('marks a search answer fetched without a session, so the provider can distrust its empty result', async () => {
        // 首访注册回了没有 cookie 的回答（不是超时）：搜歌照发，但发出去时没有身份；它回了
        // 空结果时，provider 不能把它当成“真的没歌”。
        setup(null);
        vi.mocked(fetch)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200 }) as never)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200, result: { songs: [], songCount: 0 } }) as never);
        const { neteaseApi, neteaseAnswerHadSession } = await import('@/services/onlineMusic/netease/netease');

        const result = await neteaseApi.cloudSearch('一句再见');

        expect(result).toMatchObject({ code: 200, result: { songs: [], songCount: 0 } });
        expect(neteaseAnswerHadSession(result)).toBe(false);
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
    });

    it('marks a search answer fetched with a stored anonymous cookie as having a session', async () => {
        vi.mocked(fetch).mockResolvedValue(mockJsonResponse({
            code: 200,
            result: { songs: [], songCount: 0 },
        }) as never);
        const { neteaseApi, neteaseAnswerHadSession } = await import('@/services/onlineMusic/netease/netease');

        const result = await neteaseApi.cloudSearch('一句再见');

        expect(neteaseAnswerHadSession(result)).toBe(true);
        // 身份现成，注册没发。
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
        expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain('/cloudsearch?keywords=%E4%B8%80%E5%8F%A5%E5%86%8D%E8%A7%81');
    });
});

describe('netease beginAnonymousIdentityRefresh', () => {
    beforeEach(() => setup(null));
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    });

    const storageWith = (entries: Record<string, string>) => {
        const store = new Map(Object.entries(entries));
        vi.stubGlobal('localStorage', {
            getItem: vi.fn((key: string) => store.get(key) ?? null),
            setItem: vi.fn((key: string, value: string) => { store.set(key, value); }),
            removeItem: vi.fn((key: string) => { store.delete(key); }),
        });
        return store;
    };

    it('drops only the anonymous identity when no sign-in is stored', async () => {
        const store = storageWith({
            'online_provider:netease:anonymous_cookie': 'anon-old',
            netease_anonymous_cookie: 'anon-legacy',
        });
        const { neteaseApi } = await import('@/services/onlineMusic/netease/netease');

        expect(neteaseApi.beginAnonymousIdentityRefresh()).toBeTypeOf('function');
        expect(store.has('online_provider:netease:anonymous_cookie')).toBe(false);
        expect(store.has('netease_anonymous_cookie')).toBe(false);
    });

    it('restores the previous identity when no fresh one was written', async () => {
        const store = storageWith({ 'online_provider:netease:anonymous_cookie': 'anon-old' });
        const { neteaseApi } = await import('@/services/onlineMusic/netease/netease');

        const restore = neteaseApi.beginAnonymousIdentityRefresh();
        expect(store.has('online_provider:netease:anonymous_cookie')).toBe(false);
        restore?.();
        expect(store.get('online_provider:netease:anonymous_cookie')).toBe('anon-old');
    });

    it('keeps a fresh identity that was written meanwhile', async () => {
        const store = storageWith({ 'online_provider:netease:anonymous_cookie': 'anon-old' });
        const { neteaseApi } = await import('@/services/onlineMusic/netease/netease');

        const restore = neteaseApi.beginAnonymousIdentityRefresh();
        store.set('online_provider:netease:anonymous_cookie', 'anon-fresh');
        restore?.();
        expect(store.get('online_provider:netease:anonymous_cookie')).toBe('anon-fresh');
    });

    it('touches nothing while a sign-in cookie is stored', async () => {
        const store = storageWith({
            'online_provider:netease:cookie': 'sign-in',
            'online_provider:netease:anonymous_cookie': 'anon-old',
        });
        const { neteaseApi } = await import('@/services/onlineMusic/netease/netease');

        expect(neteaseApi.beginAnonymousIdentityRefresh()).toBeNull();
        expect(store.get('online_provider:netease:cookie')).toBe('sign-in');
        expect(store.get('online_provider:netease:anonymous_cookie')).toBe('anon-old');
    });

    it('touches nothing for an already-aborted caller', async () => {
        const store = storageWith({ 'online_provider:netease:anonymous_cookie': 'anon-old' });
        const { neteaseApi } = await import('@/services/onlineMusic/netease/netease');
        const controller = new AbortController();
        controller.abort();

        expect(neteaseApi.beginAnonymousIdentityRefresh(controller.signal)).toBeNull();
        expect(store.get('online_provider:netease:anonymous_cookie')).toBe('anon-old');
    });

    it('does not resurrect the previous identity after a fresh one was written and then refused', async () => {
        const store = storageWith({ 'online_provider:netease:anonymous_cookie': 'anon-old' });
        vi.mocked(fetch)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200, cookie: 'anon-fresh' }) as never)
            .mockResolvedValueOnce(mockJsonResponse({ code: 403 }) as never);
        const { neteaseApi } = await import('@/services/onlineMusic/netease/netease');

        const restore = neteaseApi.beginAnonymousIdentityRefresh();
        await neteaseApi.cloudSearch('一句再见');
        // 新身份写进去过、又被 403 回答删掉：旧身份不许回来污染随后的重试。
        expect(store.has('online_provider:netease:anonymous_cookie')).toBe(false);
        restore?.();
        expect(store.has('online_provider:netease:anonymous_cookie')).toBe(false);
    });
});
