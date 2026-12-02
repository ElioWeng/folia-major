// src/services/automix/tempoBend.ts
// Runs a deck at a different tempo without moving its pitch.
//
// Was an AudioWorklet on a false premise: on a media element `preservesPitch` defaults to TRUE, so
// the element's own time stretcher already corrects pitch upstream of where Web Audio taps it. We
// corrected a second time - a 0.75x bend went a fourth sharp, which is what "it goes out of tune"
// was. The file is now just that one property, made explicit rather than left to its default, plus
// the rate. Deleting the worklet also removed its module chunk and twenty milliseconds of deck latency.

import { useAudioSettingsStore } from '../../stores/useAudioSettingsStore';

/**
 * Sets a deck's tempo, pitch intact.
 *
 * `preservesPitch` is written every time, not once at setup: elements are recycled, and a rate
 * applied while it is false is an audible detune, not a tempo match. Its default is already true, so
 * this only makes the dependency explicit rather than assumed.
 *
 * The bend is relative to the listener's own playback speed (`baseRate`): a deck already running at
 * 1.25x bends to 1.25x the stretch, and a settle puts it back at 1.25x, not at 1x.
 */
export const applyTempoBend = (
    element: HTMLAudioElement,
    rate: number,
    baseRate: number = useAudioSettingsStore.getState().playbackRate,
): number => {
    if (!(rate > 0) || Math.abs(rate - 1) < 0.001) {
        resetTempoBend(element, baseRate);
        return 1;
    }
    element.preservesPitch = true;
    element.playbackRate = baseRate * rate;
    return rate;
};

/**
 * Puts a deck back at its own tempo. Part of every settle, like the gains and the tone are.
 * "Its own tempo" is the listener's playback speed, not 1x.
 */
export const resetTempoBend = (
    element: HTMLAudioElement | null,
    baseRate: number = useAudioSettingsStore.getState().playbackRate,
) => {
    if (element && element.playbackRate !== baseRate) element.playbackRate = baseRate;
};
