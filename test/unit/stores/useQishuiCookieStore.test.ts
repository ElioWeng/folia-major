import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const deleteByProviderMock = vi.hoisted(() => vi.fn(() => Promise.resolve(0)));

// The store drops the provider's cached tracks on sign-out; the Dexie table
// itself is covered by trackCacheRepository.test.ts, so this file only pins
// the wiring — the store calls the repository with this provider.
vi.mock('@/services/repositories/trackCacheRepository', () => ({
    deleteCachedTracksByProvider: deleteByProviderMock,
}));

// test/unit/stores/useQishuiCookieStore.test.ts
// 汽水 Cookie 绑定存储：只在用户按保存时写本机 localStorage，zustand 状态里只有
// “绑没绑定”和末 4 位掩码，完整值不进状态、不回显。退出清除整键删掉。

const COOKIE = 'sessionid=abcdef1234';

describe('useQishuiCookieStore', () => {
    let values: Map<string, string>;

    beforeEach(() => {
        values = new Map();
        const storage = {
            getItem: (key: string) => values.get(key) ?? null,
            setItem: (key: string, value: string) => values.set(key, value),
            removeItem: (key: string) => { values.delete(key); },
        };
        vi.stubGlobal('localStorage', storage);
        vi.stubGlobal('window', { localStorage: storage });
        deleteByProviderMock.mockClear();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.resetModules();
    });

    it('rejects a cookie with a line break, carriage return or any control character inside it', async () => {
        const { isQishuiCookieLike, useQishuiCookieStore, getQishuiCookie, QISHUI_COOKIE_KEY } = await import('@/stores/useQishuiCookieStore');
        // 含换行的粘贴以前能通过前缀正则、存下来，之后每次汽水请求都在构造请求头时抛 TypeError。
        expect(isQishuiCookieLike('sessionid=abc\nfoo=bar')).toBe(false);
        expect(isQishuiCookieLike('sessionid=abc\r\nfoo=bar')).toBe(false);
        expect(isQishuiCookieLike('sessionid=abc def')).toBe(false);
        expect(isQishuiCookieLike('sessionid=abc\tfoo=bar')).toBe(false);
        expect(useQishuiCookieStore.getState().saveQishuiCookie('sessionid=abc\nfoo=bar')).toBe(false);
        expect(useQishuiCookieStore.getState().saveQishuiCookie('sessionid=abc\r\nfoo=bar')).toBe(false);
        expect(values.has(QISHUI_COOKIE_KEY)).toBe(false);
        expect(getQishuiCookie()).toBeNull();
    });

    it('accepts one or more name=value pairs separated by semicolons', async () => {
        const { isQishuiCookieLike } = await import('@/stores/useQishuiCookieStore');
        // 分号分隔、每组都有名和值；分号两侧的空格允许（浏览器请求头 / DevTools 复制
        // 出来的标准写法就是 `sessionid=abc; x=1`），只有控制字符才拒。
        expect(isQishuiCookieLike('sessionid=abc;x=1')).toBe(true);
        expect(isQishuiCookieLike('sessionid=abc; x=1')).toBe(true);
        expect(isQishuiCookieLike('sessionid=abc ;x=1')).toBe(true);
        expect(isQishuiCookieLike('sessionid=abc; x=1; y=2')).toBe(true);
        expect(isQishuiCookieLike('sessionid=abc;')).toBe(true);
        expect(isQishuiCookieLike('; sessionid=abc; ')).toBe(true);
        expect(isQishuiCookieLike('sessionid=abc==')).toBe(true);
        expect(isQishuiCookieLike('sessionid=')).toBe(false);
        expect(isQishuiCookieLike('=abc')).toBe(false);
        expect(isQishuiCookieLike('sessionid')).toBe(false);
        expect(isQishuiCookieLike('sessionid=abc;x')).toBe(false);
    });

    it('saves a cookie with spaces after the semicolon in canonical form', async () => {
        const { useQishuiCookieStore, getQishuiCookie, QISHUI_COOKIE_KEY } = await import('@/stores/useQishuiCookieStore');
        expect(useQishuiCookieStore.getState().saveQishuiCookie('sessionid=abcdef1234; x=1')).toBe(true);
        expect(values.get(QISHUI_COOKIE_KEY)).toBe('sessionid=abcdef1234;x=1');
        expect(getQishuiCookie()).toBe('sessionid=abcdef1234;x=1');
        expect(useQishuiCookieStore.getState().bound).toBe(true);
        expect(useQishuiCookieStore.getState().boundMask).toBe('••••1234');
    });

    it('masks a cookie down to its last 4 characters', async () => {
        const { maskQishuiCookie, isQishuiCookieLike } = await import('@/stores/useQishuiCookieStore');
        expect(maskQishuiCookie(COOKIE)).toBe('••••1234');
        // 有 sessionid 时露 sessionid 值的末 4 位，不是整串末尾（那里是别的键）；
        // 没有 sessionid 才回退到整串末 4 位。
        expect(maskQishuiCookie('sessionid=abcdef1234; x=1')).toBe('••••1234');
        expect(maskQishuiCookie('x=1; sessionid=abcdef1234')).toBe('••••1234');
        expect(maskQishuiCookie('foo=bar1234')).toBe('••••1234');
        expect(maskQishuiCookie('')).toBe('');
        expect(isQishuiCookieLike(COOKIE)).toBe(true);
        expect(isQishuiCookieLike('sessionid=abc')).toBe(true);
        expect(isQishuiCookieLike('')).toBe(false);
        expect(isQishuiCookieLike('just some words')).toBe(false);
        expect(isQishuiCookieLike('   ')).toBe(false);
    });

    it('saves a pasted cookie and reports bound with only the mask', async () => {
        const { useQishuiCookieStore, getQishuiCookie, QISHUI_COOKIE_KEY } = await import('@/stores/useQishuiCookieStore');
        expect(useQishuiCookieStore.getState().saveQishuiCookie(COOKIE)).toBe(true);
        expect(values.get(QISHUI_COOKIE_KEY)).toBe(COOKIE);
        expect(getQishuiCookie()).toBe(COOKIE);
        expect(useQishuiCookieStore.getState().bound).toBe(true);
        expect(useQishuiCookieStore.getState().boundMask).toBe('••••1234');
    });

    it('refuses a blank or cookie-unlike paste and writes nothing', async () => {
        const { useQishuiCookieStore, getQishuiCookie, QISHUI_COOKIE_KEY } = await import('@/stores/useQishuiCookieStore');
        expect(useQishuiCookieStore.getState().saveQishuiCookie('not a cookie')).toBe(false);
        expect(useQishuiCookieStore.getState().saveQishuiCookie('   ')).toBe(false);
        expect(values.has(QISHUI_COOKIE_KEY)).toBe(false);
        expect(getQishuiCookie()).toBeNull();
        expect(useQishuiCookieStore.getState().bound).toBe(false);
    });

    it('clears the whole key on sign-out', async () => {
        const { useQishuiCookieStore, getQishuiCookie, QISHUI_COOKIE_KEY } = await import('@/stores/useQishuiCookieStore');
        useQishuiCookieStore.getState().saveQishuiCookie(COOKIE);
        expect(values.has(QISHUI_COOKIE_KEY)).toBe(true);
        // Saving already dropped the provider's rows once; sign-out drops them again.
        const callsBeforeClear = deleteByProviderMock.mock.calls.length;
        useQishuiCookieStore.getState().clearQishuiCookie();
        expect(values.has(QISHUI_COOKIE_KEY)).toBe(false);
        expect(getQishuiCookie()).toBeNull();
        expect(useQishuiCookieStore.getState().bound).toBe(false);
        expect(useQishuiCookieStore.getState().boundMask).toBeNull();
        // A cached member-only track must not keep being served after sign-out.
        expect(deleteByProviderMock).toHaveBeenCalledWith('qishui');
        expect(deleteByProviderMock.mock.calls.length - callsBeforeClear).toBe(1);
    });

    it('drops the provider\'s cached tracks when a cookie is saved', async () => {
        const { useQishuiCookieStore } = await import('@/stores/useQishuiCookieStore');
        // 匿名时播过的受限曲目可能已留下一条无音频缓存行（上游回 code 0 但无
        // audio_url）；绑定后不删它，15 分钟内再播同一首仍会缓存优先返回无音频行、
        // 直接跳过，看起来像“绑了 Cookie 还是放不了”。只删汽水行，别家不动。
        expect(useQishuiCookieStore.getState().saveQishuiCookie(COOKIE)).toBe(true);
        expect(deleteByProviderMock).toHaveBeenCalledWith('qishui');
        expect(deleteByProviderMock).toHaveBeenCalledTimes(1);
    });

    it('does not drop cached tracks when saving fails', async () => {
        const { useQishuiCookieStore, getQishuiCookie, QISHUI_COOKIE_KEY } = await import('@/stores/useQishuiCookieStore');
        expect(useQishuiCookieStore.getState().saveQishuiCookie('not a cookie')).toBe(false);
        expect(values.has(QISHUI_COOKIE_KEY)).toBe(false);
        expect(getQishuiCookie()).toBeNull();
        expect(deleteByProviderMock).not.toHaveBeenCalled();
    });

    it('reads an already stored cookie as bound when the module loads', async () => {
        values.set('folia_qishui_cookie', COOKIE);
        const { useQishuiCookieStore } = await import('@/stores/useQishuiCookieStore');
        expect(useQishuiCookieStore.getState().bound).toBe(true);
        expect(useQishuiCookieStore.getState().boundMask).toBe('••••1234');
    });

    it('starts unbound when nothing is stored', async () => {
        const { useQishuiCookieStore } = await import('@/stores/useQishuiCookieStore');
        expect(useQishuiCookieStore.getState().bound).toBe(false);
        expect(useQishuiCookieStore.getState().boundMask).toBeNull();
    });
});
