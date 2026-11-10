import React, { useEffect, useRef } from 'react';
import type { MotionValue } from 'framer-motion';
import type { Theme } from '../../../../types';
import { parseColorChannels } from '../../colorMix';
import { useBlendedColors } from '../useBlendedColors';
import { buildStarfieldStars, starTwinkle, type StarfieldStar } from './starfieldStars';

// src/components/visualizer/backgrounds/starfield/StarfieldBackground.tsx
// The Starfield background: a plain Canvas 2D layer of deterministic stars that slowly twinkle
// in the theme colours. No WebGL, no tuning: the sky is the accent and primary colours on the
// theme background. Paused or static: one still frame, no animation loop.

interface StarfieldBackgroundProps {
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

const StarfieldBackground: React.FC<StarfieldBackgroundProps> = ({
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
    const starsRef = useRef<StarfieldStar[] | null>(null);
    if (starsRef.current === null) starsRef.current = buildStarfieldStars(seed);
    const [primaryColor, accentColor] = useBlendedColors([theme.primaryColor, theme.accentColor], blendMs, blendProgress);
    // Colours flow into the draw loop through a ref, so a blend (which setDraws every frame)
    // never tears down the canvas effect, its rAF loop, or its ResizeObserver mid-blend.
    const colorsRef = useRef({ primary: primaryColor, accent: accentColor });
    useEffect(() => {
        colorsRef.current = { primary: primaryColor, accent: accentColor };
    }, [primaryColor, accentColor]);
    // The twinkle clock survives effect re-runs for the same reason: a local variable would
    // restart at 0 every time the effect was rebuilt and freeze the stars mid-blend.
    const startAtRef = useRef<number | null>(null);
    // The still-frame draw, for the seed effect to repaint a paused/static sky with new stars.
    const redrawStillRef = useRef<(() => void) | null>(null);

    useEffect(() => {
        starsRef.current = buildStarfieldStars(seed);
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

        const draw = (timeSec: number) => {
            context.setTransform(dpr, 0, 0, dpr, 0, 0);
            context.clearRect(0, 0, width, height);
            const primary = parseColorChannels(colorsRef.current.primary)
                ?? (isDaylight ? { r: 0, g: 0, b: 0 } : { r: 255, g: 255, b: 255 });
            const accent = parseColorChannels(colorsRef.current.accent) ?? primary;
            for (const star of starsRef.current ?? []) {
                const channels = star.accent ? accent : primary;
                const alpha = 0.35 + 0.65 * starTwinkle(star, timeSec);
                context.beginPath();
                context.fillStyle = `rgba(${channels.r}, ${channels.g}, ${channels.b}, ${alpha.toFixed(3)})`;
                context.arc(star.x * width, star.y * height, star.radius, 0, Math.PI * 2);
                context.fill();
            }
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
        // Colours arrive via colorsRef and the seed via starsRef + redrawStillRef, so neither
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

export default StarfieldBackground;
