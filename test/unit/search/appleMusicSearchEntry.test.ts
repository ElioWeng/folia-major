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

// The entry itself is real (the paste form and the official embed player); only the neighbours
// are stubbed: the results list, the suprematist composition and the source tabs.
vi.mock('@/components/app/search/SearchResultsList', () => ({
    default: () => React.createElement('div', { 'data-testid': 'search-results-stub' }),
}));
vi.mock('@/components/app/search/SearchComposition', () => ({
    default: () => null,
}));
vi.mock('@/components/app/search/SearchTabs', () => ({
    default: () => null,
    useSearchSourceLabel: () => (source: string) => source,
}));
vi.mock('@/components/app/search/searchSources', () => ({
    useSearchSources: () => ({ sources: ['netease', 'appleMusic'], activeProviderId: 'netease', linkPasteSources: ['appleMusic'] }),
}));

import i18n from '@/i18n/config';
import type { Theme } from '@/types';
import SearchWorkspace from '@/components/app/search/SearchWorkspace';
import { useSearchNavigationStore } from '@/stores/useSearchNavigationStore';

// test/unit/search/appleMusicSearchEntry.test.ts
// The Apple Music search entry, drawn in jsdom with the real stores: selecting it shows no paste
// box, no link hint and no keyword search box — the top row is just the close button, and the
// body stays empty until a link is opened some other way. Switching back to another platform
// restores the normal keyword search box.

void i18n;
void storage;

const theme = { primaryColor: '#ffffff', accentColor: '#ff0000' } as Theme;

describe('the Apple Music search entry', () => {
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
    const seedSearchOpen = (sourceTab: string) => {
        act(() => {
            useSearchNavigationStore.setState({
                isSearchOpen: true,
                searchKind: 'song',
                searchSourceTab: sourceTab,
                searchResults: null,
                collectionResults: null,
                submittedQuery: '',
                searchQuery: '',
                resultTotal: null,
                isSearching: false,
                isLoadingMore: false,
                searchError: null,
                hasMore: false,
                scrollTop: 0,
            });
        });
    };
    const pasteInput = () => place.querySelector('input[inputmode="url"]') as HTMLInputElement | null;
    const keywordInput = () => place.querySelector('input:not([inputmode="url"])') as HTMLInputElement | null;

    beforeEach(() => {
        place = document.createElement('div');
        document.body.appendChild(place);
        root = createRoot(place);
        seedSearchOpen('appleMusic');
    });

    afterEach(() => {
        act(() => root.unmount());
        place.remove();
        act(() => {
            useSearchNavigationStore.setState({ isSearchOpen: false, searchResults: null });
        });
    });

    it('shows no paste box, no link hint and no keyword search box, only the close button', () => {
        draw();
        expect(pasteInput()).toBeNull();
        expect(keywordInput()).toBeNull();
        expect(place.textContent).not.toContain(i18n.t('appleMusicEmbed.searchHint'));
        expect(place.querySelector('iframe')).toBeNull();
        expect(place.querySelectorAll('button')).toHaveLength(1);
    });

    it('restores the keyword search box when switching back to another platform', () => {
        draw();
        expect(pasteInput()).toBeNull();
        expect(keywordInput()).toBeNull();
        act(() => {
            useSearchNavigationStore.setState({ searchSourceTab: 'netease' });
        });
        draw();
        expect(pasteInput()).toBeNull();
        const keyword = keywordInput();
        expect(keyword).not.toBeNull();
        expect(keyword!.placeholder).toBe(i18n.t('search.placeholder'));
    });
});
