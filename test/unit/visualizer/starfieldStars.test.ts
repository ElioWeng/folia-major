import { describe, expect, it } from 'vitest';
import {
    buildStarfieldStars,
    STARFIELD_STAR_COUNT,
    starTwinkle,
} from '@/components/visualizer/backgrounds/starfield/starfieldStars';

// test/unit/visualizer/starfieldStars.test.ts
// 星空背景的星点布局：同一种子每次布出同一片星空，位置都在画布内，闪烁缓慢且永不全灭。

describe('buildStarfieldStars', () => {
    it('is deterministic for the same seed', () => {
        expect(buildStarfieldStars('song-a')).toEqual(buildStarfieldStars('song-a'));
        expect(buildStarfieldStars(42)).toEqual(buildStarfieldStars(42));
    });

    it('lays out a different sky for a different seed', () => {
        expect(buildStarfieldStars('song-a')).not.toEqual(buildStarfieldStars('song-b'));
    });

    it('keeps every star inside the unit canvas with a sane size', () => {
        const stars = buildStarfieldStars('song-a');
        expect(stars).toHaveLength(STARFIELD_STAR_COUNT);
        for (const star of stars) {
            expect(star.x).toBeGreaterThanOrEqual(0);
            expect(star.x).toBeLessThan(1);
            expect(star.y).toBeGreaterThanOrEqual(0);
            expect(star.y).toBeLessThan(1);
            expect(star.radius).toBeGreaterThanOrEqual(0.5);
            expect(star.radius).toBeLessThanOrEqual(1.8);
            expect(star.phase).toBeGreaterThanOrEqual(0);
            expect(star.phase).toBeLessThan(Math.PI * 2);
            expect(star.period).toBeGreaterThanOrEqual(2);
            expect(star.period).toBeLessThanOrEqual(6);
        }
    });

    it('draws about one in ten stars in the accent colour', () => {
        const stars = buildStarfieldStars('song-a');
        expect(stars.filter(star => star.accent)).toHaveLength(Math.floor(STARFIELD_STAR_COUNT / 10));
    });

    it('accepts an absent seed without throwing', () => {
        expect(buildStarfieldStars(undefined)).toHaveLength(STARFIELD_STAR_COUNT);
    });
});

describe('starTwinkle', () => {
    it('stays between 0.3 and 1, never fully out', () => {
        const stars = buildStarfieldStars('song-a');
        for (const star of [stars[0]!, stars[1]!, stars[10]!, stars[50]!, stars[139]!]) {
            for (let t = 0; t < 12; t += 0.25) {
                const value = starTwinkle(star, t);
                expect(value).toBeGreaterThanOrEqual(0.3);
                expect(value).toBeLessThanOrEqual(1);
            }
        }
    });

    it('repeats after one period', () => {
        const stars = buildStarfieldStars('song-a');
        for (const star of [stars[0]!, stars[1]!, stars[10]!, stars[50]!, stars[139]!]) {
            expect(starTwinkle(star, star.period)).toBeCloseTo(starTwinkle(star, 0), 10);
        }
    });
});
