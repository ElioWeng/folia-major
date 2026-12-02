import { describe, expect, it } from 'vitest';
import { resolveCenteredScrollTop } from '@/utils/lyrics/timelineScroll';

// test/unit/lyrics/timelineScroll.test.ts
// The timeline centres the active row; rows near the top clamp to zero instead of scrolling past it.

describe('resolveCenteredScrollTop', () => {
    it('centres a row in the middle of the list', () => {
        expect(resolveCenteredScrollTop(400, 500, 60)).toBe(330);
    });

    it('clamps to zero for a row near the top', () => {
        expect(resolveCenteredScrollTop(400, 100, 60)).toBe(0);
        expect(resolveCenteredScrollTop(400, 0, 60)).toBe(0);
    });

    it('returns zero when a measurement is not finite', () => {
        expect(resolveCenteredScrollTop(Number.NaN, 500, 60)).toBe(0);
        expect(resolveCenteredScrollTop(400, Number.POSITIVE_INFINITY, 60)).toBe(0);
    });
});
