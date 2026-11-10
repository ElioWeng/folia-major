import React from 'react';
import { defineVisualizer } from '../definition';

const VisualizerWave = React.lazy(() => import('./VisualizerWave'));

// src/components/visualizer/wave/entry.tsx
// Registers the Wave lyric style: every character of the current line rides a sine wave
// whose phase spreads by character order and travels with time, and the word being sung
// grows slightly and lights up in the theme accent colour. The bob is a CSS animation,
// so the wave runs without any per-frame React work. No tuning: the look is the accent
// colour, nothing else to adjust.
export default defineVisualizer({
    mode: 'wave',
    order: 170,
    labelKey: 'ui.visualizerWave',
    labelFallback: 'Wave',
    previewSeed: 'wave',
    previewStartOffset: 0,
    // 波浪：每个字踩着波浪起伏
    glyph: (
        <>
            <path d="M3 12c2-2.5 4-2.5 6 0s4 2.5 6 0 3-2 3 0" />
            <path d="M3 17c2-2.5 4-2.5 6 0s4 2.5 6 0 3-2 3 0" opacity="0.35" />
        </>
    ),
    command: {
        title: 'Visualizer: Wave',
        description: 'Switch to the Wave lyric visualizer, characters riding a sine wave as they are sung',
        keywords: ['wave', 'sine wave', 'wavy lyrics', '波浪', '波浪起伏', '正弦波'],
    },
    usesWordSegmentation: true,
    render: props => <VisualizerWave {...props} />,
});
