import { describe, expect, it } from 'vitest';
import { karaokeWordFill } from '@/components/visualizer/karaoke/karaokeFill';

// test/unit/visualizer/karaokeFill.test.ts
// 卡拉OK 的逐词填色比例：没唱到是 0，唱完是 1，唱到一半是 0.5，边界都夹在 0..1 里。

describe('karaokeWordFill', () => {
    it('is 0 before the word starts', () => {
        expect(karaokeWordFill(10, 12, 9.999)).toBe(0);
        expect(karaokeWordFill(10, 12, 0)).toBe(0);
    });

    it('is 0 exactly at the word start', () => {
        expect(karaokeWordFill(10, 12, 10)).toBe(0);
    });

    it('is 1 at and after the word end', () => {
        expect(karaokeWordFill(10, 12, 12)).toBe(1);
        expect(karaokeWordFill(10, 12, 99)).toBe(1);
    });

    it('is linear in between', () => {
        expect(karaokeWordFill(10, 12, 11)).toBe(0.5);
        expect(karaokeWordFill(10, 12, 10.5)).toBe(0.25);
        expect(karaokeWordFill(10, 12, 11.5)).toBe(0.75);
    });

    it('stays inside 0..1 for any time', () => {
        for (let t = 0; t <= 20; t += 0.1) {
            const fill = karaokeWordFill(10, 12, t);
            expect(fill).toBeGreaterThanOrEqual(0);
            expect(fill).toBeLessThanOrEqual(1);
        }
    });

    it('flips from 0 to 1 at the start of a zero-length word', () => {
        expect(karaokeWordFill(10, 10, 9.999)).toBe(0);
        expect(karaokeWordFill(10, 10, 10)).toBe(0);
        expect(karaokeWordFill(10, 10, 10.001)).toBe(1);
    });

    it('flips from 0 to 1 at the start of an inverted word instead of dividing by zero', () => {
        expect(karaokeWordFill(12, 10, 11)).toBe(0);
        expect(karaokeWordFill(12, 10, 12.001)).toBe(1);
    });
});
