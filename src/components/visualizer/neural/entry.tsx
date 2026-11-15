import React from 'react';
import { defineVisualizer } from '../definition';

const VisualizerNeural = React.lazy(() => import('./VisualizerNeural'));

// src/components/visualizer/neural/entry.tsx
// Registers the Neural AI-theme lyric style: Still's three-line window, with the current line
// lit in the accent colour, a soft glow, and a terminal-style `›` prompt at its head.
export default defineVisualizer({
    mode: 'neural',
    order: 220,
    labelKey: 'ui.visualizerNeural',
    labelFallback: 'Neural',
    previewSeed: 'neural',
    previewStartOffset: 0,
    // 神经：终端符 + 强调色辉光的三行歌词
    glyph: (
        <>
            <circle cx="6" cy="6" r="1.6" />
            <circle cx="18" cy="6" r="1.6" />
            <circle cx="12" cy="18" r="1.6" />
            <path d="M6 6l6 12M18 6l-6 12M7.5 6h9" opacity="0.5" />
            <path d="M4 12h16" opacity="0.35" />
        </>
    ),
    command: {
        title: 'Visualizer: Neural',
        description: 'Switch to the Neural AI-theme lyric visualizer',
        keywords: ['neural', 'neural network', 'AI', 'terminal', 'prompt', '神经', '神经网络', '终端', '可视化：神经'],
    },
    render: props => <VisualizerNeural {...props} />,
});
