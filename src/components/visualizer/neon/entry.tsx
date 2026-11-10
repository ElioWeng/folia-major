import React from 'react';
import { defineVisualizer } from '../definition';

const VisualizerNeon = React.lazy(() => import('./VisualizerNeon'));

// src/components/visualizer/neon/entry.tsx
// Registers the Neon sign lyric style: the current line glows word by word in the theme
// accent colour, like a lit tube, with the neighbouring lines dimmed.
export default defineVisualizer({
    mode: 'neon',
    order: 140,
    labelKey: 'ui.visualizerNeon',
    labelFallback: 'Neon',
    previewSeed: 'neon',
    previewStartOffset: 0,
    // 霓虹：灯管描边的发光歌词
    glyph: (
        <>
            <path d="M6 18V9a3 3 0 0 1 6 0v6a3 3 0 0 0 6 0V6" />
            <path d="M4 20h16" opacity="0.35" />
        </>
    ),
    command: {
        title: 'Visualizer: Neon',
        description: 'Switch to the Neon sign lyric visualizer',
        keywords: ['neon', 'neon sign', 'glow sign', '霓虹', '霓虹灯', '灯牌'],
    },
    usesWordSegmentation: true,
    render: props => <VisualizerNeon {...props} />,
});
