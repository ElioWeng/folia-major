import { create } from 'zustand';
import { deleteCachedTracksByProvider } from '../services/repositories/trackCacheRepository';
import { getStoredString, removeStoredKey, setStoredString } from './storagePrimitives';

// src/stores/useQishuiCookieStore.ts
// 汽水音乐的手动 Cookie 绑定：扫码登录页已失效（404），用户在设置里粘贴从汽水客户端请求头里
// 抓到的 Cookie，本机 localStorage 只存这一份；调 /api/track 的汽水请求时经 X-Qishui-Cookie 头
// 透传给上游。Cookie 本身只在 localStorage 里，zustand 状态里只有“绑没绑定”和末 4 位掩码，
// 界面和日志里都不出现完整值。

export const QISHUI_COOKIE_KEY = 'folia_qishui_cookie';

/** 掩码里露出的末尾长度：只够用户认出贴的是哪一份，不够拼出完整值。 */
export const QISHUI_COOKIE_MASK_TAIL_LENGTH = 4;

/** 末 4 位掩码（`••••abcd`）：界面上已绑定时露的唯一片段。 */
export const maskQishuiCookie = (cookie: string): string => {
    const trimmed = cookie.trim();
    // 有 sessionid 就露它的值的末 4 位：整串末尾可能是别的键（如 `x=1`），露它认不出
    // 是哪一份；没有 sessionid 才回退到整串末 4 位。
    const sessionId = /(?:^|;)\s*sessionid=([^;]*)/i.exec(trimmed)?.[1]?.trim();
    const tail = (sessionId || trimmed).slice(-QISHUI_COOKIE_MASK_TAIL_LENGTH);
    return tail ? `••••${tail}` : '';
};

/** 读出已绑定的 Cookie（没有返回 null）。读的地方只有两处：调 /api/track 的汽水请求，和登录窗口问绑定状态（只取掩码上屏，完整值不进界面）。 */
export const getQishuiCookie = (): string | null => {
    const stored = getStoredString(QISHUI_COOKIE_KEY, '');
    return stored ? stored : null;
};

/**
 * 一段粘贴文本是不是像 Cookie：去首尾空白后不得含任何控制字符（\r、\n、
 * \x00-\x1F、\x7F），且是一或多组 `名=值`（分号分隔，分号两侧的空格允许，
 * 每组都有名和值；值里可含 `=`，如 base64 垫的 `==`；首尾多余的分号忽略）。
 * 浏览器请求头 / DevTools 里复制出来的标准写法就是 `sessionid=abc; x=1`，
 * 分号后的空格是合法的；只有回车、换行与控制字符才会让 new Headers 抛
 * TypeError，所以只挡控制字符，不挡空格。
 */
export const isQishuiCookieLike = (value: string): boolean => {
    const trimmed = value.trim();
    if (trimmed.length === 0 || /[\u0000-\u001F\u007F]/.test(trimmed)) return false;
    const segments = trimmed.split(';').map(segment => segment.trim()).filter(segment => segment.length > 0);
    return segments.length > 0
        && segments.every(segment => /^[^\s=;]+=[^\s;]+$/.test(segment));
};

/** 把一段像 Cookie 的粘贴规范化：按 `;` 切开，每组去首尾空白，再用 `;` 拼回。 */
export const normalizeQishuiCookie = (value: string): string =>
    value.trim().split(';').map(segment => segment.trim()).filter(segment => segment.length > 0).join(';');

interface QishuiCookieState {
    /** 是否已绑定（zustand 状态里不存 Cookie 本身）。 */
    bound: boolean;
    /** 已绑定 Cookie 的末 4 位掩码，界面上露的唯一片段；未绑定为 null。 */
    boundMask: string | null;
    /** 保存用户粘贴的 Cookie：空白或不像 Cookie 时返回 false，什么都不写。 */
    saveQishuiCookie: (cookie: string) => boolean;
    /** 退出清除：整键删掉，不留残值。 */
    clearQishuiCookie: () => void;
}

const readBound = (): Pick<QishuiCookieState, 'bound' | 'boundMask'> => {
    const cookie = getQishuiCookie();
    return cookie ? { bound: true, boundMask: maskQishuiCookie(cookie) } : { bound: false, boundMask: null };
};

export const useQishuiCookieStore = create<QishuiCookieState>(set => ({
    ...readBound(),
    saveQishuiCookie: cookie => {
        const trimmed = cookie.trim();
        if (!isQishuiCookieLike(trimmed)) return false;
        // 存 canonical 形式：`sessionid=abc; x=1` 存成 `sessionid=abc;x=1`，
        // 下游读到的总是不含分隔符两侧空格的同一份值。
        const canonical = normalizeQishuiCookie(trimmed);
        setStoredString(QISHUI_COOKIE_KEY, canonical);
        // Binding also drops this provider's cached tracks: a no-audio row cached
        // while anonymous (upstream returned code 0 without an audio URL) would
        // otherwise keep being served cache-first after the credential arrives.
        // Other providers' rows are untouched. The delete runs in the
        // background; saving itself stays synchronous.
        void deleteCachedTracksByProvider('qishui').catch(() => undefined);
        set({ bound: true, boundMask: maskQishuiCookie(canonical) });
        return true;
    },
    clearQishuiCookie: () => {
        removeStoredKey(QISHUI_COOKIE_KEY);
        // Signing out also drops this provider's cached tracks: a cached member-only
        // track would otherwise keep being served cache-first after the credential
        // is gone. Other providers' rows are untouched. The delete runs in the
        // background; sign-out itself stays synchronous.
        void deleteCachedTracksByProvider('qishui').catch(() => undefined);
        set({ bound: false, boundMask: null });
    },
}));
