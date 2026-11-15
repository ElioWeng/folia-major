import React from 'react';
import { motionValue } from 'framer-motion';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_THEME } from '@/services/baseThemes';
import { VISUALIZER_BACKGROUND_REGISTRY } from '@/components/visualizer/backgrounds/registry';
import { VISUALIZER_REGISTRY } from '@/components/visualizer/registry';
import VisualizerNeural from '@/components/visualizer/neural/VisualizerNeural';
import {
    BUILTIN_VISUALIZER_BACKGROUND_MODES,
    BUILTIN_VISUALIZER_MODES,
} from '@/types/visualizerModes';

// test/unit/visualizer/neuralTheme.test.ts
// Locks the Neural AI theme: one `neural` id shared by the lyric style and the background
// (two independent registries), the style's three-line window with its terminal prompt, and
// the background's place at the end of both pickers.
vi.mock('@/components/visualizer/backgrounds/VisualizerBackgroundRenderer', () => ({
    default: () => React.createElement('div', { 'data-testid': 'background-renderer' }),
}));
vi.mock('@/components/visualizer/VisualizerHarmonyOverlay', () => ({
    default: () => React.createElement('div', { 'data-testid': 'harmony-overlay' }),
}));

const createAudioBands = () => ({
    bass: motionValue(0),
    lowMid: motionValue(0),
    mid: motionValue(0),
    vocal: motionValue(0),
    treble: motionValue(0),
});

const LINES = [
    {
        id: 'line-0',
        words: [{ text: '上一句', startTime: 0, endTime: 2 }],
        startTime: 0,
        endTime: 2,
        fullText: '上一句',
        translation: 'previous line',
        isChorus: false,
    },
    {
        id: 'line-1',
        words: [{ text: '当前行', startTime: 2, endTime: 4 }],
        startTime: 2,
        endTime: 4,
        fullText: '当前行',
        translation: 'current line',
        isChorus: false,
    },
    {
        id: 'line-2',
        words: [{ text: '下一句', startTime: 4, endTime: 6 }],
        startTime: 4,
        endTime: 6,
        fullText: '下一句',
        translation: 'next line',
        isChorus: false,
    },
];

describe('Neural theme registration', () => {
    it('registers one neural lyric style, last in the picker', () => {
        const entry = VISUALIZER_REGISTRY.find(candidate => candidate.mode === 'neural');
        expect(entry).toBeDefined();
        expect(entry!.order).toBe(220);
        expect(entry!.labelKey).toBe('ui.visualizerNeural');
        expect(entry!.labelFallback).toBe('Neural');
        expect(entry!.previewSeed).toBe('neural');
        expect(typeof entry!.render).toBe('function');
        expect(entry!.command?.title).toBe('Visualizer: Neural');
        expect(VISUALIZER_REGISTRY.at(-1)!.mode).toBe('neural');
    });

    it('registers one neural background, last in the picker', () => {
        const entry = VISUALIZER_BACKGROUND_REGISTRY.find(candidate => candidate.mode === 'neural');
        expect(entry).toBeDefined();
        expect(entry!.order).toBe(120);
        expect(entry!.labelKey).toBe('options.visualizerBackgroundModeNeural');
        expect(entry!.labelFallback).toBe('Neural');
        expect(typeof entry!.render).toBe('function');
        expect(entry!.command?.title).toBe('Background: Neural');
        expect(VISUALIZER_BACKGROUND_REGISTRY.at(-1)!.mode).toBe('neural');
    });

    it('counts 26 styles and 13 backgrounds in the builtin lists', () => {
        expect(BUILTIN_VISUALIZER_MODES).toContain('neural');
        expect(BUILTIN_VISUALIZER_MODES).toHaveLength(26);
        expect(BUILTIN_VISUALIZER_BACKGROUND_MODES).toContain('neural');
        expect(BUILTIN_VISUALIZER_BACKGROUND_MODES).toHaveLength(13);
    });
});

describe('VisualizerNeural', () => {
    it('shows the three-line window with a terminal prompt on the current line', () => {
        const markup = renderToStaticMarkup(React.createElement(VisualizerNeural, {
            currentTime: motionValue(0),
            currentLineIndex: 1,
            lines: LINES,
            theme: DEFAULT_THEME,
            audioPower: motionValue(0),
            audioBands: createAudioBands(),
            onBack: () => undefined,
        }));

        expect(markup).toContain('visualizer-neural');
        expect(markup).toContain('上一句');
        expect(markup).toContain('当前行');
        expect(markup).toContain('下一句');
        expect(markup).toContain('›');
        expect(markup).toContain('current line');
        // The current line glows in the accent colour; the neighbours stay dimmed.
        expect(markup).toContain(DEFAULT_THEME.accentColor);
        expect(markup).toContain('text-shadow');
    });

    it('draws over the shared background layer, unlike Still', () => {
        const markup = renderToStaticMarkup(React.createElement(VisualizerNeural, {
            currentTime: motionValue(0),
            currentLineIndex: 1,
            lines: LINES,
            theme: DEFAULT_THEME,
            audioPower: motionValue(0),
            audioBands: createAudioBands(),
            onBack: () => undefined,
        }));

        expect(markup).toContain('background-renderer');
    });

    it('hides the translation when asked', () => {
        const markup = renderToStaticMarkup(React.createElement(VisualizerNeural, {
            currentTime: motionValue(0),
            currentLineIndex: 1,
            lines: LINES,
            theme: DEFAULT_THEME,
            audioPower: motionValue(0),
            audioBands: createAudioBands(),
            hideTranslationSubtitle: true,
            onBack: () => undefined,
        }));

        expect(markup).not.toContain('current line');
    });

    it('leaves the previous slot empty on the first line instead of wrapping to the last line', () => {
        const markup = renderToStaticMarkup(React.createElement(VisualizerNeural, {
            currentTime: motionValue(0),
            currentLineIndex: 0,
            lines: LINES,
            theme: DEFAULT_THEME,
            audioPower: motionValue(0),
            audioBands: createAudioBands(),
            onBack: () => undefined,
        }));

        // First line is current, second line is next; the last line must not wrap
        // into the previous slot (lines.at(-1) would render it there).
        expect(markup).toContain('上一句');
        expect(markup).toContain('当前行');
        expect(markup).not.toContain('下一句');
        expect(markup).not.toContain('next line');
        // Exactly one empty placeholder: the previous slot.
        expect(markup.split('h-20').length - 1).toBe(1);
    });

    it('does not repeat a single line in the previous slot', () => {
        const markup = renderToStaticMarkup(React.createElement(VisualizerNeural, {
            currentTime: motionValue(0),
            currentLineIndex: 0,
            lines: [LINES[1]],
            theme: DEFAULT_THEME,
            audioPower: motionValue(0),
            audioBands: createAudioBands(),
            onBack: () => undefined,
        }));

        expect(markup.split('当前行').length - 1).toBe(1);
        // Both the previous and the next slot are empty placeholders.
        expect(markup.split('h-20').length - 1).toBe(2);
    });
});
