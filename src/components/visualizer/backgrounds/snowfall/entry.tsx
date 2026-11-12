import React from 'react';
import { defineVisualizerBackground } from '../definition';
import SnowfallBackground from './SnowfallBackground';

// src/components/visualizer/backgrounds/snowfall/entry.tsx
// Registers the Snowfall shell background: plain Canvas 2D snowflakes drifting slowly down
// and swaying side to side in the theme colours. No tuning, no WebGL — the simplest
// background layer.
export default defineVisualizerBackground({
    mode: 'snowfall',
    order: 90,
    labelKey: 'options.visualizerBackgroundModeSnowfall',
    labelFallback: 'Snowfall',
    // 雪花：缓缓飘落、左右轻晃的雪
    glyph: (
        <>
            <path d="M2 12h20M12 2v20" />
            <path d="m20 16-4-4 4-4" />
            <path d="m4 8 4 4-4 4" />
            <path d="m16 4-4 4-4 4" />
            <path d="m8 20 4-4 4 4" />
        </>
    ),
    command: {
        title: 'Background: Snowfall',
        description: 'Switch background to gently falling snow',
        keywords: ['snowfall', 'snow', 'snowflakes', 'snowing', '雪花', '下雪', '雪天', '背景切换到 雪花', '背景切换到雪花'],
    },
    // No `song`: the snow draws the theme colours only, and blends to new ones in place (blendMs).
    render: ({ theme, isDaylight, seed, paused, staticMode, blendMs, blendProgress }) => (
        <div className="absolute inset-0 z-0" style={{ backgroundColor: theme.backgroundColor }}>
            <SnowfallBackground
                theme={theme}
                isDaylight={isDaylight}
                seed={seed}
                paused={paused}
                staticMode={staticMode}
                blendMs={blendMs}
                blendProgress={blendProgress}
            />
        </div>
    ),
});
