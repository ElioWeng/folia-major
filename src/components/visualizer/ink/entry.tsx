import React from 'react';
import { defineVisualizer } from '../definition';

const VisualizerInk = React.lazy(() => import('./VisualizerInk'));

// src/components/visualizer/ink/entry.tsx
// Registers the Ink wash lyric style: every word of the current line blooms like brush
// ink as it is sung, from a faint, slightly blurred ink trace into dense, sharp ink,
// with the neighbouring lines dimmed. No tuning: the look is the theme colours, nothing
// else to adjust.
export default defineVisualizer({
    mode: 'ink',
    order: 210,
    labelKey: 'ui.visualizerInk',
    labelFallback: 'Ink',
    previewSeed: 'ink',
    previewStartOffset: 0,
    // 墨迹：毛笔字，唱到的字从淡墨洇开到浓墨
    glyph: (
        <>
            <path d="M4 20c7-1 13-7 16-16-5 1-11 4-14 9-1.5 2.5-2 5-2 7Z" />
            <path d="M18.5 5.5c.9.4 1.4 1.3 1.4 2.3" />
        </>
    ),
    command: {
        title: 'Visualizer: Ink',
        description: 'Switch to the Ink wash lyric visualizer, words bloom from faint ink traces into dark ink as they are sung',
        keywords: ['ink', 'ink wash', 'brush', '墨迹', '毛笔', '水墨'],
    },
    usesWordSegmentation: true,
    render: props => <VisualizerInk {...props} />,
});
