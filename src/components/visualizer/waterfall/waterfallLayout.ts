// src/components/visualizer/waterfall/waterfallLayout.ts
// Pure timing and motion values for the Waterfall lyric style: which phase a line is in at a
// given moment, how far the active line drops in from above and falls out below, and how the
// lines waiting above it dim and stack. The renderer only reads these; framer-motion plays them.

export type WaterfallLinePhase = 'upcoming' | 'active' | 'completed';

/** How far above its resting place the active line drops in from, in CSS px. */
export const WATERFALL_ENTER_OFFSET_PX = -56;
/** How far below its resting place a sung line falls as it fades out, in CSS px. */
export const WATERFALL_EXIT_OFFSET_PX = 72;
/** Seconds the active line takes to drop in. */
export const WATERFALL_ENTER_SECONDS = 0.45;
/** Seconds a sung line takes to fall away. */
export const WATERFALL_EXIT_SECONDS = 0.6;

/**
 * A line's phase at `currentTime`: before it starts it waits above, while it sings it is the
 * active line, after it ends it has fallen away. The boundaries belong to the line itself:
 * at its start time it is already active, at its end time it is still active.
 */
export const resolveWaterfallLinePhase = (
    startTime: number,
    endTime: number,
    currentTime: number,
): WaterfallLinePhase => {
    if (currentTime < startTime) return 'upcoming';
    if (currentTime <= endTime) return 'active';
    return 'completed';
};

/** How visible a waiting line is: the nearest one half-lit, each one further up dimmer. */
export const waterfallUpcomingOpacity = (index: number): number => {
    if (index <= 0) return 0.5;
    if (index === 1) return 0.28;
    return 0.16;
};

/** How far above the active line a waiting line rests, in CSS px: further up the dimmer. */
export const waterfallUpcomingOffsetPx = (index: number): number => -(20 + Math.max(0, index) * 14);
