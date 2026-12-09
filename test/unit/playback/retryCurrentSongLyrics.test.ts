import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LyricData, SongResult } from '@/types';
import { setCurrentSong, setIsLyricsLoadingState, setLyricsLoadFailed, setLyricsState, usePlaybackStore } from '@/stores/usePlaybackStore';

// test/unit/playback/retryCurrentSongLyrics.test.ts
// The fullscreen lyric page's retry: the same lyric load the play flow runs, re-run for the
// song now playing — and a retry that went stale (the song changed, or a newer retry started)
// must not write over the lyrics that are on screen now.

const hookRefs = vi.hoisted(() => ({ list: [] as { current: unknown }[], index: 0 }));
const mockLoadOnlineSongLyrics = vi.hoisted(() => vi.fn());
const mockSupplyLyricsAfterEmptyLoad = vi.hoisted(() => vi.fn());

vi.mock('react', () => ({
    useCallback: (callback: unknown) => callback,
    useRef: (current: unknown) => (hookRefs.list[hookRefs.index++] ??= { current }),
}));
vi.mock('@/services/onlinePlayback', () => ({
    loadOnlineSongLyrics: mockLoadOnlineSongLyrics,
}));
vi.mock('@/components/app/playback/createLyricsSetter', () => ({
    supplyLyricsAfterEmptyLoad: mockSupplyLyricsAfterEmptyLoad,
}));

import { useRetryCurrentSongLyrics } from '@/components/app/playback/useRetryCurrentSongLyrics';

const onlineSong = (mediaId: string, name: string): SongResult => ({
    id: Number(mediaId),
    name,
    artists: [{ id: 1, name: 'Artist' }],
    album: { id: 1, name: 'Album' },
    durationMs: 180_000,
    sourceRef: { kind: 'online', providerId: 'netease', mediaId },
} as unknown as SongResult);

const localSong = (mediaId: string, name: string): SongResult => ({
    id: 1,
    name,
    artists: [{ id: 1, name: 'Artist' }],
    album: { id: 1, name: 'Album' },
    durationMs: 180_000,
    sourceRef: { kind: 'local', mediaId },
} as unknown as SongResult);

const fakeLyrics = (text: string): LyricData => ({
    lines: [{ startTime: 0, endTime: 1, fullText: text, text }],
} as unknown as LyricData);

const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
};

type LoadCallbacks = {
    isCurrent: () => boolean;
    onLyrics: (lyrics: LyricData | null) => void;
    onPureMusicChange?: (isPureMusic: boolean) => void;
    onStateChange?: (state: unknown) => void;
    onAutoMatchStart?: () => void;
    onDone: () => void;
};

const loadCallbacks = (callIndex = 0): LoadCallbacks => mockLoadOnlineSongLyrics.mock.calls[callIndex]?.[3] as LoadCallbacks;

// The retry is fire-and-forget from the button's side: wait until its load has started.
const waitForLoadStart = async () => {
    await vi.waitFor(() => expect(mockLoadOnlineSongLyrics).toHaveBeenCalled());
};

const flush = async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
};

describe('useRetryCurrentSongLyrics', () => {
    const setLyrics = vi.fn();

    beforeEach(() => {
        hookRefs.index = 0;
        hookRefs.list.length = 0;
        vi.clearAllMocks();
        setCurrentSong(null);
        setLyricsState(null);
        setIsLyricsLoadingState(false);
        setLyricsLoadFailed(false);
        setLyrics.mockClear();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('re-runs the lyric load for the current online song and writes its lyrics', async () => {
        setCurrentSong(onlineSong('548556869', '半句再见'));
        const load = deferred<void>();
        mockLoadOnlineSongLyrics.mockImplementationOnce(() => load.promise);
        const retry = useRetryCurrentSongLyrics({ setLyrics, userId: null });

        retry();
        await waitForLoadStart();

        expect(mockLoadOnlineSongLyrics).toHaveBeenCalledTimes(1);
        expect(mockLoadOnlineSongLyrics.mock.calls[0]?.[0]).toMatchObject({ name: '半句再见' });
        expect(mockLoadOnlineSongLyrics.mock.calls[0]?.[1]).toBeNull();
        expect(usePlaybackStore.getState().isLyricsLoading).toBe(true);
        expect(usePlaybackStore.getState().lyricsLoadFailed).toBe(false);

        const lyrics = fakeLyrics('test');
        loadCallbacks().onLyrics(lyrics);
        loadCallbacks().onDone();
        load.resolve();
        await flush();

        expect(setLyrics).toHaveBeenCalledWith(lyrics);
        expect(usePlaybackStore.getState().isLyricsLoading).toBe(false);
        expect(usePlaybackStore.getState().lyricsLoadFailed).toBe(false);
        expect(mockSupplyLyricsAfterEmptyLoad).toHaveBeenCalledTimes(1);
    });

    it('does nothing for a song that is not online', async () => {
        setCurrentSong(localSong('local-1', 'Local song'));
        const retry = useRetryCurrentSongLyrics({ setLyrics, userId: null });

        retry();
        await flush();

        expect(mockLoadOnlineSongLyrics).not.toHaveBeenCalled();
        expect(usePlaybackStore.getState().isLyricsLoading).toBe(false);
    });

    it('a retry that fails after the song changed does not clear the new song’s lyrics', async () => {
        const firstSong = onlineSong('548556869', '半句再见');
        const secondSong = onlineSong('449818741', '光年之外');
        setCurrentSong(firstSong);
        const load = deferred<void>();
        mockLoadOnlineSongLyrics.mockImplementationOnce(() => load.promise);
        const retry = useRetryCurrentSongLyrics({ setLyrics, userId: null });

        retry();
        await waitForLoadStart();

        // The song changed while the retry was waiting, and the new song's lyrics are on screen.
        setCurrentSong(secondSong);
        const secondLyrics = fakeLyrics('second song');
        setLyrics(secondLyrics);
        setLyrics.mockClear();
        setIsLyricsLoadingState(false);

        load.reject(new Error('lyric load timed out'));
        await flush();

        expect(setLyrics).not.toHaveBeenCalled();
        expect(usePlaybackStore.getState().isLyricsLoading).toBe(false);
        expect(usePlaybackStore.getState().lyricsLoadFailed).toBe(false);
    });

    it('a slower retry that fails does not undo a newer retry that succeeded', async () => {
        setCurrentSong(onlineSong('548556869', '半句再见'));
        const firstLoad = deferred<void>();
        const secondLoad = deferred<void>();
        mockLoadOnlineSongLyrics
            .mockImplementationOnce(() => firstLoad.promise)
            .mockImplementationOnce(() => secondLoad.promise);
        const retry = useRetryCurrentSongLyrics({ setLyrics, userId: null });

        retry();
        await waitForLoadStart();
        retry();
        await vi.waitFor(() => expect(mockLoadOnlineSongLyrics).toHaveBeenCalledTimes(2));

        const lyrics = fakeLyrics('retried');
        loadCallbacks(1).onLyrics(lyrics);
        loadCallbacks(1).onDone();
        secondLoad.resolve();
        await flush();
        expect(setLyrics).toHaveBeenCalledWith(lyrics);
        setLyrics.mockClear();

        firstLoad.reject(new Error('lyric load timed out'));
        await flush();

        expect(setLyrics).not.toHaveBeenCalled();
        expect(usePlaybackStore.getState().isLyricsLoading).toBe(false);
        expect(usePlaybackStore.getState().lyricsLoadFailed).toBe(false);
    });

    it('a retry that fails while its song is still playing reports the failure', async () => {
        setCurrentSong(onlineSong('548556869', '半句再见'));
        const load = deferred<void>();
        mockLoadOnlineSongLyrics.mockImplementationOnce(() => load.promise);
        const retry = useRetryCurrentSongLyrics({ setLyrics, userId: null });

        retry();
        await waitForLoadStart();

        load.reject(new Error('lyric load timed out'));
        await flush();

        expect(setLyrics).toHaveBeenCalledWith(null);
        expect(usePlaybackStore.getState().isLyricsLoading).toBe(false);
        expect(usePlaybackStore.getState().lyricsLoadFailed).toBe(true);
        expect(mockSupplyLyricsAfterEmptyLoad).not.toHaveBeenCalled();
    });
});
