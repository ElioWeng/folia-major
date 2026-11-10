import { describe, expect, it } from 'vitest';
import {
    AURORA_BAND_COUNT,
    auroraBandAlpha,
    auroraBandOffset,
    buildAuroraBands,
} from '@/components/visualizer/backgrounds/aurora/auroraBands';

// test/unit/visualizer/auroraBands.test.ts
// 极光背景的光带布局：同一种子每次布出同一片极光，光带都在天空上半部，摆动缓慢、
// 幅度有界，呼吸亮度既不全灭也不死亮，漂移按周期重复。

describe('buildAuroraBands', () => {
    it('is deterministic for the same seed', () => {
        expect(buildAuroraBands('song-a')).toEqual(buildAuroraBands('song-a'));
        expect(buildAuroraBands(42)).toEqual(buildAuroraBands(42));
    });

    it('lays out a different sky for a different seed', () => {
        expect(buildAuroraBands('song-a')).not.toEqual(buildAuroraBands('song-b'));
    });

    it('keeps every band in the upper sky with a sane shape and a slow drift', () => {
        const bands = buildAuroraBands('song-a');
        expect(bands).toHaveLength(AURORA_BAND_COUNT);
        for (const band of bands) {
            expect(band.baseY).toBeGreaterThanOrEqual(0.06);
            expect(band.baseY).toBeLessThanOrEqual(0.42);
            expect(band.amplitude).toBeGreaterThanOrEqual(0.015);
            expect(band.amplitude).toBeLessThanOrEqual(0.065);
            expect(band.waves).toBeGreaterThanOrEqual(1);
            expect(band.waves).toBeLessThanOrEqual(3);
            expect(band.period).toBeGreaterThanOrEqual(18);
            expect(band.period).toBeLessThanOrEqual(40);
            expect(band.phase).toBeGreaterThanOrEqual(0);
            expect(band.phase).toBeLessThan(Math.PI * 2);
            expect(band.thickness).toBeGreaterThanOrEqual(0.06);
            expect(band.thickness).toBeLessThanOrEqual(0.16);
        }
    });

    it('alternates the accent colour across bands', () => {
        const bands = buildAuroraBands('song-a');
        expect(bands.filter(band => band.accent)).toHaveLength(Math.ceil(AURORA_BAND_COUNT / 2));
    });

    it('accepts an absent seed without throwing', () => {
        expect(buildAuroraBands(undefined)).toHaveLength(AURORA_BAND_COUNT);
    });
});

describe('auroraBandOffset', () => {
    it('never sways beyond its amplitude', () => {
        const bands = buildAuroraBands('song-a');
        for (const band of bands) {
            for (let x = 0; x <= 1; x += 0.05) {
                for (let t = 0; t < band.period; t += 1) {
                    expect(Math.abs(auroraBandOffset(band, x, t))).toBeLessThanOrEqual(band.amplitude + 1e-9);
                }
            }
        }
    });

    it('repeats after one drift period', () => {
        const bands = buildAuroraBands('song-a');
        for (const band of bands) {
            expect(auroraBandOffset(band, 0.37, band.period)).toBeCloseTo(auroraBandOffset(band, 0.37, 0), 10);
        }
    });
});

describe('auroraBandAlpha', () => {
    it('stays between 0.25 and 0.85, never fully out or fully solid', () => {
        const bands = buildAuroraBands('song-a');
        for (const band of bands) {
            for (let t = 0; t < band.period * 2; t += 0.5) {
                const alpha = auroraBandAlpha(band, t);
                expect(alpha).toBeGreaterThanOrEqual(0.25);
                expect(alpha).toBeLessThanOrEqual(0.85);
            }
        }
    });
});
