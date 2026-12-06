// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
    clampTouchButtonPosition,
    exceedsTouchButtonDragSlop,
    parseTouchButtonPosition,
    pxToTouchButtonPosition,
    serializeTouchButtonPosition,
    touchButtonPositionToPx,
} from '@/utils/ponder/ponderTouchButtonPosition';
import { usePonderStore } from '@/stores/usePonderStore';

// test/unit/ponder/ponderTouchButtonPosition.test.ts
// 思索触屏按钮拖动的位置：存取、夹在屏内、像素与比例互换、拖与点的分界。

afterEach(() => {
    usePonderStore.getState().setTouchButtonPosition(null);
});

describe('ponder touch button position', () => {
    it('parses a stored position and rejects junk', () => {
        expect(parseTouchButtonPosition('{"x":0.5,"y":0.25}')).toEqual({ x: 0.5, y: 0.25 });
        expect(parseTouchButtonPosition(null)).toBeNull();
        expect(parseTouchButtonPosition('')).toBeNull();
        expect(parseTouchButtonPosition('junk')).toBeNull();
        expect(parseTouchButtonPosition('{"x":"0.5","y":0.25}')).toBeNull();
        expect(parseTouchButtonPosition('[0.5,0.25]')).toBeNull();
        expect(parseTouchButtonPosition('{"x":null,"y":0.25}')).toBeNull();
    });

    it('clamps an out-of-range stored position back on screen', () => {
        expect(parseTouchButtonPosition('{"x":1.5,"y":-1}')).toEqual({ x: 1, y: 0 });
    });

    it('round-trips through storage', () => {
        const position = { x: 0.1, y: 0.9 };
        expect(parseTouchButtonPosition(serializeTouchButtonPosition(position))).toEqual(position);
    });

    it('keeps the whole button on screen', () => {
        // 390×844 的屏，按钮 48px：右、下两边各留一颗按钮。
        expect(clampTouchButtonPosition({ x: 1, y: 1 }, 390, 844)).toEqual({
            x: 1 - 48 / 390,
            y: 1 - 48 / 844,
        });
        expect(clampTouchButtonPosition({ x: -0.5, y: -0.5 }, 390, 844)).toEqual({ x: 0, y: 0 });
        expect(clampTouchButtonPosition({ x: 0.5, y: 0.5 }, 390, 844)).toEqual({ x: 0.5, y: 0.5 });
    });

    it('pins the button to the corner when the viewport is smaller than the button', () => {
        expect(clampTouchButtonPosition({ x: 0.9, y: 0.9 }, 40, 40)).toEqual({ x: 0, y: 0 });
    });

    it('converts fractions and pixels both ways', () => {
        expect(touchButtonPositionToPx({ x: 0.5, y: 0.25 }, 400, 800)).toEqual({ left: 200, top: 200 });
        expect(touchButtonPositionToPx({ x: 1, y: 1 }, 400, 800)).toEqual({ left: 352, top: 752 });
        expect(pxToTouchButtonPosition(200, 200, 400, 800)).toEqual({ x: 0.5, y: 0.25 });
        expect(pxToTouchButtonPosition(9999, 9999, 400, 800)).toEqual({ x: 1 - 48 / 400, y: 1 - 48 / 800 });
    });

    it('treats a move past 6px as a drag', () => {
        expect(exceedsTouchButtonDragSlop(3, 4)).toBe(false);
        expect(exceedsTouchButtonDragSlop(6, 0)).toBe(false);
        expect(exceedsTouchButtonDragSlop(0, 7)).toBe(true);
        expect(exceedsTouchButtonDragSlop(5, 5)).toBe(true);
    });

    it('saves a dragged position and clears it back to the default', () => {
        const store = usePonderStore.getState();
        expect(store.touchButtonPosition).toBeNull();
        store.setTouchButtonPosition({ x: 0.5, y: 0.25 });
        expect(usePonderStore.getState().touchButtonPosition).toEqual({ x: 0.5, y: 0.25 });
        expect(localStorage.getItem('ponder_touch_button_position')).toBe('{"x":0.5,"y":0.25}');
        store.setTouchButtonPosition(null);
        expect(usePonderStore.getState().touchButtonPosition).toBeNull();
        expect(localStorage.getItem('ponder_touch_button_position')).toBeNull();
    });
});
