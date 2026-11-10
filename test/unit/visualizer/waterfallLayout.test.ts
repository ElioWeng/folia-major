import { describe, expect, it } from 'vitest';
import {
    WATERFALL_ENTER_OFFSET_PX,
    WATERFALL_ENTER_SECONDS,
    WATERFALL_EXIT_OFFSET_PX,
    WATERFALL_EXIT_SECONDS,
    resolveWaterfallLinePhase,
    waterfallUpcomingOffsetPx,
    waterfallUpcomingOpacity,
} from '@/components/visualizer/waterfall/waterfallLayout';

// test/unit/visualizer/waterfallLayout.test.ts
// 瀑布歌词的行时序与落点：行在开唱前等在上方、唱时是当前行、唱完落下；等在上方的行越远越暗、越靠上。

describe('resolveWaterfallLinePhase', () => {
    it('waits above before its start time', () => {
        expect(resolveWaterfallLinePhase(10, 14, 9.999)).toBe('upcoming');
    });

    it('is active from its start time through its end time', () => {
        expect(resolveWaterfallLinePhase(10, 14, 10)).toBe('active');
        expect(resolveWaterfallLinePhase(10, 14, 12)).toBe('active');
        expect(resolveWaterfallLinePhase(10, 14, 14)).toBe('active');
    });

    it('has fallen away after its end time', () => {
        expect(resolveWaterfallLinePhase(10, 14, 14.001)).toBe('completed');
    });
});

describe('waterfallUpcomingOpacity', () => {
    it('dims the further-up lines more', () => {
        const nearest = waterfallUpcomingOpacity(0);
        const further = waterfallUpcomingOpacity(1);
        const furthest = waterfallUpcomingOpacity(2);
        expect(nearest).toBeGreaterThan(further);
        expect(further).toBeGreaterThan(furthest);
        for (const opacity of [nearest, further, furthest]) {
            expect(opacity).toBeGreaterThan(0);
            expect(opacity).toBeLessThan(1);
        }
    });

    it('never goes below the furthest dim for deep indices', () => {
        expect(waterfallUpcomingOpacity(9)).toBe(waterfallUpcomingOpacity(2));
    });
});

describe('waterfallUpcomingOffsetPx', () => {
    it('rests every waiting line above the active line, further up the dimmer', () => {
        expect(waterfallUpcomingOffsetPx(0)).toBeLessThan(0);
        expect(waterfallUpcomingOffsetPx(1)).toBeLessThan(waterfallUpcomingOffsetPx(0));
        expect(waterfallUpcomingOffsetPx(2)).toBeLessThan(waterfallUpcomingOffsetPx(1));
    });
});

describe('waterfall drop distances', () => {
    it('drops the active line in from above and falls the sung line out below', () => {
        expect(WATERFALL_ENTER_OFFSET_PX).toBeLessThan(0);
        expect(WATERFALL_EXIT_OFFSET_PX).toBeGreaterThan(0);
        expect(WATERFALL_ENTER_SECONDS).toBeGreaterThan(0);
        expect(WATERFALL_EXIT_SECONDS).toBeGreaterThan(0);
    });
});
