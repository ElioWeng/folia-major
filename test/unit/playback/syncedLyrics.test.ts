// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SongResult } from '@/types';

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

const resolveMock = vi.hoisted(() => vi.fn());

// The panel itself is real (banner, fallback lines); only the /api/track
// fallback behind it is stubbed, so no test here touches the network.
vi.mock('@/services/trackPlayService', () => ({
    QISHUI_AUTH_EXPIRED_CODE: 'qishui_auth_expired',
    QISHUI_AUTH_REQUIRED_CODE: 'qishui_auth_required',
    resolveTrackPlayDetailed: resolveMock,
}));

vi.mock('@/services/onlineMusic/omni', () => ({ omni: { isPreviewAudioSource: () => false } }));

import i18n from '@/i18n/config';
import SyncedLyrics from '@/components/app/playback/SyncedLyrics';
import { usePlaybackStore } from '@/stores/usePlaybackStore';
import { useQishuiCookieStore } from '@/stores/useQishuiCookieStore';

void i18n;
void storage;

// test/unit/playback/syncedLyrics.test.ts
// The Qishui auth banner in SyncedLyrics: it belongs to the song that produced
// the auth failure, and it follows a re-bind. Switching to another song clears
// it even when the new song never triggers a fallback attempt (a local song
// has no song key); re-binding retries the same song, so the banner follows
// the new result — gone when the retry brings lyrics, replaced when the
// credential is still expired.

const qishuiSong: SongResult = {
    id: '6817324313184569345',
    name: '起风了',
    durationMs: 240000,
    artists: [{ id: '1', name: '买辣椒也用券' }],
    album: { id: '1', name: '起风了', coverUrl: '' },
    sourceRef: { kind: 'online', providerId: 'qishui', mediaId: '6817324313184569345' },
};

const localSong: SongResult = {
    id: 'local-1',
    name: '本地歌',
    durationMs: 180000,
    artists: [{ id: '1', name: '本地歌手' }],
    album: { id: '1', name: '本地专辑', coverUrl: '' },
    sourceRef: { kind: 'local', mediaId: 'local-1' },
};

const expiredFailure = { payload: null, failure: { status: 401, code: 'qishui_auth_expired' } };
const requiredFailure = { payload: null, failure: { status: 401, code: 'qishui_auth_required' } };
const lyricPayload = {
    payload: {
        lyrics: [{ words: [], startTime: 0, endTime: 5, fullText: '这首歌的词' }],
        isPureMusic: false,
    },
};

describe('SyncedLyrics Qishui auth banner', () => {
    let root: Root;
    let place: HTMLElement;

    const draw = () => {
        act(() => {
            root.render(React.createElement(SyncedLyrics, {}));
        });
    };
    const flush = async () => {
        for (let round = 0; round < 5; round += 1) {
            await act(async () => {
                await Promise.resolve();
            });
        }
    };
    const playQishuiSong = (lyricsLoadFailed: boolean) => {
        act(() => {
            usePlaybackStore.setState({
                currentSong: qishuiSong,
                lyrics: null,
                isLyricsLoading: false,
                lyricsLoadFailed,
                audioSrc: null,
                transitionDisplay: null,
            });
        });
    };

    beforeEach(() => {
        Object.defineProperty(window.HTMLElement.prototype, 'scrollIntoView', {
            configurable: true,
            value: vi.fn(),
        });
        place = document.createElement('div');
        document.body.appendChild(place);
        root = createRoot(place);
        resolveMock.mockReset();
        storage.clear();
        act(() => {
            useQishuiCookieStore.setState({ bound: false, boundMask: null });
        });
    });

    afterEach(() => {
        act(() => root.unmount());
        place.remove();
        act(() => {
            usePlaybackStore.setState({
                currentSong: null,
                lyrics: null,
                isLyricsLoading: false,
                lyricsLoadFailed: false,
                audioSrc: null,
                transitionDisplay: null,
            });
            useQishuiCookieStore.setState({ bound: false, boundMask: null });
        });
        vi.restoreAllMocks();
    });

    it('clears the banner when switching to an unrelated song that never attempts the fallback', async () => {
        resolveMock.mockResolvedValueOnce(expiredFailure);
        playQishuiSong(true);
        draw();
        await flush();
        expect(resolveMock).toHaveBeenCalledTimes(1);
        expect(place.textContent).toContain(i18n.t('qishui.cookieAuthExpired'));
        // A local song has no song key, so the fallback effect early-returns
        // without a new attempt — the banner must still go away.
        act(() => {
            usePlaybackStore.setState({
                currentSong: localSong,
                lyrics: null,
                isLyricsLoading: false,
                lyricsLoadFailed: false,
            });
        });
        await flush();
        expect(resolveMock).toHaveBeenCalledTimes(1);
        expect(place.textContent).not.toContain(i18n.t('qishui.cookieAuthExpired'));
        expect(place.textContent).not.toContain(i18n.t('qishui.cookieAuthRequired'));
    });

    it('retries the same song after re-binding and clears the banner when lyrics arrive', async () => {
        resolveMock.mockResolvedValueOnce(requiredFailure);
        playQishuiSong(true);
        draw();
        await flush();
        expect(resolveMock).toHaveBeenCalledTimes(1);
        expect(place.textContent).toContain(i18n.t('qishui.cookieAuthRequired'));
        resolveMock.mockResolvedValueOnce(lyricPayload);
        act(() => {
            expect(useQishuiCookieStore.getState().saveQishuiCookie('sessionid=abcdef1234')).toBe(true);
        });
        await flush();
        expect(resolveMock).toHaveBeenCalledTimes(2);
        expect(place.textContent).not.toContain(i18n.t('qishui.cookieAuthRequired'));
        expect(place.textContent).not.toContain(i18n.t('qishui.cookieAuthExpired'));
        expect(place.textContent).toContain('这首歌的词');
    });

    it('shows the new result after re-binding when the credential is still expired', async () => {
        resolveMock.mockResolvedValueOnce(requiredFailure);
        playQishuiSong(true);
        draw();
        await flush();
        expect(place.textContent).toContain(i18n.t('qishui.cookieAuthRequired'));
        resolveMock.mockResolvedValueOnce(expiredFailure);
        act(() => {
            expect(useQishuiCookieStore.getState().saveQishuiCookie('sessionid=abcdef1234')).toBe(true);
        });
        await flush();
        expect(resolveMock).toHaveBeenCalledTimes(2);
        expect(place.textContent).not.toContain(i18n.t('qishui.cookieAuthRequired'));
        expect(place.textContent).toContain(i18n.t('qishui.cookieAuthExpired'));
    });
});
