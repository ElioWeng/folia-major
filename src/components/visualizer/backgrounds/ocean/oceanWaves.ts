// src/components/visualizer/backgrounds/ocean/oceanWaves.ts
// Deterministic ocean layout for the Ocean background: the same seed always lays out the
// same wave layers and light glints, so a resize or a remount does not reshuffle the sea.
// Wave heights are fractions of the canvas until the renderer scales them to pixels. The
// sea is drawn in the theme colours: daylight washes it out, night deepens it.

export interface OceanWaveLayer {
    /** Peak height, as a fraction of the canvas height, 0.01..0.04. */
    amplitude: number;
    /** Wavelength, as a fraction of the canvas width, 0.25..0.6. */
    wavelength: number;
    /** Time for one full swell, in seconds, 4..9. */
    period: number;
    /** Phase offset, 0..2π. */
    phase: number;
    /** Base of this layer, as a fraction of the canvas height from the top. */
    baseY: number;
    /** Peak fill alpha, 0..1. */
    alpha: number;
    /** True for the layers drawn in the theme accent colour instead of primary. */
    accent: boolean;
}

export interface OceanGlint {
    /** Horizontal position, 0..1 of the canvas width. */
    x: number;
    /** Vertical position, 0..1 of the canvas height. */
    y: number;
    /** Radius in CSS px at 1x, 0.8..3. */
    radius: number;
    /** Twinkle period in seconds, 2..6. */
    twinklePeriod: number;
    /** Twinkle phase, 0..2π. */
    twinklePhase: number;
    /** Peak alpha, 0..1. */
    alpha: number;
    /** True for the glints drawn in the theme accent colour instead of primary. */
    accent: boolean;
}

export interface OceanSea {
    layers: OceanWaveLayer[];
    glints: OceanGlint[];
}

export const OCEAN_WAVE_LAYER_COUNT = 3;
export const OCEAN_GLINT_COUNT = 36;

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

/** Lays out the wave layers and light glints for a canvas; pure and deterministic for a given seed. */
export const buildOceanWaves = (seed: string | number | undefined): OceanSea => {
    const base = seedNumber(seed);
    const layers: OceanWaveLayer[] = [];
    for (let i = 0; i < OCEAN_WAVE_LAYER_COUNT; i += 1) {
        const slot = base + i * 11.7;
        layers.push({
            amplitude: 0.01 + hash(slot + 1.1) * 0.03,
            wavelength: 0.25 + hash(slot + 2.2) * 0.35,
            period: 4 + hash(slot + 3.3) * 5,
            phase: hash(slot + 4.4) * TAU,
            // The layers sit at staggered depths, back to front, so the sea has depth.
            baseY: 0.42 + i * 0.16,
            alpha: 0.35 + hash(slot + 5.5) * 0.4,
            accent: i === 1,
        });
    }
    const glints: OceanGlint[] = [];
    for (let i = 0; i < OCEAN_GLINT_COUNT; i += 1) {
        const slot = base + i * 7.13;
        glints.push({
            x: hash(slot + 1.1),
            // Glints float on the water only, below the rearmost wave layer's base
            // plus its largest swell (0.42 + 0.04), so a crest never lifts the
            // waterline above a glint and strands it in the sky.
            y: 0.46 + hash(slot + 2.2) * 0.54,
            radius: 0.8 + hash(slot + 3.3) * 2.2,
            twinklePeriod: 2 + hash(slot + 4.4) * 4,
            twinklePhase: hash(slot + 5.5) * TAU,
            alpha: 0.2 + hash(slot + 6.6) * 0.5,
            accent: i % 6 === 0,
        });
    }
    return { layers, glints };
};

/** A wave layer's height at horizontal fraction `x` and `timeSec`, as a fraction of the canvas height. */
export const oceanWaveYOffset = (layer: OceanWaveLayer, x: number, timeSec: number): number =>
    layer.amplitude * Math.sin(TAU * (x / layer.wavelength + timeSec / layer.period) + layer.phase);

/** A glint's alpha at `timeSec`: it breathes between 35% and 100% of its peak alpha. */
export const oceanGlintAlpha = (glint: OceanGlint, timeSec: number): number =>
    glint.alpha * (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(TAU * (timeSec / glint.twinklePeriod) + glint.twinklePhase)));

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

const toRgb = ({ r, g, b }: RgbChannels): string => `rgb(${r}, ${g}, ${b})`;

export interface OceanGradient {
    /** Sky at the top of the canvas. */
    top: string;
    /** Water at the horizon. */
    middle: string;
    /** Deep water at the bottom. */
    bottom: string;
}

/**
 * The sea's vertical gradient from the theme colours: daylight washes the sky out toward
 * white, night keeps the theme background deep and lets the primary colour show in the
 * water. Falls back to a dark sea when a colour is not a hex colour.
 */
export const resolveOceanGradient = (
    backgroundColor: string,
    primaryColor: string,
    isDaylight: boolean,
): OceanGradient => {
    const background = parseHexChannels(backgroundColor) ?? { r: 8, g: 16, b: 32 };
    const primary = parseHexChannels(primaryColor) ?? { r: 120, g: 180, b: 220 };
    const white = { r: 255, g: 255, b: 255 };
    if (isDaylight) {
        return {
            top: toRgb(mixChannels(background, white, 0.4)),
            middle: toRgb(mixChannels(background, primary, 0.2)),
            bottom: toRgb(mixChannels(background, primary, 0.4)),
        };
    }
    return {
        top: toRgb(background),
        middle: toRgb(mixChannels(background, primary, 0.25)),
        bottom: toRgb(mixChannels(background, primary, 0.55)),
    };
};
