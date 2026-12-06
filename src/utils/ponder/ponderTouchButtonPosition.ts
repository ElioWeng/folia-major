// src/utils/ponder/ponderTouchButtonPosition.ts
// 思索触屏按钮拖动的位置：视口比例 + 纯换算，不碰 DOM、不碰 store，单测直接测它。
//
// 位置存的是按钮左上角在视口里的比例（0..1），不是像素：横竖屏换了、窗口变了，
// 同一个比例还是落在屏内同一处；像素存下来，换个小屏就可能掉出去。

/** 按钮的边长，px：和 PagePonderTouchButton 里 h-12 w-12 是同一颗按钮。 */
export const PONDER_TOUCH_BUTTON_SIZE_PX = 48;

/** 按下到松开挪了这么多就是拖，不算点：和速记簿的 CLICK_SLOP_PX 同一条线。 */
export const PONDER_TOUCH_BUTTON_DRAG_SLOP_PX = 6;

/** 按钮左上角在视口里的位置，x、y 都是 0..1 的比例。 */
export type PonderTouchButtonPosition = { x: number; y: number };

/** 存下来的位置：坏的、缺的、越界的一律当作没存过（回右上角默认位）。 */
export const parseTouchButtonPosition = (raw: string | null): PonderTouchButtonPosition | null => {
    if (typeof raw !== 'string' || raw.trim() === '') {
        return null;
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return null;
    }
    if (typeof parsed !== 'object' || parsed === null) {
        return null;
    }
    const { x, y } = parsed as { x?: unknown; y?: unknown };
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
        return null;
    }
    return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
};

/** 位置写回本机：只存两个比例，不存像素。 */
export const serializeTouchButtonPosition = (position: PonderTouchButtonPosition): string => (
    JSON.stringify({ x: position.x, y: position.y })
);

/** 整个按钮留在视口里：右、下两边各留一颗按钮的尺寸。视口比按钮还小就贴到 0。 */
export const clampTouchButtonPosition = (
    position: PonderTouchButtonPosition,
    viewportWidth: number,
    viewportHeight: number,
): PonderTouchButtonPosition => {
    const maxX = Math.max(0, 1 - PONDER_TOUCH_BUTTON_SIZE_PX / viewportWidth);
    const maxY = Math.max(0, 1 - PONDER_TOUCH_BUTTON_SIZE_PX / viewportHeight);
    return {
        x: Math.min(maxX, Math.max(0, position.x)),
        y: Math.min(maxY, Math.max(0, position.y)),
    };
};

/** 比例换成摆在哪的像素（已经夹过，按钮不会出界）。 */
export const touchButtonPositionToPx = (
    position: PonderTouchButtonPosition,
    viewportWidth: number,
    viewportHeight: number,
): { left: number; top: number } => {
    const clamped = clampTouchButtonPosition(position, viewportWidth, viewportHeight);
    return { left: clamped.x * viewportWidth, top: clamped.y * viewportHeight };
};

/** 像素换回比例（拖动时按住的那一点算）：同样夹过。 */
export const pxToTouchButtonPosition = (
    left: number,
    top: number,
    viewportWidth: number,
    viewportHeight: number,
): PonderTouchButtonPosition => clampTouchButtonPosition(
    { x: left / viewportWidth, y: top / viewportHeight },
    viewportWidth,
    viewportHeight,
);

/** 按下到松开挪了这么多就是拖：松开之后那一下 click 不开思索。 */
export const exceedsTouchButtonDragSlop = (dx: number, dy: number): boolean => (
    Math.hypot(dx, dy) > PONDER_TOUCH_BUTTON_DRAG_SLOP_PX
);
