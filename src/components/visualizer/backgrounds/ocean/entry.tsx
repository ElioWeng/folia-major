import React from 'react';
import { defineVisualizerBackground } from '../definition';
import OceanBackground from './OceanBackground';

// src/components/visualizer/backgrounds/ocean/entry.tsx
// Registers the Ocean shell background: plain Canvas 2D waves rolling in the theme colours
// with light glints floating on the water, deeper at night and washed out by day. No tuning,
// no WebGL — a wave layer over the theme gradient.
export default defineVisualizerBackground({
    mode: 'ocean',
    order: 100,
    labelKey: 'options.visualizerBackgroundModeOcean',
    labelFallback: 'Ocean',
    // 海洋：起伏的海浪与水面光斑
    glyph: (
        <>
            <path d="M2 8c2.5 0 2.5 2 5 2s2.5-2 5-2 2.5 2 5 2 2.5-2 5-2" />
            <path d="M2 14c2.5 0 2.5 2 5 2s2.5-2 5-2 2.5 2 5 2 2.5-2 5-2" />
            <path d="M2 20c2.5 0 2.5 2 5 2s2.5-2 5-2 2.5 2 5 2 2.5-2 5-2" />
        </>
    ),
    command: {
        title: 'Background: Ocean',
        description: 'Switch background to rolling ocean waves',
        keywords: ['ocean', 'sea', 'waves', 'marine', '海洋', '海浪', '大海', '背景切换到 海洋', '背景切换到海洋'],
    },
    // No `song`: the sea draws the theme colours only, and blends to new ones in place (blendMs).
    render: ({ theme, isDaylight, seed, paused, staticMode, blendMs, blendProgress }) => (
        <div className="absolute inset-0 z-0" style={{ backgroundColor: theme.backgroundColor }}>
            <OceanBackground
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
