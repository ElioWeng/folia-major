import { beforeEach, describe, expect, it } from 'vitest';
import {
    closePlaybackHistory,
    openPlaybackHistory,
    togglePlaybackHistory,
    usePlaybackHistoryStore,
} from '../../../src/components/playback-history/playbackHistoryStore';

// test/unit/playback-history/playbackHistoryStore.test.ts
// 「最近播放」页的开合：store 的开 / 关 / 切换，和命令面板、队列页签头按钮调的那三个模块函数。

describe('playback history store', () => {
    beforeEach(() => {
        usePlaybackHistoryStore.setState({ isOpen: false });
    });

    it('starts closed', () => {
        expect(usePlaybackHistoryStore.getState().isOpen).toBe(false);
    });

    it('opens and closes through the store', () => {
        usePlaybackHistoryStore.getState().open();
        expect(usePlaybackHistoryStore.getState().isOpen).toBe(true);
        usePlaybackHistoryStore.getState().close();
        expect(usePlaybackHistoryStore.getState().isOpen).toBe(false);
    });

    it('toggles through the store', () => {
        usePlaybackHistoryStore.getState().toggleOpen();
        expect(usePlaybackHistoryStore.getState().isOpen).toBe(true);
        usePlaybackHistoryStore.getState().toggleOpen();
        expect(usePlaybackHistoryStore.getState().isOpen).toBe(false);
    });

    it('opens, closes and toggles through the module helpers', () => {
        openPlaybackHistory();
        expect(usePlaybackHistoryStore.getState().isOpen).toBe(true);
        togglePlaybackHistory();
        expect(usePlaybackHistoryStore.getState().isOpen).toBe(false);
        togglePlaybackHistory();
        expect(usePlaybackHistoryStore.getState().isOpen).toBe(true);
        closePlaybackHistory();
        expect(usePlaybackHistoryStore.getState().isOpen).toBe(false);
    });
});
