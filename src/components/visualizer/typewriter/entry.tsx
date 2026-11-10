import React from 'react';
import { defineVisualizer } from '../definition';

const VisualizerTypewriter = React.lazy(() => import('./VisualizerTypewriter'));

// src/components/visualizer/typewriter/entry.tsx
// Registers the Typewriter lyric style: the current line is typed out grapheme by grapheme
// following the sung timing, with a blinking caret after the last typed character and the
// sung characters kept on screen, the current line lit in the theme accent colour.
// No tuning: the look is the accent colour, nothing else to adjust.
export default defineVisualizer({
    mode: 'typewriter',
    order: 160,
    labelKey: 'ui.visualizerTypewriter',
    labelFallback: 'Typewriter',
    previewSeed: 'typewriter',
    previewStartOffset: 0,
    // 打字机：字跟着演唱一个一个打出来
    glyph: (
        <>
            <rect x="3" y="7" width="18" height="11" rx="2" />
            <path d="M7 11h.01" />
            <path d="M11 11h.01" />
            <path d="M15 11h.01" />
            <path d="M7 14.5h10" opacity="0.35" />
        </>
    ),
    command: {
        title: 'Visualizer: Typewriter',
        description: 'Switch to the Typewriter lyric visualizer, characters typed out as they are sung',
        keywords: ['typewriter', 'typing', 'typewriter lyrics', '打字机', '打字', '逐字打出'],
    },
    render: props => <VisualizerTypewriter {...props} />,
});
