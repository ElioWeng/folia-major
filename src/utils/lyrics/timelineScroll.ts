// src/utils/lyrics/timelineScroll.ts
// The scroll offset that centres one lyric row in the timeline's scroll container.

/** Clamped to the top: a row near the start of the song never scrolls past zero. */
export const resolveCenteredScrollTop = (
    containerHeight: number,
    itemOffsetTop: number,
    itemHeight: number,
): number => {
    if (!Number.isFinite(containerHeight) || !Number.isFinite(itemOffsetTop) || !Number.isFinite(itemHeight)) {
        return 0;
    }

    return Math.max(0, itemOffsetTop - containerHeight / 2 + itemHeight / 2);
};
