import React from 'react';
import { defineVisualizerBackground } from '../definition';
import PetalsBackground from './PetalsBackground';

// src/components/visualizer/backgrounds/petals/entry.tsx
// Registers the Petals shell background: plain Canvas 2D cherry-blossom petals drifting
// slowly down, swaying side to side and spinning gently, in blossom pink nudged toward
// the theme accent colour. No tuning, no WebGL — the simplest background layer.
export default defineVisualizerBackground({
    mode: 'petals',
    order: 110,
    labelKey: 'options.visualizerBackgroundModePetals',
    labelFallback: 'Petals',
    // 樱花：粉色花瓣旋转飘落、左右轻晃
    glyph: (
        <>
            <path d="M12 3c3.2 3 3.2 7.5 0 10-3.2-2.5-3.2-7 0-10Z" />
            <path d="M12 13v8" opacity="0.5" />
            <path d="M6 7.5c1.8 1.2 2.4 3.4 1.2 5.2" opacity="0.5" />
            <path d="M18 7.5c-1.8 1.2-2.4 3.4-1.2 5.2" opacity="0.5" />
        </>
    ),
    command: {
        title: 'Background: Petals',
        description: 'Switch background to falling cherry blossom petals',
        keywords: ['petals', 'cherry blossom', 'falling petals', 'blossom', '樱花', '花瓣', '飘落', '背景切换到 樱花', '背景切换到樱花'],
    },
    // No `song`: the petals draw the theme colours only, and blend to new ones in place (blendMs).
    render: ({ theme, isDaylight, seed, paused, staticMode, blendMs, blendProgress }) => (
        <div className="absolute inset-0 z-0" style={{ backgroundColor: theme.backgroundColor }}>
            <PetalsBackground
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
