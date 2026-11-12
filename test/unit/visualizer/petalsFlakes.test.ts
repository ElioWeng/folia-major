import { describe, expect, it } from 'vitest';
import {
    buildPetalsFlakes,
    PETALS_PETAL_COUNT,
    petalsPetalFill,
    petalsPetalPosition,
} from '@/components/visualizer/backgrounds/petals/petalsFlakes';

// test/unit/visualizer/petalsFlakes.test.ts
// 樱花背景的花瓣布局：同一种子每次布出同一场花瓣雨，位置都在画布内，落得慢、左右
// 轻轻晃、边落边转；花瓣是粉色、往主题强调色微调，白天洗淡。

describe('buildPetalsFlakes', () => {
    it('is deterministic for the same seed', () => {
        expect(buildPetalsFlakes('song-a')).toEqual(buildPetalsFlakes('song-a'));
        expect(buildPetalsFlakes(42)).toEqual(buildPetalsFlakes(42));
    });

    it('lays out different blossom for a different seed', () => {
        expect(buildPetalsFlakes('song-a')).not.toEqual(buildPetalsFlakes('song-b'));
    });

    it('keeps every petal inside the unit canvas with a sane size, speed and spin', () => {
        const petals = buildPetalsFlakes('song-a');
        expect(petals).toHaveLength(PETALS_PETAL_COUNT);
        for (const petal of petals) {
            expect(petal.x).toBeGreaterThanOrEqual(0);
            expect(petal.x).toBeLessThan(1);
            expect(petal.y).toBeGreaterThanOrEqual(0);
            expect(petal.y).toBeLessThan(1);
            expect(petal.size).toBeGreaterThanOrEqual(3);
            expect(petal.size).toBeLessThanOrEqual(8);
            expect(petal.speed).toBeGreaterThanOrEqual(0.015);
            expect(petal.speed).toBeLessThanOrEqual(0.05);
            expect(petal.sway).toBeGreaterThanOrEqual(0.005);
            expect(petal.sway).toBeLessThanOrEqual(0.03);
            expect(petal.swayPhase).toBeGreaterThanOrEqual(0);
            expect(petal.swayPhase).toBeLessThan(Math.PI * 2);
            expect(petal.swayPeriod).toBeGreaterThanOrEqual(3);
            expect(petal.swayPeriod).toBeLessThanOrEqual(8);
            expect(petal.rotation).toBeGreaterThanOrEqual(0);
            expect(petal.rotation).toBeLessThan(Math.PI * 2);
            expect(Math.abs(petal.rotationSpeed)).toBeLessThanOrEqual(0.8);
            expect(petal.alpha).toBeGreaterThanOrEqual(0.3);
            expect(petal.alpha).toBeLessThanOrEqual(0.85);
        }
    });

    it('draws about one in ten petals in the accent colour', () => {
        const petals = buildPetalsFlakes('song-a');
        expect(petals.filter(petal => petal.accent)).toHaveLength(Math.floor(PETALS_PETAL_COUNT / 10));
    });

    it('accepts an absent seed without throwing', () => {
        expect(buildPetalsFlakes(undefined)).toHaveLength(PETALS_PETAL_COUNT);
    });
});

describe('petalsPetalPosition', () => {
    it('starts at the laid-out position and rotation at time 0', () => {
        const petals = buildPetalsFlakes('song-a');
        for (const petal of [petals[0]!, petals[1]!, petals[10]!, petals[50]!]) {
            const atZero = petalsPetalPosition(petal, 0);
            expect(atZero.y).toBeCloseTo(petal.y, 10);
            expect(atZero.rotation).toBeCloseTo(petal.rotation, 10);
            // At time 0 the sway is sin(phase), which may push x off the laid-out spot;
            // x wraps at the canvas edge, so measure the distance around the wrap.
            const dx = Math.abs(atZero.x - petal.x);
            expect(Math.min(dx, 1 - dx)).toBeLessThanOrEqual(petal.sway + 1e-9);
        }
    });

    it('falls slowly and wraps back to the top', () => {
        const petals = buildPetalsFlakes('song-a');
        const petal = petals[0]!;
        // One full fall takes 1 / speed seconds; after that the petal is back where it started.
        const fullFall = 1 / petal.speed;
        expect(petalsPetalPosition(petal, fullFall).y).toBeCloseTo(petal.y, 10);
        // Half a fall down, it is halfway down the canvas from where it started.
        const half = petalsPetalPosition(petal, fullFall / 2);
        const expectedY = petal.y + 0.5 < 1 ? petal.y + 0.5 : petal.y - 0.5;
        expect(half.y).toBeCloseTo(expectedY, 10);
    });

    it('never leaves the unit canvas, however long it falls', () => {
        const petals = buildPetalsFlakes('song-a');
        for (const petal of petals) {
            for (let t = 0; t < 120; t += 0.7) {
                const { x, y } = petalsPetalPosition(petal, t);
                expect(x).toBeGreaterThanOrEqual(0);
                expect(x).toBeLessThan(1);
                expect(y).toBeGreaterThanOrEqual(0);
                expect(y).toBeLessThan(1);
            }
        }
    });

    it('sways no further than its amplitude from its base x', () => {
        const petals = buildPetalsFlakes('song-a');
        for (const petal of petals) {
            // Sway is a sine around the base x; away from the wrap edge the distance is bounded.
            if (petal.x > petal.sway + 0.01 && petal.x < 1 - petal.sway - 0.01) {
                for (let t = 0; t < 20; t += 0.25) {
                    expect(Math.abs(petalsPetalPosition(petal, t).x - petal.x))
                        .toBeLessThanOrEqual(petal.sway + 1e-9);
                }
            }
        }
    });

    it('spins at a steady rate from its starting rotation', () => {
        const petals = buildPetalsFlakes('song-a');
        for (const petal of petals) {
            const atOneSecond = petalsPetalPosition(petal, 1);
            expect(atOneSecond.rotation).toBeCloseTo(petal.rotation + petal.rotationSpeed, 10);
            const atTenSeconds = petalsPetalPosition(petal, 10);
            expect(atTenSeconds.rotation).toBeCloseTo(petal.rotation + petal.rotationSpeed * 10, 10);
        }
    });
});

describe('petalsPetalFill', () => {
    it('is blossom pink, nudged toward the accent colour', () => {
        // An accent the same pink as the blossom leaves it exactly pink.
        const pink = petalsPetalFill('#f9a8d4', false);
        expect(pink).toEqual({ r: 249, g: 168, b: 212 });
        // A black accent pulls the pink 30% toward black.
        const towardBlack = petalsPetalFill('#000000', false);
        expect(towardBlack).toEqual({ r: 174, g: 118, b: 148 });
        // A white accent pulls the pink 30% toward white.
        const towardWhite = petalsPetalFill('#ffffff', false);
        expect(towardWhite.r).toBeGreaterThan(pink.r);
        expect(towardWhite.g).toBeGreaterThan(pink.g);
        expect(towardWhite.b).toBeGreaterThan(pink.b);
        // A pure red accent pulls the green and blue channels down toward red.
        const towardRed = petalsPetalFill('#ff0000', false);
        expect(towardRed.r).toBeGreaterThan(pink.r);
        expect(towardRed.g).toBeLessThan(pink.g);
        expect(towardRed.b).toBeLessThan(pink.b);
    });

    it('washes out toward white by day', () => {
        const night = petalsPetalFill('#3366cc', false);
        const day = petalsPetalFill('#3366cc', true);
        expect(day.r).toBeGreaterThan(night.r);
        expect(day.g).toBeGreaterThan(night.g);
        expect(day.b).toBeGreaterThan(night.b);
    });

    it('falls back to plain blossom pink for a non-hex colour', () => {
        expect(petalsPetalFill('not-a-colour', false)).toEqual({ r: 249, g: 168, b: 212 });
        expect(petalsPetalFill('rgb(1, 2, 3)', true)).toEqual({ r: 251, g: 194, b: 225 });
    });
});
