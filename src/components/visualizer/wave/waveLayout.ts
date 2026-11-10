import type { Word } from '../../../types';

// src/components/visualizer/wave/waveLayout.ts
// Pure motion values for the Wave lyric style: the sine offset of one character at a given
// moment, and which word is being sung. The renderer only reads these; the bob itself is a
// CSS animation, so no per-frame React work happens while the wave travels. The CSS
// keyframes (Wave.css) hit this sine's values at the quarter points — 25% -amp, 75% +amp —
// so the animation is the same wave this function describes, not a one-sided bump.

/** Peak vertical travel of a character, in CSS px, at normal animation intensity. */
export const WAVE_AMPLITUDE_PX = 8;
/** Seconds for one full wave cycle to pass a fixed character. */
export const WAVE_PERIOD_SECONDS = 1.8;
/** How many characters one wavelength spans: the phase spreads across this many in a row. */
export const WAVE_LENGTH_CHARS = 6;

/**
 * A character's vertical offset on the wave, in CSS px: a sine whose phase spreads by
 * character order and advances with time, so the wave looks like it travels along the line.
 * Negative is up.
 */
export const waveCharOffsetPx = (
    charIndex: number,
    timeSeconds: number,
    amplitudePx: number = WAVE_AMPLITUDE_PX,
    periodSeconds: number = WAVE_PERIOD_SECONDS,
    wavelengthChars: number = WAVE_LENGTH_CHARS,
): number => {
    const phase = (charIndex / wavelengthChars) - (timeSeconds / periodSeconds);
    return -amplitudePx * Math.sin(2 * Math.PI * phase);
};

/**
 * Which word is being sung at `currentTime`, or -1 when none is: the word whose time range
 * contains the moment. A word's start time belongs to it; its end time still does.
 */
export const resolveWaveActiveWordIndex = (
    words: readonly Word[],
    currentTime: number,
): number => {
    for (let index = 0; index < words.length; index += 1) {
        const word = words[index];
        if (currentTime >= word.startTime && currentTime <= word.endTime) {
            return index;
        }
    }
    return -1;
};

/** Peak travel per animation-intensity setting: calm halves the swell, chaotic deepens it. */
export const waveAmplitudeForIntensity = (
    animationIntensity: 'calm' | 'normal' | 'chaotic',
): number => {
    if (animationIntensity === 'calm') return WAVE_AMPLITUDE_PX / 2;
    if (animationIntensity === 'chaotic') return WAVE_AMPLITUDE_PX * 1.5;
    return WAVE_AMPLITUDE_PX;
};
