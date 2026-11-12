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
import { karaokeWordFill } from './karaokeFill';

// src/components/visualizer/karaoke/VisualizerKaraoke.tsx
// Karaoke lyrics: each word of the current line is drawn twice — once in the theme primary
// colour, once in the accent colour clipped to the fraction already sung — so the accent
// sweeps across the word left to right (right to left in RTL) as it is sung, like KTV.
// No tuning: the look is the accent colour, nothing else to adjust. The fill is a
// continuous value, so the motion-value callback writes the clip width straight to the DOM
// instead of setState: no per-frame React work while a word fills.

type VisualizerProps = VisualizerSharedProps;

const VisualizerKaraoke: React.FC<VisualizerProps> = (props) => {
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

    // The motion-value callback reads the words through a ref so a line change that lands
    // between renders cannot leave it holding the previous line's timings; the effect below
    // re-syncs the fills on every words change, so the ref is only a fast path.
    const wordsRef = useRef(displayWords);
    // One accent overlay per word, in word order; a stale slot is null after its word unmounts.
    const fillRefs = useRef<Array<HTMLSpanElement | null>>([]);
    const syncFills = (timeSeconds: number) => {
        const words = wordsRef.current;
        for (let index = 0; index < words.length; index += 1) {
            const overlay = fillRefs.current[index];
            if (!overlay) continue;
            const word = words[index]!;
            overlay.style.width = `${(karaokeWordFill(word.startTime, word.endTime, timeSeconds) * 100).toFixed(2)}%`;
        }
    };
    useEffect(() => {
        wordsRef.current = displayWords;
        fillRefs.current.length = displayWords.length;
        syncFills(currentTime.get());
    }, [displayWords, currentTime]);
    useMotionValueEvent(currentTime, 'change', (latest: number) => {
        syncFills(latest);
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
                                    className="w-full max-w-6xl text-center"
                                    style={{
                                        fontFamily: resolveThemeFontStack(theme),
                                        fontSize: mainFontSize,
                                        fontWeight: resolveThemeFontWeight(theme, 600),
                                        lineHeight: 1.6,
                                        whiteSpace: 'pre-wrap',
                                    }}
                                >
                                    {displayWords.map((word, wordIndex) => (
                                        <span
                                            key={`${word.startTime}-${wordIndex}`}
                                            className="relative inline-block whitespace-nowrap"
                                            style={{
                                                color: theme.primaryColor,
                                                marginInlineEnd: '0.35em',
                                            }}
                                        >
                                            {word.text}
                                            {/* Accent layer, clipped to the sung fraction: same text, same
                                                font, so it sits exactly on the base layer underneath. */}
                                            <span
                                                ref={(element) => {
                                                    fillRefs.current[wordIndex] = element;
                                                }}
                                                aria-hidden="true"
                                                className="absolute inset-y-0 overflow-hidden whitespace-nowrap"
                                                style={{
                                                    insetInlineStart: 0,
                                                    width: '0%',
                                                    color: theme.accentColor,
                                                }}
                                            >
                                                {word.text}
                                            </span>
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

export default VisualizerKaraoke;
