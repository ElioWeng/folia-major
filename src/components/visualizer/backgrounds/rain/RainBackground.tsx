import React, { useEffect, useRef } from 'react';
import type { MotionValue } from 'framer-motion';
import type { Theme } from '../../../../types';
import { parseColorChannels } from '../../colorMix';
import { useBlendedColors } from '../useBlendedColors';
import { buildRainDrops, rainDropPosition, rainDropRipple, type RainDrop } from './rainDrops';

// src/components/visualizer/backgrounds/rain/RainBackground.tsx
// The Rain background: a plain Canvas 2D layer of slanted rain streaks falling in three
// layers at different speeds, with faint ripples where the nearer drops land on the ground,
// in the theme colours. No WebGL, no tuning. Paused or static: one still frame, no animation loop.

interface RainBackgroundProps {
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

const RainBackground: React.FC<RainBackgroundProps> = ({
    theme,
    isDaylight,
    seed,
    paused = false,
    staticMode = false,
    blendMs = 0,
    blendProgress,
}) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    // Lazily built once: useRef's argument is evaluated on every render, so build the rain
    // only on the first one; later seeds rebuild it in the seed effect below.
    const dropsRef = useRef<RainDrop[] | null>(null);
    if (dropsRef.current === null) dropsRef.current = buildRainDrops(seed);
    const [primaryColor, accentColor] = useBlendedColors([theme.primaryColor, theme.accentColor], blendMs, blendProgress);
    // Colours flow into the draw loop through a ref, so a blend (which setDraws every frame)
    // never tears down the canvas effect, its rAF loop, or its ResizeObserver mid-blend.
    const colorsRef = useRef({ primary: primaryColor, accent: accentColor });
    useEffect(() => {
        colorsRef.current = { primary: primaryColor, accent: accentColor };
    }, [primaryColor, accentColor]);
    // The fall clock is held in a ref so a colour blend (which re-renders every frame) does
    // not restart it mid-blend; the canvas effect still resets it when it is rebuilt
    // (paused/staticMode/isDaylight change), so this only promises no restart during a blend,
    // not across effect re-runs.
    const startAtRef = useRef<number | null>(null);
    // The still-frame draw, for the seed effect to repaint a paused/static rain with new drops.
    const redrawStillRef = useRef<(() => void) | null>(null);

    useEffect(() => {
        dropsRef.current = buildRainDrops(seed);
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
            // Daylight washes the sky out, so the rain runs dimmer and stays readable.
            const dim = isDaylight ? 0.55 : 1;
            context.lineCap = 'round';
            for (const drop of dropsRef.current ?? []) {
                const channels = drop.accent ? accent : primary;
                const { x, y } = rainDropPosition(drop, timeSec);
                const px = x * width;
                const py = y * height;
                context.beginPath();
                context.strokeStyle = `rgba(${channels.r}, ${channels.g}, ${channels.b}, ${(drop.alpha * dim).toFixed(3)})`;
                context.lineWidth = drop.layer === 2 ? 1.4 : 1;
                context.moveTo(px, py);
                context.lineTo(px + drop.slant * drop.length, py + drop.length);
                context.stroke();
            }
            // Ripples pool along the ground line: a flat ellipse that grows and fades.
            const groundY = height - 2;
            for (const drop of dropsRef.current ?? []) {
                const ripple = rainDropRipple(drop, timeSec);
                if (!ripple || ripple.radiusPx < 0.5) continue;
                const channels = drop.accent ? accent : primary;
                context.beginPath();
                context.strokeStyle = `rgba(${channels.r}, ${channels.g}, ${channels.b}, ${((1 - ripple.progress) * drop.alpha * 0.9 * dim).toFixed(3)})`;
                context.lineWidth = 1;
                context.ellipse(ripple.x * width, groundY, ripple.radiusPx, ripple.radiusPx * 0.3, 0, 0, Math.PI * 2);
                context.stroke();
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
            // (Resizing clears the canvas, so a paused/static rain needs this repaint.)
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
        // Colours arrive via colorsRef and the seed via dropsRef + redrawStillRef, so neither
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

export default RainBackground;
