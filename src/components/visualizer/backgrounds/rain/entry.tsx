import React from 'react';
import { defineVisualizerBackground } from '../definition';
import RainBackground from './RainBackground';

// src/components/visualizer/backgrounds/rain/entry.tsx
// Registers the Rain shell background: plain Canvas 2D rain streaks falling in slanted
// layers in the theme colours, with faint ripples where the nearer drops land. No tuning,
// no WebGL — the simplest background layer.
export default defineVisualizerBackground({
    mode: 'rain',
    order: 80,
    labelKey: 'options.visualizerBackgroundModeRain',
    labelFallback: 'Rain',
    // 雨：斜落的雨丝，地面有淡淡涟漪
    glyph: (
        <>
            <path d="M7 3.5L5 9M12 2.5L10 8M17 3.5L15 9" />
            <path d="M5 18.5c1.5-1.2 3.5-1.2 5 0s3.5 1.2 5 0" opacity="0.5" />
        </>
    ),
    command: {
        title: 'Background: Rain',
        description: 'Switch background to falling rain',
        keywords: ['rain', 'raindrops', 'rainy', 'shower', 'rainfall', '雨', '下雨', '雨天', '背景切换到 雨', '背景切换到雨'],
    },
    // No `song`: the rain draws the theme colours only, and blends to new ones in place (blendMs).
    render: ({ theme, isDaylight, seed, paused, staticMode, blendMs, blendProgress }) => (
        <div className="absolute inset-0 z-0" style={{ backgroundColor: theme.backgroundColor }}>
            <RainBackground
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
