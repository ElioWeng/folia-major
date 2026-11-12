import { describe, expect, it } from 'vitest';
import {
    buildSnowfallFlakes,
    SNOWFALL_FLAKE_COUNT,
    snowfallFlakePosition,
} from '@/components/visualizer/backgrounds/snowfall/snowfallFlakes';

// test/unit/visualizer/snowfallFlakes.test.ts
// 雪花背景的雪花布局：同一种子每次布出同一场雪，位置都在画布内，落得慢、左右轻轻晃。

describe('buildSnowfallFlakes', () => {
    it('is deterministic for the same seed', () => {
        expect(buildSnowfallFlakes('song-a')).toEqual(buildSnowfallFlakes('song-a'));
        expect(buildSnowfallFlakes(42)).toEqual(buildSnowfallFlakes(42));
    });

    it('lays out a different snowfall for a different seed', () => {
        expect(buildSnowfallFlakes('song-a')).not.toEqual(buildSnowfallFlakes('song-b'));
    });

    it('keeps every flake inside the unit canvas with a sane size and speed', () => {
        const flakes = buildSnowfallFlakes('song-a');
        expect(flakes).toHaveLength(SNOWFALL_FLAKE_COUNT);
        for (const flake of flakes) {
            expect(flake.x).toBeGreaterThanOrEqual(0);
            expect(flake.x).toBeLessThan(1);
            expect(flake.y).toBeGreaterThanOrEqual(0);
            expect(flake.y).toBeLessThan(1);
            expect(flake.radius).toBeGreaterThanOrEqual(1);
            expect(flake.radius).toBeLessThanOrEqual(3.5);
            expect(flake.speed).toBeGreaterThanOrEqual(0.02);
            expect(flake.speed).toBeLessThanOrEqual(0.07);
            expect(flake.sway).toBeGreaterThanOrEqual(0.005);
            expect(flake.sway).toBeLessThanOrEqual(0.03);
            expect(flake.swayPhase).toBeGreaterThanOrEqual(0);
            expect(flake.swayPhase).toBeLessThan(Math.PI * 2);
            expect(flake.swayPeriod).toBeGreaterThanOrEqual(3);
            expect(flake.swayPeriod).toBeLessThanOrEqual(8);
            expect(flake.alpha).toBeGreaterThanOrEqual(0.25);
            expect(flake.alpha).toBeLessThanOrEqual(0.8);
        }
    });

    it('draws about one in ten flakes in the accent colour', () => {
        const flakes = buildSnowfallFlakes('song-a');
        expect(flakes.filter(flake => flake.accent)).toHaveLength(Math.floor(SNOWFALL_FLAKE_COUNT / 10));
    });

    it('accepts an absent seed without throwing', () => {
        expect(buildSnowfallFlakes(undefined)).toHaveLength(SNOWFALL_FLAKE_COUNT);
    });
});

describe('snowfallFlakePosition', () => {
    it('starts at the laid-out position at time 0', () => {
        const flakes = buildSnowfallFlakes('song-a');
        for (const flake of [flakes[0]!, flakes[1]!, flakes[10]!, flakes[50]!]) {
            const atZero = snowfallFlakePosition(flake, 0);
            expect(atZero.y).toBeCloseTo(flake.y, 10);
            // At time 0 the sway is sin(phase), which may push x off the laid-out spot;
            // x wraps at the canvas edge, so measure the distance around the wrap.
            const dx = Math.abs(atZero.x - flake.x);
            expect(Math.min(dx, 1 - dx)).toBeLessThanOrEqual(flake.sway + 1e-9);
        }
    });

    it('falls slowly and wraps back to the top', () => {
        const flakes = buildSnowfallFlakes('song-a');
        const flake = flakes[0]!;
        // One full fall takes 1 / speed seconds; after that the flake is back where it started.
        const fullFall = 1 / flake.speed;
        expect(snowfallFlakePosition(flake, fullFall).y).toBeCloseTo(flake.y, 10);
        // Half a fall down, it is halfway down the canvas from where it started.
        const half = snowfallFlakePosition(flake, fullFall / 2);
        const expectedY = flake.y + 0.5 < 1 ? flake.y + 0.5 : flake.y - 0.5;
        expect(half.y).toBeCloseTo(expectedY, 10);
    });

    it('never leaves the unit canvas, however long it falls', () => {
        const flakes = buildSnowfallFlakes('song-a');
        for (const flake of flakes) {
            for (let t = 0; t < 120; t += 0.7) {
                const { x, y } = snowfallFlakePosition(flake, t);
                expect(x).toBeGreaterThanOrEqual(0);
                expect(x).toBeLessThan(1);
                expect(y).toBeGreaterThanOrEqual(0);
                expect(y).toBeLessThan(1);
            }
        }
    });

    it('sways no further than its amplitude from its base x', () => {
        const flakes = buildSnowfallFlakes('song-a');
        for (const flake of flakes) {
            // Sway is a sine around the base x; away from the wrap edge the distance is bounded.
            if (flake.x > flake.sway + 0.01 && flake.x < 1 - flake.sway - 0.01) {
                for (let t = 0; t < 20; t += 0.25) {
                    expect(Math.abs(snowfallFlakePosition(flake, t).x - flake.x))
                        .toBeLessThanOrEqual(flake.sway + 1e-9);
                }
            }
        }
    });
});
