// src/components/visualizer/bubbles/bubblesLayout.ts
// Pure bubble layout for the Bubbles lyric style: given a word's sung window, its place in
// the line and the current time, where its bubble is on screen. Every word of the current
// line rides in its own bubble, floating slowly upward while it sways side to side; the
// bubble lights up in the theme accent colour once its word starts being sung, and grows
// a little as the word is sung through. The renderer only moves DOM nodes with these
// numbers; it never recomputes them.

/** How far a bubble rises over its line, in CSS px. */
export const BUBBLES_RISE_PX = 56;

/** How far a bubble sways side to side, in CSS px. */
export const BUBBLES_SWAY_PX = 6;

/** How much bigger a fully sung bubble is than an unsung one. */
export const BUBBLES_LIT_SCALE = 1.12;

/** Opacity of a bubble whose word has not been sung yet. */
export const BUBBLES_UNLIT_OPACITY = 0.55;

/** Each word's rise lags the previous word by this many seconds, so the bubbles do not
 *  all lift off in lockstep. */
export const BUBBLES_WORD_STAGGER_SECONDS = 0.12;

const TAU = Math.PI * 2;

/** Clamps a value into 0..1. */
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

export interface BubblesWordState {
    /** How far along its rise the bubble is, 0..1. */
    riseProgress: number;
    /** Vertical offset in CSS px: 0 at the line's start, -BUBBLES_RISE_PX at its end. */
    yPx: number;
    /** Horizontal sway offset in CSS px, -BUBBLES_SWAY_PX..BUBBLES_SWAY_PX. */
    xPx: number;
    /** True once the word has started being sung. */
    isLit: boolean;
    /** How much of the word has been sung, 0..1. */
    litProgress: number;
    /** Scale: 1 unsung, up to 1 + (BUBBLES_LIT_SCALE - 1) fully sung. */
    scale: number;
    /** Opacity: BUBBLES_UNLIT_OPACITY unsung, 1 fully sung. */
    opacity: number;
}

/** A word's bubble state at `currentTime`. A zero-length (or inverted) word flips from
 *  unsung to sung at its start time instead of dividing by zero, and a zero-length (or
 *  inverted) line still gives its bubbles a short rise instead of dividing by zero. */
export const bubblesWordState = (
    wordStartTime: number,
    wordEndTime: number,
    wordIndex: number,
    lineStartTime: number,
    lineEndTime: number,
    currentTime: number,
): BubblesWordState => {
    const lineDuration = Math.max(lineEndTime - lineStartTime, 0.5);
    const riseProgress = clamp01(
        (currentTime - lineStartTime - wordIndex * BUBBLES_WORD_STAGGER_SECONDS) / lineDuration,
    );
    // Each word sways on its own slow cycle, so neighbouring bubbles drift apart.
    const swayPeriod = 2.5 + (wordIndex % 3) * 0.7;
    const swayPhase = wordIndex * 1.7;
    const xPx = BUBBLES_SWAY_PX * Math.sin(TAU * (currentTime - lineStartTime) / swayPeriod + swayPhase);
    const litProgress = wordEndTime > wordStartTime
        ? clamp01((currentTime - wordStartTime) / (wordEndTime - wordStartTime))
        : (currentTime >= wordStartTime ? 1 : 0);
    return {
        riseProgress,
        // -0 * 56 is -0, which toBe(0) rejects: normalise it to plain 0.
        yPx: -riseProgress * BUBBLES_RISE_PX || 0,
        xPx,
        isLit: currentTime >= wordStartTime,
        litProgress,
        scale: 1 + (BUBBLES_LIT_SCALE - 1) * litProgress,
        opacity: BUBBLES_UNLIT_OPACITY + (1 - BUBBLES_UNLIT_OPACITY) * litProgress,
    };
};
