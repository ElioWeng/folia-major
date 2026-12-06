// src/components/app/scratchpad/scratchpadEdgePosition.ts
// 左缘把手拖动的换算：手指的 Y 换成设置里的「悬浮标签高度」（0..1）。纯换算，不碰 DOM，单测直接测它。
//
// 0..1 和 CSS 里 .scratchpad-edge 的 top 算式是同一条：
//   top = 72px + position * (100vh - 72px - 24px - 把手高度)
// 0 是最上面（标题栏之下），1 是贴近窗口底部（离底 24px）。

// 把手顶上离窗口顶的距离，px；把手底下离窗口底的距离，px：和 scratchpad.css 同一组数，改一边记得改另一边。
export const SCRATCHPAD_EDGE_TOP_PX = 72;
export const SCRATCHPAD_EDGE_BOTTOM_PX = 24;

/** 按下到松开挪了这么多就是拖，不算点：和 ScratchpadHost 的 CLICK_SLOP_PX 同一条线。 */
export const SCRATCHPAD_EDGE_DRAG_SLOP_PX = 6;

/**
 * 手指的 Y 换成 0..1 的高度，夹在屏内。
 *
 * grabOffsetY 是按住那一点离把手顶的距离：拖动时把手顶跟着手指走，按住哪就还按住哪，
 * 不会一拖就跳到手指底下。edgeHeight 量的是把手当时的实际高度（CSS 里 clamp 出来的那一个）。
 */
export const pointerYToEdgePosition = (
    clientY: number,
    grabOffsetY: number,
    viewportHeight: number,
    edgeHeight: number,
): number => {
    const range = viewportHeight - SCRATCHPAD_EDGE_TOP_PX - SCRATCHPAD_EDGE_BOTTOM_PX - edgeHeight;
    if (!Number.isFinite(range) || range <= 0) {
        return 0;
    }
    const top = clientY - grabOffsetY;
    return Math.min(1, Math.max(0, (top - SCRATCHPAD_EDGE_TOP_PX) / range));
};

/** 0..1 的高度换回把手顶离窗口顶的像素（和 CSS 的 top 算式同一条）。 */
export const edgePositionToTop = (position: number, viewportHeight: number, edgeHeight: number): number => (
    SCRATCHPAD_EDGE_TOP_PX
    + Math.min(1, Math.max(0, position)) * (viewportHeight - SCRATCHPAD_EDGE_TOP_PX - SCRATCHPAD_EDGE_BOTTOM_PX - edgeHeight)
);

/** 按下到松开挪了这么多就是拖：松开之后那一下 click 不开关抽屉。 */
export const exceedsEdgeDragSlop = (dx: number, dy: number): boolean => (
    Math.hypot(dx, dy) > SCRATCHPAD_EDGE_DRAG_SLOP_PX
);
