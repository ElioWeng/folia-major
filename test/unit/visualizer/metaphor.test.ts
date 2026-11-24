import React from 'react';
import { motionValue } from 'framer-motion';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEFAULT_THEME } from '@/services/baseThemes';
import { BUILTIN_VISUALIZER_MODES } from '@/types/visualizerModes';
import { VISUALIZER_REGISTRY, getVisualizerRegistryEntry } from '@/components/visualizer/registry';
import VisualizerMetaphor from '@/components/visualizer/metaphor/VisualizerMetaphor';
import MetaphorSettingsPanel from '@/components/visualizer/metaphor/MetaphorSettingsPanel';
import { normalizeMetaphorTuning } from '@/components/visualizer/metaphor/tuning';
import { DEFAULT_METAPHOR_TUNING, METAPHOR_LIMITS } from '@/components/visualizer/metaphor/types';
import {
    compileMetaphorProgram,
    findMetaphorCue,
    findMetaphorShot,
    resolveMetaphorCueTime,
    type MetaphorProgram,
} from '@/components/visualizer/metaphor/metaphorProgram';
import {
    resolveMetaphorMelt,
    resolveMetaphorReveal,
    resolveMetaphorTransitionFx,
} from '@/components/visualizer/metaphor/metaphorCamera';
import type { Line } from '@/types';
import { BEAT_EFFECT_IDS } from '@/services/beatFx/beatEffects';

// test/unit/visualizer/metaphor.test.ts
// Pins the Metaphor (隐喻) lyric style: registry entry, builtin list, tuning
// normalization, and that the React shell renders without a runtime.
describe('Metaphor visualizer', () => {
    it('is registered with its label, order, glyph and beat effect', () => {
        const entry = getVisualizerRegistryEntry('metaphor');

        expect(entry.mode).toBe('metaphor');
        expect(entry.order).toBe(29.5);
        expect(entry.labelKey).toBe('ui.visualizerMetaphor');
        expect(entry.labelFallback).toBe('隐喻');
        expect(entry.background).toBe(false);
        expect(entry.command?.title).toBe('Visualizer: Metaphor');
        expect(entry.command?.keywords).toContain('隐喻');
        expect(entry.glyph).not.toBeNull();
        expect(entry.beatEffects?.map(effect => effect.id)).toContain(BEAT_EFFECT_IDS.metaphorAnnihilation);
        expect(VISUALIZER_REGISTRY.map(item => item.mode)).toContain('metaphor');
    });

    it('extends the builtin mode list from 25 to 26', () => {
        expect(BUILTIN_VISUALIZER_MODES).toContain('metaphor');
        expect(BUILTIN_VISUALIZER_MODES).toHaveLength(26);
    });

    it('normalizes stored tuning: defaults, clamping and wrong types', () => {
        expect(normalizeMetaphorTuning(undefined)).toEqual(DEFAULT_METAPHOR_TUNING);
        expect(normalizeMetaphorTuning({})).toEqual(DEFAULT_METAPHOR_TUNING);
        expect(normalizeMetaphorTuning({
            cutPace: 99, cameraMotion: -1, flow: 1.5, blobs: 2, halftone: 0.1, grain: 2,
            negative: 'yes', flip: true, keywordColors: false, transitions: true,
        })).toEqual({
            ...DEFAULT_METAPHOR_TUNING,
            cutPace: 2, cameraMotion: 0, flow: 1.5, blobs: 2, halftone: 0.5, grain: 2,
            negative: true, flip: true, keywordColors: false, transitions: true,
        });
    });

    it('renders the shell and host without starting the three.js runtime', () => {
        const markup = renderToStaticMarkup(React.createElement(VisualizerMetaphor, {
            metaphorTuning: DEFAULT_METAPHOR_TUNING,
            currentTime: motionValue(0),
            currentLineIndex: -1,
            lines: [],
            theme: DEFAULT_THEME,
            audioPower: motionValue(0),
            audioBands: {
                bass: motionValue(0),
                lowMid: motionValue(0),
                mid: motionValue(0),
                vocal: motionValue(0),
                treble: motionValue(0),
            },
            onBack: () => undefined,
        }));

        expect(markup).toContain('overflow-hidden');
        expect(markup).toContain('aria-hidden="true"');
    });

    it('renders the settings panel with all three groups', () => {
        const markup = renderToStaticMarkup(React.createElement(MetaphorSettingsPanel, {
            t: (key: string) => key,
            isDaylight: true,
            theme: DEFAULT_THEME,
            controlCardBg: '',
            rangeInputClass: '',
            tuning: DEFAULT_METAPHOR_TUNING,
            onTuningChange: () => undefined,
            settings: {} as never,
        }));

        // Group titles go through the real i18n (Camera / Ink / Rendering); row labels use the passed t.
        expect(markup).toContain('>Camera</h3>');
        expect(markup).toContain('>Ink</h3>');
        expect(markup).toContain('>Rendering</h3>');
        expect(markup).toContain('options.metaphorCutPace');
        expect(markup).toContain('options.metaphorFlip');
        expect(markup).toContain('options.metaphorGrain');
    });
});

describe('Metaphor program (cutting) and tuning defaults', () => {
    const lines: Line[] = [
        {
            words: [
                { text: '春', startTime: 10, endTime: 10.5 },
                { text: '风', startTime: 10.6, endTime: 11.1 },
                { text: '绿', startTime: 11.2, endTime: 11.7 },
            ],
            startTime: 10, endTime: 12, fullText: '春风绿',
        },
        {
            words: [
                { text: '明', startTime: 30, endTime: 30.5 },
                { text: '月', startTime: 30.6, endTime: 31.1 },
            ],
            startTime: 30, endTime: 32, fullText: '明月',
        },
    ];
    const options = { seed: 'metaphor-test', cutPace: 1, negative: false, transitions: false, intensity: 'normal' as const };

    it('pins the tuning defaults and limits', () => {
        expect(DEFAULT_METAPHOR_TUNING).toMatchObject({
            cutPace: 1, cameraMotion: 1, flow: 1, blobs: 1, halftone: 1, grain: 1,
            negative: true, flip: false, keywordColors: false, transitions: true,
        });
        expect(METAPHOR_LIMITS.cutPace).toEqual({ min: 0.4, max: 2 });
        expect(METAPHOR_LIMITS.cameraMotion).toEqual({ min: 0, max: 2 });
    });

    it('compiles the same program for the same seed, with sung cues in order', () => {
        const first = compileMetaphorProgram(lines, options);
        expect(compileMetaphorProgram(lines, options)).toEqual(first);
        const sung = first.cues.filter(cue => cue.lineIndex >= 0);
        expect(sung.map(cue => cue.lineIndex)).toEqual([0, 1]);
        expect(sung[0].singStart).toBe(10);
        expect(sung[1].singStart).toBe(30);
    });

    it('tiles every sung cue with contiguous shots and hard cuts when transitions are off', () => {
        const { cues } = compileMetaphorProgram(lines, options);
        for (const cue of cues) {
            expect(cue.transition).toBe('cut');
            expect(cue.shots.length).toBeGreaterThan(0);
            expect(cue.shots[0].start).toBe(cue.start);
            // A looping cue only tiles one loop, not to its endless end.
            expect(cue.shots.at(-1)!.end).toBe(cue.loop > 0 ? cue.start + cue.loop : cue.end);
            cue.shots.forEach((shot, index) => {
                expect(shot.end).toBeGreaterThan(shot.start);
                if (index > 0) expect(shot.start).toBe(cue.shots[index - 1].end);
            });
        }
    });

    it('cuts more when the pace is faster', () => {
        const slow = compileMetaphorProgram(lines, { ...options, cutPace: 0.4 });
        const fast = compileMetaphorProgram(lines, { ...options, cutPace: 2 });
        const shots = (program: MetaphorProgram) => program.cues.reduce((sum, cue) => sum + cue.shots.length, 0);
        expect(shots(fast)).toBeGreaterThanOrEqual(shots(slow));
        expect(shots(fast)).toBeGreaterThan(shots(slow));
    });

    it('finds the cue and the shot a time falls in, and folds a looping cue', () => {
        const program = compileMetaphorProgram(lines, options);
        const sung = program.cues.findIndex(cue => cue.lineIndex === 0);
        expect(findMetaphorCue(program, 11)).toBe(sung);
        expect(findMetaphorCue(program, 0)).toBe(0);
        const cue = program.cues[sung];
        expect(findMetaphorShot(cue, cue.start)).toBe(cue.shots[0]);
        const last = cue.shots.at(-1)!;
        expect(findMetaphorShot(cue, last.start)).toBe(last);
        const looping = program.cues.find(entry => entry.loop > 0)!;
        expect(resolveMetaphorCueTime(looping, looping.start + looping.loop + 2)).toBe(looping.start + 2);
        expect(resolveMetaphorCueTime(cue, cue.start + 1)).toBe(cue.start + 1);
    });

    it('reveals a line in half a second and melts it only once its tail runs', () => {
        const program = compileMetaphorProgram(lines, options);
        const cue = program.cues.find(entry => entry.lineIndex === 0)!;
        expect(resolveMetaphorReveal(cue, cue.start)).toBe(0);
        expect(resolveMetaphorReveal(cue, cue.start + 0.5)).toBe(1);
        expect(resolveMetaphorMelt(cue, cue.singEnd)).toBe(0);
        expect(resolveMetaphorMelt(cue, cue.end)).toBe(1);
        const interlude = program.cues.find(entry => entry.lineIndex < 0)!;
        expect(resolveMetaphorMelt(interlude, interlude.end)).toBe(0);
    });

    it('adds no flood when transitions are off', () => {
        const program = compileMetaphorProgram(lines, options);
        const out = { flood: 0 };
        expect(resolveMetaphorTransitionFx(program, 1, program.cues[1].start + 0.1, out)).toBe(out);
        expect(out.flood).toBe(0);
    });
});
