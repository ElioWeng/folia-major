import React, { useEffect, useRef } from 'react';
import type { MotionValue } from 'framer-motion';
import type { Theme } from '../../../../types';
import { parseColorChannels } from '../../colorMix';
import { useBlendedColors } from '../useBlendedColors';
import {
    buildPetalsFlakes,
    petalsPetalFill,
    petalsPetalPosition,
    type PetalsPetal,
} from './petalsFlakes';

// src/components/visualizer/backgrounds/petals/PetalsBackground.tsx
// The Petals background: a plain Canvas 2D layer of cherry-blossom petals drifting slowly
// down, swaying side to side and spinning gently, in blossom pink nudged toward the theme
// accent colour. No WebGL, no tuning. Paused or static: one still frame, no animation
// loop. Daylight washes the sky out, so the petals run dimmer and stay readable, like the
// snow and the rain.

interface PetalsBackgroundProps {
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

const PetalsBackground: React.FC<PetalsBackgroundProps> = ({
    theme,
    isDaylight,
    seed,
    paused = false,
    staticMode = false,
    blendMs = 0,
    blendProgress,
}) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    // Lazily built once: useRef's argument is evaluated on every render, so build the
    // petals only on the first one; later seeds rebuild them in the seed effect below.
    const petalsRef = useRef<PetalsPetal[] | null>(null);
    if (petalsRef.current === null) petalsRef.current = buildPetalsFlakes(seed);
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
    // The still-frame draw, for the seed effect to repaint a paused/static blossom with new petals.
    const redrawStillRef = useRef<(() => void) | null>(null);

    useEffect(() => {
        petalsRef.current = buildPetalsFlakes(seed);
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
            const pink = petalsPetalFill(colorsRef.current.accent, isDaylight);
            // 强调色解析失败时与粉色花瓣一样回退纯粉，不用黑/白（黑/白花瓣在夜里会发假光）。
            const accent = parseColorChannels(colorsRef.current.accent) ?? pink;
            // Daylight washes the sky out, so the petals run dimmer and stay readable.
            const dim = isDaylight ? 0.6 : 1;
            for (const petal of petalsRef.current ?? []) {
                const channels = petal.accent ? accent : pink;
                const { x, y, rotation } = petalsPetalPosition(petal, timeSec);
                const size = petal.size;
                // One petal: a pointed oval, wider at the top and pinched at the bottom.
                context.save();
                context.translate(x * width, y * height);
                context.rotate(rotation);
                context.beginPath();
                context.moveTo(0, -size);
                context.bezierCurveTo(size * 0.9, -size * 0.4, size * 0.7, size * 0.8, 0, size);
                context.bezierCurveTo(-size * 0.7, size * 0.8, -size * 0.9, -size * 0.4, 0, -size);
                context.closePath();
                context.fillStyle = `rgba(${channels.r}, ${channels.g}, ${channels.b}, ${(petal.alpha * dim).toFixed(3)})`;
                context.fill();
                context.restore();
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
            // (Resizing clears the canvas, so a paused/static blossom needs this repaint.)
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
        // Colours arrive via colorsRef and the seed via petalsRef + redrawStillRef, so neither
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

export default PetalsBackground;
