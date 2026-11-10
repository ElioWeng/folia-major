import type { GraphemeTiming } from '../../../utils/lyrics/graphemeTiming';

// src/components/visualizer/typewriter/typewriterLayout.ts
// Pure reveal progress for the Typewriter lyric style: how many graphemes of the active line
// have been typed at a given moment. The renderer only reads this; the caret is CSS.

/**
 * How many graphemes of a line timeline have started by `currentTime`: a grapheme counts as
 * typed once its own start time is reached, so the count only moves at grapheme boundaries
 * and never rewinds unless the song seeks back. The timeline is not assumed to be sorted
 * by start time, so every entry is checked instead of stopping at the first unstarted one.
 */
export const countTypedGraphemes = (
    timeline: readonly GraphemeTiming[],
    currentTime: number,
): number => {
    let typed = 0;
    for (const timing of timeline) {
        if (timing.startTime <= currentTime) {
            typed += 1;
        }
    }
    return typed;
};
