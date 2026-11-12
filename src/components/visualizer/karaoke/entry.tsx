import React from 'react';
import { defineVisualizer } from '../definition';

const VisualizerKaraoke = React.lazy(() => import('./VisualizerKaraoke'));

// src/components/visualizer/karaoke/entry.tsx
// Registers the Karaoke lyric style: the word being sung fills left to right with the theme
// accent colour (KTV style), words not yet sung stay in the theme primary colour. The fill
// follows the per-word timing, so it tracks the singing rather than the line. No tuning:
// the look is the accent colour, nothing else to adjust.
export default defineVisualizer({
    mode: 'karaoke',
    order: 180,
    labelKey: 'ui.visualizerKaraoke',
    labelFallback: 'Karaoke',
    previewSeed: 'karaoke',
    previewStartOffset: 0,
    // 卡拉OK：唱到的字被主题强调色从左到右填满
    glyph: (
        <>
            <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
            <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
            <path d="M12 19v3" />
        </>
    ),
    command: {
        title: 'Visualizer: Karaoke',
        description: 'Switch to the Karaoke lyric visualizer, sung words fill with colour as they are sung',
        keywords: ['karaoke', 'ktv', 'sing along', '卡拉OK', '跟唱', '逐字填色'],
    },
    usesWordSegmentation: true,
    render: props => <VisualizerKaraoke {...props} />,
});
