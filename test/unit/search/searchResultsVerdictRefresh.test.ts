// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ReactI18Next from 'react-i18next';
import SearchResultsList from '@/components/app/search/SearchResultsList';
import { clearConfirmedPlaybackStatuses, noteConfirmedPlaybackStatus } from '@/services/onlineMusic/confirmedPlaybackStatus';
import type { UnifiedSong } from '@/types';

// test/unit/search/searchResultsVerdictRefresh.test.ts
// The observable half of the verdict subscription: a mounted search row shows its
// playback-status tag once a verdict lands for its song, without a fresh search.
// react-window only renders rows once it measures the list, and jsdom measures
// nothing, so the measurement is stubbed to a fixed viewport.
vi.mock('react-i18next', async importOriginal => ({
    ...await importOriginal<typeof ReactI18Next>(),
    useTranslation: () => ({ t: (key: string) => key }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class ResizeObserverStub {
    private readonly callback: ResizeObserverCallback;
    constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
    }
    observe = (target: Element) => {
        const entry = {
            target,
            contentRect: { width: 400, height: 600, top: 0, left: 0, bottom: 600, right: 400, x: 0, y: 0, toJSON: () => ({}) },
        };
        setTimeout(() => this.callback([entry as unknown as ResizeObserverEntry], this as unknown as ResizeObserver), 0);
    };
    unobserve = () => {};
    disconnect = () => {};
}

const song: UnifiedSong = {
    id: 'netease-449818741',
    name: 'Test Song',
    artists: [{ id: 'a1', name: 'Artist' }],
    album: { id: 'al1', name: 'Album' },
    durationMs: 200_000,
    sourceRef: { kind: 'online', providerId: 'netease', mediaId: '449818741' },
};

let root: Root | null = null;
let container: HTMLDivElement | null = null;

const flush = async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
};

const mount = () => {
    container = document.createElement('div');
    container.style.height = '600px';
    container.style.width = '400px';
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root!.render(React.createElement(SearchResultsList, {
        tracks: [song],
        revealKey: 'netease-test',
        scrollTop: 0,
        onScrollTopChange: () => {},
        onPlayTrack: () => {},
        onAddTrackToQueue: () => {},
        onOpenArtist: () => {},
        onOpenAlbum: () => {},
        onOpenCollection: () => {},
    })));
};

beforeEach(() => {
    clearConfirmedPlaybackStatuses();
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
});

afterEach(() => {
    act(() => root?.unmount());
    root = null;
    container?.remove();
    container = null;
    vi.unstubAllGlobals();
});

describe('search row verdict refresh', () => {
    it('shows the premium tag once a verdict lands, without a fresh search', async () => {
        mount();
        await flush();
        await flush();
        expect(container!.textContent).toContain('Test Song');
        expect(container!.textContent).not.toContain('status.playbackPremiumRequired');
        await act(async () => {
            noteConfirmedPlaybackStatus(song, 'premium-required');
            await new Promise(resolve => setTimeout(resolve, 0));
        });
        await flush();
        expect(container!.textContent).toContain('status.playbackPremiumRequired');
    });
});
