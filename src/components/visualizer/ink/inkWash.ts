// src/components/visualizer/ink/inkWash.ts
// Pure ink-wash state for the Ink lyric style: given a word's sung window and the
// current time, how far its ink has bloomed. Each word starts as a faint ink trace
// (low opacity, slightly blurred, like ink just touching paper) and washes into dense,
// sharp ink as it is sung. The renderer only writes these numbers to the DOM; it never
// recomputes them.

/** Opacity of a word that has not been sung yet: a faint ink trace. */
export const INK_UNSUNG_OPACITY = 0.16;

/** Blur of a word that has not been sung yet, in CSS px; fully sung words are sharp. */
export const INK_MAX_BLUR_PX = 2;

/** Clamps a value into 0..1. */
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

export interface InkWordState {
    /** How much of the word has been sung, 0..1. */
    washProgress: number;
    /** True once the word has started being sung. */
    isWashing: boolean;
    /** Opacity: INK_UNSUNG_OPACITY unsung, 1 fully sung. */
    opacity: number;
    /** Blur in CSS px: INK_MAX_BLUR_PX unsung, 0 fully sung. */
    blurPx: number;
}

/** How much of a word has been sung at `currentTime`, 0..1. A zero-length (or inverted)
 *  word flips from unsung to sung at its start time instead of dividing by zero. */
export const inkWashProgress = (
    wordStartTime: number,
    wordEndTime: number,
    currentTime: number,
): number => {
    if (wordEndTime > wordStartTime) {
        return clamp01((currentTime - wordStartTime) / (wordEndTime - wordStartTime));
    }
    return currentTime >= wordStartTime ? 1 : 0;
};

/** A word's ink state at `currentTime`. */
export const inkWordState = (
    wordStartTime: number,
    wordEndTime: number,
    currentTime: number,
): InkWordState => {
    const washProgress = inkWashProgress(wordStartTime, wordEndTime, currentTime);
    return {
        washProgress,
        isWashing: currentTime >= wordStartTime,
        opacity: INK_UNSUNG_OPACITY + (1 - INK_UNSUNG_OPACITY) * washProgress,
        // 0 * 2 is 0, but -0 can sneak in through the arithmetic below; normalise it so
        // toBe(0) holds and the renderer never writes a "-0px" blur.
        blurPx: INK_MAX_BLUR_PX * (1 - washProgress) || 0,
    };
};
