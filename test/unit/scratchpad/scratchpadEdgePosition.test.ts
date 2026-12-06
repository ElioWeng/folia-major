import { describe, expect, it } from 'vitest';
import {
    edgePositionToTop,
    exceedsEdgeDragSlop,
    pointerYToEdgePosition,
} from '@/components/app/scratchpad/scratchpadEdgePosition';

// test/unit/scratchpad/scratchpadEdgePosition.test.ts
// 速记簿左缘把手拖动的换算：手指的 Y 换成 0..1 的「悬浮标签高度」，和 CSS 的 top 算式同一条。

describe('scratchpad edge drag position', () => {
    // 800 高的窗口、120 高的把手：能走的范围是 800 - 72 - 24 - 120 = 584，
    // 顶在 72px，底在 72 + 584 = 656px。
    const viewportHeight = 800;
    const edgeHeight = 120;

    it('maps the top of the travel to 0 and the bottom to 1', () => {
        // 按住把手中点（离顶 60px）拖到顶、拖到底。
        expect(pointerYToEdgePosition(72 + 60, 60, viewportHeight, edgeHeight)).toBe(0);
        expect(pointerYToEdgePosition(656 + 60, 60, viewportHeight, edgeHeight)).toBe(1);
    });

    it('keeps the grab point under the finger halfway down', () => {
        // 一半：把手顶在 72 + 292 = 364，手指在 364 + 60 = 424。
        expect(pointerYToEdgePosition(424, 60, viewportHeight, edgeHeight)).toBeCloseTo(0.5, 10);
    });

    it('clamps past both ends', () => {
        expect(pointerYToEdgePosition(-100, 60, viewportHeight, edgeHeight)).toBe(0);
        expect(pointerYToEdgePosition(9999, 60, viewportHeight, edgeHeight)).toBe(1);
    });

    it('returns 0 when there is no room to travel', () => {
        expect(pointerYToEdgePosition(400, 60, 100, 120)).toBe(0);
    });

    it('round-trips through the CSS top formula', () => {
        for (const position of [0, 0.25, 0.5, 0.75, 1]) {
            const top = edgePositionToTop(position, viewportHeight, edgeHeight);
            // 手指按在把手中点，顶就是 top。
            expect(pointerYToEdgePosition(top + edgeHeight / 2, edgeHeight / 2, viewportHeight, edgeHeight)).toBeCloseTo(position, 10);
        }
    });

    it('treats a move past 6px as a drag', () => {
        expect(exceedsEdgeDragSlop(3, 4)).toBe(false);
        expect(exceedsEdgeDragSlop(6, 0)).toBe(false);
        expect(exceedsEdgeDragSlop(0, 7)).toBe(true);
        expect(exceedsEdgeDragSlop(5, 5)).toBe(true);
    });
});
