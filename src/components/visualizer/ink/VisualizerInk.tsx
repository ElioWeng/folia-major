import React, { useEffect, useMemo, useRef } from 'react';
import { motion, AnimatePresence, useMotionValueEvent } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import type { Line, Word } from '../../../types';
import { getLineRenderEndTime } from '../../../utils/lyrics/renderHints';
import { resolveLyricTextDirection } from '../../../utils/lyrics/textDirection';
import { useVisualizerRuntime } from '../runtime';
import { type VisualizerSharedProps } from '../definition';
import VisualizerShell from '../VisualizerShell';
import VisualizerSubtitleOverlay from '../VisualizerSubtitleOverlay';
import { resolveSubtitleFontSizes } from '../subtitleFontSizes';
import { buildPostLyricLayoutUnits, buildDisplayWordsFromLayoutUnits } from '../../../utils/lyrics/cjkSemanticLayout';
import { resolveThemeFontStack, resolveThemeFontWeight } from '../../../utils/fontStacks';
import { resolveWordColor } from '../wordColoring';
import { inkWordState } from './inkWash';

// src/components/visualizer/ink/VisualizerInk.tsx
// Ink wash lyrics: every word of the current line is set in the theme colours, and each
// word blooms like brush ink as it is sung — from a faint, slightly blurred ink trace
// into dense, sharp ink, following its own sung window. Unsung words stay faint traces;
// sung words stay dense ink. The previous and next lines rest dimmed above and below.
// No tuning: the look is the theme colours, nothing else to adjust. The wash is
// time-driven, so the motion-value callback writes each word's opacity and blur straight
// to the DOM instead of setState: no per-frame React work while the ink blooms.

type VisualizerProps = VisualizerSharedProps;

const VisualizerInk: React.FC<VisualizerProps> = (props) => {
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

    // The motion-value callback reads the words through a ref, so a line change that
    // lands between renders cannot leave it washing the previous line's words. Each
    // word's ink colour is resolved once per words/theme change, not once per frame;
    // the faintness of an unsung word comes from its opacity, so the colour itself
    // never shifts as the ink blooms.
    const wordsRef = useRef(displayWords);
    const wordColors = useMemo(
        () => displayWords.map(word => resolveWordColor(word.text, theme.wordColors, theme.accentColor)),
        [displayWords, theme.wordColors, theme.accentColor],
    );
    // One word span per word, in word order; a stale slot is null after its word unmounts.
    const wordRefs = useRef<Array<HTMLSpanElement | null>>([]);
    const syncInk = (timeSeconds: number) => {
        const words = wordsRef.current;
        for (let index = 0; index < words.length; index += 1) {
            const span = wordRefs.current[index];
            if (!span) continue;
            const word = words[index]!;
            const state = inkWordState(word.startTime, word.endTime, timeSeconds);
            span.style.opacity = state.opacity.toFixed(3);
            span.style.filter = state.blurPx > 0 ? `blur(${state.blurPx.toFixed(2)}px)` : 'none';
        }
    };
    useEffect(() => {
        wordsRef.current = displayWords;
        wordRefs.current.length = displayWords.length;
        syncInk(currentTime.get());
    }, [displayWords, currentTime]);
    useMotionValueEvent(currentTime, 'change', (latest: number) => {
        syncInk(latest);
    });

    const mainFontSize = `clamp(${(2.25 * lyricsFontScale).toFixed(3)}rem, ${(6 * lyricsFontScale).toFixed(3)}vw, ${(4.5 * lyricsFontScale).toFixed(3)}rem)`;
    const emptyFontSize = `clamp(${(1.5 * lyricsFontScale).toFixed(3)}rem, ${(3.5 * lyricsFontScale).toFixed(3)}vw, ${(2.25 * lyricsFontScale).toFixed(3)}rem)`;
    const neighbourFontSize = `clamp(${(1.25 * lyricsFontScale).toFixed(3)}rem, ${(3 * lyricsFontScale).toFixed(3)}vw, ${(2 * lyricsFontScale).toFixed(3)}rem)`;
    const { translationFontSize, upcomingFontSize } = resolveSubtitleFontSizes(lyricsFontScale);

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
                                    className="flex flex-wrap w-full max-w-6xl content-center justify-center items-center"
                                    style={{
                                        fontFamily: resolveThemeFontStack(theme),
                                        fontSize: mainFontSize,
                                        fontWeight: resolveThemeFontWeight(theme, 600),
                                        lineHeight: 1.9,
                                    }}
                                >
                                    {displayWords.map((word, wordIndex) => (
                                        <span
                                            key={`${word.startTime}-${wordIndex}`}
                                            ref={(element) => {
                                                wordRefs.current[wordIndex] = element;
                                            }}
                                            className="inline-block whitespace-nowrap"
                                            style={{
                                                color: wordColors[wordIndex] ?? theme.accentColor,
                                                marginInlineEnd: '0.35em',
                                                willChange: 'opacity, filter',
                                            }}
                                        >
                                            {word.text}
                                        </span>
                                    ))}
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

export default VisualizerInk;
