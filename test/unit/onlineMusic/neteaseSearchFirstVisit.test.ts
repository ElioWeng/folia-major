import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { neteaseProvider } from '@/services/onlineMusic/netease/neteaseProvider';
import { NETEASE_SEARCH_REQUEST_LIMIT_MS } from '@/services/onlineMusic/netease/netease';
import { OnlineRequestTimeout } from '@/services/onlineMusic/failure/onlineRequestLimit';

// test/unit/onlineMusic/neteaseSearchFirstVisit.test.ts
// 无痕/首次访问的全链路：没有存下来的匿名 cookie，每次搜索都要先拿身份。
// 分层测（时限在 neteaseSearchTimeout、provider 判断在 neteaseProvider）之外，这里走
// 真实的 fetchWithCreds + 真实的 provider，证明两半接得上：注册失败后的空结果一路走到
// 搜索失败（报错+重试），而不是半路被当成“真的没歌”。
// provider 故意静态导入：它拉起的模块图在并行负载下转换要几秒，放进用例里动态导入会
// 占掉用例的 5 秒超时、超时后残留的链路还会泄漏到下一个用例、耗尽它的 mock 队列。

// fetchWithCreds 读正文文本再解析（不是 JSON 时要报出状态码与正文开头），所以桩要有 text()。
const mockJsonResponse = (payload: unknown, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(payload),
    text: vi.fn().mockResolvedValue(JSON.stringify(payload)),
});

// 取出搜歌的拒绝值；意外 resolve 时让用例失败。
const rejectionOf = (promise: Promise<unknown>) => promise.then(
    () => { throw new Error('expected the search to reject'); },
    (caught: unknown) => caught,
);

const setup = (anonCookie: string | null) => {
    vi.restoreAllMocks();
    vi.stubEnv('VITE_NETEASE_API_BASE', 'http://127.0.0.1:3000');
    const stored = new Map<string, string>();
    if (anonCookie) stored.set('netease_anonymous_cookie', anonCookie);
    vi.stubGlobal('localStorage', {
        getItem: vi.fn((key: string) => stored.get(key) ?? null),
        setItem: vi.fn((key: string, value: string) => { stored.set(key, value); }),
        removeItem: vi.fn((key: string) => { stored.delete(key); }),
    });
    vi.stubGlobal('window', {});
    vi.stubGlobal('fetch', vi.fn());
};

// cloudsearch 原始格式的一首歌（ar/al/dt，见 2026-12-10 实测回答）。
const rawSong = {
    id: 548556869,
    name: '半句再见',
    ar: [{ id: 9272, name: '孙燕姿' }],
    al: { id: 12345, name: 'Album', picUrl: 'https://p1.music.126.net/cover.jpg' },
    dt: 242000,
    fee: 1,
};

describe('netease first-visit search', () => {
    beforeEach(() => {
        setup(null);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    });

    it('fails a first-visit search whose registration answered without a cookie and whose search came back empty', async () => {
        // 注册回了没有 cookie 的回答（不是超时）：搜歌照发，但发出去时没有身份；它回了
        // 200 空结果——这不是“真的没歌”，搜歌失败，搜索页给报错和重试。
        // 空结果先扔掉（本就没有的）匿名身份重新注册再搜，仍没身份；再换旧搜索接口
        // 重试（路上又试了一次注册，仍没身份），也空且没身份，才失败。
        vi.mocked(fetch)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200 }) as never)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200, result: { songs: [], songCount: 0 } }) as never)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200 }) as never)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200, result: { songs: [], songCount: 0 } }) as never)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200 }) as never)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200, result: { songCount: 0 } }) as never);

        const error = await rejectionOf(neteaseProvider.search!.searchSongs('再见', 30, 0));

        expect(error).toMatchObject({ code: 'unavailable' });
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(6);
        expect(String(vi.mocked(fetch).mock.calls[5]?.[0])).toContain('/search?');
    });

    it('still answers a first-visit search whose registration failed but whose search came back with songs', async () => {
        // 注册没拿到身份不等于搜歌没结果：搜歌本身回了歌，照常显示。
        vi.mocked(fetch)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200 }) as never)
            .mockResolvedValueOnce(mockJsonResponse({
                code: 200,
                result: { songs: [rawSong], songCount: 1 },
            }) as never);

        const page = await neteaseProvider.search!.searchSongs('再见', 30, 0);

        expect(page.items).toHaveLength(1);
        expect(page.items[0]).toMatchObject({ name: '半句再见' });
        expect(page.total).toBe(1);
    });

    it('fails a first-visit search whose registration hangs, within one limit, without sending the search', async () => {
        vi.useFakeTimers();
        vi.mocked(fetch).mockImplementation(() => new Promise(() => undefined));

        const pending = rejectionOf(neteaseProvider.search!.searchSongs('再见', 30, 0));
        await vi.advanceTimersByTimeAsync(NETEASE_SEARCH_REQUEST_LIMIT_MS);

        const error = await pending;
        expect(error).toBeInstanceOf(OnlineRequestTimeout);
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
        expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain('/register/anonimous');
        // 注册是单飞共用的：这一搜不等了它还挂着，到它自己的上限才中止清掉；
        // 不推进到上限，后面的用例会加入这趟挂死的注册。
        await vi.advanceTimersByTimeAsync(60_000);
    });

    it('fails a first-visit search the backend refused, instead of showing it as no results', async () => {
        // 后端连不上网易云时回 502、只有 {code: 502}、没有 result。
        vi.mocked(fetch)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200, cookie: 'MUSIC_A=fresh-anon' }) as never)
            .mockResolvedValueOnce(mockJsonResponse({ code: 502, msg: 'bad gateway' }, 502) as never);

        const error = await rejectionOf(neteaseProvider.search!.searchSongs('再见', 30, 0));

        expect(error).toMatchObject({ code: 'unavailable' });
    });

    it('answers a search whose cloudsearch came back empty but whose fresh identity found songs', async () => {
        // 2026-12-11 / 2026-12-14 手机实测的形态：带身份的 cloudsearch 回 0 条。
        // 扔掉旧匿名身份、重新注册后同一词有歌，旧搜索接口不用再问；新身份存下来。
        vi.mocked(fetch)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200, cookie: 'MUSIC_A=stale-anon' }) as never)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200, result: { songCount: 0 } }) as never)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200, cookie: 'MUSIC_A=fresh-anon' }) as never)
            .mockResolvedValueOnce(mockJsonResponse({
                code: 200,
                result: { songs: [rawSong], songCount: 352 },
            }) as never);

        const page = await neteaseProvider.search!.searchSongs('一句再见', 30, 0);

        expect(page.items).toHaveLength(1);
        expect(page.total).toBe(352);
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(4);
        expect(String(vi.mocked(fetch).mock.calls[2]?.[0])).toContain('/register/anonimous');
        expect(String(vi.mocked(fetch).mock.calls[3]?.[0])).toContain('/cloudsearch?');
        expect(decodeURIComponent(String(vi.mocked(fetch).mock.calls[3]?.[0]))).toContain('MUSIC_A=fresh-anon');
    });

    it('still answers a real empty search as no results when the session was already stored', async () => {
        setup('mock-anon-cookie');
        vi.mocked(fetch)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200, result: { songs: [], songCount: 0 } }) as never)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200, cookie: 'MUSIC_A=fresh-anon' }) as never)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200, result: { songs: [], songCount: 0 } }) as never)
            .mockResolvedValueOnce(mockJsonResponse({ code: 200, result: { songCount: 0 } }) as never);

        const page = await neteaseProvider.search!.searchSongs('zzzqqqxxyywwvvuu', 30, 0);

        expect(page).toMatchObject({ items: [], total: 0, hasMore: false, nextOffset: 0 });
        // 空结果换新匿名身份再搜、再换旧接口确认，三次都空才是真的没歌。
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(4);
        expect(String(vi.mocked(fetch).mock.calls[1]?.[0])).toContain('/register/anonimous');
    });
});
