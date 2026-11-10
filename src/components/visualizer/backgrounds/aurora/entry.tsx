import React from 'react';
import { defineVisualizerBackground } from '../definition';
import AuroraBackground from './AuroraBackground';

// src/components/visualizer/backgrounds/aurora/entry.tsx
// Registers the Aurora shell background: plain Canvas 2D ribbons of light drifting slowly
// across the upper sky in the theme colours. No tuning, no WebGL — the simplest background layer.
export default defineVisualizerBackground({
    mode: 'aurora',
    order: 70,
    labelKey: 'options.visualizerBackgroundModeAurora',
    labelFallback: 'Aurora',
    // 极光：缓慢飘动的极光带
    glyph: (
        <>
            <path d="M3 9c3-3 6 3 9 0s6 3 9 0" />
            <path d="M3 15c3-3 6 3 9 0s6 3 9 0" opacity="0.5" />
        </>
    ),
    command: {
        title: 'Background: Aurora',
        description: 'Switch background to drifting aurora bands',
        keywords: ['aurora', 'northern lights', 'aurora bands', '极光', '北极光', '背景切换到 极光', '背景切换到极光'],
    },
    // No `song`: the bands draw the theme colours only, and blend to new ones in place (blendMs).
    render: ({ theme, isDaylight, seed, paused, staticMode, blendMs, blendProgress }) => (
        <div className="absolute inset-0 z-0" style={{ backgroundColor: theme.backgroundColor }}>
            <AuroraBackground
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
