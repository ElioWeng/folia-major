import { describe, expect, it } from 'vitest';
import { findLatestActiveLineIndex } from '@/utils/appPlaybackHelpers';
import type { Line } from '@/types';

// test/unit/lyrics/activeLineIndex.test.ts
// findLatestActiveLineIndex is read every animation frame, so it binary-searches the last
// line that has started and only walks back over overlapping earlier lines.

const line = (startTime: number, endTime: number, renderEndTime?: number): Line => ({
    words: [],
    startTime,
    endTime,
    fullText: `line ${startTime}`,
    ...(renderEndTime === undefined ? {} : { renderHints: { rawDuration: endTime - startTime, timingClass: 'normal', renderEndTime, lineTransitionMode: 'normal', wordRevealMode: 'normal' } }),
});

describe('findLatestActiveLineIndex', () => {
    it('returns -1 with no lines or before the first line', () => {
        expect(findLatestActiveLineIndex([], 5)).toBe(-1);
        expect(findLatestActiveLineIndex([line(10, 12)], 9.99)).toBe(-1);
    });

    it('returns the line covering the time, including its exact start', () => {
        const lines = [line(0, 5), line(6, 10), line(11, 15)];
        expect(findLatestActiveLineIndex(lines, 0)).toBe(0);
        expect(findLatestActiveLineIndex(lines, 4.5)).toBe(0);
        expect(findLatestActiveLineIndex(lines, 6)).toBe(1);
        expect(findLatestActiveLineIndex(lines, 14)).toBe(2);
    });

    it('returns -1 in a gap and after the last line', () => {
        const lines = [line(0, 5), line(6, 10)];
        expect(findLatestActiveLineIndex(lines, 5.5)).toBe(-1);
        expect(findLatestActiveLineIndex(lines, 10.01)).toBe(-1);
    });

    it('keeps a line active through its render end, past its endTime', () => {
        const lines = [line(0, 5, 5.8), line(6, 10)];
        expect(findLatestActiveLineIndex(lines, 5.5)).toBe(0);
        expect(findLatestActiveLineIndex(lines, 5.81)).toBe(-1);
    });

    it('walks back to an earlier line whose render window still covers the time', () => {
        const lines = [line(0, 5, 9), line(6, 7)];
        expect(findLatestActiveLineIndex(lines, 8)).toBe(0);
        expect(findLatestActiveLineIndex(lines, 6.5)).toBe(1);
    });

    it('returns -1 for a non-finite time', () => {
        const lines = [line(0, 5), line(6, 10)];
        expect(findLatestActiveLineIndex(lines, Number.NaN)).toBe(-1);
    });

    it('does not support unsorted input: a later line that starts earlier is missed', () => {
        // Unsorted input is a caller bug, not a case this search handles: lines must arrive
        // sorted by startTime (parserCore sorts them). A linear scan would return 1 here; the
        // binary search returns -1. Pinned so a regression is visible, not silently "fixed".
        const lines = [line(100, 101), line(0, 5)];
        expect(findLatestActiveLineIndex(lines, 3)).toBe(-1);
    });

    it('skips null entries instead of throwing on malformed input', () => {
        const nullLine = null as unknown as Line;
        // A null where the search probes counts as not started, so it is never the answer.
        expect(findLatestActiveLineIndex([nullLine, line(0, 5)], 3)).toBe(-1);
        // A null between real lines is skipped on the walk back to the covering line.
        expect(findLatestActiveLineIndex([line(0, 5), nullLine, line(6, 10)], 4)).toBe(0);
        expect(findLatestActiveLineIndex([line(0, 5, 9), nullLine], 8)).toBe(0);
    });

    it('agrees with a linear scan on a long sorted song', () => {
        const lines = Array.from({ length: 200 }, (_, i) => line(i * 3, i * 3 + 2));
        const linear = (time: number): number => {
            for (let index = lines.length - 1; index >= 0; index -= 1) {
                if (time >= lines[index].startTime && time <= lines[index].endTime) return index;
            }
            return -1;
        };
        for (let time = -1; time <= 600; time += 0.7) {
            expect(findLatestActiveLineIndex(lines, time)).toBe(linear(time));
        }
    });
});
