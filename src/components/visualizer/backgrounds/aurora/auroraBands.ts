// src/components/visualizer/backgrounds/aurora/auroraBands.ts
// Deterministic aurora band layout for the Aurora background: the same seed always lays out
// the same bands, so a resize or a remount does not reshuffle the sky. Positions are fractions
// of the canvas until the renderer scales them to pixels.

export interface AuroraBand {
    /** Vertical anchor, 0..1 of the canvas height (the sky's upper half). */
    baseY: number;
    /** Sine sway amplitude, 0..1 of the canvas height. */
    amplitude: number;
    /** Sine cycles across the canvas width. */
    waves: number;
    /** Seconds per full drift cycle (slow, so the sky feels calm). */
    period: number;
    /** Sway phase, 0..2π. */
    phase: number;
    /** Ribbon thickness, 0..1 of the canvas height. */
    thickness: number;
    /** True for the bands drawn in the theme accent colour instead of primary. */
    accent: boolean;
}

export const AURORA_BAND_COUNT = 4;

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

/** Lays out `count` aurora bands for a canvas; pure and deterministic for a given seed. */
export const buildAuroraBands = (
    seed: string | number | undefined,
    count: number = AURORA_BAND_COUNT,
): AuroraBand[] => {
    const base = seedNumber(seed);
    const bands: AuroraBand[] = [];
    for (let i = 0; i < count; i += 1) {
        const slot = base + i * 11.31;
        bands.push({
            baseY: 0.06 + hash(slot + 1.1) * 0.36,
            amplitude: 0.015 + hash(slot + 2.2) * 0.05,
            waves: 1 + Math.floor(hash(slot + 3.3) * 2.5),
            period: 18 + hash(slot + 4.4) * 22,
            phase: hash(slot + 5.5) * TAU,
            thickness: 0.06 + hash(slot + 6.6) * 0.1,
            accent: i % 2 === 0,
        });
    }
    return bands;
};

/**
 * A band's vertical sway at `xFraction` (0..1 across the canvas) and `timeSec`, as a fraction
 * of the canvas height: a slow sine drifting sideways, never beyond ±amplitude.
 */
export const auroraBandOffset = (band: AuroraBand, xFraction: number, timeSec: number): number => (
    band.amplitude * Math.sin(TAU * (xFraction * band.waves + timeSec / band.period) + band.phase)
);

/** A band's breathing alpha at `timeSec`, 0.25..0.85: slow, never fully out or fully solid. */
export const auroraBandAlpha = (band: AuroraBand, timeSec: number): number => (
    0.55 + 0.3 * Math.sin(TAU * timeSec / (band.period * 1.7) + band.phase)
);
