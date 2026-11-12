import React, { useEffect, useRef } from 'react';
import type { MotionValue } from 'framer-motion';
import type { Theme } from '../../../../types';
import { parseColorChannels } from '../../colorMix';
import { useBlendedColors } from '../useBlendedColors';
import {
    buildOceanWaves,
    oceanGlintAlpha,
    oceanWaveYOffset,
    resolveOceanGradient,
    type OceanSea,
} from './oceanWaves';

// src/components/visualizer/backgrounds/ocean/OceanBackground.tsx
// The Ocean background: a plain Canvas 2D sea — a theme-coloured gradient with three
// sine-wave layers rolling at different speeds and light glints twinkling on the water.
// No WebGL, no tuning. Paused or static: one still frame, no animation loop. Daylight
// washes the sea out, so the waves and glints run dimmer and stay readable, like the rain.

interface OceanBackgroundProps {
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

const OceanBackground: React.FC<OceanBackgroundProps> = ({
    theme,
    isDaylight,
    seed,
    paused = false,
    staticMode = false,
    blendMs = 0,
    blendProgress,
}) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    // Lazily built once: useRef's argument is evaluated on every render, so build the sea
    // only on the first one; later seeds rebuild it in the seed effect below.
    const seaRef = useRef<OceanSea | null>(null);
    if (seaRef.current === null) seaRef.current = buildOceanWaves(seed);
    const [primaryColor, accentColor] = useBlendedColors([theme.primaryColor, theme.accentColor], blendMs, blendProgress);
    // Colours flow into the draw loop through a ref, so a blend (which setDraws every frame)
    // never tears down the canvas effect, its rAF loop, or its ResizeObserver mid-blend.
    const colorsRef = useRef({ primary: primaryColor, accent: accentColor, background: theme.backgroundColor });
    useEffect(() => {
        colorsRef.current = { primary: primaryColor, accent: accentColor, background: theme.backgroundColor };
    }, [primaryColor, accentColor, theme.backgroundColor]);
    // The swell clock is held in a ref so a colour blend (which re-renders every frame) does
    // not restart it mid-blend; the canvas effect still resets it when it is rebuilt
    // (paused/staticMode/isDaylight change), so this only promises no restart during a blend,
    // not across effect re-runs.
    const startAtRef = useRef<number | null>(null);
    // The still-frame draw, for the seed effect to repaint a paused/static sea with new waves.
    const redrawStillRef = useRef<(() => void) | null>(null);

    useEffect(() => {
        seaRef.current = buildOceanWaves(seed);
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
            const sea = seaRef.current ?? buildOceanWaves(undefined);
            const primary = parseColorChannels(colorsRef.current.primary)
                ?? (isDaylight ? { r: 0, g: 0, b: 0 } : { r: 255, g: 255, b: 255 });
            const accent = parseColorChannels(colorsRef.current.accent) ?? primary;
            // Daylight washes the sea out, so the waves and glints run dimmer and stay readable.
            const dim = isDaylight ? 0.55 : 1;

            // The gradient is resolved from the blended background colour, so a theme blend
            // repaints the sky without rebuilding this effect.
            const gradientStops = resolveOceanGradient(colorsRef.current.background, colorsRef.current.primary, isDaylight);
            const gradient = context.createLinearGradient(0, 0, 0, height);
            gradient.addColorStop(0, gradientStops.top);
            gradient.addColorStop(0.5, gradientStops.middle);
            gradient.addColorStop(1, gradientStops.bottom);
            context.fillStyle = gradient;
            context.fillRect(0, 0, width, height);

            // Three wave layers, back to front: each one fills from its swell down to the
            // bottom of the canvas, so the nearer layers cover the farther ones' troughs.
            for (const layer of sea.layers) {
                const channels = layer.accent ? accent : primary;
                context.beginPath();
                context.moveTo(0, height);
                for (let x = 0; x <= width; x += 8) {
                    const y = (layer.baseY + oceanWaveYOffset(layer, x / width, timeSec)) * height;
                    context.lineTo(x, y);
                }
                context.lineTo(width, height);
                context.closePath();
                context.fillStyle = `rgba(${channels.r}, ${channels.g}, ${channels.b}, ${(layer.alpha * dim).toFixed(3)})`;
                context.fill();
            }

            // Light glints floating on the water, twinkling as the swell moves.
            for (const glint of sea.glints) {
                const channels = glint.accent ? accent : primary;
                context.beginPath();
                context.fillStyle = `rgba(${channels.r}, ${channels.g}, ${channels.b}, ${(oceanGlintAlpha(glint, timeSec) * dim).toFixed(3)})`;
                context.arc(glint.x * width, glint.y * height, glint.radius, 0, Math.PI * 2);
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
            // (Resizing clears the canvas, so a paused/static sea needs this repaint.)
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
        // Colours arrive via colorsRef and the seed via seaRef + redrawStillRef, so neither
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

export default OceanBackground;
