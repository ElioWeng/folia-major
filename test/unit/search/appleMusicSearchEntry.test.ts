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

// The lyrics panel under the player resolves the link through the public lookup
// and the lyric provider; the panel itself is covered by its own tests, so this
// entry test keeps it from making real network calls.
vi.mock('@/services/onlineMusic/appleMusic/appleMusicLyrics', () => ({
    resolveAppleMusicLyrics: vi.fn(async () => ({ status: 'no-info' })),
}));

import i18n from '@/i18n/config';
import type { Theme } from '@/types';
import SearchWorkspace from '@/components/app/search/SearchWorkspace';
import { useSearchNavigationStore } from '@/stores/useSearchNavigationStore';

// test/unit/search/appleMusicSearchEntry.test.ts
// The Apple Music search entry, drawn in jsdom with the real stores: selecting it turns the top
// search box into the link-paste box (same placeholder and "load player" button as the old panel),
// an invalid link errors in place, a valid link loads the official embed player with its preview
// labels and "open in Apple Music" button — and switching back to another platform restores the
// normal keyword search box.

void i18n;
void storage;

const theme = { primaryColor: '#ffffff', accentColor: '#ff0000' } as Theme;
const VALID_LINK = 'https://music.apple.com/us/album/shape-of-you/1193701079?i=1193701080';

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
    const buttonNamed = (label: string) => Array.from(place.querySelectorAll('button'))
        .find(button => button.textContent?.trim() === label) ?? null;
    const typeInto = (input: HTMLInputElement, value: string) => {
        act(() => {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
            setter.call(input, value);
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
    };
    const submitForm = (input: HTMLInputElement) => {
        act(() => {
            input.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        });
    };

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

    it('shows the paste box at the top with the link hint, and no keyword search box', () => {
        draw();
        const input = pasteInput();
        expect(input).not.toBeNull();
        expect(input!.placeholder).toBe(i18n.t('appleMusicEmbed.placeholder'));
        expect(buttonNamed(i18n.t('appleMusicEmbed.load'))).not.toBeNull();
        expect(place.textContent).toContain(i18n.t('appleMusicEmbed.searchHint'));
        expect(place.querySelector('input:not([inputmode="url"])')).toBeNull();
        expect(place.querySelector('iframe')).toBeNull();
    });

    it('shows the link hint only once: the empty state keeps just the icon', () => {
        draw();
        const hint = i18n.t('appleMusicEmbed.searchHint');
        expect(place.textContent!.split(hint).length - 1).toBe(1);
    });

    it('rejects a non-Apple Music link with a plain error and loads nothing', () => {
        draw();
        const input = pasteInput()!;
        typeInto(input, 'https://example.com/not-apple-music');
        submitForm(input);
        expect(place.textContent).toContain(i18n.t('appleMusicEmbed.errorNotAppleMusic'));
        expect(place.querySelector('iframe')).toBeNull();
    });

    it('loads the official embed player for a valid song link, with preview labels and the open button', () => {
        draw();
        const input = pasteInput()!;
        typeInto(input, VALID_LINK);
        submitForm(input);
        const iframe = place.querySelector('iframe') as HTMLIFrameElement | null;
        expect(iframe).not.toBeNull();
        expect(iframe!.getAttribute('src')).toBe('https://embed.music.apple.com/us/album/shape-of-you/1193701079?i=1193701080');
        expect(place.textContent).toContain(i18n.t('appleMusicEmbed.previewLabel'));
        expect(place.textContent).toContain(i18n.t('appleMusicEmbed.previewHint'));
        expect(buttonNamed(i18n.t('appleMusicEmbed.openInAppleMusic'))).not.toBeNull();
    });

    it('restores the keyword search box when switching back to another platform', () => {
        draw();
        expect(pasteInput()).not.toBeNull();
        act(() => {
            useSearchNavigationStore.setState({ searchSourceTab: 'netease' });
        });
        draw();
        expect(pasteInput()).toBeNull();
        const keyword = place.querySelector('input') as HTMLInputElement | null;
        expect(keyword).not.toBeNull();
        expect(keyword!.placeholder).toBe(i18n.t('search.placeholder'));
    });
});
