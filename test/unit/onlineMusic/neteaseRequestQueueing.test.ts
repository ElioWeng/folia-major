import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// test/unit/onlineMusic/neteaseRequestQueueing.test.ts
// 慢连接上的请求排队（2026-12-14，中国移动 5G，关 VPN：首页转圈、二维码 32 秒未出码、
// 搜歌 13 秒无结果，KKBOX 正常）：首访没有匿名身份时，首页、探索页、搜歌各注册一份身份
// 并排排队，探索页的请求又没有时限，整页等最慢的那一个。修法：匿名注册单飞共用一份，
// 探索页的请求和首页一样有 15 秒时限，失败的那块不拖住整页。

const mockJsonResponse = (payload: unknown, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(payload),
    text: vi.fn().mockResolvedValue(JSON.stringify(payload)),
});

const rejectionOf = (promise: Promise<unknown>) => promise.then(
    () => { throw new Error('expected the request to reject'); },
    (caught: unknown) => caught,
);

const setup = (entries: Record<string, string> = {}) => {
    vi.resetModules();
    vi.restoreAllMocks();
    vi.stubEnv('VITE_NETEASE_API_BASE', 'http://127.0.0.1:3000');
    const store = new Map(Object.entries(entries));
    vi.stubGlobal('localStorage', {
        getItem: vi.fn((key: string) => store.get(key) ?? null),
        setItem: vi.fn((key: string, value: string) => { store.set(key, value); }),
        removeItem: vi.fn((key: string) => { store.delete(key); }),
    });
    vi.stubGlobal('window', {});
    vi.stubGlobal('fetch', vi.fn());
    return store;
};

const registrationCalls = () => vi.mocked(fetch).mock.calls
    .filter(call => String(call[0]).includes('/register/anonimous'));

describe('netease anonymous registration single-flight', () => {
    beforeEach(() => { setup(); });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    });

    it('registers once for concurrent first-visit requests and writes the identity once', async () => {
        const store = setup();
        let releaseRegistration: (value: unknown) => void = () => { };
        vi.mocked(fetch).mockImplementation((input: unknown) => {
            const url = String(input);
            if (url.includes('/register/anonimous')) {
                return new Promise(resolve => { releaseRegistration = resolve; }) as never;
            }
            return Promise.resolve(mockJsonResponse({ code: 200, result: { songs: [], songCount: 0 }, list: [], recommend: [] })) as never;
        });
        const { neteaseApi } = await import('@/services/onlineMusic/netease/netease');

        const searches = Promise.all([
            neteaseApi.cloudSearch('一句再见'),
            neteaseApi.getHomeBlocks(),
            neteaseApi.getToplists(),
            neteaseApi.getPersonalizedPlaylists(35),
        ]);
        // 四路请求都在等同一份注册，只发出去一次。
        await vi.waitFor(() => expect(registrationCalls()).toHaveLength(1));
        releaseRegistration(mockJsonResponse({ code: 200, cookie: 'anon-shared' }));
        await searches;

        expect(registrationCalls()).toHaveLength(1);
        expect(store.get('online_provider:netease:anonymous_cookie')).toBe('anon-shared');
        // 四路请求都带着同一份身份发出去。
        const carried = vi.mocked(fetch).mock.calls
            .filter(call => !String(call[0]).includes('/register/anonimous'))
            .map(call => String(call[0]));
        expect(carried).toHaveLength(4);
        carried.forEach(url => expect(url).toContain('cookie=anon-shared'));
    });

    it('does not let one caller aborting poison the shared registration for the others', async () => {
        const store = setup();
        let releaseRegistration: (value: unknown) => void = () => { };
        let registrationSignal: AbortSignal | undefined;
        vi.mocked(fetch).mockImplementation((input: unknown, init?: RequestInit) => {
            const url = String(input);
            if (url.includes('/register/anonimous')) {
                registrationSignal = init?.signal ?? undefined;
                return new Promise(resolve => { releaseRegistration = resolve; }) as never;
            }
            return Promise.resolve(mockJsonResponse({ code: 200, result: { songs: [{ id: 1 }], songCount: 1 } })) as never;
        });
        const { neteaseApi } = await import('@/services/onlineMusic/netease/netease');

        const controller = new AbortController();
        const aborted = rejectionOf(neteaseApi.cloudSearch('一句再见', 30, 0, 1, undefined, controller.signal));
        const kept = neteaseApi.cloudSearch('起风了');
        await vi.waitFor(() => expect(registrationCalls()).toHaveLength(1));
        controller.abort();
        expect(await aborted).toMatchObject({ name: 'AbortError' });
        // 共享的注册没有被这一路的中止带走。
        expect(registrationSignal?.aborted).toBe(false);

        releaseRegistration(mockJsonResponse({ code: 200, cookie: 'anon-shared' }));
        await expect(kept).resolves.toMatchObject({ code: 200 });
        expect(registrationCalls()).toHaveLength(1);
        expect(store.get('online_provider:netease:anonymous_cookie')).toBe('anon-shared');
    });

    it('registers again after a failed registration instead of reusing the failure', async () => {
        setup();
        vi.mocked(fetch)
            .mockRejectedValueOnce(new TypeError('fetch failed'))
            .mockResolvedValueOnce(mockJsonResponse({ code: 200, result: { songs: [], songCount: 0 } }) as never)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200, cookie: 'anon-second' }) as never)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200, result: { songs: [{ id: 1 }], songCount: 1 } }) as never);
        const { neteaseApi } = await import('@/services/onlineMusic/netease/netease');

        // 注册失败：这一搜照发（没有身份），不把失败缓存给下一搜。
        await expect(neteaseApi.cloudSearch('一句再见')).resolves.toMatchObject({ code: 200 });
        await expect(neteaseApi.cloudSearch('一句再见')).resolves.toMatchObject({ code: 200 });
        expect(registrationCalls()).toHaveLength(2);
        expect(String(vi.mocked(fetch).mock.calls[3]?.[0])).toContain('cookie=anon-second');
    });

    it('keeps the shared registration alive past one waiter timing out, bounded by the online limit', async () => {
        setup();
        vi.useFakeTimers();
        let registrationSignal: AbortSignal | undefined;
        vi.mocked(fetch).mockImplementation((_input: unknown, init?: RequestInit) => {
            registrationSignal = init?.signal ?? undefined;
            return new Promise(() => undefined);
        });
        const { neteaseApi, NETEASE_HOME_REQUEST_LIMIT_MS, NETEASE_ONLINE_REQUEST_LIMIT_MS } =
            await import('@/services/onlineMusic/netease/netease');
        const { OnlineRequestTimeout } = await import('@/services/onlineMusic/failure/onlineRequestLimit');

        const pending = rejectionOf(neteaseApi.getHomeBlocks());
        await vi.advanceTimersByTimeAsync(NETEASE_HOME_REQUEST_LIMIT_MS);
        // 探索页这一块在 15 秒失败，整页不等它；注册本身还没被中止，后面的请求还能等它落地。
        expect(await pending).toBeInstanceOf(OnlineRequestTimeout);
        expect(registrationSignal?.aborted).toBe(false);
        expect(registrationCalls()).toHaveLength(1);

        await vi.advanceTimersByTimeAsync(NETEASE_ONLINE_REQUEST_LIMIT_MS - NETEASE_HOME_REQUEST_LIMIT_MS);
        expect(registrationSignal?.aborted).toBe(true);
    });

    it('registers through the new base at once when the desktop backend restarts onto a fresh port', async () => {
        const store = setup();
        let port = 3000;
        vi.stubGlobal('window', { electron: { getNeteasePort: vi.fn(async () => port) } });
        let releaseOldRegistration: (value: unknown) => void = () => { };
        vi.mocked(fetch).mockImplementation((input: unknown) => {
            const url = String(input);
            if (url.startsWith('http://127.0.0.1:3000/register/anonimous')) {
                return new Promise(resolve => { releaseOldRegistration = resolve; }) as never;
            }
            if (url.startsWith('http://127.0.0.1:3001/register/anonimous')) {
                return Promise.resolve(mockJsonResponse({ code: 200, cookie: 'anon-new-base' })) as never;
            }
            return Promise.resolve(mockJsonResponse({ code: 200, data: { blocks: [] } })) as never;
        });
        const { neteaseApi } = await import('@/services/onlineMusic/netease/netease');

        const first = neteaseApi.getHomeBlocks();
        await vi.waitFor(() => expect(registrationCalls()).toHaveLength(1));
        // 后端重启换了端口：新请求不排在旧 base 那份可能已死的注册后面，自己经新 base 注册。
        port = 3001;
        await expect(neteaseApi.getHomeBlocks()).resolves.toMatchObject({ code: 200 });
        expect(registrationCalls().map(call => String(call[0]).split('/register')[0]))
            .toEqual(['http://127.0.0.1:3000', 'http://127.0.0.1:3001']);
        expect(store.get('online_provider:netease:anonymous_cookie')).toBe('anon-new-base');

        releaseOldRegistration(mockJsonResponse({ code: 200, cookie: 'anon-old-base' }));
        await expect(first).resolves.toMatchObject({ code: 200 });
        // 旧 base 的注册晚落地：它等的人带着它拿到的身份，但存着的不许被它盖掉新 base 的。
        expect(store.get('online_provider:netease:anonymous_cookie')).toBe('anon-new-base');
    });

    it('keeps the fresh identity when a superseded refresh restores after the shared registration lands', async () => {
        const store = setup({ 'online_provider:netease:anonymous_cookie': 'anon-old' });
        let releaseRegistration: (value: unknown) => void = () => { };
        vi.mocked(fetch).mockImplementation((input: unknown) => {
            const url = String(input);
            if (url.includes('/register/anonimous')) {
                return new Promise(resolve => { releaseRegistration = resolve; }) as never;
            }
            return Promise.resolve(mockJsonResponse({ code: 200, result: { songs: [{ id: 1 }], songCount: 1 } })) as never;
        });
        const { neteaseApi } = await import('@/services/onlineMusic/netease/netease');

        // 第一路刷新丢掉旧身份、重试搜歌起了一份共享注册；第二路刷新在注册落地前开始，
        // 代次往前走一格。注册落地后两路的 restore 都不许把旧身份写回来。
        const restoreFirst = neteaseApi.beginAnonymousIdentityRefresh();
        const retry = neteaseApi.cloudSearch('一句再见');
        await vi.waitFor(() => expect(registrationCalls()).toHaveLength(1));
        const restoreSecond = neteaseApi.beginAnonymousIdentityRefresh();

        releaseRegistration(mockJsonResponse({ code: 200, cookie: 'anon-fresh' }));
        await expect(retry).resolves.toMatchObject({ code: 200 });
        restoreFirst?.();
        restoreSecond?.();
        expect(registrationCalls()).toHaveLength(1);
        expect(store.get('online_provider:netease:anonymous_cookie')).toBe('anon-fresh');
    });

    it('restores the previous identity before the shared registration lands, and the landing replaces it', async () => {
        const store = setup({ 'online_provider:netease:anonymous_cookie': 'anon-old' });
        let releaseRegistration: (value: unknown) => void = () => { };
        vi.mocked(fetch).mockImplementation((input: unknown) => {
            const url = String(input);
            if (url.includes('/register/anonimous')) {
                return new Promise(resolve => { releaseRegistration = resolve; }) as never;
            }
            return Promise.resolve(mockJsonResponse({ code: 200, result: { songs: [{ id: 1 }], songCount: 1 } })) as never;
        });
        const { neteaseApi } = await import('@/services/onlineMusic/netease/netease');

        // 重试那一搜先放弃等待（这里直接调 restore，模拟它超时后 finally 里的那一步）：
        // 旧身份先回来，下一搜不至于没身份；共享注册随后落地，新身份盖掉它。
        const restore = neteaseApi.beginAnonymousIdentityRefresh();
        const retry = neteaseApi.cloudSearch('一句再见');
        await vi.waitFor(() => expect(registrationCalls()).toHaveLength(1));
        restore?.();
        expect(store.get('online_provider:netease:anonymous_cookie')).toBe('anon-old');

        releaseRegistration(mockJsonResponse({ code: 200, cookie: 'anon-fresh' }));
        await expect(retry).resolves.toMatchObject({ code: 200 });
        expect(store.get('online_provider:netease:anonymous_cookie')).toBe('anon-fresh');
        // 重试那一搜带着落地的新身份发出去，不是恢复回来的旧身份。
        const sent = vi.mocked(fetch).mock.calls
            .filter(call => String(call[0]).includes('/cloudsearch'))
            .map(call => String(call[0]));
        expect(sent).toHaveLength(1);
        expect(sent[0]).toContain('cookie=anon-fresh');
    });
});

describe('netease explore request limits', () => {
    beforeEach(() => { setup({ 'online_provider:netease:anonymous_cookie': 'anon-stored' }); });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    });

    it.each([
        ['home blocks', (api: any) => api.getHomeBlocks(), '/homepage/block/page'],
        ['daily playlists', (api: any) => api.getDailyRecommendedPlaylists(), '/recommend/resource'],
        ['charts', (api: any) => api.getToplists(), '/toplist'],
        ['new songs', (api: any) => api.getNewSongs(), '/top/song'],
        ['new albums', (api: any) => api.getNewAlbums(), '/album/new'],
        ['hot playlists', (api: any) => api.getHotPlaylists(), '/top/playlist'],
        ['similar songs', (api: any) => api.getSimilarSongs(1), '/simi/song'],
    ])('gives up on a hanging %s fetch after the home limit', async (_name, ask, route) => {
        vi.useFakeTimers();
        vi.mocked(fetch).mockImplementation(() => new Promise(() => undefined));
        const { neteaseApi, NETEASE_HOME_REQUEST_LIMIT_MS } = await import('@/services/onlineMusic/netease/netease');
        const { OnlineRequestTimeout } = await import('@/services/onlineMusic/failure/onlineRequestLimit');

        const pending = rejectionOf(ask(neteaseApi));
        await vi.advanceTimersByTimeAsync(NETEASE_HOME_REQUEST_LIMIT_MS);

        expect(await pending).toBeInstanceOf(OnlineRequestTimeout);
        expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain(route);
    });
});

describe('netease first-visit shared deadline', () => {
    beforeEach(() => { setup(); });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    });

    it.each([
        ['a first search', (api: any) => api.cloudSearch('一句再见'), '/cloudsearch'],
        ['a first explore request', (api: any) => api.getHomeBlocks(), '/homepage/block/page'],
    ])('caps %s at one limit across a slow registration and a slow send', async (_name, ask, route) => {
        // 注册等了 10 秒才落地、请求本身又卡住：两段共用一个 15 秒，不叠成约 25 秒。
        vi.useFakeTimers();
        let releaseRegistration: (value: unknown) => void = () => { };
        let sendSignal: AbortSignal | undefined;
        vi.mocked(fetch).mockImplementation((input: unknown, init?: RequestInit) => {
            const url = String(input);
            if (url.includes('/register/anonimous')) {
                return new Promise(resolve => { releaseRegistration = resolve; }) as never;
            }
            sendSignal = init?.signal ?? undefined;
            return new Promise(() => undefined) as never;
        });
        const { neteaseApi } = await import('@/services/onlineMusic/netease/netease');
        const { OnlineRequestTimeout } = await import('@/services/onlineMusic/failure/onlineRequestLimit');

        let settled = false;
        const pending = rejectionOf(ask(neteaseApi));
        void pending.then(() => { settled = true; });
        await vi.advanceTimersByTimeAsync(10_000);
        releaseRegistration(mockJsonResponse({ code: 200, cookie: 'anon-slow' }));
        await vi.advanceTimersByTimeAsync(4_999);
        expect(settled).toBe(false);
        expect(sendSignal?.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);

        const error = await pending;
        expect(error).toBeInstanceOf(OnlineRequestTimeout);
        // 报错说的是一共等的 15 秒，不是发送那一段剩下的 5 秒。
        expect(error).toMatchObject({ message: 'The request was not answered in 15 s' });
        expect(sendSignal?.aborted).toBe(true);
        expect(vi.mocked(fetch).mock.calls.some(call => String(call[0]).includes(route))).toBe(true);
    });
});

describe('netease QR check stopped before a late confirmation (web)', () => {
    beforeEach(() => { setup(); });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    });

    it('does not write the cookie from an 803 that arrives after the sign-in was stopped', async () => {
        const store = setup();
        let releaseCheck: (value: unknown) => void = () => { };
        let checkSignal: AbortSignal | undefined;
        vi.mocked(fetch).mockImplementation((_input: unknown, init?: RequestInit) => {
            checkSignal = init?.signal ?? undefined;
            // 就算这个 fetch 不认中止、晚到回了 803，等它的人也已经失败了，cookie 写不下来。
            return new Promise(resolve => { releaseCheck = resolve; }) as never;
        });
        const { neteaseProvider } = await import('@/services/onlineMusic/netease/neteaseProvider');
        const { abortLoginRequests } = await import('@/services/onlineMusic/login/loginRequestLimit');

        const checking = rejectionOf(neteaseProvider.auth!.checkLogin!('qr-key'));
        await vi.waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1));
        abortLoginRequests();
        expect(checkSignal?.aborted).toBe(true);

        releaseCheck(mockJsonResponse({ code: 803, cookie: 'late-cookie' }));
        expect(await checking).toMatchObject({ name: 'AbortError' });
        await Promise.resolve();
        expect(store.has('online_provider:netease:cookie')).toBe(false);
        expect(store.has('netease_cookie')).toBe(false);
    });
});
