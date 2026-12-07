import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// test/unit/playback/audioStallWatchdog.test.ts
// The stall watchdog: a deck told to play whose clock never moves is stuck on a dead
// address, and the player fires no `error` for it. The repo's vitest runs on node with
// no jsdom and no testing-library, so the hook test reuses the minimal React runtime
// from usePlaybackReporter.test.ts and a hand-rolled audio element.

const runtime = vi.hoisted(() => ({
    slots: [] as { current: unknown }[],
    cursor: 0,
    effects: [] as Array<() => void | (() => void)>,
}));

vi.mock('react', () => ({
    useRef: (initial: unknown) => {
        const index = runtime.cursor++;
        runtime.slots[index] ??= { current: initial };
        return runtime.slots[index];
    },
    // Every `render` below is a deliberate re-render with changed inputs, so running
    // each effect every time matches what React would do.
    useEffect: (effect: () => void | (() => void)) => { runtime.effects.push(effect); },
}));

const {
    AUDIO_STALL_TIMEOUT_MS,
    POST_START_STALL_TIMEOUT_MS,
    createAudioStallTracker,
    snapshotAudioStall,
    useAudioStallWatchdog,
} = await import('@/components/app/playback/useAudioStallWatchdog');

const stalled = (overrides: Record<string, unknown> = {}) => ({
    src: 'https://node.example/stream?signature=one',
    paused: false,
    ended: false,
    error: false,
    currentTime: 0,
    bufferedEndSeconds: 0,
    ...overrides,
});

describe('createAudioStallTracker', () => {
    it('fires once the deck sits at 00:00 with no progress for the timeout', () => {
        const tracker = createAudioStallTracker();
        expect(tracker.observe(stalled(), 0)).toBe('watching');
        expect(tracker.observe(stalled(), AUDIO_STALL_TIMEOUT_MS - 1)).toBe('watching');
        expect(tracker.observe(stalled(), AUDIO_STALL_TIMEOUT_MS)).toBe('stalled');
    });

    it('fires only once per stalled start', () => {
        const tracker = createAudioStallTracker();
        tracker.observe(stalled(), 0);
        expect(tracker.observe(stalled(), AUDIO_STALL_TIMEOUT_MS)).toBe('stalled');
        expect(tracker.observe(stalled(), AUDIO_STALL_TIMEOUT_MS + 60_000)).toBe('watching');
    });

    it('restarts the wait while the buffered end grows, and fires once it stops', () => {
        const tracker = createAudioStallTracker();
        tracker.observe(stalled(), 0);
        // Ten seconds of nothing, then the buffer grows: the wait starts over from the
        // next observation with no progress.
        expect(tracker.observe(stalled({ bufferedEndSeconds: 8 }), 10_000)).toBe('watching');
        expect(tracker.observe(stalled({ bufferedEndSeconds: 8 }), 11_000)).toBe('watching');
        expect(tracker.observe(stalled({ bufferedEndSeconds: 8 }), 11_000 + AUDIO_STALL_TIMEOUT_MS - 1)).toBe('watching');
        expect(tracker.observe(stalled({ bufferedEndSeconds: 8 }), 11_000 + AUDIO_STALL_TIMEOUT_MS)).toBe('stalled');
    });

    it('does not count time the deck is paused, and resumes the wait on play', () => {
        const tracker = createAudioStallTracker();
        tracker.observe(stalled(), 0);
        expect(tracker.observe(stalled({ paused: true }), 60_000)).toBe('watching');
        expect(tracker.observe(stalled(), 60_000)).toBe('watching');
        expect(tracker.observe(stalled(), 60_000 + AUDIO_STALL_TIMEOUT_MS - 1)).toBe('watching');
        expect(tracker.observe(stalled(), 60_000 + AUDIO_STALL_TIMEOUT_MS)).toBe('stalled');
    });

    it('fires after 10s with no progress once the song has started', () => {
        const tracker = createAudioStallTracker();
        tracker.observe(stalled(), 0);
        tracker.observe(stalled({ currentTime: 42 }), 1_000);
        expect(tracker.observe(stalled({ currentTime: 42 }), 2_000)).toBe('watching');
        expect(tracker.observe(stalled({ currentTime: 42 }), 2_000 + POST_START_STALL_TIMEOUT_MS - 1)).toBe('watching');
        expect(tracker.observe(stalled({ currentTime: 42 }), 2_000 + POST_START_STALL_TIMEOUT_MS)).toBe('stalled');
        // Once per source: a further freeze does not fire again until progress re-arms it.
        expect(tracker.observe(stalled({ currentTime: 42 }), 2_000 + POST_START_STALL_TIMEOUT_MS + 60_000)).toBe('watching');
    });

    it('does not fire on a seek backwards', () => {
        const tracker = createAudioStallTracker();
        tracker.observe(stalled(), 0);
        tracker.observe(stalled({ currentTime: 42 }), 1_000);
        // Nine seconds frozen, then a seek back to 30: the clock re-arms, so the
        // 10 s wait runs again from the seek instead of firing at the old deadline.
        expect(tracker.observe(stalled({ currentTime: 42 }), 10_000)).toBe('watching');
        expect(tracker.observe(stalled({ currentTime: 30 }), 10_000)).toBe('watching');
        expect(tracker.observe(stalled({ currentTime: 30 }), 20_000)).toBe('watching');
        expect(tracker.observe(stalled({ currentTime: 30 }), 29_999)).toBe('watching');
        expect(tracker.observe(stalled({ currentTime: 30 }), 30_000)).toBe('stalled');
    });

    it('does not fire while the buffer keeps growing after start', () => {
        const tracker = createAudioStallTracker();
        tracker.observe(stalled(), 0);
        tracker.observe(stalled({ currentTime: 42, bufferedEndSeconds: 50 }), 1_000);
        expect(tracker.observe(stalled({ currentTime: 42, bufferedEndSeconds: 60 }), 1_000 + 60_000)).toBe('watching');
    });

    it('keeps the pre-start timeout at 15s and the post-start timeout at 10s', () => {
        expect(AUDIO_STALL_TIMEOUT_MS).toBe(15_000);
        expect(POST_START_STALL_TIMEOUT_MS).toBe(10_000);
    });

    it('never fires for a deck in error, or one that has ended', () => {
        const tracker = createAudioStallTracker();
        tracker.observe(stalled(), 0);
        expect(tracker.observe(stalled({ error: true }), 60_000)).toBe('watching');
        expect(tracker.observe(stalled({ ended: true }), 60_000)).toBe('watching');
    });

    it('re-arms on a new source, and the new start gets its own full timeout', () => {
        const tracker = createAudioStallTracker();
        tracker.observe(stalled(), 0);
        expect(tracker.observe(stalled(), AUDIO_STALL_TIMEOUT_MS)).toBe('stalled');
        const next = stalled({ src: 'https://other-node.example/stream?signature=two' });
        expect(tracker.observe(next, AUDIO_STALL_TIMEOUT_MS + 1)).toBe('watching');
        expect(tracker.observe(next, AUDIO_STALL_TIMEOUT_MS + 1 + AUDIO_STALL_TIMEOUT_MS - 1)).toBe('watching');
        expect(tracker.observe(next, AUDIO_STALL_TIMEOUT_MS + 1 + AUDIO_STALL_TIMEOUT_MS)).toBe('stalled');
    });
});

describe('snapshotAudioStall', () => {
    it('reads the furthest buffered range, and 0 where the element has buffered nothing', () => {
        const buffered = { length: 1, end: (index: number) => [12.5][index] ?? 0 };
        const element = {
            currentSrc: 'https://node.example/stream',
            paused: false, ended: false, error: null, currentTime: 0, buffered,
        } as unknown as HTMLAudioElement;
        expect(snapshotAudioStall(element)).toMatchObject({ src: 'https://node.example/stream', bufferedEndSeconds: 12.5 });

        const empty = { ...element, buffered: { length: 0, end: () => 0 } } as unknown as HTMLAudioElement;
        expect(snapshotAudioStall(empty).bufferedEndSeconds).toBe(0);

        const throwing = {
            ...element,
            buffered: { length: 1, end: () => { throw new Error('gone'); } },
        } as unknown as HTMLAudioElement;
        expect(snapshotAudioStall(throwing).bufferedEndSeconds).toBe(0);
    });
});

describe('useAudioStallWatchdog', () => {
    const createDeck = () => ({
        currentSrc: 'https://node.example/stream?signature=one',
        paused: false,
        ended: false,
        error: null as null | { code: number },
        currentTime: 0,
        buffered: { length: 0, end: () => 0 },
    });

    let cleanups: Array<() => void> = [];
    const audioRef: { current: unknown } = { current: null };

    const render = (enabled: boolean, onStall: (element: unknown) => void) => {
        cleanups.forEach(cleanup => cleanup());
        runtime.cursor = 0;
        runtime.effects.length = 0;
        // eslint-disable-next-line react-hooks/rules-of-hooks -- test harness renders the hook with a minimal React runtime, the same pattern as usePlaybackReporter.test.ts
        useAudioStallWatchdog({
            audioRef: audioRef as never,
            enabled,
            onStall: onStall as never,
        });
        cleanups = runtime.effects
            .map(effect => effect())
            .filter((cleanup): cleanup is () => void => typeof cleanup === 'function');
    };

    beforeEach(() => {
        vi.useFakeTimers();
        // The minimal runtime keeps `useRef` slots across renders: clear them, or the
        // previous test's tracker (already fired for the same stream address) leaks in.
        runtime.slots.length = 0;
        runtime.cursor = 0;
        runtime.effects.length = 0;
        audioRef.current = createDeck();
    });

    afterEach(() => {
        cleanups.forEach(cleanup => cleanup());
        cleanups = [];
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('calls onStall once after the timeout with no progress, and never again for that start', () => {
        const onStall = vi.fn();
        render(true, onStall);
        vi.advanceTimersByTime(AUDIO_STALL_TIMEOUT_MS - 1);
        expect(onStall).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(onStall).toHaveBeenCalledTimes(1);
        expect(onStall).toHaveBeenCalledWith(audioRef.current);
        vi.advanceTimersByTime(60_000);
        expect(onStall).toHaveBeenCalledTimes(1);
    });

    it('does not fire while the deck is paused, and starts the wait when play resumes', () => {
        const onStall = vi.fn();
        const deck = audioRef.current as ReturnType<typeof createDeck>;
        deck.paused = true;
        render(true, onStall);
        vi.advanceTimersByTime(60_000);
        expect(onStall).not.toHaveBeenCalled();
        deck.paused = false;
        // The wait starts at the first poll after play resumes, so the fire lands one
        // poll after the timeout counted from there.
        vi.advanceTimersByTime(AUDIO_STALL_TIMEOUT_MS);
        expect(onStall).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1_000);
        expect(onStall).toHaveBeenCalledTimes(1);
    });

    it('fires after 10s with no progress once the song has started playing', () => {
        const onStall = vi.fn();
        const deck = audioRef.current as ReturnType<typeof createDeck>;
        render(true, onStall);
        vi.advanceTimersByTime(5_000);
        deck.currentTime = 1;
        // The clock re-arms at the first poll that sees the move, then the 10 s
        // post-start wait runs: the fire lands one poll after it.
        vi.advanceTimersByTime(POST_START_STALL_TIMEOUT_MS);
        expect(onStall).not.toHaveBeenCalled();
        vi.advanceTimersByTime(2_000);
        expect(onStall).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(60_000);
        expect(onStall).toHaveBeenCalledTimes(1);
    });

    it('does not fire while the buffer keeps growing', () => {
        const onStall = vi.fn();
        const deck = audioRef.current as ReturnType<typeof createDeck>;
        // The buffered end grows with the wall clock: every poll reads progress.
        deck.buffered = {
            length: 1,
            end: () => Date.now() / 1000,
        };
        render(true, onStall);
        vi.advanceTimersByTime(60_000);
        expect(onStall).not.toHaveBeenCalled();
    });

    it('does nothing while disabled, and re-arms when the source changes', () => {
        const onStall = vi.fn();
        render(false, onStall);
        vi.advanceTimersByTime(60_000);
        expect(onStall).not.toHaveBeenCalled();

        const deck = audioRef.current as ReturnType<typeof createDeck>;
        render(true, onStall);
        vi.advanceTimersByTime(AUDIO_STALL_TIMEOUT_MS);
        expect(onStall).toHaveBeenCalledTimes(1);
        deck.currentSrc = 'https://other-node.example/stream?signature=two';
        // The new source re-arms at the next poll, so its fire lands one poll after
        // the timeout counted from there.
        vi.advanceTimersByTime(AUDIO_STALL_TIMEOUT_MS);
        expect(onStall).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(1_000);
        expect(onStall).toHaveBeenCalledTimes(2);
    });
});
