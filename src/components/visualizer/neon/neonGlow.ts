import { colorWithAlpha } from '../colorMix';

// src/components/visualizer/neon/neonGlow.ts
// Pure helpers for the Neon sign look: layered glow shadows in the theme accent colour.
// The renderer applies the drop-shadow filter to the whole active line and the text shadow
// to its dim neighbours, so the glow follows the accent without any per-word style work.

/** Three stacked glows (tight core, mid halo, wide haze) for a lit neon tube. */
export const buildNeonTextShadow = (accentColor: string): string => ([
    `0 0 6px ${colorWithAlpha(accentColor, 0.9)}`,
    `0 0 18px ${colorWithAlpha(accentColor, 0.65)}`,
    `0 0 42px ${colorWithAlpha(accentColor, 0.45)}`,
].join(', '));

/** The same glow as a CSS filter, so it halos the GlowWord glyphs as rendered. */
export const buildNeonDropShadowFilter = (accentColor: string): string => (
    `drop-shadow(0 0 10px ${colorWithAlpha(accentColor, 0.8)}) `
    + `drop-shadow(0 0 28px ${colorWithAlpha(accentColor, 0.45)})`
);

/** The lit tube under the active line: a thin bar in the accent colour with a soft halo. */
export const buildNeonTubeBoxShadow = (accentColor: string): string => (
    `0 0 8px ${colorWithAlpha(accentColor, 0.9)}, 0 0 24px ${colorWithAlpha(accentColor, 0.55)}`
);
