import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.resetModules();
    });

    it('masks a cookie down to its last 4 characters', async () => {
        const { maskQishuiCookie, isQishuiCookieLike } = await import('@/stores/useQishuiCookieStore');
        expect(maskQishuiCookie(COOKIE)).toBe('••••1234');
        expect(maskQishuiCookie('sessionid=abcdef1234; x=1')).toBe('•••• x=1');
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
        useQishuiCookieStore.getState().clearQishuiCookie();
        expect(values.has(QISHUI_COOKIE_KEY)).toBe(false);
        expect(getQishuiCookie()).toBeNull();
        expect(useQishuiCookieStore.getState().bound).toBe(false);
        expect(useQishuiCookieStore.getState().boundMask).toBeNull();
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
