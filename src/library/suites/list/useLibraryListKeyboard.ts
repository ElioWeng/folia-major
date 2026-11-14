import { useEffect, useRef } from 'react';
import { hasBlockingWindow } from '../../../utils/keyboardTargets';

// src/library/suites/list/useLibraryListKeyboard.ts
// 列表套件的按键：与 TUI 同一组不可打印键（打字即筛选的单字符键归命令面板，空格是全局播放 / 暂停）。
// v1 只接 Enter 播放 / 打开、方向键、翻页、Home / End 与 Esc。Shift / Ctrl / Alt + Enter 的回调
// （入队、播范围、开专辑、开歌手）是预留的扩展点，v1 未接线：列表行是卡片，没有 TUI 那样的 track 级
// 动作（见 entry.ts 的 v1 范围），按了无反应。没有 Delete：列表套件 v1 不声明删除动作。

type LibraryListKeyboardHandlers = {
    isActive: boolean;
    /** 命令面板的筛选框正开着：Enter 归它。 */
    isFiltering: boolean;
    rowCount: number;
    pageSize: number;
    moveFocus: (resolve: (current: number) => number) => void;
    onPlayFocused: () => void;
    onEnqueueFocused?: () => void;
    onPlayScope?: () => void;
    onEnqueueScope?: () => void;
    /** Alt+Enter：打开焦点行的专辑（suite 没声明 open-album 或这一行打不开时由调用方忽略）。 */
    onOpenAlbumFocused?: () => void;
    /** Alt+Shift+Enter：打开焦点行上第一个能打开的歌手。 */
    onOpenArtistFocused?: () => void;
    onEscape: () => void;
};

const isEditableTarget = (target: EventTarget | null) => (
    target instanceof HTMLElement
    && (target.isContentEditable || Boolean(target.closest('input, textarea, select')))
);

const isControlTarget = (target: EventTarget | null) => (
    target instanceof HTMLElement && Boolean(target.closest('button, a[href]'))
);

export const useLibraryListKeyboard = (handlers: LibraryListKeyboardHandlers) => {
    // 监听只装一次，回调每次渲染换成最新的。
    const latest = useRef(handlers);
    latest.current = handlers;

    useEffect(() => {
        if (!handlers.isActive) return;

        const handleKeyDown = (event: KeyboardEvent) => {
            const current = latest.current;
            if (isEditableTarget(event.target) || hasBlockingWindow()) return;

            if (event.key === 'Escape') {
                if (event.repeat) return;
                event.preventDefault();
                current.onEscape();
                return;
            }
            if (isControlTarget(event.target)) return;

            const last = Math.max(current.rowCount - 1, 0);
            const clamp = (index: number) => Math.max(0, Math.min(index, last));
            switch (event.key) {
                case 'ArrowDown':
                    current.moveFocus(index => clamp(index + 1));
                    break;
                case 'ArrowUp':
                    current.moveFocus(index => clamp(index - 1));
                    break;
                case 'PageDown':
                    current.moveFocus(index => clamp(index + current.pageSize));
                    break;
                case 'PageUp':
                    current.moveFocus(index => clamp(index - current.pageSize));
                    break;
                case 'Home':
                    current.moveFocus(() => 0);
                    break;
                case 'End':
                    current.moveFocus(() => last);
                    break;
                case 'Enter':
                    if (event.repeat || current.isFiltering) return;
                    if (event.altKey) {
                        if (event.ctrlKey || event.metaKey) return;
                        if (event.shiftKey) current.onOpenArtistFocused?.();
                        else current.onOpenAlbumFocused?.();
                    } else if (event.ctrlKey || event.metaKey) {
                        if (event.shiftKey) current.onEnqueueScope?.();
                        else current.onPlayScope?.();
                    } else if (event.shiftKey) {
                        current.onEnqueueFocused?.();
                    } else {
                        current.onPlayFocused();
                    }
                    break;
                default:
                    return;
            }
            event.preventDefault();
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [handlers.isActive]);
};
