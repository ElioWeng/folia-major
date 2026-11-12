import { describe, expect, it } from 'vitest';
import {
    BUBBLES_LIT_SCALE,
    BUBBLES_RISE_PX,
    BUBBLES_SWAY_PX,
    BUBBLES_UNLIT_OPACITY,
    bubblesWordState,
} from '@/components/visualizer/bubbles/bubblesLayout';

// test/unit/visualizer/bubblesLayout.test.ts
// 泡泡样式的气泡布局：每词的气泡随行往上飘、左右轻晃，唱到的词变亮放大，未唱的词
// 保持小而淡。行结束时首词气泡飘到顶；靠后的词按 0.12s 错峰，行结束时仍在上升
// 途中（设计如此，错峰不影响点亮——点亮只看词起止时间）。

describe('bubblesWordState', () => {
    it('rests at the baseline before its line starts', () => {
        const state = bubblesWordState(10, 12, 0, 10, 14, 9);
        expect(state.riseProgress).toBe(0);
        expect(state.yPx).toBe(0);
        expect(state.isLit).toBe(false);
        expect(state.litProgress).toBe(0);
        expect(state.scale).toBe(1);
        expect(state.opacity).toBe(BUBBLES_UNLIT_OPACITY);
    });

    it('rises from the baseline to the full height across its line', () => {
        const atStart = bubblesWordState(10, 12, 0, 10, 14, 10);
        expect(atStart.riseProgress).toBeCloseTo(0, 10);
        expect(atStart.yPx).toBeCloseTo(0, 10);
        const atEnd = bubblesWordState(10, 12, 0, 10, 14, 14);
        expect(atEnd.riseProgress).toBeCloseTo(1, 10);
        expect(atEnd.yPx).toBeCloseTo(-BUBBLES_RISE_PX, 10);
        const mid = bubblesWordState(10, 12, 0, 10, 14, 12);
        expect(mid.riseProgress).toBeGreaterThan(0);
        expect(mid.riseProgress).toBeLessThan(1);
        expect(mid.yPx).toBeLessThan(0);
        expect(mid.yPx).toBeGreaterThan(-BUBBLES_RISE_PX);
    });

    it('leaves later words still rising when a many-word line ends', () => {
        // 10 词、3 秒的行：末词（序号 9）错峰 1.08 秒，行结束时只升到约 64%，
        // 错峰只影响上升、不影响点亮——点亮只看词起止时间。
        const last = bubblesWordState(12.5, 13, 9, 10, 13, 13);
        expect(last.riseProgress).toBeCloseTo(0.64, 10);
        expect(last.riseProgress).toBeLessThan(1);
        expect(last.litProgress).toBeCloseTo(1, 10);
    });

    it('staggers later words so the bubbles do not lift off in lockstep', () => {
        const first = bubblesWordState(10, 12, 0, 10, 14, 10.1);
        const third = bubblesWordState(10, 12, 2, 10, 14, 10.1);
        expect(third.riseProgress).toBeLessThan(first.riseProgress);
    });

    it('sways no further than its amplitude from the centre', () => {
        for (let wordIndex = 0; wordIndex < 6; wordIndex += 1) {
            for (let t = 10; t < 30; t += 0.25) {
                const state = bubblesWordState(10, 12, wordIndex, 10, 14, t);
                expect(Math.abs(state.xPx)).toBeLessThanOrEqual(BUBBLES_SWAY_PX + 1e-9);
            }
        }
    });

    it('sways neighbouring words on different phases', () => {
        const first = bubblesWordState(10, 12, 0, 10, 14, 11);
        const second = bubblesWordState(10, 12, 1, 10, 14, 11);
        expect(first.xPx).not.toBeCloseTo(second.xPx, 6);
    });

    it('lights up and grows as its word is sung', () => {
        const before = bubblesWordState(10, 12, 0, 10, 14, 9.99);
        expect(before.isLit).toBe(false);
        expect(before.litProgress).toBe(0);
        const mid = bubblesWordState(10, 12, 0, 10, 14, 11);
        expect(mid.isLit).toBe(true);
        expect(mid.litProgress).toBeCloseTo(0.5, 10);
        expect(mid.scale).toBeGreaterThan(1);
        expect(mid.scale).toBeLessThan(BUBBLES_LIT_SCALE);
        expect(mid.opacity).toBeGreaterThan(BUBBLES_UNLIT_OPACITY);
        const sung = bubblesWordState(10, 12, 0, 10, 14, 12);
        expect(sung.litProgress).toBeCloseTo(1, 10);
        expect(sung.scale).toBeCloseTo(BUBBLES_LIT_SCALE, 10);
        expect(sung.opacity).toBeCloseTo(1, 10);
    });

    it('stays lit and at full height after its line ends', () => {
        const state = bubblesWordState(10, 12, 0, 10, 14, 20);
        expect(state.isLit).toBe(true);
        expect(state.litProgress).toBe(1);
        expect(state.riseProgress).toBe(1);
        expect(state.yPx).toBe(-BUBBLES_RISE_PX);
    });

    it('still rises and lights a zero-length word instead of dividing by zero', () => {
        const before = bubblesWordState(10, 10, 0, 10, 14, 9.99);
        expect(before.isLit).toBe(false);
        expect(before.litProgress).toBe(0);
        const at = bubblesWordState(10, 10, 0, 10, 14, 10);
        expect(at.isLit).toBe(true);
        expect(at.litProgress).toBe(1);
        expect(at.riseProgress).toBeGreaterThanOrEqual(0);
        expect(at.riseProgress).toBeLessThanOrEqual(1);
    });

    it('still rises over a zero-length line instead of dividing by zero', () => {
        const state = bubblesWordState(10, 10, 0, 10, 10, 10.25);
        expect(state.riseProgress).toBeGreaterThanOrEqual(0);
        expect(state.riseProgress).toBeLessThanOrEqual(1);
        expect(state.yPx).toBeLessThanOrEqual(0);
        expect(state.yPx).toBeGreaterThanOrEqual(-BUBBLES_RISE_PX);
    });
});
