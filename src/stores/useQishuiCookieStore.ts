import { create } from 'zustand';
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

/** 读出已绑定的 Cookie（没有返回 null）。只在调 /api/track 的汽水请求时读。 */
export const getQishuiCookie = (): string | null => {
    const stored = getStoredString(QISHUI_COOKIE_KEY, '');
    return stored ? stored : null;
};

/**
 * 一段粘贴文本是不是像 Cookie：去首尾空白后不得含任何空白字符（含内部换行），
 * 且是一或多组 `名=值`（分号分隔，每组都有名和值；值里可含 `=`，如 base64 垫的
 * `==`；首尾多余的分号忽略）。旧的前缀正则没有尾锚点，含换行的粘贴也能通过，
 * 存下来之后每次汽水请求都在构造请求头时抛 TypeError。
 */
export const isQishuiCookieLike = (value: string): boolean => {
    const trimmed = value.trim();
    if (trimmed.length === 0 || /\s/.test(trimmed)) return false;
    const segments = trimmed.split(';').filter(segment => segment.length > 0);
    return segments.length > 0
        && segments.every(segment => /^[^\s=;]+=[^\s;]+$/.test(segment));
};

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
        setStoredString(QISHUI_COOKIE_KEY, trimmed);
        set({ bound: true, boundMask: maskQishuiCookie(trimmed) });
        return true;
    },
    clearQishuiCookie: () => {
        removeStoredKey(QISHUI_COOKIE_KEY);
        set({ bound: false, boundMask: null });
    },
}));
