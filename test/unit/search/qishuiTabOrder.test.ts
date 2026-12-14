// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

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

// The search page is real; only its neighbours are stubbed. The Soda search
// answers one canned song; the share resolver is a mock the tests steer;
// the recommended playlists load empty. extractShareTarget stays real: the
// unified box's link-or-song detection is exactly what is under test.
const searchProviderSongsWithFallback = vi.hoisted(() => vi.fn(async () => ({
    page: { items: [{ id: 's1', name: 'Song 1' }] },
    providerId: 'qishui',
})));
const resolveTrackShare = vi.hoisted(() => vi.fn(async (): Promise<TrackShareResolution> => ({ kind: 'unsupported', reason: 'no-link-or-id' })));
const trackPlayPayloadToSongResult = vi.hoisted(() => vi.fn((): UnifiedSong | null => null));
vi.mock('@/services/onlineMusic/omni', () => ({
    omni: {
        searchProviderSongsWithFallback,
        getProviderRecommendedCollections: vi.fn(async () => []),
        getProviderLabel: (id: string) => id,
        supportsSearchLinkPaste: () => false,
        isLinkPasteProvider: (id: string) => id === 'qishui',
        getProviderSearchKinds: () => ['song'],
    },
}));
vi.mock('@/services/trackPlayService', async importOriginal => {
    const actual = (await importOriginal()) as unknown as typeof trackPlayServiceModule;
    return {
        ...actual,
        resolveTrackShare,
        trackPlayPayloadToSongResult,
    };
});
vi.mock('@/components/app/search/SearchResultsList', () => ({
    default: () => React.createElement('div', { 'data-testid': 'search-results-stub' }),
}));
vi.mock('@/components/app/search/SearchComposition', () => ({
    default: () => null,
}));
vi.mock('@/components/app/search/SearchTabs', () => ({
    default: () => React.createElement('div', { 'data-testid': 'search-tabs-stub' }),
    useSearchSourceLabel: () => (id: string) => id,
}));
vi.mock('@/components/app/search/searchSources', () => ({
    useSearchSources: () => ({ sources: ['netease', 'qishui', 'kkbox'], activeProviderId: 'netease', linkPasteSources: ['qishui'] }),
}));

import i18n from '@/i18n/config';
import type { Theme, UnifiedSong } from '@/types';
import type { TrackPlayPayload } from '@/types/trackPlay';
import type { TrackShareResolution } from '@/services/trackPlayService';
import type * as trackPlayServiceModule from '@/services/trackPlayService';
import SearchWorkspace from '@/components/app/search/SearchWorkspace';
import { usePlaybackStore } from '@/stores/usePlaybackStore';
import { useSearchNavigationStore } from '@/stores/useSearchNavigationStore';

// test/unit/search/qishuiTabOrder.test.ts
// The Soda tab order: one input box at the top of the search page, above the
// source tabs, takes both a song/artist keyword and a Qishui share link (or
// bare track id); the results (or the recommended playlists when nothing was
// searched yet) sit below the tabs; there is no second paste box anywhere.

void i18n;
void storage;

const song = {
    id: 'qishui:6817324313184569345',
    name: 'Song 1',
    artists: [],
    album: { id: 'qishui:a1', name: 'Album 1' },
    durationMs: 180000,
} as unknown as UnifiedSong;

const theme = { primaryColor: '#ffffff', accentColor: '#ff0000' } as Theme;

describe('the Soda tab order', () => {
    let root: Root;
    let place: HTMLElement;
    let onPlayTrack: Mock<(track: UnifiedSong) => void>;
    const draw = () => {
        act(() => {
            root.render(React.createElement(SearchWorkspace, {
                theme,
                isDaylight: false,
                onClose: vi.fn(),
                onSubmitSearch: vi.fn(),
                onLoadMore: vi.fn(),
                onPlayTrack,
                onAddTrackToQueue: vi.fn(),
                onOpenArtist: vi.fn(),
                onOpenAlbum: vi.fn(),
                onOpenCollection: vi.fn(),
                hasLocalSongs: false,
            }));
        });
    };
    const seedQishuiTab = () => {
        act(() => {
            useSearchNavigationStore.setState({
                isSearchOpen: true,
                searchKind: 'song',
                searchSourceTab: 'qishui',
                searchResults: null,
                submittedQuery: '',
                resultTotal: null,
                isSearching: false,
                isLoadingMore: false,
                searchError: null,
                hasMore: false,
                scrollTop: 0,
            });
        });
    };
    const unifiedInput = () => place.querySelector(`input[placeholder="${i18n.t('qishui.searchUnifiedPlaceholder')}"]`) as HTMLInputElement | null;
    const oldSearchInput = () => place.querySelector(`input[placeholder="${i18n.t('qishui.searchPlaceholder')}"]`) as HTMLInputElement | null;
    const pasteInput = () => place.querySelector(`input[placeholder="${i18n.t('qishui.pastePlaceholder')}"]`) as HTMLInputElement | null;
    const tabs = () => place.querySelector('[data-testid="search-tabs-stub"]');
    const recommendedHeading = () => Array.from(place.querySelectorAll('h2')).find(heading => heading.textContent === i18n.t('qishui.recommendedPlaylists')) ?? null;
    const submitButton = () => unifiedInput()?.closest('form')?.querySelector('button') as HTMLButtonElement | null;
    const follows = (first: Node, second: Node) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
    const typeInto = async (input: HTMLInputElement, text: string) => {
        await act(async () => {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
            setter.call(input, text);
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
    };
    const submitInput = async (input: HTMLInputElement) => {
        await act(async () => {
            input.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        });
        await act(async () => {});
    };

    beforeEach(() => {
        place = document.createElement('div');
        document.body.appendChild(place);
        root = createRoot(place);
        onPlayTrack = vi.fn();
        searchProviderSongsWithFallback.mockClear();
        resolveTrackShare.mockClear();
        trackPlayPayloadToSongResult.mockClear();
        searchProviderSongsWithFallback.mockImplementation(async () => ({
            page: { items: [{ id: 's1', name: 'Song 1' }] },
            providerId: 'qishui',
        }));
        resolveTrackShare.mockImplementation(async () => ({ kind: 'unsupported', reason: 'no-link-or-id' }));
        trackPlayPayloadToSongResult.mockImplementation(() => null);
        seedQishuiTab();
    });

    afterEach(() => {
        act(() => root.unmount());
        place.remove();
        act(() => {
            usePlaybackStore.setState({ currentSong: null });
            useSearchNavigationStore.setState({ isSearchOpen: false, searchResults: null, searchSourceTab: 'netease' });
        });
    });

    it('puts one unified input above the tabs, the recommended playlists below them, and no paste box anywhere', () => {
        draw();
        const input = unifiedInput();
        expect(input).not.toBeNull();
        expect(oldSearchInput()).toBeNull();
        expect(pasteInput()).toBeNull();
        expect(tabs()).not.toBeNull();
        expect(follows(input!, tabs()!)).toBe(true);
        const heading = recommendedHeading();
        expect(heading).not.toBeNull();
        expect(follows(tabs()!, heading!)).toBe(true);
        // Empty input: the button is disabled, nothing to submit.
        expect(submitButton()!.disabled).toBe(true);
    });

    it('labels the button by what was typed: search for a song, resolve-and-play for a link', async () => {
        draw();
        const input = unifiedInput()!;
        await typeInto(input, '起风了');
        expect(submitButton()!.textContent).toBe(i18n.t('qishui.searchButton'));
        expect(submitButton()!.disabled).toBe(false);
        await typeInto(input, 'https://music.douyin.com/qishui/share/track?track_id=6817324313184569345');
        expect(submitButton()!.textContent).toBe(i18n.t('qishui.pastePlay'));
        await typeInto(input, '6817324313184569345');
        expect(submitButton()!.textContent).toBe(i18n.t('qishui.pastePlay'));
    });

    it('searches a song name and shows the results below the tabs, without touching the share resolver', async () => {
        draw();
        const input = unifiedInput()!;
        await typeInto(input, '起风了');
        await submitInput(input);
        expect(searchProviderSongsWithFallback).toHaveBeenCalledWith('qishui', '起风了', { limit: 20, offset: 0 }, undefined, { fallbackAfterMs: 3_000 });
        expect(resolveTrackShare).not.toHaveBeenCalled();
        const stub = place.querySelector('[data-testid="search-results-stub"]');
        expect(stub).not.toBeNull();
        expect(follows(input!, stub!)).toBe(true);
        expect(follows(tabs()!, stub!)).toBe(true);
    });

    it('resolves a pasted share link and plays it, without searching', async () => {
        resolveTrackShare.mockImplementation(async () => ({ kind: 'track', payload: { trackId: '6817324313184569345' } as unknown as TrackPlayPayload }));
        trackPlayPayloadToSongResult.mockImplementation(() => song);
        draw();
        const input = unifiedInput()!;
        await typeInto(input, 'https://music.douyin.com/qishui/share/track?track_id=6817324313184569345');
        await submitInput(input);
        expect(resolveTrackShare).toHaveBeenCalledWith('https://music.douyin.com/qishui/share/track?track_id=6817324313184569345');
        expect(onPlayTrack).toHaveBeenCalledWith(song);
        expect(searchProviderSongsWithFallback).not.toHaveBeenCalled();
    });

    it('treats a bare 15-digit track id as a share link, not a song name', async () => {
        resolveTrackShare.mockImplementation(async () => ({ kind: 'track', payload: { trackId: '6817324313184569345' } as unknown as TrackPlayPayload }));
        trackPlayPayloadToSongResult.mockImplementation(() => song);
        draw();
        const input = unifiedInput()!;
        await typeInto(input, '6817324313184569345');
        await submitInput(input);
        expect(resolveTrackShare).toHaveBeenCalledWith('6817324313184569345');
        expect(onPlayTrack).toHaveBeenCalledWith(song);
        expect(searchProviderSongsWithFallback).not.toHaveBeenCalled();
    });

    it('a link that fails to resolve shows the paste error and never falls back to a keyword search', async () => {
        resolveTrackShare.mockImplementation(async () => ({ kind: 'unsupported', reason: 'not-found' }));
        draw();
        const input = unifiedInput()!;
        await typeInto(input, 'https://music.douyin.com/qishui/share/track?track_id=6817324313184569345');
        await submitInput(input);
        expect(place.textContent).toContain(i18n.t('qishui.shareNotFound'));
        expect(searchProviderSongsWithFallback).not.toHaveBeenCalled();
    });

    it('a video share reports that it has no track, and never falls back to a keyword search', async () => {
        resolveTrackShare.mockImplementation(async () => ({ kind: 'video', videoId: 'v1' }));
        draw();
        const input = unifiedInput()!;
        await typeInto(input, 'https://music.douyin.com/qishui/share/video/123');
        await submitInput(input);
        expect(place.textContent).toContain(i18n.t('qishui.shareVideoNoTrack'));
        expect(searchProviderSongsWithFallback).not.toHaveBeenCalled();
        expect(onPlayTrack).not.toHaveBeenCalled();
    });

    it('a 14-digit number is a song name, not a track id', async () => {
        draw();
        const input = unifiedInput()!;
        await typeInto(input, '12345678901234');
        expect(submitButton()!.textContent).toBe(i18n.t('qishui.searchButton'));
        await submitInput(input);
        expect(searchProviderSongsWithFallback).toHaveBeenCalledWith('qishui', '12345678901234', { limit: 20, offset: 0 }, undefined, { fallbackAfterMs: 3_000 });
        expect(resolveTrackShare).not.toHaveBeenCalled();
    });

    it('a non-Qishui link still goes to the resolver and never falls back to a keyword search', async () => {
        resolveTrackShare.mockImplementation(async () => ({ kind: 'unsupported', reason: 'not-found' }));
        draw();
        const input = unifiedInput()!;
        await typeInto(input, 'https://example.com/some-video');
        expect(submitButton()!.textContent).toBe(i18n.t('qishui.pastePlay'));
        await submitInput(input);
        expect(resolveTrackShare).toHaveBeenCalledWith('https://example.com/some-video');
        expect(place.textContent).toContain(i18n.t('qishui.shareNotFound'));
        expect(searchProviderSongsWithFallback).not.toHaveBeenCalled();
    });

    it('a song name with a 15-digit run inside it is treated as a track id (detector boundary)', async () => {
        // extractShareTarget's bare-id pattern matches 15+ digits anywhere in
        // the input, so this is routed to the resolver, not to keyword search.
        // The failure then shows the paste error, as for any other bad link.
        resolveTrackShare.mockImplementation(async () => ({ kind: 'unsupported', reason: 'not-found' }));
        draw();
        const input = unifiedInput()!;
        await typeInto(input, '歌名123456789012345');
        await submitInput(input);
        expect(resolveTrackShare).toHaveBeenCalledWith('歌名123456789012345');
        expect(searchProviderSongsWithFallback).not.toHaveBeenCalled();
    });

    it('a share resolving in flight is dropped when the user leaves the Soda tab', async () => {
        let release: ((resolution: TrackShareResolution) => void) | null = null;
        resolveTrackShare.mockImplementation(() => new Promise<TrackShareResolution>(resolve => { release = resolve; }));
        trackPlayPayloadToSongResult.mockImplementation(() => song);
        draw();
        const input = unifiedInput()!;
        await typeInto(input, 'https://music.douyin.com/qishui/share/track?track_id=6817324313184569345');
        await submitInput(input);
        expect(resolveTrackShare).toHaveBeenCalled();
        // Leave the Soda tab while the resolve is still pending.
        act(() => {
            useSearchNavigationStore.setState({ searchSourceTab: 'netease' });
        });
        await act(async () => {
            release!({ kind: 'track', payload: { trackId: '6817324313184569345' } as unknown as TrackPlayPayload });
        });
        await act(async () => {});
        expect(onPlayTrack).not.toHaveBeenCalled();
        // Back on the Soda tab: the reset state stands, nothing stale was written.
        act(() => {
            useSearchNavigationStore.setState({ searchSourceTab: 'qishui' });
        });
        expect(unifiedInput()!.value).toBe('');
        expect(place.textContent).not.toContain(i18n.t('qishui.shareNotFound'));
        // And the box is usable again: a fresh keyword search goes through.
        await typeInto(unifiedInput()!, '起风了');
        await submitInput(unifiedInput()!);
        expect(searchProviderSongsWithFallback).toHaveBeenCalledWith('qishui', '起风了', { limit: 20, offset: 0 }, undefined, { fallbackAfterMs: 3_000 });
    });
});
