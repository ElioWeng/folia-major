import React, { useEffect } from 'react';
import { AnimatePresence } from 'framer-motion';
import type { ScratchpadPlayback } from '../app/scratchpad/ScratchpadHost';
import PlaybackHistoryPage from './PlaybackHistoryPage';
import { closePlaybackHistory, usePlaybackHistoryStore } from './playbackHistoryStore';

// src/components/playback-history/PlaybackHistoryHost.tsx
// 「最近播放」页的宿主：三个视图里都在（和速记簿的宿主一样挂在 App 顶层），开着时盖一扇工作窗；
// Esc 收起（StudioWindow 把 Esc 留给宿主，和设置里的工作窗一样）。

type PlaybackHistoryHostProps = {
    /** 速记簿那套播放动作（App 交进来，共用同一套入队规则）。 */
    playback: ScratchpadPlayback;
    isDaylight: boolean;
};

export const PlaybackHistoryHost: React.FC<PlaybackHistoryHostProps> = ({ playback, isDaylight }) => {
    const isOpen = usePlaybackHistoryStore(state => state.isOpen);

    useEffect(() => {
        if (!isOpen) return undefined;
        const handleKeyDown = (event: KeyboardEvent) => {
            // 焦点在输入框、菜单或别的弹窗里时 Esc 归它们。自己的窗（role="dialog"）不在其中：
            // StudioWindow 本身就是 aria-modal 的窗，算进去 Esc 就永远关不掉它。
            if (event.key === 'Escape' && !event.repeat) {
                const target = event.target as HTMLElement | null;
                if (target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="alertdialog"], [role="menu"], [role="listbox"]')) {
                    return;
                }
                event.preventDefault();
                event.stopPropagation();
                closePlaybackHistory();
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isOpen]);

    return (
        <AnimatePresence>
            {isOpen && (
                <PlaybackHistoryPage playback={playback} isDaylight={isDaylight} onClose={closePlaybackHistory} />
            )}
        </AnimatePresence>
    );
};

export default PlaybackHistoryHost;
