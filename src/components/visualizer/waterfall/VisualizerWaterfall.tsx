import React, { useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import type { Line } from '../../../types';
import { getLineRenderEndTime } from '../../../utils/lyrics/renderHints';
import { resolveLyricTextDirection } from '../../../utils/lyrics/textDirection';
import { useVisualizerRuntime } from '../runtime';
import { type VisualizerSharedProps } from '../definition';
import VisualizerShell from '../VisualizerShell';
import VisualizerSubtitleOverlay from '../VisualizerSubtitleOverlay';
import { resolveSubtitleFontSizes } from '../subtitleFontSizes';
import { resolveThemeFontStack, resolveThemeFontWeight } from '../../../utils/fontStacks';
import { colorWithAlpha } from '../colorMix';
import {
    WATERFALL_ENTER_OFFSET_PX,
    WATERFALL_ENTER_SECONDS,
    WATERFALL_EXIT_OFFSET_PX,
    WATERFALL_EXIT_SECONDS,
    resolveWaterfallLinePhase,
    waterfallUpcomingOffsetPx,
    waterfallUpcomingOpacity,
} from './waterfallLayout';

// src/components/visualizer/waterfall/VisualizerWaterfall.tsx
// Waterfall lyrics: lines drop in from above one after another, the line being sung rests in
// the middle lit in the theme accent colour, and the line just sung falls away below and fades.
// The waiting lines above are dimmed by distance; the fall itself is the active line's exit
// animation, so a line is never drawn twice. No tuning: the look is the accent colour.

type VisualizerProps = VisualizerSharedProps;

const VisualizerWaterfall: React.FC<VisualizerProps> = (props) => {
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
        currentTimeValue,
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
    // The waiting lines are the runtime's next lines, still ahead of the song: a line that has
    // already started (a gap's first next line can be the one now singing) is not one.
    const upcomingLines = useMemo(
        () => nextLines.filter(
            line => resolveWaterfallLinePhase(line.startTime, getLineRenderEndTime(line), currentTimeValue) === 'upcoming',
        ).slice(0, 2),
        [nextLines, currentTimeValue],
    );

    const mainFontSize = `clamp(${(2.25 * lyricsFontScale).toFixed(3)}rem, ${(6 * lyricsFontScale).toFixed(3)}vw, ${(4.5 * lyricsFontScale).toFixed(3)}rem)`;
    const emptyFontSize = `clamp(${(1.5 * lyricsFontScale).toFixed(3)}rem, ${(3.5 * lyricsFontScale).toFixed(3)}vw, ${(2.25 * lyricsFontScale).toFixed(3)}rem)`;
    const neighbourFontSize = `clamp(${(1.25 * lyricsFontScale).toFixed(3)}rem, ${(3 * lyricsFontScale).toFixed(3)}vw, ${(2 * lyricsFontScale).toFixed(3)}rem)`;
    const { translationFontSize, upcomingFontSize } = resolveSubtitleFontSizes(lyricsFontScale);
    const activeGlow = useMemo(
        () => `0 0 24px ${colorWithAlpha(theme.accentColor, 0.55)}, 0 0 64px ${colorWithAlpha(theme.accentColor, 0.3)}`,
        [theme.accentColor],
    );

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
                        {upcomingLines.map((line, index) => (
                            <div
                                key={line.startTime}
                                className="text-center max-w-4xl truncate"
                                style={{
                                    color: theme.primaryColor,
                                    fontFamily: resolveThemeFontStack(theme),
                                    fontSize: neighbourFontSize,
                                    fontWeight: resolveThemeFontWeight(theme, 500),
                                    opacity: waterfallUpcomingOpacity(index),
                                    transform: `translateY(${waterfallUpcomingOffsetPx(index)}px)`,
                                }}
                            >
                                {line.fullText}
                            </div>
                        ))}

                        <AnimatePresence mode="popLayout">
                            {activeLine && (
                                <motion.div
                                    key={activeLine.startTime}
                                    initial={{ opacity: 0, y: WATERFALL_ENTER_OFFSET_PX, scale: 0.96 }}
                                    animate={{ opacity: 1, y: 0, scale: 1 }}
                                    exit={{ opacity: 0, y: WATERFALL_EXIT_OFFSET_PX, scale: 0.94, transition: { duration: WATERFALL_EXIT_SECONDS, ease: 'easeIn' } }}
                                    transition={{ duration: WATERFALL_ENTER_SECONDS, ease: 'easeOut' }}
                                    dir={resolveLyricTextDirection(activeLine.fullText)}
                                    className="flex flex-wrap w-full max-w-6xl content-center justify-center items-center text-center my-6"
                                    style={{
                                        color: theme.accentColor,
                                        fontFamily: resolveThemeFontStack(theme),
                                        fontSize: mainFontSize,
                                        fontWeight: resolveThemeFontWeight(theme, 600),
                                        textShadow: activeGlow,
                                    }}
                                >
                                    {activeLine.fullText}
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

export default VisualizerWaterfall;
