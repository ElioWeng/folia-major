// test/unit/visualizer/inkWash.test.ts
// 墨迹样式的晕染状态：每词按起止时间从淡墨痕（低透明度、轻微模糊）晕开到浓墨
// （不透明、清晰），未唱的字留淡痕，唱过的字留浓墨。
import { describe, expect, it } from 'vitest';
import {
    INK_MAX_BLUR_PX,
    INK_UNSUNG_OPACITY,
    inkWashProgress,
    inkWordState,
} from '@/components/visualizer/ink/inkWash';

describe('inkWashProgress', () => {
    it('is 0 before the word starts and 1 after it ends', () => {
        expect(inkWashProgress(10, 12, 9)).toBe(0);
        expect(inkWashProgress(10, 12, 10)).toBe(0);
        expect(inkWashProgress(10, 12, 12)).toBe(1);
        expect(inkWashProgress(10, 12, 20)).toBe(1);
    });

    it('moves linearly through the word', () => {
        expect(inkWashProgress(10, 12, 11)).toBeCloseTo(0.5, 10);
        expect(inkWashProgress(10, 12, 10.5)).toBeCloseTo(0.25, 10);
    });

    it('flips a zero-length word at its start instead of dividing by zero', () => {
        expect(inkWashProgress(10, 10, 9.99)).toBe(0);
        expect(inkWashProgress(10, 10, 10)).toBe(1);
    });
});

describe('inkWordState', () => {
    it('is a faint blurred trace before its word starts', () => {
        const state = inkWordState(10, 12, 9);
        expect(state.washProgress).toBe(0);
        expect(state.isWashing).toBe(false);
        expect(state.opacity).toBe(INK_UNSUNG_OPACITY);
        expect(state.blurPx).toBe(INK_MAX_BLUR_PX);
    });

    it('washes from faint and blurred to dense and sharp as it is sung', () => {
        const mid = inkWordState(10, 12, 11);
        expect(mid.washProgress).toBeCloseTo(0.5, 10);
        expect(mid.isWashing).toBe(true);
        expect(mid.opacity).toBeGreaterThan(INK_UNSUNG_OPACITY);
        expect(mid.opacity).toBeLessThan(1);
        expect(mid.blurPx).toBeGreaterThan(0);
        expect(mid.blurPx).toBeLessThan(INK_MAX_BLUR_PX);
        const sung = inkWordState(10, 12, 12);
        expect(sung.washProgress).toBe(1);
        expect(sung.opacity).toBe(1);
        expect(sung.blurPx).toBe(0);
    });

    it('never blurs past the peak, so a line never dissolves into a smear', () => {
        for (let t = 9; t <= 13; t += 0.1) {
            const state = inkWordState(10, 12, t);
            expect(state.blurPx).toBeGreaterThanOrEqual(0);
            expect(state.blurPx).toBeLessThanOrEqual(INK_MAX_BLUR_PX);
            expect(state.opacity).toBeGreaterThanOrEqual(INK_UNSUNG_OPACITY);
            expect(state.opacity).toBeLessThanOrEqual(1);
        }
    });

    it('stays dense and sharp after its word ends', () => {
        const state = inkWordState(10, 12, 20);
        expect(state.washProgress).toBe(1);
        expect(state.isWashing).toBe(true);
        expect(state.opacity).toBe(1);
        expect(state.blurPx).toBe(0);
    });

    it('still washes a zero-length word instead of dividing by zero', () => {
        const before = inkWordState(10, 10, 9.99);
        expect(before.washProgress).toBe(0);
        expect(before.opacity).toBe(INK_UNSUNG_OPACITY);
        const at = inkWordState(10, 10, 10);
        expect(at.washProgress).toBe(1);
        expect(at.opacity).toBe(1);
        expect(at.blurPx).toBe(0);
    });
});
