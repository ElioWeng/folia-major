import { useEffect, useState } from 'react';

// src/hooks/useElapsedSeconds.ts
// 一件正在等的事已经等了多少秒：搜歌、取二维码这类只有转圈、没有进度的等待，
// 界面拿它说「已等 N 秒」，慢网络下人知道它还在走、等了多久。

/** 从 startedAt（毫秒时间戳）到 now 等了多少整秒；startedAt 为 0（还没开始）时是 0。 */
export const elapsedWaitSeconds = (startedAt: number, now: number): number => (
    startedAt > 0 ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0
);

/**
 * `active` 期间每秒报一次已等秒数，停下或卸载时计时器清干净。给了 `startedAt`
 * 就从那个时刻算（等待的开始不在这个组件里，如登录会话的取码阶段）；没给就从
 * `active` 变为 true 的那一刻算。`resetKey` 变了就是新的一次等待（连着搜两次、
 * `active` 没翻过 false 也一样）：从那一刻重新数。
 */
export const useElapsedSeconds = (active: boolean, startedAt?: number, resetKey?: string | number): number => {
    const [ownStartedAt, setOwnStartedAt] = useState(0);
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (!active) {
            setOwnStartedAt(0);
            return undefined;
        }
        setOwnStartedAt(Date.now());
        setNow(Date.now());
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [active, resetKey]);
    if (!active) return 0;
    return elapsedWaitSeconds(startedAt ?? ownStartedAt, now);
};
