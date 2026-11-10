import React, { useEffect, useRef } from 'react';
import type { MotionValue } from 'framer-motion';
import type { Theme } from '../../../../types';
import { parseColorChannels } from '../../colorMix';
import { useBlendedColors } from '../useBlendedColors';
import { auroraBandAlpha, auroraBandOffset, buildAuroraBands, type AuroraBand } from './auroraBands';

// src/components/visualizer/backgrounds/aurora/AuroraBackground.tsx
// The Aurora background: plain Canvas 2D ribbons of light drifting slowly across the upper sky
// in the theme colours, blended in place when the theme changes. No WebGL, no tuning: the sky
// is the primary and accent colours on the theme background. Paused or static: one still
// frame, no animation loop.

interface AuroraBackgroundProps {
    theme: Theme;
    isDaylight: boolean;
    seed?: string | number;
    paused?: boolean;
    staticMode?: boolean;
    /** How long new theme colours take to blend in (useBlendedColors); 0 or left out, at once. */
    blendMs?: number;
    /** Where given, the blend plays along this instead (useBlendedColors). */
    blendProgress?: MotionValue<number>;
}

/** Points sampled across the width for one ribbon's edge. */
const RIBBON_STEPS = 48;

const AuroraBackground: React.FC<AuroraBackgroundProps> = ({
    theme,
    isDaylight,
    seed,
    paused = false,
    staticMode = false,
    blendMs = 0,
    blendProgress,
}) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    // Lazily built once: useRef's argument is evaluated on every render, so build the sky
    // only on the first one; later seeds rebuild it in the seed effect below.
    const bandsRef = useRef<AuroraBand[] | null>(null);
    if (bandsRef.current === null) bandsRef.current = buildAuroraBands(seed);
    const [primaryColor, accentColor] = useBlendedColors([theme.primaryColor, theme.accentColor], blendMs, blendProgress);
    // Colours flow into the draw loop through a ref, so a blend (which setDraws every frame)
    // never tears down the canvas effect, its rAF loop, or its ResizeObserver mid-blend.
    const colorsRef = useRef({ primary: primaryColor, accent: accentColor });
    useEffect(() => {
        colorsRef.current = { primary: primaryColor, accent: accentColor };
    }, [primaryColor, accentColor]);
    // The drift clock survives effect re-runs for the same reason: a local variable would
    // restart at 0 every time the effect was rebuilt and freeze the bands mid-blend.
    const startAtRef = useRef<number | null>(null);
    // The still-frame draw, for the seed effect to repaint a paused/static sky with new bands.
    const redrawStillRef = useRef<(() => void) | null>(null);

    useEffect(() => {
        bandsRef.current = buildAuroraBands(seed);
        if (paused || staticMode) redrawStillRef.current?.();
    }, [seed, paused, staticMode]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return undefined;
        const context = canvas.getContext('2d');
        if (!context) return undefined;

        const dpr = Math.min(2, typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);
        let width = 0;
        let height = 0;
        let frame = 0;
        startAtRef.current = null;

        // A ribbon is two strokes of its swaying centreline: a wide faint halo and a
        // narrower bright core. Strokes follow the curve exactly, where a vertical gradient
        // would not (the sway can carry the ribbon outside a fixed gradient's bright band).
        const drawBand = (band: AuroraBand, timeSec: number) => {
            const channels = parseColorChannels(band.accent ? colorsRef.current.accent : colorsRef.current.primary)
                ?? { r: 255, g: 255, b: 255 };
            // Daylight washes the sky out, so the bands run dimmer and stay readable.
            const alpha = auroraBandAlpha(band, timeSec) * (isDaylight ? 0.55 : 1);
            const centerY = (xFraction: number) => (band.baseY + auroraBandOffset(band, xFraction, timeSec)) * height;
            context.beginPath();
            for (let step = 0; step <= RIBBON_STEPS; step += 1) {
                const xFraction = step / RIBBON_STEPS;
                if (step === 0) context.moveTo(0, centerY(0));
                else context.lineTo(xFraction * width, centerY(xFraction));
            }
            context.lineCap = 'round';
            context.lineJoin = 'round';
            context.strokeStyle = `rgba(${channels.r}, ${channels.g}, ${channels.b}, ${(alpha * 0.22).toFixed(3)})`;
            context.lineWidth = band.thickness * height * 2.4;
            context.stroke();
            context.strokeStyle = `rgba(${channels.r}, ${channels.g}, ${channels.b}, ${alpha.toFixed(3)})`;
            context.lineWidth = band.thickness * height;
            context.stroke();
        };

        const draw = (timeSec: number) => {
            context.setTransform(dpr, 0, 0, dpr, 0, 0);
            context.clearRect(0, 0, width, height);
            // Overlapping ribbons add their light, like the real sky.
            context.globalCompositeOperation = 'lighter';
            for (const band of bandsRef.current ?? []) drawBand(band, timeSec);
            context.globalCompositeOperation = 'source-over';
        };

        const resize = () => {
            const rect = canvas.getBoundingClientRect();
            width = Math.max(1, rect.width);
            height = Math.max(1, rect.height);
            canvas.width = Math.round(width * dpr);
            canvas.height = Math.round(height * dpr);
        };
        resize();
        const observer = new ResizeObserver(() => {
            resize();
            // Only repaint a still frame here: while animating, the loop redraws next frame,
            // and an unconditional draw(0) would flash one phase-zero frame mid-animation.
            // (Resizing clears the canvas, so a paused/static sky needs this repaint.)
            if (paused || staticMode) draw(0);
        });
        observer.observe(canvas);
        redrawStillRef.current = () => draw(0);

        if (paused || staticMode) {
            draw(0);
            return () => {
                redrawStillRef.current = null;
                observer.disconnect();
            };
        }

        const step = (now: number) => {
            if (startAtRef.current === null) startAtRef.current = now;
            draw((now - startAtRef.current) / 1000);
            frame = requestAnimationFrame(step);
        };
        frame = requestAnimationFrame(step);
        return () => {
            cancelAnimationFrame(frame);
            redrawStillRef.current = null;
            observer.disconnect();
        };
        // Colours arrive via colorsRef and the seed via bandsRef + redrawStillRef, so neither
        // rebuilds this effect (and its rAF loop / ResizeObserver) while a blend is playing.
    }, [isDaylight, paused, staticMode]);

    return (
        <canvas
            ref={canvasRef}
            className="absolute inset-0 h-full w-full"
            aria-hidden="true"
        />
    );
};

export default AuroraBackground;
