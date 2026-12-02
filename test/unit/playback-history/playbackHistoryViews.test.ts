// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Stores read localStorage at import time; see hifiPlayerSurfaces.test.ts.
const storage = vi.hoisted(() => {
    const items = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: {
            getItem: (key: string) => items.get(key) ?? null,
            setItem: (key: string, value: string) => { items.set(key, String(value)); },
            removeItem: (key: string) => { items.delete(key); },
            clear: () => items.clear(),
            key: (index: number) => Array.from(items.keys())[index] ?? null,
            get length() { return items.size; },
        },
    });
    return items;
});

// The page reads its plays and records through these hooks: one song played, no listenings
// counted, so the history tab is not empty and the stats and recommendations tabs are.
const mocked = vi.hoisted(() => ({
    song: {
        id: 'a', name: 'Song a', artists: [], album: { id: '', name: '' }, durationMs: 0,
        sourceRef: { kind: 'online', providerId: 'ytm', mediaId: 'a' },
    },
    at: Date.parse('2026-10-07T10:00:00Z'),
}));
vi.mock('@/components/app/scratchpad/useScratchpadHistory', () => ({
    historyScopes: () => [],
    useScratchpadHistory: () => [{ song: mocked.song, at: mocked.at }],
}));
vi.mock('@/components/playback-history/useListeningRecords', () => ({
    useListeningRecords: () => [],
}));

import i18n from '@/i18n/config';
import type { SongResult } from '@/types';
import type { ListeningRecord } from '@/components/app/home/explore/recentPlays';
import { listenerDayOf } from '@/components/app/home/explore/recentPlays';
import type { ScratchpadPlayback } from '@/components/app/scratchpad/ScratchpadHost';
import { ListeningStatsView } from '@/components/playback-history/ListeningStatsView';
import { ListeningSongRow } from '@/components/playback-history/ListeningSongRow';
import { PlaybackHistoryPage } from '@/components/playback-history/PlaybackHistoryPage';

// test/unit/playback-history/playbackHistoryViews.test.ts — 「最近播放」页的界面：听歌时长
// 在没有已知时长时不写“约 0 分钟”，歌行按空格键也能播，清空按钮在三个页签上都在。

const NOW = Date.parse('2026-10-07T10:00:00Z');
const TODAY = listenerDayOf(NOW);

const song = (id: string, durationMs: number): SongResult => ({
    id, name: `Song ${id}`, artists: [], album: { id: '', name: '' }, durationMs,
    sourceRef: { kind: 'online', providerId: 'ytm', mediaId: id },
} as unknown as SongResult);
const record = (id: string, durationMs: number, listenings: number): ListeningRecord => ({
    song: song(id, durationMs),
    lastPlayedAt: NOW,
    listenings,
    days: [{ day: TODAY, listenings }],
});
const playback = (): ScratchpadPlayback => ({
    playNow: vi.fn(), enqueue: vi.fn(), enqueueAll: vi.fn(), replaceQueue: vi.fn(), seek: vi.fn(),
});

describe('the listening stats view', () => {
    let root: Root;
    let place: HTMLElement;
    const draw = (element: React.ReactElement) => {
        act(() => root.render(element));
    };

    beforeEach(async () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        await i18n.changeLanguage('en');
        storage.clear();
        place = document.body.appendChild(document.createElement('div'));
        root = createRoot(place);
    });

    afterEach(() => {
        act(() => root.unmount());
        place.remove();
    });

    it('says the listening time cannot be estimated when no song has a known length', () => {
        draw(React.createElement(ListeningStatsView, { records: [record('a', 0, 2)], playback: playback() }));
        expect(place.textContent).toContain('None of the songs listened to has a known length');
        expect(place.textContent).toContain('—');
        expect(place.textContent).not.toContain('About 0 minutes');
        expect(place.textContent).not.toContain('Estimated from');
    });

    it('still estimates from the songs with a known length when there are some', () => {
        draw(React.createElement(ListeningStatsView, { records: [record('a', 200 * 1000, 1), record('b', 0, 1)], playback: playback() }));
        expect(place.textContent).toContain('About 3 minutes');
        expect(place.textContent).toContain('Estimated from 1 song with a known length');
        expect(place.textContent).not.toContain('None of the songs listened to has a known length');
    });
});

describe('a listening song row', () => {
    let root: Root;
    let place: HTMLElement;
    const draw = (element: React.ReactElement) => {
        act(() => root.render(element));
    };

    beforeEach(async () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        await i18n.changeLanguage('en');
        storage.clear();
        place = document.body.appendChild(document.createElement('div'));
        root = createRoot(place);
    });

    afterEach(() => {
        act(() => root.unmount());
        place.remove();
    });

    it('plays on Space as well as on Enter, and on no other key', () => {
        const onPlay = vi.fn();
        draw(React.createElement(ListeningSongRow, { song: song('a', 200 * 1000), detail: '', onPlay }));
        const row = place.querySelector('[role="button"]') as HTMLElement;
        const key = (keyName: string) => act(() => {
            row.dispatchEvent(new KeyboardEvent('keydown', { key: keyName, bubbles: true }));
        });
        key(' ');
        expect(onPlay).toHaveBeenCalledTimes(1);
        key('Enter');
        expect(onPlay).toHaveBeenCalledTimes(2);
        key('a');
        expect(onPlay).toHaveBeenCalledTimes(2);
    });
});

describe('the playback history page', () => {
    let root: Root;
    let place: HTMLElement;
    const draw = (element: React.ReactElement) => {
        act(() => root.render(element));
    };
    const buttons = () => Array.from(place.querySelectorAll('button'));
    const buttonNamed = (label: string) => buttons().find(button => button.textContent?.trim() === label);
    const press = (button: Element) => act(() => {
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    beforeEach(async () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        await i18n.changeLanguage('en');
        storage.clear();
        place = document.body.appendChild(document.createElement('div'));
        root = createRoot(place);
    });

    afterEach(() => {
        act(() => root.unmount());
        place.remove();
    });

    it('plays a history row on Space as well as on Enter, and on no other key', () => {
        const play = playback();
        draw(React.createElement(PlaybackHistoryPage, { playback: play, isDaylight: false, onClose: () => {} }));
        const row = place.querySelector('[role="button"]') as HTMLElement;
        const key = (keyName: string) => act(() => {
            row.dispatchEvent(new KeyboardEvent('keydown', { key: keyName, bubbles: true }));
        });
        key(' ');
        expect(play.playNow).toHaveBeenCalledTimes(1);
        key('Enter');
        expect(play.playNow).toHaveBeenCalledTimes(2);
        key('a');
        expect(play.playNow).toHaveBeenCalledTimes(2);
    });

    it('shows the clear button on the stats and recommendations tabs too', () => {
        draw(React.createElement(PlaybackHistoryPage, { playback: playback(), isDaylight: false, onClose: () => {} }));
        // The history is the same one on every tab, and clearing it takes the stats and the
        // recommendations with it: the button is on all three.
        expect(buttonNamed('Clear')).toBeDefined();
        press(buttonNamed('Listening stats')!);
        expect(buttonNamed('Clear')).toBeDefined();
        press(buttonNamed('For you')!);
        expect(buttonNamed('Clear')).toBeDefined();
    });
});
