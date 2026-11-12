// src/components/visualizer/danmaku/danmakuLayout.test.ts
// 弹幕样式的飞行布局：每行在开唱前从右进场、唱完时从左离场，行与行走不同的轨道，
// 当前行放大高亮、其余行半透明，离场时淡出。

import { describe, expect, it } from 'vitest';
import {
    DANMAKU_TRACK_COUNT,
    DANMAKU_TRAVEL_LEAD_SECONDS,
    danmakuLineState,
    danmakuTrackForLine,
    danmakuTrackTopPercent,
    danmakuVisibleLineIndices,
} from '@/components/visualizer/danmaku/danmakuLayout';

const lines = [
    { startTime: 10, endTime: 14 },
    { startTime: 14, endTime: 18 },
    { startTime: 18, endTime: 22 },
];

describe('danmakuTrackForLine', () => {
    it('spreads lines across the tracks and wraps around', () => {
        expect(danmakuTrackForLine(0)).toBe(0);
        expect(danmakuTrackForLine(1)).toBe(1);
        expect(danmakuTrackForLine(DANMAKU_TRACK_COUNT - 1)).toBe(DANMAKU_TRACK_COUNT - 1);
        expect(danmakuTrackForLine(DANMAKU_TRACK_COUNT)).toBe(0);
        expect(danmakuTrackForLine(DANMAKU_TRACK_COUNT + 2)).toBe(2);
    });

    it('keeps neighbouring lines on different tracks', () => {
        for (let i = 0; i < 20; i += 1) {
            expect(danmakuTrackForLine(i)).not.toBe(danmakuTrackForLine(i + 1));
        }
    });
});

describe('danmakuTrackTopPercent', () => {
    it('keeps every track inside the lyric area and apart from the others', () => {
        const tops = Array.from({ length: DANMAKU_TRACK_COUNT }, (_, track) => danmakuTrackTopPercent(track));
        for (const top of tops) {
            expect(top).toBeGreaterThanOrEqual(0);
            expect(top).toBeLessThanOrEqual(85);
        }
        for (let i = 1; i < tops.length; i += 1) {
            expect(tops[i]! - tops[i - 1]!).toBeGreaterThanOrEqual(10);
        }
    });
});

describe('danmakuLineState', () => {
    it('is off screen before its lead-in and after its sung window', () => {
        expect(danmakuLineState(10, 14, 0, 0, 10 - DANMAKU_TRAVEL_LEAD_SECONDS - 0.01)).toBeNull();
        expect(danmakuLineState(10, 14, 0, 0, 14.01)).toBeNull();
    });

    it('flies from the right edge to the left edge across its travel', () => {
        const atStart = danmakuLineState(10, 14, 0, 0, 10 - DANMAKU_TRAVEL_LEAD_SECONDS)!;
        expect(atStart.progress).toBeCloseTo(0, 10);
        expect(atStart.xVw).toBeCloseTo(110, 10);
        const atEnd = danmakuLineState(10, 14, 0, 0, 14)!;
        expect(atEnd.progress).toBeCloseTo(1, 10);
        expect(atEnd.xVw).toBeCloseTo(-120, 10);
        const mid = danmakuLineState(10, 14, 0, 0, 11)!;
        expect(mid.progress).toBeGreaterThan(0);
        expect(mid.progress).toBeLessThan(1);
        expect(mid.xVw).toBeLessThan(atStart.xVw);
        expect(mid.xVw).toBeGreaterThan(atEnd.xVw);
    });

    it('enlarges and highlights the current line and dims the rest', () => {
        const current = danmakuLineState(10, 14, 0, 0, 11)!;
        expect(current.isCurrent).toBe(true);
        expect(current.scale).toBeGreaterThan(1);
        const other = danmakuLineState(10, 14, 0, 1, 11)!;
        expect(other.isCurrent).toBe(false);
        expect(other.scale).toBe(1);
        expect(other.opacity).toBeLessThan(current.opacity);
    });

    it('fades in at entry and fades out as it leaves', () => {
        const entering = danmakuLineState(10, 14, 0, 0, 10 - DANMAKU_TRAVEL_LEAD_SECONDS + 0.01)!;
        expect(entering.opacity).toBeLessThan(0.5);
        const leaving = danmakuLineState(10, 14, 0, 0, 13.99)!;
        expect(leaving.opacity).toBeLessThan(0.5);
        const midFlight = danmakuLineState(10, 14, 0, 0, 11)!;
        expect(midFlight.opacity).toBeCloseTo(1, 10);
    });

    it('rides the track of its line index', () => {
        const state = danmakuLineState(10, 14, 3, 0, 11)!;
        expect(state.track).toBe(danmakuTrackForLine(3));
        expect(state.topPercent).toBe(danmakuTrackTopPercent(3));
    });

    it('still flies a zero-length line instead of dividing by zero', () => {
        const state = danmakuLineState(10, 10, 0, 0, 10);
        expect(state).not.toBeNull();
        expect(state!.progress).toBeGreaterThanOrEqual(0);
        expect(state!.progress).toBeLessThanOrEqual(1);
    });
});

describe('danmakuVisibleLineIndices', () => {
    it('shows the line being sung and the next one already flying in', () => {
        // At 13s the first line is mid-flight; the second starts flying in at 12s.
        expect(danmakuVisibleLineIndices(lines, 0, 13)).toEqual([0, 1]);
    });

    it('shows nothing before the first lead-in', () => {
        expect(danmakuVisibleLineIndices(lines, -1, 0)).toEqual([]);
    });

    it('shows nothing after the last line has left', () => {
        expect(danmakuVisibleLineIndices(lines, 2, 30)).toEqual([]);
    });

    it('honours a custom end-time resolver instead of the raw endTime', () => {
        // 行 0 原始 endTime 14 秒；解析器把终点延后 5 秒，15 秒时行 0 仍可见；
        // 不用解析器时 15 秒只剩行 1 在飞。
        expect(danmakuVisibleLineIndices(lines, 0, 15)).toEqual([1]);
        expect(danmakuVisibleLineIndices(lines, 0, 15, line => line.endTime + 5)).toEqual([0, 1]);
    });
});
