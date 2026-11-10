import { describe, expect, it } from 'vitest';
import {
    buildRainDrops,
    RAIN_DROP_COUNT,
    RAIN_RIPPLE_LIFETIME_SEC,
    rainDropPosition,
    rainDropRipple,
} from '@/components/visualizer/backgrounds/rain/rainDrops';

// test/unit/visualizer/rainDrops.test.ts
// 雨背景的雨滴布局：同一种子每次布出同一场雨，三层雨滴速度/长度/透明度各在其范围内，
// 落点在画布内循环，近两层落下时在地面激起一圈慢慢散开的涟漪。

describe('buildRainDrops', () => {
    it('is deterministic for the same seed', () => {
        expect(buildRainDrops('song-a')).toEqual(buildRainDrops('song-a'));
        expect(buildRainDrops(42)).toEqual(buildRainDrops(42));
    });

    it('lays out a different rain for a different seed', () => {
        expect(buildRainDrops('song-a')).not.toEqual(buildRainDrops('song-b'));
    });

    it('lays out three layers, far to near, with sane ranges', () => {
        const drops = buildRainDrops('song-a');
        expect(drops).toHaveLength(RAIN_DROP_COUNT);
        const layers = [0, 0, 0];
        for (const drop of drops) {
            layers[drop.layer] += 1;
            expect(drop.x).toBeGreaterThanOrEqual(0);
            expect(drop.x).toBeLessThan(1);
            expect(drop.y).toBeGreaterThanOrEqual(0);
            expect(drop.y).toBeLessThan(1);
            expect(drop.slant).toBeGreaterThanOrEqual(0.1);
            expect(drop.slant).toBeLessThan(0.2);
        }
        expect(layers).toEqual([50, 35, 25]);
        const far = drops.filter(drop => drop.layer === 0);
        const near = drops.filter(drop => drop.layer === 2);
        for (const drop of far) {
            expect(drop.speed).toBeGreaterThanOrEqual(0.35);
            expect(drop.speed).toBeLessThan(0.5);
            expect(drop.length).toBeGreaterThanOrEqual(8);
            expect(drop.length).toBeLessThan(12);
            expect(drop.alpha).toBeGreaterThanOrEqual(0.12);
            expect(drop.alpha).toBeLessThan(0.22);
        }
        for (const drop of near) {
            expect(drop.speed).toBeGreaterThanOrEqual(0.85);
            expect(drop.speed).toBeLessThan(1.15);
            expect(drop.length).toBeGreaterThanOrEqual(18);
            expect(drop.length).toBeLessThan(30);
            expect(drop.alpha).toBeGreaterThanOrEqual(0.3);
            expect(drop.alpha).toBeLessThan(0.45);
        }
        // Near drops fall faster than far ones, so the rain has depth.
        expect(Math.min(...near.map(drop => drop.speed)))
            .toBeGreaterThan(Math.max(...far.map(drop => drop.speed)));
    });

    it('draws about one in ten drops in the accent colour', () => {
        const drops = buildRainDrops('song-a');
        expect(drops.filter(drop => drop.accent)).toHaveLength(Math.floor(RAIN_DROP_COUNT / 10));
    });

    it('accepts an absent seed without throwing', () => {
        expect(buildRainDrops(undefined)).toHaveLength(RAIN_DROP_COUNT);
    });
});

describe('rainDropPosition', () => {
    it('starts at the laid-out position and falls straight down', () => {
        const drop = { x: 0.2, y: 0.1, speed: 0.5, slant: 0.15, length: 12, alpha: 0.3, layer: 1, accent: false };
        expect(rainDropPosition(drop, 0)).toEqual({ x: drop.x, y: drop.y });
        const later = rainDropPosition(drop, 0.5);
        expect(later.y).toBeGreaterThan(drop.y);
        expect(later.y).toBeCloseTo(drop.y + 0.5 * drop.speed, 10);
    });

    it('stays inside the unit canvas, wrapping at the bottom', () => {
        const drops = buildRainDrops('song-a');
        for (const drop of drops) {
            for (let t = 0; t < 12; t += 0.25) {
                const { x, y } = rainDropPosition(drop, t);
                expect(x).toBeGreaterThanOrEqual(0);
                expect(x).toBeLessThan(1);
                expect(y).toBeGreaterThanOrEqual(0);
                expect(y).toBeLessThan(1);
            }
        }
    });

    it('drifts sideways with the slant as it falls, and repeats its height each cycle', () => {
        const drop = { x: 0.2, y: 0.1, speed: 0.5, slant: 0.15, length: 12, alpha: 0.3, layer: 1, accent: false };
        const atOneSecond = rainDropPosition(drop, 1);
        expect(atOneSecond.x).toBeCloseTo(0.2 + 0.15 * 0.5, 10);
        expect(atOneSecond.y).toBeCloseTo(0.6, 10);
        expect(rainDropPosition(drop, 1 + 1 / drop.speed).y).toBeCloseTo(atOneSecond.y, 10);
    });
});

describe('rainDropRipple', () => {
    it('never ripples for the far layer', () => {
        const far = buildRainDrops('song-a').filter(drop => drop.layer === 0);
        for (const drop of far) {
            expect(rainDropRipple(drop, 0)).toBeNull();
            expect(rainDropRipple(drop, 0.3)).toBeNull();
        }
    });

    it('starts at impact and fades within its lifetime', () => {
        const drop = { x: 0.4, y: 0, speed: 1, slant: 0.15, length: 16, alpha: 0.3, layer: 1, accent: false };
        const atImpact = rainDropRipple(drop, 0);
        expect(atImpact).not.toBeNull();
        expect(atImpact!.progress).toBe(0);
        expect(atImpact!.radiusPx).toBe(0);
        const halfway = rainDropRipple(drop, RAIN_RIPPLE_LIFETIME_SEC / 2);
        expect(halfway).not.toBeNull();
        expect(halfway!.progress).toBeCloseTo(0.5, 10);
        expect(halfway!.radiusPx).toBeGreaterThan(0);
        // The drop lands again a second later, so the ripple is gone only in the
        // window between its lifetime ending and the next landing.
        expect(rainDropRipple(drop, RAIN_RIPPLE_LIFETIME_SEC + 0.05)).toBeNull();
        expect(rainDropRipple(drop, 1.1)).not.toBeNull();
    });

    it('keeps the ripple inside the canvas width', () => {
        const drops = buildRainDrops('song-a').filter(drop => drop.layer > 0);
        for (const drop of drops) {
            for (let t = 0; t < 6; t += 0.1) {
                const ripple = rainDropRipple(drop, t);
                if (ripple) {
                    expect(ripple.x).toBeGreaterThanOrEqual(0);
                    expect(ripple.x).toBeLessThan(1);
                    expect(ripple.progress).toBeGreaterThanOrEqual(0);
                    expect(ripple.progress).toBeLessThan(1);
                }
            }
        }
    });
});
