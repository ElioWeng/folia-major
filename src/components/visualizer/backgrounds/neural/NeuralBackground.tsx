import React, { useEffect, useRef } from 'react';
import type { MotionValue } from 'framer-motion';
import type { Theme } from '../../../../types';
import { parseColorChannels } from '../../colorMix';
import { useBlendedColors } from '../useBlendedColors';
import {
    buildNeuralNodes,
    isMobileViewport,
    neuralPulse,
    resolveNeuralNodeCount,
    type NeuralLayout,
} from './neuralNodes';

// src/components/visualizer/backgrounds/neural/NeuralBackground.tsx
// The Neural background: a plain Canvas 2D layer of deterministic network nodes and links
// that slowly pulse in the theme colours. No WebGL, no tuning, no shadow blur: each node is
// a bright core over a larger faint halo circle, so the glow costs two fills, not a blur.
// Paused or static: one still frame, no animation loop.

interface NeuralBackgroundProps {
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

const NeuralBackground: React.FC<NeuralBackgroundProps> = ({
    theme,
    isDaylight,
    seed,
    paused = false,
    staticMode = false,
    blendMs = 0,
    blendProgress,
}) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    // Lazily built once: useRef's argument is evaluated on every render, so build the network
    // only on the first one; later seeds rebuild it in the seed effect below. Mobile viewports
    // get half the nodes, so the per-frame draw stays cheap on small screens.
    const layoutRef = useRef<NeuralLayout | null>(null);
    if (layoutRef.current === null) {
        layoutRef.current = buildNeuralNodes(seed, resolveNeuralNodeCount(isMobileViewport()));
    }
    const [primaryColor, accentColor] = useBlendedColors([theme.primaryColor, theme.accentColor], blendMs, blendProgress);
    // Colours flow into the draw loop through a ref, so a blend (which setDraws every frame)
    // never tears down the canvas effect, its rAF loop, or its ResizeObserver mid-blend.
    const colorsRef = useRef({ primary: primaryColor, accent: accentColor });
    useEffect(() => {
        colorsRef.current = { primary: primaryColor, accent: accentColor };
    }, [primaryColor, accentColor]);
    // The pulse clock survives effect re-runs for the same reason: a local variable would
    // restart at 0 every time the effect was rebuilt and freeze the network mid-blend.
    const startAtRef = useRef<number | null>(null);
    // The still-frame draw, for the seed effect to repaint a paused/static network with new nodes.
    const redrawStillRef = useRef<(() => void) | null>(null);

    useEffect(() => {
        layoutRef.current = buildNeuralNodes(seed, resolveNeuralNodeCount(isMobileViewport()));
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
            const layout = layoutRef.current;
            if (!layout) return;
            const { nodes, edges } = layout;
            for (const edge of edges) {
                const from = nodes.at(edge.from);
                const to = nodes.at(edge.to);
                if (!from || !to) continue;
                const alpha = 0.08 + 0.2 * neuralPulse(edge, timeSec);
                context.beginPath();
                context.strokeStyle = `rgba(${accent.r}, ${accent.g}, ${accent.b}, ${alpha.toFixed(3)})`;
                context.lineWidth = 1;
                context.moveTo(from.x * width, from.y * height);
                context.lineTo(to.x * width, to.y * height);
                context.stroke();
            }
            for (const node of nodes) {
                const channels = node.hub ? accent : primary;
                const pulse = neuralPulse(node, timeSec);
                const x = node.x * width;
                const y = node.y * height;
                // Halo first (a faint wide disc), then the bright core: the glow without a blur.
                context.beginPath();
                context.fillStyle = `rgba(${channels.r}, ${channels.g}, ${channels.b}, ${(0.1 * pulse).toFixed(3)})`;
                context.arc(x, y, node.radius * 3.2, 0, Math.PI * 2);
                context.fill();
                context.beginPath();
                context.fillStyle = `rgba(${channels.r}, ${channels.g}, ${channels.b}, ${(0.55 + 0.45 * pulse).toFixed(3)})`;
                context.arc(x, y, node.radius, 0, Math.PI * 2);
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
            // (Resizing clears the canvas, so a paused/static network needs this repaint.)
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
        // Colours arrive via colorsRef and the layout via layoutRef + redrawStillRef, so neither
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

export default NeuralBackground;
