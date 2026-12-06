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

// The tab body itself is real; only its neighbours are stubbed: the results
// list (the search answers one canned song) and the share resolver (the paste
// form is never submitted here). The recommended playlists load empty.
vi.mock('@/services/onlineMusic/omni', () => ({
    omni: {
        searchProviderSongsWithFallback: vi.fn(async () => ({
            page: { items: [{ id: 's1', name: 'Song 1' }] },
            providerId: 'qishui',
        })),
        getProviderRecommendedCollections: vi.fn(async () => []),
        getProviderLabel: (id: string) => id,
    },
}));
vi.mock('@/services/trackPlayService', () => ({
    resolveTrackShare: vi.fn(),
    trackPlayPayloadToSongResult: vi.fn(),
}));
vi.mock('@/components/app/search/SearchResultsList', () => ({
    default: () => React.createElement('div', { 'data-testid': 'search-results-stub' }),
}));

import i18n from '@/i18n/config';
import { QishuiTabBody } from '@/components/app/qishui/QishuiLinkPaste';

// test/unit/search/qishuiTabOrder.test.ts
// The Soda tab order: the keyword search box first, then the song list
// directly underneath it (searched songs, or the recommended playlists when
// nothing was searched yet), and the paste-share box at the very bottom.

void i18n;
void storage;

describe('the Soda tab order', () => {
    let root: Root;
    let place: HTMLElement;
    const draw = async () => {
        await act(async () => {
            root.render(React.createElement(QishuiTabBody, {
                onPlayTrack: vi.fn(),
                onAddTrackToQueue: vi.fn(),
                onOpenArtist: vi.fn(),
                onOpenAlbum: vi.fn(),
                onOpenCollection: vi.fn(),
            }));
        });
    };
    const searchInput = () => place.querySelector(`input[placeholder="${i18n.t('qishui.searchPlaceholder')}"]`) as HTMLInputElement | null;
    const pasteInput = () => place.querySelector(`input[placeholder="${i18n.t('qishui.pastePlaceholder')}"]`) as HTMLInputElement | null;
    const recommendedHeading = () => Array.from(place.querySelectorAll('h2')).find(heading => heading.textContent === i18n.t('qishui.recommendedPlaylists')) ?? null;
    const follows = (first: Node, second: Node) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

    beforeEach(() => {
        place = document.createElement('div');
        document.body.appendChild(place);
        root = createRoot(place);
    });

    afterEach(() => {
        act(() => root.unmount());
        place.remove();
    });

    it('puts the search box first, the recommended playlists under it, and the paste box last', async () => {
        await draw();
        const search = searchInput();
        const heading = recommendedHeading();
        const paste = pasteInput();
        expect(search).not.toBeNull();
        expect(heading).not.toBeNull();
        expect(paste).not.toBeNull();
        expect(follows(search!, heading!)).toBe(true);
        expect(follows(heading!, paste!)).toBe(true);
        // Structurally: the search form is the first row, the paste box the last.
        const rows = place.firstElementChild!.children;
        expect(rows[0].contains(search!)).toBe(true);
        expect(rows[rows.length - 1].contains(paste!)).toBe(true);
    });

    it('puts the searched song list directly under the search box, above the paste box', async () => {
        await draw();
        const search = searchInput();
        expect(search).not.toBeNull();
        await act(async () => {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
            setter.call(search!, '起风了');
            search!.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await act(async () => {
            search!.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        });
        const stub = place.querySelector('[data-testid="search-results-stub"]');
        const paste = pasteInput();
        expect(stub).not.toBeNull();
        expect(paste).not.toBeNull();
        expect(follows(search!, stub!)).toBe(true);
        expect(follows(stub!, paste!)).toBe(true);
    });
});
