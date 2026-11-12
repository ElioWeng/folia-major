// src/components/visualizer/karaoke/karaokeFill.ts
// Pure fill ratio for the Karaoke lyric style: how much of one word has been sung at a
// given moment. The renderer clips the accent-coloured layer of the word to this fraction,
// so the colour sweeps across the word left to right (right to left in RTL) as it is sung.

/**
 * How much of a word has been sung at `currentTime`, 0..1: 0 before the word starts,
 * 1 once it ends, linear in between. A zero-length (or inverted) word flips from 0 to 1
 * at its start time instead of dividing by zero.
 */
export const karaokeWordFill = (
    wordStartTime: number,
    wordEndTime: number,
    currentTime: number,
): number => {
    if (currentTime <= wordStartTime) return 0;
    if (currentTime >= wordEndTime) return 1;
    return (currentTime - wordStartTime) / (wordEndTime - wordStartTime);
};
