// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
    initReactI18next: { type: '3rdParty', init: vi.fn() },
    useTranslation: () => ({ t: (key: string) => key }),
}));

import { HomeSeamShortcuts } from '@/library/suites/bravais/BravaisSeamHome';
import {
    PLAYBACK_HISTORY_HOME_ENTRY_ID,
    PlaybackHistoryHomeButton,
    buildPlaybackHistoryHomeEntry,
} from '@/components/playback-history/playbackHistoryHomeEntry';
import { usePlaybackHistoryStore } from '@/components/playback-history/playbackHistoryStore';

// test/unit/playback-history/playbackHistoryHomeEntry.test.ts
// 首页可见的「最近播放」入口：网格首页头部的胶囊按钮与 Bravais 首页窄缝（书库）
// 直达入口共用这一份——点的都是同一个最近播放面板（playbackHistoryStore.open），
// 不另写数据逻辑；命令台里那条命令调的也是它。

let root: Root | null = null;
let host: HTMLDivElement;

const render = async (element: React.ReactElement) => {
    await act(async () => {
        root = createRoot(host);
        root.render(element);
    });
};

const t = (key: string): string => key;

beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    usePlaybackHistoryStore.setState({ isOpen: false });
});

afterEach(() => {
    act(() => root?.unmount());
    root = null;
    host.remove();
    usePlaybackHistoryStore.setState({ isOpen: false });
});

describe('playback history home entry', () => {
    it('builds one shared entry: id, label and an opener for the same panel', () => {
        const entry = buildPlaybackHistoryHomeEntry(t);
        expect(entry.id).toBe(PLAYBACK_HISTORY_HOME_ENTRY_ID);
        expect(entry.id).toBe('playback-history');
        expect(entry.label).toBe('playbackHistory.title');
        expect(usePlaybackHistoryStore.getState().isOpen).toBe(false);
        entry.run();
        expect(usePlaybackHistoryStore.getState().isOpen).toBe(true);
    });

    it('draws the grid home capsule button and opens the panel on a press', async () => {
        await render(React.createElement(PlaybackHistoryHomeButton, { className: 'test-pill' }));
        const button = host.querySelector<HTMLButtonElement>('[data-testid="home-recent-plays"]');
        expect(button).not.toBeNull();
        expect(button?.textContent).toBe('playbackHistory.title');
        expect(button?.getAttribute('aria-label')).toBe('playbackHistory.title');
        expect(button?.className).toContain('test-pill');
        act(() => button!.click());
        expect(usePlaybackHistoryStore.getState().isOpen).toBe(true);
    });

    it('draws the same entry in the Bravais seam column and opens the panel on a press', async () => {
        await render(React.createElement(HomeSeamShortcuts, {
            shortcuts: [],
            entries: [buildPlaybackHistoryHomeEntry(t)],
            rule: false,
            label: 'Jump to',
        }));
        const button = host.querySelector<HTMLButtonElement>('[data-bravais-seam-action="playback-history"]');
        expect(button).not.toBeNull();
        expect(button?.textContent).toBe('playbackHistory.title');
        act(() => button!.click());
        expect(usePlaybackHistoryStore.getState().isOpen).toBe(true);
    });

    it('puts the entry before the explore preferences entry in the seam column', async () => {
        const { SlidersHorizontal } = await import('lucide-react');
        await render(React.createElement(HomeSeamShortcuts, {
            shortcuts: [],
            entries: [
                buildPlaybackHistoryHomeEntry(t),
                { id: 'recommendation-preferences', label: 'Preferences', icon: SlidersHorizontal, run: vi.fn() },
            ],
            rule: false,
        }));
        const order = Array.from(host.querySelectorAll('button')).map(button => button.getAttribute('data-bravais-seam-action'));
        expect(order).toEqual(['playback-history', 'recommendation-preferences']);
    });
});
