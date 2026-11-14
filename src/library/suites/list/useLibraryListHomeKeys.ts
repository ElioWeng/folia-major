import { useEffect, useRef } from 'react';
import { hasBlockingWindow } from '../../../utils/keyboardTargets';

// src/library/suites/list/useLibraryListHomeKeys.ts
// 列表首页的按键：只有 F2（打开 / 关上在线页签的平台列表，不在在线来源时先切过去）。
// Tab / F6 不抢：列表是指针优先的界面，页签是原生按钮，Tab 照常在它们之间走焦点；来源与分区也能经命令面板
// （首页页签句柄）切换。TUI 那边 Tab 循环分区、F6 循环来源，是因为终端界面里 Tab 不用来走焦点。
// 输入框里与上层窗口打开时不抢。

const isEditableTarget = (target: EventTarget | null) => (
    target instanceof HTMLElement
    && (target.isContentEditable || Boolean(target.closest('input, textarea, select')))
);

type LibraryListHomeKeys = {
    isActive: boolean;
    /** F2：打开 / 关上在线页签的平台列表。 */
    onToggleAccounts?: () => void;
};

export const useLibraryListHomeKeys = (handlers: LibraryListHomeKeys) => {
    // 监听只装一次，回调每次渲染换成最新的（与 useLibraryTuiHomePageKeys 同一个做法）。
    const latest = useRef(handlers);
    latest.current = handlers;

    useEffect(() => {
        if (!handlers.isActive) return;
        const handleKeyDown = (event: KeyboardEvent) => {
            const current = latest.current;
            if (event.key !== 'F2' || event.repeat || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
            if (!current.onToggleAccounts) return;
            if (isEditableTarget(event.target) || hasBlockingWindow()) return;
            event.preventDefault();
            current.onToggleAccounts();
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [handlers.isActive]);
};
