// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Stores read localStorage at import time; see foliumUiRegistries.test.ts.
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

// The spacer lives in SearchWorkspace itself; the results list, the suprematist
// composition and the tabs are out of scope here.
vi.mock('@/components/app/search/SearchResultsList', () => ({
    default: () => React.createElement('div', { 'data-testid': 'search-results-stub' }),
}));
vi.mock('@/components/app/search/SearchComposition', () => ({
    default: () => null,
}));
vi.mock('@/components/app/search/SearchTabs', () => ({
    default: () => null,
    useSearchSourceLabel: () => () => 'netease',
}));
vi.mock('@/components/app/search/searchSources', () => ({
    useSearchSources: () => ({ sources: ['netease'], activeProviderId: 'netease', linkPasteSources: [] }),
}));

import i18n from '@/i18n/config';
import type { SongResult, Theme, UnifiedSong } from '@/types';
import SearchWorkspace from '@/components/app/search/SearchWorkspace';
import { playerBottomBarLiveOffset } from '@/stores/motionSignals';
import { usePlaybackStore } from '@/stores/usePlaybackStore';
import { useSearchNavigationStore } from '@/stores/useSearchNavigationStore';
import { PLAYER_BOTTOM_BAR_BASE_OFFSET_PX, PLAYER_BOTTOM_BAR_SUBTITLE_CLEARANCE_PX } from '@/utils/playerBottomBarLayout';

// test/unit/search/searchWorkspaceSpacer.test.ts
// The search page's bottom clearance spacer, drawn in jsdom with the real stores: it exists
// only while a song is playing, and its height follows the live bottom-bar offset plus the
// subtitle clearance (default 32 + 80 = 112px), so the "load more" button at the bottom of
// the results is never covered by the floating player bar.

void i18n;
void storage;

const song = {
    id: 1,
    name: 'Test Song',
    artists: [],
    album: { id: 1, name: 'Test Album' },
    durationMs: 180000,
} as unknown as SongResult;

const track = {
    id: 'netease:1',
    name: 'Test Song',
    artists: [],
    album: { id: 1, name: 'Test Album' },
    durationMs: 180000,
} as unknown as UnifiedSong;

const theme = { primaryColor: '#ffffff', accentColor: '#ff0000' } as Theme;

describe('the search page bottom clearance spacer', () => {
    let root: Root;
    let place: HTMLElement;
    const draw = () => {
        act(() => {
            root.render(React.createElement(SearchWorkspace, {
                theme,
                isDaylight: false,
                onClose: vi.fn(),
                onSubmitSearch: vi.fn(),
                onLoadMore: vi.fn(),
                onPlayTrack: vi.fn(),
                onAddTrackToQueue: vi.fn(),
                onOpenArtist: vi.fn(),
                onOpenAlbum: vi.fn(),
                onOpenCollection: vi.fn(),
                hasLocalSongs: false,
            }));
        });
    };
    const seedSearchOpen = () => {
        act(() => {
            useSearchNavigationStore.setState({
                isSearchOpen: true,
                searchKind: 'song',
                searchSourceTab: 'netease',
                searchResults: [track],
                submittedQuery: 'test',
                resultTotal: 1,
                isSearching: false,
                isLoadingMore: false,
                searchError: null,
                hasMore: true,
                scrollTop: 0,
            });
        });
    };
    const spacer = () => place.querySelector('[data-testid="search-bottom-clearance"]') as HTMLElement | null;

    beforeEach(() => {
        place = document.createElement('div');
        document.body.appendChild(place);
        root = createRoot(place);
        seedSearchOpen();
    });

    afterEach(() => {
        act(() => root.unmount());
        place.remove();
        act(() => {
            usePlaybackStore.setState({ currentSong: null });
            useSearchNavigationStore.setState({ isSearchOpen: false, searchResults: null });
            playerBottomBarLiveOffset.set(PLAYER_BOTTOM_BAR_BASE_OFFSET_PX);
        });
    });

    it('exists while a song is playing, 112px at the default offset (32 + 80)', () => {
        act(() => {
            usePlaybackStore.setState({ currentSong: song });
        });
        draw();
        const el = spacer();
        expect(el).not.toBeNull();
        expect(el!.style.height).toBe(`${PLAYER_BOTTOM_BAR_BASE_OFFSET_PX + PLAYER_BOTTOM_BAR_SUBTITLE_CLEARANCE_PX}px`);
        expect(el!.style.height).toBe('112px');
        // 矮视口下 search.css 用 max-height 把它封顶到 72px：class 是 CSS 规则的挂钩。
        expect(el!.classList.contains('search-bottom-clearance')).toBe(true);
    });

    it('does not exist when nothing is playing', () => {
        act(() => {
            usePlaybackStore.setState({ currentSong: null });
        });
        draw();
        expect(spacer()).toBeNull();
    });

    it('follows the live bottom-bar offset: offset 48 gives 128px', () => {
        act(() => {
            usePlaybackStore.setState({ currentSong: song });
            playerBottomBarLiveOffset.set(48);
        });
        draw();
        const el = spacer();
        expect(el).not.toBeNull();
        expect(el!.style.height).toBe(`${48 + PLAYER_BOTTOM_BAR_SUBTITLE_CLEARANCE_PX}px`);
        expect(el!.style.height).toBe('128px');
    });
});
