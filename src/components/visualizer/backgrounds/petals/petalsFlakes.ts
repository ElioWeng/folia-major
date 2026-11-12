// src/components/visualizer/backgrounds/petals/petalsFlakes.ts
// Deterministic petal layout for the Petals background: the same seed always lays out the
// same falling cherry blossom, so a resize or a remount does not reshuffle the petals.
// Positions are fractions of the canvas until the renderer scales them to pixels. Petals
// fall slowly, sway side to side and spin gently as they descend, like blossom in still air.

export interface PetalsPetal {
    /** Horizontal position, 0..1 of the canvas width, at time 0. */
    x: number;
    /** Vertical position, 0..1 of the canvas height, at time 0. */
    y: number;
    /** Petal size in CSS px at 1x, 3..8. */
    size: number;
    /** Fall speed, canvas heights per second, 0.015..0.05 (slow drift). */
    speed: number;
    /** Horizontal sway amplitude, canvas widths, 0.005..0.03. */
    sway: number;
    /** Sway phase, 0..2π. */
    swayPhase: number;
    /** Sway period in seconds, 3..8 (a slow, lazy wander). */
    swayPeriod: number;
    /** Rotation at time 0, in radians. */
    rotation: number;
    /** Spin speed in radians per second, -0.8..0.8 (either way, gently). */
    rotationSpeed: number;
    /** Peak alpha, 0..1. */
    alpha: number;
    /** True for the ~10% of petals drawn in the theme accent colour instead of pink. */
    accent: boolean;
}

export const PETALS_PETAL_COUNT = 70;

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

interface RgbChannels {
    r: number;
    g: number;
    b: number;
}

const parseHexChannels = (color: string): RgbChannels | null => {
    const match = /^#([0-9a-f]{6})$/i.exec(color.trim());
    if (!match) return null;
    const value = Number.parseInt(match[1]!, 16);
    return { r: (value >> 16) & 0xff, g: (value >> 8) & 0xff, b: value & 0xff };
};

const mixChannels = (from: RgbChannels, to: RgbChannels, ratio: number): RgbChannels => ({
    r: Math.round(from.r + (to.r - from.r) * ratio),
    g: Math.round(from.g + (to.g - from.g) * ratio),
    b: Math.round(from.b + (to.b - from.b) * ratio),
});

/** The pink of a petal: cherry-blossom pink, nudged 30% toward the theme accent colour so
 *  the blossom sits in the theme instead of floating over it. Daylight washes it 30%
 *  toward white. A colour that is not hex falls back to plain blossom pink. */
export const petalsPetalFill = (accentColor: string, isDaylight: boolean): RgbChannels => {
    const pink: RgbChannels = { r: 249, g: 168, b: 212 };
    const accent = parseHexChannels(accentColor);
    const tinted = accent ? mixChannels(pink, accent, 0.3) : pink;
    if (!isDaylight) return tinted;
    return mixChannels(tinted, { r: 255, g: 255, b: 255 }, 0.3);
};

/** Lays out `count` petals for a canvas; pure and deterministic for a given seed. */
export const buildPetalsFlakes = (
    seed: string | number | undefined,
    count: number = PETALS_PETAL_COUNT,
): PetalsPetal[] => {
    const base = seedNumber(seed);
    const petals: PetalsPetal[] = [];
    for (let i = 0; i < count; i += 1) {
        const slot = base + i * 7.13;
        petals.push({
            x: hash(slot + 1.1),
            y: hash(slot + 2.2),
            size: 3 + hash(slot + 3.3) * 5,
            speed: 0.015 + hash(slot + 4.4) * 0.035,
            sway: 0.005 + hash(slot + 5.5) * 0.025,
            swayPhase: hash(slot + 6.6) * TAU,
            swayPeriod: 3 + hash(slot + 7.7) * 5,
            rotation: hash(slot + 8.8) * TAU,
            rotationSpeed: (hash(slot + 9.9) - 0.5) * 1.6,
            alpha: 0.3 + hash(slot + 10.1) * 0.55,
            accent: i % 10 === 0,
        });
    }
    return petals;
};

/** A petal's position and rotation at `timeSec`: position as fractions of the canvas,
 *  rotation in radians. Falls slowly and wraps at the bottom. */
export const petalsPetalPosition = (
    petal: PetalsPetal,
    timeSec: number,
): { x: number; y: number; rotation: number } => {
    const y = wrap01(petal.y + timeSec * petal.speed);
    const x = petal.x + petal.sway * Math.sin((timeSec / petal.swayPeriod) * TAU + petal.swayPhase);
    return { x: wrap01(x), y, rotation: petal.rotation + timeSec * petal.rotationSpeed };
};
