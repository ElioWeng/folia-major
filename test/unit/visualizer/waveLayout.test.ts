import { describe, expect, it } from 'vitest';
import {
    WAVE_AMPLITUDE_PX,
    WAVE_LENGTH_CHARS,
    WAVE_PERIOD_SECONDS,
    resolveWaveActiveWordIndex,
    waveAmplitudeForIntensity,
    waveCharOffsetPx,
} from '@/components/visualizer/wave/waveLayout';
import type { Word } from '@/types';

// test/unit/visualizer/waveLayout.test.ts
// 波浪歌词的起伏与当前词：每个字按字序展开的正弦相位上下浮动、随时间推进，
// 当前唱的词由词的时间范围定，行外的时间没有当前词。

const words = (ranges: Array<[number, number]>): Word[] => ranges.map(([startTime, endTime], index) => ({
    text: `w${index}`,
    startTime,
    endTime,
}));

describe('waveCharOffsetPx', () => {
    it('rests at zero at the start of the wave', () => {
        expect(waveCharOffsetPx(0, 0)).toBeCloseTo(0, 10);
    });

    it('spreads the phase by character order', () => {
        // A quarter wavelength in, the wave is at its peak (up, so negative).
        expect(waveCharOffsetPx(WAVE_LENGTH_CHARS / 4, 0)).toBeCloseTo(-WAVE_AMPLITUDE_PX, 10);
        // Half a wavelength in, the wave is back at zero.
        expect(waveCharOffsetPx(WAVE_LENGTH_CHARS / 2, 0)).toBeCloseTo(0, 10);
        // Neighbouring characters sit at different heights on the wave.
        const offsets = [0, 1, 2].map(index => waveCharOffsetPx(index, 0));
        expect(offsets[1]).toBeLessThan(0);
        expect(new Set(offsets).size).toBe(offsets.length);
    });

    it('advances with time, one full cycle per period', () => {
        const atStart = waveCharOffsetPx(1, 0);
        expect(waveCharOffsetPx(1, WAVE_PERIOD_SECONDS)).toBeCloseTo(atStart, 10);
        expect(waveCharOffsetPx(1, WAVE_PERIOD_SECONDS / 4)).not.toBeCloseTo(atStart, 10);
    });

    it('never travels further than the amplitude', () => {
        for (let index = 0; index < WAVE_LENGTH_CHARS * 2; index += 1) {
            for (const time of [0, 0.3, 0.9, 1.5]) {
                expect(Math.abs(waveCharOffsetPx(index, time))).toBeLessThanOrEqual(WAVE_AMPLITUDE_PX + 1e-9);
            }
        }
    });

    it('repeats every wavelength along the line', () => {
        expect(waveCharOffsetPx(WAVE_LENGTH_CHARS, 0)).toBeCloseTo(waveCharOffsetPx(0, 0), 10);
        expect(waveCharOffsetPx(WAVE_LENGTH_CHARS + 2, 0.4)).toBeCloseTo(waveCharOffsetPx(2, 0.4), 10);
    });
});

describe('resolveWaveActiveWordIndex', () => {
    it('has no active word before the first word starts', () => {
        expect(resolveWaveActiveWordIndex(words([[10, 12], [12, 14]]), 9.999)).toBe(-1);
    });

    it('picks the word whose range contains the moment, boundaries included', () => {
        const line = words([[10, 12], [12, 14]]);
        expect(resolveWaveActiveWordIndex(line, 10)).toBe(0);
        expect(resolveWaveActiveWordIndex(line, 12)).toBe(0);
        expect(resolveWaveActiveWordIndex(line, 12.001)).toBe(1);
        expect(resolveWaveActiveWordIndex(line, 14)).toBe(1);
    });

    it('has no active word after the last word ends', () => {
        expect(resolveWaveActiveWordIndex(words([[10, 12]]), 14.001)).toBe(-1);
    });

    it('has no active word for an empty line', () => {
        expect(resolveWaveActiveWordIndex([], 10)).toBe(-1);
    });
});

describe('waveAmplitudeForIntensity', () => {
    it('calms the swell down and deepens it for chaotic', () => {
        expect(waveAmplitudeForIntensity('calm')).toBeLessThan(WAVE_AMPLITUDE_PX);
        expect(waveAmplitudeForIntensity('normal')).toBe(WAVE_AMPLITUDE_PX);
        expect(waveAmplitudeForIntensity('chaotic')).toBeGreaterThan(WAVE_AMPLITUDE_PX);
    });
});
