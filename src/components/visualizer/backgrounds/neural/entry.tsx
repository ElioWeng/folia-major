import React from 'react';
import { defineVisualizerBackground } from '../definition';
import NeuralBackground from './NeuralBackground';

// src/components/visualizer/backgrounds/neural/entry.tsx
// Registers the Neural shell background: plain Canvas 2D network nodes and links that slowly
// pulse in the theme colours. No tuning, no WebGL — the AI-theme counterpart to Starfield.
export default defineVisualizerBackground({
    mode: 'neural',
    order: 120,
    labelKey: 'options.visualizerBackgroundModeNeural',
    labelFallback: 'Neural',
    // 神经网络：缓慢脉动的节点与连线
    glyph: (
        <>
            <circle cx="6" cy="6" r="1.6" />
            <circle cx="18" cy="5" r="1.6" />
            <circle cx="12" cy="12" r="1.6" />
            <circle cx="5" cy="18" r="1.6" />
            <circle cx="18" cy="18" r="1.6" />
            <path d="M6 6l6 6M18 5l-6 7M12 12l-7 6M12 12l6 6M6 6l12-1" opacity="0.5" />
        </>
    ),
    command: {
        title: 'Background: Neural',
        description: 'Switch background to a pulsing neural network',
        keywords: ['neural', 'neural network', 'network', 'nodes', '神经网络', '神经', '节点', '背景切换到 神经网络', '背景切换到神经网络'],
    },
    // No `song`: the network draws the theme colours only, and blends to new ones in place (blendMs).
    render: ({ theme, isDaylight, seed, paused, staticMode, blendMs, blendProgress }) => (
        <div className="absolute inset-0 z-0" style={{ backgroundColor: theme.backgroundColor }}>
            <NeuralBackground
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
