import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

// src/components/app/playback/useAudioStallWatchdog.ts
// The online stall watchdog: a deck that was handed a source and told to play, but
// whose clock never moves, is stuck on a dead address — the media element fires no
// `error` for it, so without this the song sits at 00:00 in silence forever. After
// the timeout with no progress at all, the stall is handed to the same recovery the
// `error` path uses (ask for a fresh address, then skip with the reason).
//
// Only a deck still waiting for its first play is watched: once `currentTime` has
// moved past 0 the song has started, and a stall after that is ordinary buffering,
// which the browser already handles. A deck that is paused, finished, or in error
// is not counted either — the clock only runs while the deck is trying to play and
// nothing arrives. Preheating is safe by construction: only the active deck (the one
// `audioRef` names) is ever read, never the deck warming the next song.

/** How long a deck may sit at 00:00 with no progress before the stall fires. */
export const AUDIO_STALL_TIMEOUT_MS = 15_000;

/** How often the watchdog looks at the deck. */
export const AUDIO_STALL_POLL_MS = 1_000;

/** The parts of a media element the stall decision reads. */
export interface AudioStallSnapshot {
    /** The address the deck is loading, or null where it has none. */
    src: string | null;
    paused: boolean;
    ended: boolean;
    /** Whether the element carries a media error. */
    error: boolean;
    currentTime: number;
    /** The end of the furthest buffered range, in seconds; 0 where nothing is buffered. */
    bufferedEndSeconds: number;
}

export type AudioStallDecision = 'watching' | 'stalled';

/**
 * The stall decision, kept apart from React and the DOM so tests can drive it with
 * plain snapshots. One tracker watches one deck: a new source re-arms it, progress
 * (the clock moving, or the buffered end moving) restarts the wait, and a stall
 * fires once per source until progress or a new source re-arms it.
 */
export const createAudioStallTracker = (timeoutMs: number = AUDIO_STALL_TIMEOUT_MS) => {
    let watchedSrc: string | null = null;
    let lastTime = 0;
    let lastBufferedEnd = 0;
    let hasStarted = false;
    let stalledSinceMs: number | null = null;
    let fired = false;

    const observe = (snapshot: AudioStallSnapshot, nowMs: number): AudioStallDecision => {
        if (snapshot.src !== watchedSrc) {
            watchedSrc = snapshot.src;
            lastTime = snapshot.currentTime;
            lastBufferedEnd = snapshot.bufferedEndSeconds;
            hasStarted = snapshot.currentTime > 0;
            stalledSinceMs = null;
            fired = false;
        }
        // Nothing to watch, or the deck is not trying to play: the wait does not run,
        // and the baseline moves with the element so a later play does not read a seek
        // or a finished buffer as progress.
        if (!snapshot.src || snapshot.paused || snapshot.ended || snapshot.error) {
            lastTime = snapshot.currentTime;
            lastBufferedEnd = snapshot.bufferedEndSeconds;
            if (snapshot.currentTime > 0) hasStarted = true;
            stalledSinceMs = null;
            return 'watching';
        }
        if (snapshot.currentTime > 0) hasStarted = true;
        // The song has started: a stall after that is the browser's buffering, not a
        // dead address at first play, and this watchdog stays out of it.
        if (hasStarted) return 'watching';
        const progressed = snapshot.currentTime > lastTime || snapshot.bufferedEndSeconds > lastBufferedEnd;
        lastTime = snapshot.currentTime;
        lastBufferedEnd = snapshot.bufferedEndSeconds;
        if (progressed) {
            stalledSinceMs = null;
            fired = false;
            return 'watching';
        }
        if (fired) return 'watching';
        if (stalledSinceMs === null) {
            stalledSinceMs = nowMs;
            return 'watching';
        }
        if (nowMs - stalledSinceMs >= timeoutMs) {
            fired = true;
            stalledSinceMs = null;
            return 'stalled';
        }
        return 'watching';
    };

    const reset = (): void => {
        watchedSrc = null;
        lastTime = 0;
        lastBufferedEnd = 0;
        hasStarted = false;
        stalledSinceMs = null;
        fired = false;
    };

    return { observe, reset };
};

export type AudioStallTracker = ReturnType<typeof createAudioStallTracker>;

/** What the watchdog reads off the active deck once per poll. */
export const snapshotAudioStall = (element: HTMLAudioElement): AudioStallSnapshot => {
    let bufferedEndSeconds = 0;
    try {
        const buffered = element.buffered;
        if (buffered.length > 0) bufferedEndSeconds = buffered.end(buffered.length - 1);
    } catch {
        bufferedEndSeconds = 0;
    }
    return {
        src: element.currentSrc || null,
        paused: element.paused,
        ended: element.ended,
        error: element.error !== null,
        currentTime: element.currentTime,
        bufferedEndSeconds,
    };
};

type UseAudioStallWatchdogParams = {
    /** The active deck: repointed at the deck the app is listening through. */
    audioRef: RefObject<HTMLAudioElement | null>;
    /** False on the HiFi route and wherever the current song is not an online one. */
    enabled: boolean;
    /** Called once per stalled start, with the deck that stalled. */
    onStall: (audioElement: HTMLAudioElement) => void;
};

/**
 * Polls the active deck while `enabled` and calls `onStall` once when it sits at
 * 00:00 with no progress for `AUDIO_STALL_TIMEOUT_MS`. The latest `onStall` is read
 * through a ref, so the poll is not torn down and rebuilt on every render.
 */
export const useAudioStallWatchdog = ({ audioRef, enabled, onStall }: UseAudioStallWatchdogParams): void => {
    const trackerRef = useRef<AudioStallTracker | null>(null);
    trackerRef.current ??= createAudioStallTracker();
    const onStallRef = useRef(onStall);
    useEffect(() => {
        onStallRef.current = onStall;
    }, [onStall]);

    useEffect(() => {
        if (!enabled) {
            trackerRef.current?.reset();
            return undefined;
        }
        const tracker = trackerRef.current;
        if (!tracker) return undefined;
        const poll = () => {
            const element = audioRef.current;
            if (!element) return;
            if (tracker.observe(snapshotAudioStall(element), Date.now()) === 'stalled') {
                onStallRef.current(element);
            }
        };
        poll();
        const timer = setInterval(poll, AUDIO_STALL_POLL_MS);
        return () => clearInterval(timer);
    }, [audioRef, enabled]);
};
