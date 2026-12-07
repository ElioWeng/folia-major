// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ReactI18Next from 'react-i18next';
import { usePlaybackAudioBridge } from '@/components/app/playback/bridges/usePlaybackAudioBridge';
import { usePlaybackStore } from '@/stores/usePlaybackStore';
import { useStatusMessageStore } from '@/stores/useStatusMessageStore';
import { askForSong } from '@/components/app/playback/currentSong';
import { PlayerState } from '@/types';
import type { SongResult } from '@/types';

// test/unit/playback/playbackAudioBridge.test.ts
// The bridge's autoplay effect: what a rejected play() does to the transport, and what a
// refused AudioContext resume tells the listener. The deck is a hand-rolled element; the
// store and the status message are the real ones.
vi.hoisted(() => {
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key), clear: () => values.clear(),
    } });
});
vi.mock('react-i18next', async importOriginal => ({
    ...await importOriginal<typeof ReactI18Next>(),
    useTranslation: () => ({ t: (key: string) => key }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const song: SongResult = {
    id: 's1',
    name: 'Song',
    durationMs: 180_000,
    artists: [],
    album: { id: 'a', name: 'A' },
    sourceRef: { kind: 'online', providerId: 'qq', mediaId: 'm1' },
};

let root: Root | null = null;
beforeEach(() => {
    // A fresh start per test: the suspended-context notice is told once per start, and
    // the module-level record of the last told start would otherwise leak across tests.
    askForSong(song);
    usePlaybackStore.setState({ audioSrc: 'fixture.mp3', currentSong: song, playerState: PlayerState.PAUSED });
    useStatusMessageStore.setState({ message: null });
});
afterEach(() => {
    act(() => root?.unmount());
    root = null;
});

const flush = async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
};

function mount({ playError, currentTime = 0, paused = false, ended = false, contextState = 'running', contextResume, autoplay = true }: {
    playError?: Error;
    currentTime?: number;
    paused?: boolean;
    ended?: boolean;
    contextState?: string;
    contextResume?: () => Promise<void>;
    autoplay?: boolean;
} = {}) {
    const audio = {
        currentSrc: 'fixture.mp3',
        currentTime,
        paused,
        ended,
        error: null,
        getAttribute: (name: string) => (name === 'src' ? 'fixture.mp3' : null),
        play: vi.fn(() => (playError ? Promise.reject(playError) : Promise.resolve())),
        pause: vi.fn(),
        load: vi.fn(),
    };
    const shouldAutoPlayRef = { current: autoplay };
    const suppressAutoplayRef = { current: false };
    const audioContextRef = { current: contextResume || contextState !== 'running'
        ? { state: contextState, resume: contextResume ?? (async () => {}) } as unknown as AudioContext
        : null };
    const params: Parameters<typeof usePlaybackAudioBridge>[0] = {
        audioRef: { current: audio as unknown as HTMLAudioElement },
        localSongs: [],
        isLyricsLoading: false,
        shouldAutoPlayRef,
        audioContextRef,
        analyserRef: { current: null },
        gainNodeRef: { current: null },
        connectDecks: vi.fn(() => true),
        getActiveChain: () => null,
        suppressAutoplayRef,
        isAutoplayHeld: false,
        syncOutputGain: vi.fn(),
        getTargetPlaybackVolume: () => 1,
        getCoverUrl: () => null,
    };
    function Probe() { usePlaybackAudioBridge(params); return null; }
    if (root) { act(() => root!.unmount()); root = null; }
    root = createRoot(document.createElement('div'));
    act(() => root!.render(React.createElement(Probe)));
    return { audio, shouldAutoPlayRef, params };
}

describe('bridge autoplay: a rejected play()', () => {
    it('does not set PLAYING when play() rejects and the deck never sounded', async () => {
        mount({ playError: new DOMException('Not supported', 'NotSupportedError') });
        await flush();
        expect(usePlaybackStore.getState().playerState).toBe(PlayerState.PAUSED);
        const message = useStatusMessageStore.getState().message;
        expect(message).not.toBeNull();
        expect(message?.type).toBe('error');
    });

    it('keeps PLAYING when play() rejects but the deck has sounded', async () => {
        // A plain rejection, not an AbortError: the abort branch runs first and would
        // restore the intent before the sounding check is ever reached.
        mount({ playError: new DOMException('Not supported', 'NotSupportedError'), currentTime: 12 });
        await flush();
        expect(usePlaybackStore.getState().playerState).toBe(PlayerState.PLAYING);
        expect(useStatusMessageStore.getState().message).toBeNull();
    });

    it('restores the autoplay intent on AbortError before any state claim', async () => {
        const host = mount({ playError: new DOMException('Play interrupted', 'AbortError'), currentTime: 12 });
        await flush();
        // The abort wins even over a sounding deck: the intent is put back for the next
        // run, and no state is claimed and nothing is told.
        expect(host.shouldAutoPlayRef.current).toBe(true);
        expect(usePlaybackStore.getState().playerState).toBe(PlayerState.PAUSED);
        expect(useStatusMessageStore.getState().message).toBeNull();
    });
});

describe('bridge gesture resume', () => {
    it('resumes a suspended context synchronously on pointerdown', async () => {
        const resume = vi.fn(async () => {});
        mount({ contextState: 'suspended', contextResume: resume });
        await flush();
        // The autoplay effect already resumed once; isolate the gesture path.
        resume.mockClear();
        act(() => {
            document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        });
        expect(resume).toHaveBeenCalledTimes(1);
    });

    it('does not resume a running context on pointerdown', async () => {
        const resume = vi.fn(async () => {});
        mount({ contextState: 'running', contextResume: resume });
        await flush();
        resume.mockClear();
        act(() => {
            document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        });
        expect(resume).not.toHaveBeenCalled();
    });

    it('creates the context on pointerdown when there is none yet', async () => {
        // The core of the iOS fix: the first tap must create the context inside the
        // gesture, so it starts running. Autoplay is off here so the setup on
        // play() cannot create it first and hide a missing gesture call.
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        const resume = vi.fn(async () => {});
        class MockAudioContext {
            state = 'running';
            currentTime = 0;
            destination = {};
            resume = resume;
            createAnalyser = () => ({ fftSize: 0, smoothingTimeConstant: 0 });
        }
        vi.stubGlobal('AudioContext', MockAudioContext);
        const host = mount({ contextState: 'running', autoplay: false });
        await flush();
        expect(host.params.audioContextRef.current).toBeNull();
        act(() => {
            document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        });
        const created = host.params.audioContextRef.current;
        expect(created).not.toBeNull();
        expect(created).toBeInstanceOf(MockAudioContext);
        // The setup resumes right after creating, as the play path does.
        expect(resume).toHaveBeenCalled();
        // A second gesture does not replace it: the setup is a once-per-mount guard.
        act(() => {
            document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        });
        expect(host.params.audioContextRef.current).toBe(created);
        vi.unstubAllGlobals();
        error.mockRestore();
    });

    it('notifies when a resume neither resolves nor rejects', async () => {
        // iOS Safari outside a gesture can leave resume() hanging instead of
        // rejecting: the deck then plays into a suspended graph with no error.
        // The delayed check, not the catch, is what tells the listener.
        mount({ contextState: 'suspended', contextResume: () => new Promise<void>(() => {}) });
        await act(async () => {
            await new Promise(resolve => setTimeout(resolve, 1000));
        });
        const message = useStatusMessageStore.getState().message;
        expect(message).not.toBeNull();
        expect(message?.type).toBe('info');
        expect(message?.text).toBe('status.audioContextSuspended');
    });
});

describe('bridge autoplay: a refused AudioContext resume', () => {
    it('notifies once per song start when the pre-play resume stays suspended', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        const resume = vi.fn(async () => { throw new Error('no gesture'); });
        // play() resolves, so the analyzer setup (which needs a real AudioContext)
        // fails noisily in jsdom and is caught: only the resume failure is under test.
        mount({ contextState: 'suspended', contextResume: resume });
        await flush();
        expect(resume).toHaveBeenCalled();
        const firstMessage = useStatusMessageStore.getState().message;
        expect(firstMessage).not.toBeNull();
        expect(firstMessage?.type).toBe('info');
        expect(firstMessage?.text).toBe('status.audioContextSuspended');

        // A second mount in the same start — same song, no new ask — tells nothing
        // again: the message is the same object, not a fresh notice.
        mount({ contextState: 'suspended', contextResume: resume });
        await flush();
        expect(useStatusMessageStore.getState().message).toBe(firstMessage);

        // A new start re-arms it: the notice is told again.
        askForSong(song);
        mount({ contextState: 'suspended', contextResume: resume });
        await flush();
        const rearmed = useStatusMessageStore.getState().message;
        expect(rearmed).not.toBeNull();
        expect(rearmed).not.toBe(firstMessage);
        expect(rearmed?.text).toBe('status.audioContextSuspended');
        error.mockRestore();
    });
});
