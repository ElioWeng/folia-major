import { create } from 'zustand';

// src/components/playback-history/playbackHistoryStore.ts
// 全局「最近播放」页的开合：只有开合状态，列表本身不另存——读的是已有的播放记录
// （home/explore/recentPlays.ts），和速记簿「播放历史」页同一份。命令面板、播放队列页签头的
// 按钮、页面自己的返回键三处都要写它，所以放在这里。

type PlaybackHistoryStoreState = {
    isOpen: boolean;
    open: () => void;
    close: () => void;
    toggleOpen: () => void;
};

export const usePlaybackHistoryStore = create<PlaybackHistoryStoreState>()(set => ({
    isOpen: false,
    open: () => set({ isOpen: true }),
    close: () => set({ isOpen: false }),
    toggleOpen: () => set(state => ({ isOpen: !state.isOpen })),
}));

/** 打开「最近播放」页。 */
export const openPlaybackHistory = (): void => {
    usePlaybackHistoryStore.getState().open();
};

/** 收起「最近播放」页。 */
export const closePlaybackHistory = (): void => {
    usePlaybackHistoryStore.getState().close();
};

/** 打开 / 收起「最近播放」页（命令面板用）。 */
export const togglePlaybackHistory = (): void => {
    usePlaybackHistoryStore.getState().toggleOpen();
};
