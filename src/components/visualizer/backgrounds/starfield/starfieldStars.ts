// src/components/visualizer/backgrounds/starfield/starfieldStars.ts
// Deterministic star layout for the Starfield background: the same seed always lays out the
// same stars, so a resize or a remount does not reshuffle the sky. Positions are fractions of
// the canvas until the renderer scales them to pixels.

export interface StarfieldStar {
    /** Horizontal position, 0..1 of the canvas width. */
    x: number;
    /** Vertical position, 0..1 of the canvas height. */
    y: number;
    /** Radius in CSS px at 1x, 0.5..1.8. */
    radius: number;
    /** Twinkle phase, 0..2π. */
    phase: number;
    /** Twinkle period in seconds, 2..6 (slow, so the sky feels calm). */
    period: number;
    /** True for the ~10% of stars drawn in the theme accent colour instead of primary. */
    accent: boolean;
}

export const STARFIELD_STAR_COUNT = 140;

const TAU = Math.PI * 2;

const hash = (value: number): number => {
    const v = Math.sin(value * 127.1 + 311.7) * 43758.5453123;
    return v - Math.floor(v);
};

const seedNumber = (seed: string | number | undefined): number => {
    if (typeof seed === 'number' && Number.isFinite(seed)) return seed;
    if (typeof seed === 'string') {
        let total = 0;
        for (let i = 0; i < seed.length; i += 1) total += seed.charCodeAt(i) * (i + 1);
        return total;
    }
    return 0;
};

/** Lays out `count` stars for a canvas; pure and deterministic for a given seed. */
export const buildStarfieldStars = (
    seed: string | number | undefined,
    count: number = STARFIELD_STAR_COUNT,
): StarfieldStar[] => {
    const base = seedNumber(seed);
    const stars: StarfieldStar[] = [];
    for (let i = 0; i < count; i += 1) {
        const slot = base + i * 7.13;
        stars.push({
            x: hash(slot + 1.1),
            y: hash(slot + 2.2),
            radius: 0.5 + hash(slot + 3.3) * 1.3,
            phase: hash(slot + 4.4) * TAU,
            period: 2 + hash(slot + 5.5) * 4,
            accent: i % 10 === 0,
        });
    }
    return stars;
};

/** A star's twinkle multiplier at `timeSec`, 0.3..1: slow sine, never fully out. */
export const starTwinkle = (star: StarfieldStar, timeSec: number): number => (
    0.65 + 0.35 * Math.sin((timeSec / star.period) * TAU + star.phase)
);
