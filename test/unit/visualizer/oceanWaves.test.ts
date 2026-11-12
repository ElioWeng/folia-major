// test/unit/visualizer/oceanWaves.test.ts
// 海洋背景的海浪与光斑布局：同一种子每次布出同一片海，海浪在画布内起伏、光斑闪烁，
// 昼夜渐变不同。

import { describe, expect, it } from 'vitest';
import {
    buildOceanWaves,
    OCEAN_GLINT_COUNT,
    OCEAN_WAVE_LAYER_COUNT,
    oceanGlintAlpha,
    oceanWaveYOffset,
    resolveOceanGradient,
} from '@/components/visualizer/backgrounds/ocean/oceanWaves';

describe('buildOceanWaves', () => {
    it('is deterministic for the same seed', () => {
        expect(buildOceanWaves('song-a')).toEqual(buildOceanWaves('song-a'));
        expect(buildOceanWaves(42)).toEqual(buildOceanWaves(42));
    });

    it('lays out a different sea for a different seed', () => {
        expect(buildOceanWaves('song-a')).not.toEqual(buildOceanWaves('song-b'));
    });

    it('keeps every layer and glint inside the unit canvas with sane ranges', () => {
        const { layers, glints } = buildOceanWaves('song-a');
        expect(layers).toHaveLength(OCEAN_WAVE_LAYER_COUNT);
        expect(glints).toHaveLength(OCEAN_GLINT_COUNT);
        for (const layer of layers) {
            expect(layer.amplitude).toBeGreaterThanOrEqual(0.01);
            expect(layer.amplitude).toBeLessThanOrEqual(0.04);
            expect(layer.wavelength).toBeGreaterThanOrEqual(0.25);
            expect(layer.wavelength).toBeLessThanOrEqual(0.6);
            expect(layer.period).toBeGreaterThanOrEqual(4);
            expect(layer.period).toBeLessThanOrEqual(9);
            expect(layer.phase).toBeGreaterThanOrEqual(0);
            expect(layer.phase).toBeLessThan(Math.PI * 2);
            expect(layer.baseY).toBeGreaterThanOrEqual(0);
            expect(layer.baseY).toBeLessThan(1);
            expect(layer.alpha).toBeGreaterThanOrEqual(0.35);
            expect(layer.alpha).toBeLessThanOrEqual(0.75);
        }
        for (const glint of glints) {
            expect(glint.x).toBeGreaterThanOrEqual(0);
            expect(glint.x).toBeLessThan(1);
            // 光斑不高于后层波浪底（0.42）加最大振幅（0.04），波峰也不会把它顶到天上。
            expect(glint.y).toBeGreaterThanOrEqual(0.46);
            expect(glint.y).toBeLessThan(1);
            expect(glint.radius).toBeGreaterThanOrEqual(0.8);
            expect(glint.radius).toBeLessThanOrEqual(3);
            expect(glint.twinklePeriod).toBeGreaterThanOrEqual(2);
            expect(glint.twinklePeriod).toBeLessThanOrEqual(6);
            expect(glint.alpha).toBeGreaterThanOrEqual(0.2);
            expect(glint.alpha).toBeLessThanOrEqual(0.7);
        }
    });

    it('staggers the wave layers at different depths', () => {
        const { layers } = buildOceanWaves('song-a');
        const bases = layers.map(layer => layer.baseY);
        expect(new Set(bases).size).toBe(bases.length);
        for (let i = 1; i < bases.length; i += 1) {
            expect(bases[i]!).toBeGreaterThan(bases[i - 1]!);
        }
    });

    it('accepts an absent seed without throwing', () => {
        expect(buildOceanWaves(undefined).glints).toHaveLength(OCEAN_GLINT_COUNT);
    });
});

describe('oceanWaveYOffset', () => {
    it('never exceeds the layer amplitude, however long the swell runs', () => {
        const { layers } = buildOceanWaves('song-a');
        for (const layer of layers) {
            for (let t = 0; t < 60; t += 0.4) {
                for (let x = 0; x <= 1; x += 0.1) {
                    expect(Math.abs(oceanWaveYOffset(layer, x, t))).toBeLessThanOrEqual(layer.amplitude + 1e-9);
                }
            }
        }
    });

    it('repeats after one full swell period', () => {
        const { layers } = buildOceanWaves('song-a');
        for (const layer of layers) {
            expect(oceanWaveYOffset(layer, 0.3, layer.period)).toBeCloseTo(oceanWaveYOffset(layer, 0.3, 0), 10);
        }
    });

    it('varies along the canvas, so the surface is a wave and not a flat sheet', () => {
        const { layers } = buildOceanWaves('song-a');
        const layer = layers[0]!;
        const samples = [0, 0.25, 0.5, 0.75, 1].map(x => oceanWaveYOffset(layer, x, 0));
        expect(Math.max(...samples) - Math.min(...samples)).toBeGreaterThan(layer.amplitude);
    });
});

describe('oceanGlintAlpha', () => {
    it('breathes between 35% and 100% of the peak alpha', () => {
        const { glints } = buildOceanWaves('song-a');
        for (const glint of glints) {
            for (let t = 0; t < 20; t += 0.2) {
                const alpha = oceanGlintAlpha(glint, t);
                expect(alpha).toBeGreaterThanOrEqual(glint.alpha * 0.35 - 1e-9);
                expect(alpha).toBeLessThanOrEqual(glint.alpha + 1e-9);
            }
            // A full twinkle brings it back to where it started.
            expect(oceanGlintAlpha(glint, glint.twinklePeriod)).toBeCloseTo(oceanGlintAlpha(glint, 0), 10);
        }
    });
});

describe('resolveOceanGradient', () => {
    it('keeps the night sea deep and the day sea washed out', () => {
        const night = resolveOceanGradient('#0a1420', '#3a7bd5', false);
        const day = resolveOceanGradient('#0a1420', '#3a7bd5', true);
        expect(night).not.toEqual(day);
        // Night starts at the theme background itself; day lifts it toward white.
        expect(night.top).toBe('rgb(10, 20, 32)');
        expect(day.top).not.toBe('rgb(10, 20, 32)');
    });

    it('deepens toward the bottom in both day and night', () => {
        for (const isDaylight of [false, true]) {
            const gradient = resolveOceanGradient('#0a1420', '#3a7bd5', isDaylight);
            expect(gradient.bottom).not.toBe(gradient.top);
            expect(gradient.middle).not.toBe(gradient.top);
        }
    });

    it('falls back to a dark sea when the colours are not hex', () => {
        // 非 hex 主题色时背景回退到深海底色（8, 16, 32）、主色回退到浅蓝（120, 180, 220）。
        // 中间与底部由回退色按固定比例混合得出，精确值钉住回退分支不被悄悄改错。
        const night = resolveOceanGradient('#not-a-color', 'also-bad', false);
        expect(night.top).toBe('rgb(8, 16, 32)');
        expect(night.middle).toBe('rgb(36, 57, 79)');
        expect(night.bottom).toBe('rgb(70, 106, 135)');
        const day = resolveOceanGradient('#not-a-color', 'also-bad', true);
        expect(day.top).toBe('rgb(107, 112, 121)');
        expect(day.middle).toBe('rgb(30, 49, 70)');
        expect(day.bottom).toBe('rgb(53, 82, 107)');
    });
});
