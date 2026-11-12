import React from 'react';
import { defineVisualizer } from '../definition';

const VisualizerBubbles = React.lazy(() => import('./VisualizerBubbles'));

// src/components/visualizer/bubbles/entry.tsx
// Registers the Bubbles lyric style: every word of the current line rides in its own
// bubble, floating slowly upward while it sways side to side; the bubble being sung lights
// up in the theme accent colour and grows a little, and the neighbouring lines rest in
// smaller, dimmer bubbles above and below. No tuning: the look is the theme colours,
// nothing else to adjust.
export default defineVisualizer({
    mode: 'bubbles',
    order: 200,
    labelKey: 'ui.visualizerBubbles',
    labelFallback: 'Bubbles',
    previewSeed: 'bubbles',
    previewStartOffset: 0,
    // 泡泡：每个字装在气泡里往上飘，唱到的气泡变亮放大
    glyph: (
        <>
            <path d="M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z" />
            <path d="M8.5 9.5a4.5 4.5 0 0 1 3-1.6" />
            <path d="M18.5 3.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z" />
        </>
    ),
    command: {
        title: 'Visualizer: Bubbles',
        description: 'Switch to the Bubbles lyric visualizer, words float up in bubbles and light up as they are sung',
        keywords: ['bubbles', 'bubble', 'floating bubbles', '泡泡', '气泡', '上浮'],
    },
    usesWordSegmentation: true,
    render: props => <VisualizerBubbles {...props} />,
});
