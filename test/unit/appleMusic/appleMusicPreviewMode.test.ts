// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlayerState, type LyricData, type UnifiedSong } from '@/types';
import type { AppleMusicLyricsResolution } from '@/services/onlineMusic/appleMusic/appleMusicLyrics';
import type { AppleMusicResolvedTrack } from '@/services/onlineMusic/appleMusic/appleMusicResolve';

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

// The panel itself is real (words, audio, buttons); only the resolution behind
// it is stubbed, so no test here touches the network. The timed-words rule is
// re-stated here as it is written, so the panel's state reads stay honest
// while the resolver is stubbed.
vi.mock('@/services/onlineMusic/appleMusic/appleMusicLyrics', () => ({
    resolveAppleMusicLyrics: resolveMock,
    hasLyricTiming: (lyrics: { lines: Array<{ startTime: number; endTime: number }> }) =>
        lyrics.lines.some((line) => line.startTime > 0 || line.endTime > line.startTime),
}));

// The embed lyrics panel in the parent test reads the player through omni; the
// trial panel itself never asks omni, but the module is imported with it.
vi.mock('@/services/onlineMusic/omni', () => ({ omni: { getAudioSource: vi.fn(), getProviderLabel: () => 'NetEase Cloud Music', isPreviewAudioSource: () => false } }));
vi.mock('@/services/prefetchService', () => ({ updatePrefetchedAudioUrl: vi.fn() }));

import i18n from '@/i18n/config';
import AppleMusicPreviewMode from '@/components/app/appleMusic/AppleMusicPreviewMode';
import AppleMusicEmbedPlayer from '@/components/app/appleMusic/AppleMusicEmbedPlayer';
import { useAppleMusicEmbed } from '@/components/app/appleMusic/useAppleMusicEmbed';
import { parseAppleMusicLink } from '@/services/onlineMusic/appleMusic/appleMusicEmbed';
import { useAppleMusicEmbedStore } from '@/components/app/appleMusic/appleMusicEmbedStore';
import { usePlaybackStore } from '@/stores/usePlaybackStore';

// test/unit/appleMusic/appleMusicPreviewMode.test.ts
// The trial-clip mode, rendered for real: the clip plays through the page's
// own <audio>, the words follow that element's real position, a line tap
// calibrates first and seeks after, and every missing piece says so. The
// parent switch unmounts the embed going in and the clip coming back, so the
// two can never sound together; albums get no trial-mode button at all.

void i18n;
void storage;

const SONG_LINK = 'https://music.apple.com/us/album/shape-of-you/1193701079?i=1193701392';
const ALBUM_LINK = 'https://music.apple.com/us/album/shape-of-you/1193701079';
const PREVIEW_URL = 'https://example.com/preview.m4a';

const targetOf = (link: string) => {
    const parsed = parseAppleMusicLink(link);
    if (!parsed.ok) throw new Error(`test link did not parse: ${link}`);
    return parsed.target;
};

const timedLyrics = (): LyricData => ({
    lines: [
        { words: [], startTime: 0, endTime: 2, fullText: 'line one' },
        { words: [], startTime: 2, endTime: 9.48, fullText: 'line two' },
        { words: [], startTime: 9.48, endTime: 12, fullText: 'line three' },
    ],
});

const untimedLyrics = (): LyricData => ({
    lines: [
        { words: [], startTime: 0, endTime: 0, fullText: 'line one' },
        { words: [], startTime: 0, endTime: 0, fullText: 'line two' },
    ],
});

const track = {
    trackId: '1193701392',
    name: 'Shape of You',
    artist: 'Ed Sheeran',
    albumName: '÷ (Divide)',
    coverUrl: 'https://example.com/cover.jpg',
    durationMs: 233713,
};

const matchedSong: UnifiedSong = {
    id: '451703096',
    name: 'Shape of You',
    durationMs: 233713,
    artists: [{ id: '1', name: 'Ed Sheeran' }],
    album: { id: '1', name: '÷ (Divide)', coverUrl: '' },
    sourceRef: { kind: 'online', providerId: 'netease', mediaId: '451703096' },
};

const readyResolution: AppleMusicLyricsResolution = {
    status: 'ready',
    track,
    matchedSongName: 'Shape of You',
    matchedArtistName: 'Ed Sheeran',
    matchedSong,
    lyrics: timedLyrics(),
    lyricsProvider: 'netease',
};

const resolvedWithPreview: AppleMusicResolvedTrack = {
    id: '1193701392',
    storefront: 'us',
    title: 'Shape of You',
    artist: 'Ed Sheeran',
    album: '÷ (Divide)',
    cover: 'https://example.com/cover.jpg',
    durationMs: 233713,
    embedUrl: 'https://embed.music.apple.com/us/album/shape-of-you/1193701079?i=1193701392',
    previewUrl: PREVIEW_URL,
};

describe('the trial-clip mode', () => {
    let root: Root;
    let place: HTMLElement;
    const openMock = vi.fn(async () => {});
    const drawPreview = (props: { target?: ReturnType<typeof targetOf>; previewAvailability?: 'loading' | 'ready' | 'absent' | 'unknown'; previewUrl?: string } = {}) => {
        act(() => {
            root.render(React.createElement(AppleMusicPreviewMode, {
                target: props.target ?? targetOf(SONG_LINK),
                previewAvailability: props.previewAvailability ?? 'ready',
                previewUrl: 'previewUrl' in props ? props.previewUrl : PREVIEW_URL,
                onOpenInAppleMusic: openMock,
            }));
        });
    };
    // The auto-scroll effect calls scrollIntoView on the active line; jsdom has none.
    const stubScrollIntoView = () => {
        Object.defineProperty(window.HTMLElement.prototype, 'scrollIntoView', {
            configurable: true,
            value: vi.fn(),
        });
    };
    const flush = async () => {
        for (let round = 0; round < 5; round += 1) {
            await act(async () => {
                await Promise.resolve();
            });
        }
    };
    const buttonNamed = (label: string) => Array.from(place.querySelectorAll('button'))
        .find(button => button.textContent?.includes(label)) ?? null;
    const lineButton = (text: string) => Array.from(place.querySelectorAll('button'))
        .find(button => button.textContent?.includes(text)) ?? null;
    const click = (button: HTMLElement) => {
        act(() => {
            button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        });
    };
    const audio = () => place.querySelector('audio');
    const setClipTime = (seconds: number) => {
        const element = audio();
        if (!element) throw new Error('no audio element');
        act(() => {
            element.currentTime = seconds;
            element.dispatchEvent(new Event('timeupdate'));
        });
    };

    beforeEach(() => {
        stubScrollIntoView();
        place = document.createElement('div');
        document.body.appendChild(place);
        root = createRoot(place);
        resolveMock.mockReset();
        resolveMock.mockResolvedValue(readyResolution);
        openMock.mockClear();
        useAppleMusicEmbedStore.getState().clear();
    });

    afterEach(() => {
        act(() => root.unmount());
        place.remove();
        act(() => {
            usePlaybackStore.setState({ currentSong: null, playerState: PlayerState.IDLE, audioSrc: null });
            useAppleMusicEmbedStore.getState().clear();
        });
        vi.restoreAllMocks();
    });

    it('shows the clip with its own controls, the words, and the store attribution', async () => {
        drawPreview();
        await flush();

        const element = audio();
        expect(element).not.toBeNull();
        expect(element?.getAttribute('src')).toBe(PREVIEW_URL);
        expect(element?.hasAttribute('controls')).toBe(true);
        expect(element?.getAttribute('controlsList')).toBe('nodownload');
        expect(element?.getAttribute('preload')).toBe('metadata');
        expect(place.textContent).toContain('line one');
        expect(place.textContent).toContain('line three');
        expect(place.textContent).toContain(i18n.t('appleMusicPreview.attribution') as string);
        expect(buttonNamed(i18n.t('appleMusicEmbed.openInAppleMusic') as string)).not.toBeNull();
        expect(place.textContent).toContain(i18n.t('appleMusicPreview.calibrateHint') as string);
    });

    it('follows the clip position from timeupdate: a tap calibrates, then the highlight moves', async () => {
        drawPreview();
        await flush();

        // Before calibration no line is highlighted: the words do not guess.
        setClipTime(3.2);
        expect(lineButton('line three')?.className).not.toContain('font-bold');

        // The clip is at 3.2s and the line being sung starts at 9.48s.
        click(lineButton('line three')!);
        expect(place.textContent).toContain(i18n.t('appleMusicPreview.calibratedHint') as string);

        setClipTime(4);
        expect(lineButton('line three')?.className).toContain('font-bold');
        expect(lineButton('line one')?.className).not.toContain('font-bold');

        setClipTime(0.5);
        expect(lineButton('line two')?.className).toContain('font-bold');
        expect(lineButton('line three')?.className).not.toContain('font-bold');
    });

    it('a calibrated line tap seeks the clip by the offset', async () => {
        drawPreview();
        await flush();

        setClipTime(1);
        click(lineButton('line two')!);
        click(lineButton('line three')!);
        expect(audio()?.currentTime).toBeCloseTo(8.48, 10);
    });

    it('does not calibrate before the clip has a position', async () => {
        drawPreview();
        await flush();

        expect(audio()?.currentTime).toBe(0);
        click(lineButton('line three')!);
        expect(buttonNamed(i18n.t('appleMusicPreview.recalibrate') as string)).toBeNull();
        expect(place.textContent).toContain(i18n.t('appleMusicPreview.calibrateHint') as string);
    });

    it('does not ask for the words twice when the clip answer arrives', async () => {
        const songTarget = targetOf(SONG_LINK);
        drawPreview({ target: songTarget, previewAvailability: 'loading', previewUrl: undefined });
        await flush();
        expect(resolveMock).toHaveBeenCalledTimes(1);

        drawPreview({ target: songTarget, previewAvailability: 'ready', previewUrl: PREVIEW_URL });
        await flush();
        expect(resolveMock).toHaveBeenCalledTimes(1);
        expect(audio()).not.toBeNull();
    });

    it('says so when there is no trial clip, and does not ask for lyrics', async () => {
        drawPreview({ previewAvailability: 'absent', previewUrl: undefined });
        await flush();

        expect(place.textContent).toContain(i18n.t('appleMusicPreview.noPreview') as string);
        expect(audio()).toBeNull();
        expect(resolveMock).not.toHaveBeenCalled();
        click(buttonNamed(i18n.t('appleMusicEmbed.openInAppleMusic') as string)!);
        expect(openMock).toHaveBeenCalledTimes(1);
    });

    it('cannot say when the resolve request failed', async () => {
        drawPreview({ previewAvailability: 'unknown', previewUrl: undefined });
        await flush();

        expect(place.textContent).toContain(i18n.t('appleMusicPreview.noPreviewUnknown') as string);
        expect(audio()).toBeNull();
        expect(resolveMock).not.toHaveBeenCalled();
    });

    it('waits while the clip is being checked, and asks for the words in parallel', async () => {
        drawPreview({ previewAvailability: 'loading', previewUrl: undefined });
        await flush();

        expect(place.textContent).toContain(i18n.t('appleMusicResolve.resolving') as string);
        expect(audio()).toBeNull();
        expect(resolveMock).toHaveBeenCalledTimes(1);
    });

    it('says so when there are no lyrics, and retry asks again', async () => {
        resolveMock.mockResolvedValue({ status: 'no-lyrics', track });
        drawPreview();
        await flush();

        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.noLyrics') as string);
        click(buttonNamed(i18n.t('appleMusicLyrics.retry') as string)!);
        await flush();
        expect(resolveMock).toHaveBeenCalledTimes(2);
    });

    it('says so when the words have no timestamps', async () => {
        resolveMock.mockResolvedValue({ ...readyResolution, lyrics: untimedLyrics() });
        drawPreview();
        await flush();

        expect(place.textContent).toContain(i18n.t('appleMusicPreview.noTiming') as string);
        expect(audio()).toBeNull();
    });

    it('says so when the song cannot be identified', async () => {
        resolveMock.mockResolvedValue({ status: 'no-info' });
        drawPreview();
        await flush();

        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.noInfo') as string);
        expect(audio()).toBeNull();
    });

    it('shows a failed load instead of pretending the clip plays', async () => {
        drawPreview();
        await flush();

        act(() => {
            audio()?.dispatchEvent(new Event('error'));
        });
        expect(place.textContent).toContain(i18n.t('appleMusicPreview.loadFailed') as string);

        // A retry that gets the clip playing again clears the failure.
        act(() => {
            audio()?.dispatchEvent(new Event('playing'));
        });
        expect(place.textContent).not.toContain(i18n.t('appleMusicPreview.loadFailed') as string);
    });

    it('pauses the clip when the panel unmounts', async () => {
        drawPreview();
        await flush();

        const element = audio();
        const pause = vi.spyOn(element!, 'pause');
        act(() => root.unmount());
        expect(pause).toHaveBeenCalledTimes(1);
    });
});

describe('the parent switch', () => {
    let root: Root;
    let place: HTMLElement;
    const PlayerHost: React.FC<{ onPauseAppPlayback?: () => void }> = ({ onPauseAppPlayback }) => {
        const controls = useAppleMusicEmbed();
        return React.createElement(AppleMusicEmbedPlayer, { controls, onPauseAppPlayback });
    };
    const drawPlayer = (onPauseAppPlayback?: () => void) => {
        act(() => {
            root.render(React.createElement(PlayerHost, { onPauseAppPlayback }));
        });
    };
    const flush = async () => {
        for (let round = 0; round < 5; round += 1) {
            await act(async () => {
                await Promise.resolve();
            });
        }
    };
    const buttonNamed = (label: string) => Array.from(place.querySelectorAll('button'))
        .find(button => button.textContent?.includes(label)) ?? null;
    const click = (button: HTMLElement) => {
        act(() => {
            button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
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
        resolveMock.mockResolvedValue(readyResolution);
        useAppleMusicEmbedStore.getState().clear();
    });

    afterEach(() => {
        act(() => root.unmount());
        place.remove();
        act(() => {
            usePlaybackStore.setState({ currentSong: null, playerState: PlayerState.IDLE, audioSrc: null });
            useAppleMusicEmbedStore.getState().clear();
        });
        vi.restoreAllMocks();
    });

    it('switching to the trial mode unmounts the embed, and switching back brings it back', async () => {
        const store = useAppleMusicEmbedStore.getState();
        store.setLoaded(targetOf(SONG_LINK), null);
        store.setResolvedTrack(resolvedWithPreview);
        store.setResolving(false);
        drawPlayer();
        await flush();

        expect(place.querySelector('iframe')).not.toBeNull();
        expect(place.querySelector('audio')).toBeNull();

        click(buttonNamed(i18n.t('appleMusicPreview.modeButton') as string)!);
        await flush();
        expect(place.querySelector('iframe')).toBeNull();
        const element = place.querySelector('audio');
        expect(element).not.toBeNull();
        expect(element?.getAttribute('src')).toBe(PREVIEW_URL);

        click(buttonNamed(i18n.t('appleMusicPreview.backToEmbed') as string)!);
        await flush();
        expect(place.querySelector('audio')).toBeNull();
        expect(place.querySelector('iframe')).not.toBeNull();
    });

    it('pauses the app player when entering the trial mode while it is playing', async () => {
        const store = useAppleMusicEmbedStore.getState();
        store.setLoaded(targetOf(SONG_LINK), null);
        store.setResolvedTrack(resolvedWithPreview);
        store.setResolving(false);
        // The mock stands in for the real transport pause: it flips the store
        // to PAUSED the way pausePlayback does.
        const pauseAppPlayback = vi.fn(() => {
            usePlaybackStore.setState({ playerState: PlayerState.PAUSED });
        });
        act(() => {
            usePlaybackStore.setState({ playerState: PlayerState.PLAYING });
        });
        drawPlayer(pauseAppPlayback);
        await flush();

        click(buttonNamed(i18n.t('appleMusicPreview.modeButton') as string)!);
        await flush();

        expect(pauseAppPlayback).toHaveBeenCalledTimes(1);
        expect(place.querySelector('audio')).not.toBeNull();
        // The pause took, so the warning is gone.
        expect(place.textContent).not.toContain(i18n.t('appleMusicPreview.playerStillPlaying') as string);
    });

    it('does not pause when the app player is already still', async () => {
        const store = useAppleMusicEmbedStore.getState();
        store.setLoaded(targetOf(SONG_LINK), null);
        store.setResolvedTrack(resolvedWithPreview);
        store.setResolving(false);
        const pauseAppPlayback = vi.fn();
        drawPlayer(pauseAppPlayback);
        await flush();

        click(buttonNamed(i18n.t('appleMusicPreview.modeButton') as string)!);
        await flush();

        expect(pauseAppPlayback).not.toHaveBeenCalled();
        expect(place.querySelector('audio')).not.toBeNull();
    });

    it('warns when the app player keeps playing after entering the trial mode', async () => {
        const store = useAppleMusicEmbedStore.getState();
        store.setLoaded(targetOf(SONG_LINK), null);
        store.setResolvedTrack(resolvedWithPreview);
        store.setResolving(false);
        // The pause is asked for but does nothing: the player keeps sounding,
        // so the warning must stay up instead of going quiet.
        const pauseAppPlayback = vi.fn();
        act(() => {
            usePlaybackStore.setState({ playerState: PlayerState.PLAYING });
        });
        drawPlayer(pauseAppPlayback);
        await flush();

        click(buttonNamed(i18n.t('appleMusicPreview.modeButton') as string)!);
        await flush();

        expect(pauseAppPlayback).toHaveBeenCalledTimes(1);
        expect(place.textContent).toContain(i18n.t('appleMusicPreview.playerStillPlaying') as string);
    });

    it('albums get no trial-mode button', async () => {
        const store = useAppleMusicEmbedStore.getState();
        store.setLoaded(targetOf(ALBUM_LINK), null);
        store.setResolvedTrack(null);
        store.setResolving(false);
        drawPlayer();
        await flush();

        expect(place.querySelector('iframe')).not.toBeNull();
        expect(buttonNamed(i18n.t('appleMusicPreview.modeButton') as string)).toBeNull();
    });
});
