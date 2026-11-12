// src/components/visualizer/backgrounds/snowfall/snowfallFlakes.ts
// Deterministic snow layout for the Snowfall background: the same seed always lays out the
// same flakes, so a resize or a remount does not reshuffle the snowfall. Positions are
// fractions of the canvas until the renderer scales them to pixels. Flakes fall slowly and
// sway side to side as they descend, like snow in still air.

export interface SnowfallFlake {
    /** Horizontal position, 0..1 of the canvas width, at time 0. */
    x: number;
    /** Vertical position, 0..1 of the canvas height, at time 0. */
    y: number;
    /** Radius in CSS px at 1x, 1..3.5. */
    radius: number;
    /** Fall speed, canvas heights per second, 0.02..0.07 (slow drift). */
    speed: number;
    /** Horizontal sway amplitude, canvas widths, 0.005..0.03. */
    sway: number;
    /** Sway phase, 0..2π. */
    swayPhase: number;
    /** Sway period in seconds, 3..8 (a slow, lazy wander). */
    swayPeriod: number;
    /** Peak alpha, 0..1. */
    alpha: number;
    /** True for the ~10% of flakes drawn in the theme accent colour instead of primary. */
    accent: boolean;
}

export const SNOWFALL_FLAKE_COUNT = 120;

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

/** Wraps a fraction into 0..1 (unlike % this stays positive for negative inputs). */
const wrap01 = (value: number): number => value - Math.floor(value);

/** Lays out `count` snowflakes for a canvas; pure and deterministic for a given seed. */
export const buildSnowfallFlakes = (
    seed: string | number | undefined,
    count: number = SNOWFALL_FLAKE_COUNT,
): SnowfallFlake[] => {
    const base = seedNumber(seed);
    const flakes: SnowfallFlake[] = [];
    for (let i = 0; i < count; i += 1) {
        const slot = base + i * 7.13;
        flakes.push({
            x: hash(slot + 1.1),
            y: hash(slot + 2.2),
            radius: 1 + hash(slot + 3.3) * 2.5,
            speed: 0.02 + hash(slot + 4.4) * 0.05,
            sway: 0.005 + hash(slot + 5.5) * 0.025,
            swayPhase: hash(slot + 6.6) * TAU,
            swayPeriod: 3 + hash(slot + 7.7) * 5,
            alpha: 0.25 + hash(slot + 8.8) * 0.55,
            accent: i % 10 === 0,
        });
    }
    return flakes;
};

/** A flake's position at `timeSec`, as fractions of the canvas; wraps at the bottom. */
export const snowfallFlakePosition = (flake: SnowfallFlake, timeSec: number): { x: number; y: number } => {
    const y = wrap01(flake.y + timeSec * flake.speed);
    const x = flake.x + flake.sway * Math.sin((timeSec / flake.swayPeriod) * TAU + flake.swayPhase);
    return { x: wrap01(x), y };
};
