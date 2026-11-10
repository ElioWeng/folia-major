import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence, useMotionValueEvent } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import type { Line, Word } from '../../../types';
import { getLineRenderEndTime } from '../../../utils/lyrics/renderHints';
import { splitLyricGraphemes } from '../../../utils/lyrics/graphemeTiming';
import { resolveLyricTextDirection } from '../../../utils/lyrics/textDirection';
import { useVisualizerRuntime } from '../runtime';
import { type VisualizerSharedProps } from '../definition';
import VisualizerShell from '../VisualizerShell';
import VisualizerSubtitleOverlay from '../VisualizerSubtitleOverlay';
import { resolveSubtitleFontSizes } from '../subtitleFontSizes';
import { buildPostLyricLayoutUnits, buildDisplayWordsFromLayoutUnits } from '../../../utils/lyrics/cjkSemanticLayout';
import { resolveThemeFontStack, resolveThemeFontWeight } from '../../../utils/fontStacks';
import { colorWithAlpha } from '../colorMix';
import {
    WAVE_LENGTH_CHARS,
    WAVE_PERIOD_SECONDS,
    resolveWaveActiveWordIndex,
    waveAmplitudeForIntensity,
} from './waveLayout';
import './Wave.css';

// src/components/visualizer/wave/VisualizerWave.tsx
// Wave lyrics: every character of the current line rides a sine wave whose phase spreads by
// character order and travels with time, while the word being sung grows slightly and lights
// up in the theme accent colour, with the previous and next lines dimmed above and below it.
// No tuning: the look is the accent colour. The bob is a CSS animation (each character starts
// its cycle at a different phase via a negative animation-delay), and the sung word is a
// single guarded scalar that only changes at word boundaries — no per-frame React work.

type VisualizerProps = VisualizerSharedProps;

const VisualizerWave: React.FC<VisualizerProps> = (props) => {
    const {
        currentTime,
        currentLineIndex,
        lines,
        theme,
        subtitleTheme,
        audioPower,
        audioBands,
        showText = true,
        lyricsFontScale = 1,
        subtitleFontScale = 1,
        subtitleOverlayOpacity,
        subtitleOverlayBackground,
        subtitleUpcomingLyricsBlur,
        isPlayerChromeHidden = false,
        hideTranslationSubtitle = false,
        subtitleOverlayLayout,
    } = props;
    const { t } = useTranslation();
    const {
        recentCompletedLine,
        nextLines,
    } = useVisualizerRuntime({
        currentTime,
        currentLineIndex,
        lines,
        getLineEndTime: getLineRenderEndTime,
    });
    // `lines[i]` is typed non-null, so the runtime's activeLine cannot carry the "no line"
    // case in the type system; derive it from the index range instead, where it is nullable.
    const activeLine: Line | null = currentLineIndex >= 0 && currentLineIndex < lines.length
        ? lines[currentLineIndex]
        : null;

    const displayWords = useMemo(() => {
        if (!activeLine) return [] as Word[];
        const layoutUnits = buildPostLyricLayoutUnits(activeLine, { semantic: true, sticky: true });
        return buildDisplayWordsFromLayoutUnits(layoutUnits);
    }, [activeLine]);
    // Each word's graphemes, with the running character index across the line: the wave phase
    // spreads by character order, so a word starting mid-wave keeps the phase continuous.
    const waveWords = useMemo(() => {
        let cursor = 0;
        return displayWords.map(word => {
            const graphemes = splitLyricGraphemes(word.text);
            const startIndex = cursor;
            cursor += graphemes.length;
            return { word, graphemes, startIndex };
        });
    }, [displayWords]);
    // The motion-value callback reads the words through a ref so a line change that lands
    // between renders cannot leave it holding the previous line's timings; the effect below
    // re-syncs the index on every words change, so the ref is only a fast path.
    const wordsRef = useRef(displayWords);
    const [activeWordIndex, setActiveWordIndex] = useState(
        () => resolveWaveActiveWordIndex(displayWords, currentTime.get()),
    );
    useEffect(() => {
        wordsRef.current = displayWords;
        setActiveWordIndex(resolveWaveActiveWordIndex(displayWords, currentTime.get()));
    }, [displayWords, currentTime]);
    useMotionValueEvent(currentTime, 'change', (latest: number) => {
        const next = resolveWaveActiveWordIndex(wordsRef.current, latest);
        setActiveWordIndex(prev => (next === prev ? prev : next));
    });

    const mainFontSize = `clamp(${(2.25 * lyricsFontScale).toFixed(3)}rem, ${(6 * lyricsFontScale).toFixed(3)}vw, ${(4.5 * lyricsFontScale).toFixed(3)}rem)`;
    const emptyFontSize = `clamp(${(1.5 * lyricsFontScale).toFixed(3)}rem, ${(3.5 * lyricsFontScale).toFixed(3)}vw, ${(2.25 * lyricsFontScale).toFixed(3)}rem)`;
    const neighbourFontSize = `clamp(${(1.25 * lyricsFontScale).toFixed(3)}rem, ${(3 * lyricsFontScale).toFixed(3)}vw, ${(2 * lyricsFontScale).toFixed(3)}rem)`;
    const { translationFontSize, upcomingFontSize } = resolveSubtitleFontSizes(lyricsFontScale);
    const activeGlow = useMemo(
        () => `0 0 24px ${colorWithAlpha(theme.accentColor, 0.55)}, 0 0 64px ${colorWithAlpha(theme.accentColor, 0.3)}`,
        [theme.accentColor],
    );
    const waveAmplitude = useMemo(
        () => waveAmplitudeForIntensity(theme.animationIntensity),
        [theme.animationIntensity],
    );

    const previousLine = currentLineIndex > 0 ? lines[currentLineIndex - 1] : undefined;
    // Before the first line, the next line to preview is lines[0], not a blank slot.
    const nextIndex = currentLineIndex < 0 ? 0 : currentLineIndex + 1;
    const nextLine = nextIndex < lines.length ? lines[nextIndex] : undefined;

    return (
        <VisualizerShell
            theme={theme}
            audioPower={audioPower}
            audioBands={audioBands}
            sharedProps={props}
        >
            <div className="relative z-10 w-full h-[70vh] flex flex-col items-center justify-center p-8 pointer-events-none">
                {showText && (
                    <>
                        <div
                            className="text-center opacity-25 mb-8 max-w-4xl truncate"
                            style={{
                                color: theme.primaryColor,
                                fontFamily: resolveThemeFontStack(theme),
                                fontSize: neighbourFontSize,
                                fontWeight: resolveThemeFontWeight(theme, 500),
                            }}
                        >
                            {previousLine?.fullText ?? ''}
                        </div>

                        <AnimatePresence mode="popLayout">
                            {activeLine && (
                                <motion.div
                                    key={`${activeLine.startTime}-${currentLineIndex}`}
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    exit={{ opacity: 0 }}
                                    dir={resolveLyricTextDirection(activeLine.fullText)}
                                    className="w-full max-w-6xl text-center"
                                    style={{
                                        fontFamily: resolveThemeFontStack(theme),
                                        fontSize: mainFontSize,
                                        fontWeight: resolveThemeFontWeight(theme, 600),
                                        lineHeight: 1.6,
                                        whiteSpace: 'pre-wrap',
                                        '--wave-amp': `${waveAmplitude}px`,
                                    } as React.CSSProperties}
                                >
                                    {waveWords.map(({ word, graphemes, startIndex }, wordIndex) => {
                                        const isActiveWord = wordIndex === activeWordIndex;
                                        return (
                                            <span
                                                key={`${word.startTime}-${wordIndex}`}
                                                className={isActiveWord ? 'wave-word wave-word-active' : 'wave-word'}
                                                style={{
                                                    color: isActiveWord ? theme.accentColor : theme.primaryColor,
                                                    textShadow: isActiveWord ? activeGlow : undefined,
                                                    marginInlineEnd: '0.35em',
                                                }}
                                            >
                                                {graphemes.map((char, localIndex) => {
                                                    const globalIndex = startIndex + localIndex;
                                                    const phase = (globalIndex % WAVE_LENGTH_CHARS) / WAVE_LENGTH_CHARS;
                                                    return (
                                                        <span
                                                            key={`${wordIndex}-${localIndex}`}
                                                            className="wave-char"
                                                            style={{ animationDelay: `${-phase * WAVE_PERIOD_SECONDS}s` }}
                                                        >
                                                            {char}
                                                        </span>
                                                    );
                                                })}
                                            </span>
                                        );
                                    })}
                                </motion.div>
                            )}

                            {!activeLine && (
                                <motion.div
                                    key="empty"
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    exit={{ opacity: 0 }}
                                    className="text-2xl opacity-50"
                                    style={{
                                        color: theme.secondaryColor,
                                        fontSize: emptyFontSize,
                                    }}
                                >
                                    {t('ui.waitingForMusic')}
                                </motion.div>
                            )}
                        </AnimatePresence>

                        <div
                            className="text-center opacity-25 mt-8 max-w-4xl truncate"
                            style={{
                                color: theme.primaryColor,
                                fontFamily: resolveThemeFontStack(theme),
                                fontSize: neighbourFontSize,
                                fontWeight: resolveThemeFontWeight(theme, 500),
                            }}
                        >
                            {nextLine?.fullText ?? ''}
                        </div>
                    </>
                )}
            </div>

            <VisualizerSubtitleOverlay
                showText={showText}
                activeLine={activeLine}
                recentCompletedLine={recentCompletedLine}
                nextLines={nextLines}
                theme={theme}
                subtitleTheme={subtitleTheme}
                translationFontSize={translationFontSize}
                upcomingFontSize={upcomingFontSize}
                subtitleOverlayOpacity={subtitleOverlayOpacity}
                subtitleOverlayBackground={subtitleOverlayBackground}
                subtitleUpcomingLyricsBlur={subtitleUpcomingLyricsBlur}
                subtitleFontScale={subtitleFontScale}
                isPlayerChromeHidden={isPlayerChromeHidden}
                hideTranslationSubtitle={hideTranslationSubtitle}
                subtitleOverlayLayout={subtitleOverlayLayout}
            />
        </VisualizerShell>
    );
};

export default VisualizerWave;
