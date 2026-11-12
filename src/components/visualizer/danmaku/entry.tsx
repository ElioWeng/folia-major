import React from 'react';
import { defineVisualizer } from '../definition';

const VisualizerDanmaku = React.lazy(() => import('./VisualizerDanmaku'));

// src/components/visualizer/danmaku/entry.tsx
// Registers the Danmaku lyric style: each line drifts across the screen right to left
// like a bullet comment, entering just before it is sung. The line being sung is enlarged
// and highlighted in the accent colour; the other lines ride their own vertical tracks at
// half opacity. No tuning: the look is the theme colours, nothing else to adjust.
export default defineVisualizer({
    mode: 'danmaku',
    order: 190,
    labelKey: 'ui.visualizerDanmaku',
    labelFallback: 'Danmaku',
    previewSeed: 'danmaku',
    previewStartOffset: 0,
    // 弹幕：歌词像弹幕一样从右往左飘过，当前行放大高亮
    glyph: (
        <>
            <path d="M21 5H9" />
            <path d="M12 2 9 5l3 3" />
            <path d="M21 12H5" />
            <path d="M8 9 5 12l3 3" />
            <path d="M21 19H11" />
            <path d="M14 16l-3 3 3 3" />
        </>
    ),
    command: {
        title: 'Visualizer: Danmaku',
        description: 'Switch to the Danmaku lyric visualizer, lyric lines drift across the screen right to left like bullet comments',
        keywords: ['danmaku', 'bullet comments', 'floating lyrics', '弹幕', '飘过', '横飘'],
    },
    render: props => <VisualizerDanmaku {...props} />,
});
