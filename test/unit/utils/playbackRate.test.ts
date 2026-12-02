import { describe, expect, it } from 'vitest';
import { formatPlaybackRate, nextPlaybackRate, resolvePlaybackRate } from '../../../src/utils/playbackRate';

// test/unit/utils/playbackRate.test.ts
// 播放速度的档位：只认六档，存坏了回原速；循环顺序是 1 → 1.25 → 1.5 → 2 → 0.5 → 0.75 → 1。

describe('resolvePlaybackRate', () => {
    it('accepts every listed rate', () => {
        for (const rate of [0.5, 0.75, 1, 1.25, 1.5, 2]) {
            expect(resolvePlaybackRate(rate)).toBe(rate);
        }
    });

    it('falls back to 1× for anything else', () => {
        expect(resolvePlaybackRate(1.3)).toBe(1);
        expect(resolvePlaybackRate(0)).toBe(1);
        expect(resolvePlaybackRate(Number.NaN)).toBe(1);
        expect(resolvePlaybackRate('1')).toBe(1);
        expect(resolvePlaybackRate(undefined)).toBe(1);
        expect(resolvePlaybackRate(null)).toBe(1);
    });
});

describe('nextPlaybackRate', () => {
    it('cycles through the six rates and back to 1×', () => {
        expect([1, 1.25, 1.5, 2, 0.5, 0.75].map(nextPlaybackRate)).toEqual([1.25, 1.5, 2, 0.5, 0.75, 1]);
    });

    it('steps from 1× when the stored rate is invalid', () => {
        expect(nextPlaybackRate(1.3)).toBe(1.25);
    });
});

describe('formatPlaybackRate', () => {
    it('writes the rate with a multiplication sign', () => {
        expect(formatPlaybackRate(1)).toBe('1×');
        expect(formatPlaybackRate(1.25)).toBe('1.25×');
        expect(formatPlaybackRate(0.75)).toBe('0.75×');
    });

    it('falls back to 1× for an invalid rate', () => {
        expect(formatPlaybackRate(3)).toBe('1×');
    });
});
