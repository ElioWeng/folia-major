import React from 'react';
import { defineVisualizer } from '../definition';

const VisualizerWaterfall = React.lazy(() => import('./VisualizerWaterfall'));

// src/components/visualizer/waterfall/entry.tsx
// Registers the Waterfall lyric style: lines drop in from above one after another, the line
// being sung rests in the middle lit in the theme accent colour, and the line just sung falls
// away below and fades. No tuning: the look is the accent colour, nothing else to adjust.
export default defineVisualizer({
    mode: 'waterfall',
    order: 150,
    labelKey: 'ui.visualizerWaterfall',
    labelFallback: 'Waterfall',
    previewSeed: 'waterfall',
    previewStartOffset: 0,
    // 瀑布：歌词像瀑布一样自上落下
    glyph: (
        <>
            <path d="M7 4v6" />
            <path d="M12 3v9" />
            <path d="M17 5v5" />
            <path d="M4 20c2-1.5 4-1.5 6 0s4 1.5 6 0 3-1.2 4 0" opacity="0.35" />
        </>
    ),
    command: {
        title: 'Visualizer: Waterfall',
        description: 'Switch to the Waterfall lyric visualizer, lines falling like a cascade',
        keywords: ['waterfall', 'cascade', 'falling lyrics', '瀑布', '瀑布流', '流水歌词'],
    },
    render: props => <VisualizerWaterfall {...props} />,
});
