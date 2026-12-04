import { describe, expect, it } from 'vitest';

// test/unit/playback/syncedLyricsModel.test.ts
// The pure decisions behind SyncedLyrics: which line the clock is on, and
// when a manual scroll pauses the auto-centering.

import {
    nextManualScrollPauseUntil,
    resolveActiveLineIndex,
    shouldAutoScroll,
    SYNCED_LYRICS_MANUAL_SCROLL_PAUSE_MS,
} from '../../../src/components/app/playback/syncedLyricsModel';
import type { Line } from '../../../src/types';

const line = (startTime: number, endTime: number, fullText: string): Line => ({
    words: [],
    startTime,
    endTime,
    fullText,
});

const lines = [line(0, 5, 'one'), line(5, 9, 'two'), line(9, 14, 'three')];

describe('resolveActiveLineIndex', () => {
    it('returns -1 before the first line', () => {
        expect(resolveActiveLineIndex(lines, -0.5)).toBe(-1);
    });

    it('finds the line sounding at a time (binary search)', () => {
        expect(resolveActiveLineIndex(lines, 0)).toBe(0);
        expect(resolveActiveLineIndex(lines, 4.99)).toBe(0);
        expect(resolveActiveLineIndex(lines, 5)).toBe(1);
        expect(resolveActiveLineIndex(lines, 13.9)).toBe(2);
    });

    it('clears the highlight past the last line’s end', () => {
        expect(resolveActiveLineIndex(lines, 14)).toBe(2);
        expect(resolveActiveLineIndex(lines, 99)).toBe(-1);
    });

    it('returns -1 for no lines', () => {
        expect(resolveActiveLineIndex([], 3)).toBe(-1);
    });
});

describe('manual-scroll pause', () => {
    it('pauses auto-centering for exactly 3 seconds', () => {
        expect(SYNCED_LYRICS_MANUAL_SCROLL_PAUSE_MS).toBe(3000);
        const until = nextManualScrollPauseUntil(10000);
        expect(until).toBe(13000);
        expect(shouldAutoScroll(until, 12999)).toBe(false);
        expect(shouldAutoScroll(until, 13000)).toBe(true);
    });

    it('auto-scrolls when there was no manual scroll', () => {
        expect(shouldAutoScroll(null, 5000)).toBe(true);
    });
});
