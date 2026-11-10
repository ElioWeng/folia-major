import React from 'react';
import { defineVisualizerBackground } from '../definition';
import StarfieldBackground from './StarfieldBackground';

// src/components/visualizer/backgrounds/starfield/entry.tsx
// Registers the Starfield shell background: plain Canvas 2D stars that slowly twinkle in the
// theme colours. No tuning, no WebGL — the simplest background layer.
export default defineVisualizerBackground({
    mode: 'starfield',
    order: 60,
    labelKey: 'options.visualizerBackgroundModeStarfield',
    labelFallback: 'Starfield',
    // 星空：缓慢闪烁的星点
    glyph: (
        <>
            <path d="M12 4.5l1.1 2.6 2.6 1.1-2.6 1.1L12 11.9l-1.1-2.6-2.6-1.1 2.6-1.1z" />
            <path d="M5 16.5h.01M18.5 15.5h.01M7.5 7h.01M17 7.5h.01" strokeWidth="2.2" opacity="0.5" />
        </>
    ),
    command: {
        title: 'Background: Starfield',
        description: 'Switch background to a twinkling starfield',
        keywords: ['starfield', 'stars', 'twinkle', 'starry sky', '星空', '星星', '闪烁', '背景切换到 星空', '背景切换到星空'],
    },
    // No `song`: the stars draw the theme colours only, and blend to new ones in place (blendMs).
    render: ({ theme, isDaylight, seed, paused, staticMode, blendMs, blendProgress }) => (
        <div className="absolute inset-0 z-0" style={{ backgroundColor: theme.backgroundColor }}>
            <StarfieldBackground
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
