import { useEffect, useRef } from 'react';
import { hasBlockingWindow } from '../../../utils/keyboardTargets';

// src/library/suites/list/useLibraryListKeyboard.ts
// 列表套件的按键：与 TUI 同一组不可打印键（打字即筛选的单字符键归命令面板，空格是全局播放 / 暂停）。
// Enter 一族（见 resolveLibraryListEnterAction）：Enter 播放 / 打开、Shift+Enter 入队、Ctrl+Enter 播范围、
// Ctrl+Shift+Enter 入队范围、Alt+Enter 开专辑、Alt+Shift+Enter 开歌手；P8 起集合页接线（列表行是卡片的首页目录
// 没有 track 级动作，目录只接其中的播范围 / 入队范围——有选中时对选中范围、没有时对焦点行）。
// Insert 切换焦点行的批选、Ctrl+A 全选（只有批选的目录给回调）；Delete 删焦点条目（只有声明 remove-entry 的
// 集合页给回调）。没有单独的删除动作声明时按了无反应。

/** Enter 一族的动作（纯函数，单测直接覆盖分发表）。 */
export type LibraryListEnterAction = 'play' | 'enqueue' | 'play-scope' | 'enqueue-scope' | 'open-album' | 'open-artist';

export const resolveLibraryListEnterAction = (event: {
    altKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
}): LibraryListEnterAction | null => {
    if (event.altKey) {
        if (event.ctrlKey || event.metaKey) return null;
        return event.shiftKey ? 'open-artist' : 'open-album';
    }
    if (event.ctrlKey || event.metaKey) {
        return event.shiftKey ? 'enqueue-scope' : 'play-scope';
    }
    if (event.shiftKey) return 'enqueue';
    return 'play';
};

type LibraryListKeyboardHandlers = {
    isActive: boolean;
    /** 命令面板的筛选框正开着：Enter 归它。 */
    isFiltering: boolean;
    /** 行内提示（改名、删除确认）开着：它自己处理 Enter / Escape，这里只让 Escape 关掉它，别的键都不抢。 */
    isPromptOpen?: boolean;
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
    /** Delete：删焦点条目（集合页；目录不给）。 */
    onDeleteFocused?: () => void;
    /** Insert：切换焦点行的批选（只有批选的目录给）。 */
    onToggleSelect?: () => void;
    /** Ctrl+A：全选当前筛选出的条目（只有批选的目录给）。 */
    onSelectAll?: () => void;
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
            if (current.isPromptOpen || isControlTarget(event.target)) return;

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
                case 'Insert':
                    if (event.repeat) return;
                    current.onToggleSelect?.();
                    break;
                case 'Delete':
                    if (event.repeat || current.isFiltering) return;
                    current.onDeleteFocused?.();
                    break;
                case 'Enter':
                    if (event.repeat || current.isFiltering) return;
                    switch (resolveLibraryListEnterAction(event)) {
                        case 'play':
                            current.onPlayFocused();
                            break;
                        case 'enqueue':
                            current.onEnqueueFocused?.();
                            break;
                        case 'play-scope':
                            current.onPlayScope?.();
                            break;
                        case 'enqueue-scope':
                            current.onEnqueueScope?.();
                            break;
                        case 'open-album':
                            current.onOpenAlbumFocused?.();
                            break;
                        case 'open-artist':
                            current.onOpenArtistFocused?.();
                            break;
                        default:
                            return;
                    }
                    break;
                default:
                    // Ctrl+A 全选：单字符键归命令面板，但带修饰键的 A 不打字，由这里接。
                    if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === 'a' || event.key === 'A')) {
                        if (event.repeat) return;
                        current.onSelectAll?.();
                        break;
                    }
                    return;
            }
            event.preventDefault();
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [handlers.isActive]);
};
