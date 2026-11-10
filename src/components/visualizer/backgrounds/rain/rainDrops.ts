// src/components/visualizer/backgrounds/rain/rainDrops.ts
// Deterministic rain layout for the Rain background: the same seed always lays out the same
// drops, so a resize or a remount does not reshuffle the rain. Positions are fractions of
// the canvas until the renderer scales them to pixels. Three layers fall at different speeds:
// far drops are short and faint, near drops long and bright.

export interface RainDrop {
    /** Horizontal position, 0..1 of the canvas width. */
    x: number;
    /** Vertical position, 0..1 of the canvas height, at time 0. */
    y: number;
    /** Fall speed, canvas heights per second. */
    speed: number;
    /** Horizontal drift per unit fallen, canvas widths per canvas height (the slant). */
    slant: number;
    /** Streak length in CSS px at 1x. */
    length: number;
    /** Peak alpha, 0..1. */
    alpha: number;
    /** 0 far, 1 mid, 2 near. */
    layer: number;
    /** True for the ~10% of drops drawn in the theme accent colour instead of primary. */
    accent: boolean;
}

export const RAIN_DROP_COUNT = 110;

/** How long a ground ripple lives after its drop lands, in seconds. */
export const RAIN_RIPPLE_LIFETIME_SEC = 0.9;

/** Drops per layer: far, mid, near. */
const LAYER_COUNTS = [50, 35, 25];

/** Per-layer [min, max] fall speed, canvas heights per second. */
const LAYER_SPEEDS: ReadonlyArray<readonly [number, number]> = [
    [0.35, 0.5],
    [0.55, 0.75],
    [0.85, 1.15],
];

/** Per-layer [min, max] streak length in CSS px at 1x. */
const LAYER_LENGTHS: ReadonlyArray<readonly [number, number]> = [
    [8, 12],
    [12, 20],
    [18, 30],
];

/** Per-layer [min, max] peak alpha. */
const LAYER_ALPHAS: ReadonlyArray<readonly [number, number]> = [
    [0.12, 0.22],
    [0.2, 0.32],
    [0.3, 0.45],
];

/** A ripple's full radius in CSS px at 1x, per layer. */
const LAYER_RIPPLE_RADIUS = [10, 16, 24];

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

const layerOf = (index: number): number => {
    if (index < LAYER_COUNTS[0]) return 0;
    if (index < LAYER_COUNTS[0] + LAYER_COUNTS[1]) return 1;
    return 2;
};

/** Lays out `count` rain drops for a canvas; pure and deterministic for a given seed. */
export const buildRainDrops = (
    seed: string | number | undefined,
    count: number = RAIN_DROP_COUNT,
): RainDrop[] => {
    const base = seedNumber(seed);
    const drops: RainDrop[] = [];
    for (let i = 0; i < count; i += 1) {
        const slot = base + i * 7.13;
        const layer = layerOf(i);
        const [speedMin, speedMax] = LAYER_SPEEDS[layer];
        const [lengthMin, lengthMax] = LAYER_LENGTHS[layer];
        const [alphaMin, alphaMax] = LAYER_ALPHAS[layer];
        drops.push({
            x: hash(slot + 1.1),
            y: hash(slot + 2.2),
            speed: speedMin + hash(slot + 3.3) * (speedMax - speedMin),
            slant: 0.1 + hash(slot + 4.4) * 0.1,
            length: lengthMin + hash(slot + 5.5) * (lengthMax - lengthMin),
            alpha: alphaMin + hash(slot + 6.6) * (alphaMax - alphaMin),
            layer,
            accent: i % 10 === 0,
        });
    }
    return drops;
};

/** A drop's position at `timeSec`, as fractions of the canvas; wraps at the bottom. */
export const rainDropPosition = (drop: RainDrop, timeSec: number): { x: number; y: number } => {
    const fallen = timeSec * drop.speed;
    const y = drop.y + fallen;
    const x = drop.x + drop.slant * fallen;
    return { x: x - Math.floor(x), y: y - Math.floor(y) };
};

export interface RainRipple {
    /** Horizontal position of the impact, 0..1 of the canvas width. */
    x: number;
    /** 0 at impact, 1 when the ripple is gone. */
    progress: number;
    /** Radius in CSS px at 1x. */
    radiusPx: number;
}

/**
 * The ground ripple of a drop's latest landing at `timeSec`, or null where there is none:
 * far drops land too far away to ripple, and a ripple is gone after its lifetime. The wrap
 * is the landing: when a drop's fall wraps from the bottom back to the top, that is the
 * moment it hit the ground, so the ripple's age is the time since that wrap.
 */
export const rainDropRipple = (drop: RainDrop, timeSec: number): RainRipple | null => {
    if (drop.layer === 0) return null;
    const u = drop.y + timeSec * drop.speed;
    const age = (u - Math.floor(u)) / drop.speed;
    if (age >= RAIN_RIPPLE_LIFETIME_SEC) return null;
    const impactX = drop.x + drop.slant * (Math.floor(u) - drop.y);
    return {
        x: impactX - Math.floor(impactX),
        progress: age / RAIN_RIPPLE_LIFETIME_SEC,
        radiusPx: (age / RAIN_RIPPLE_LIFETIME_SEC) * LAYER_RIPPLE_RADIUS[drop.layer],
    };
};
