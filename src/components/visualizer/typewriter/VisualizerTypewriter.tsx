import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence, useMotionValueEvent } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import type { Line } from '../../../types';
import { getLineRenderEndTime } from '../../../utils/lyrics/renderHints';
import { buildLineGraphemeTimeline } from '../../../utils/lyrics/graphemeTiming';
import { resolveLyricTextDirection } from '../../../utils/lyrics/textDirection';
import { useVisualizerRuntime } from '../runtime';
import { type VisualizerSharedProps } from '../definition';
import VisualizerShell from '../VisualizerShell';
import VisualizerSubtitleOverlay from '../VisualizerSubtitleOverlay';
import { resolveSubtitleFontSizes } from '../subtitleFontSizes';
import { resolveThemeFontStack, resolveThemeFontWeight } from '../../../utils/fontStacks';
import { colorWithAlpha } from '../colorMix';
import { countTypedGraphemes } from './typewriterLayout';
import './Typewriter.css';

// src/components/visualizer/typewriter/VisualizerTypewriter.tsx
// Typewriter lyrics: the current line is typed out grapheme by grapheme on the parser's own
// grapheme timeline, a caret trailing the last typed character (steady when the intensity is
// calm, blinking otherwise, and hidden until the first grapheme is typed); sung characters stay
// on screen and the current line is lit in the theme accent colour, with the previous and
// next lines dimmed above and below it. No tuning: the look is the accent colour.
// The typed count is a small guarded scalar: it only changes at grapheme boundaries, never
// on every clock tick, so the typing never writes React state at frame rate.

type VisualizerProps = VisualizerSharedProps;

const VisualizerTypewriter: React.FC<VisualizerProps> = (props) => {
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

    const timeline = useMemo(
        () => (activeLine ? buildLineGraphemeTimeline(activeLine) : []),
        [activeLine],
    );
    // The motion-value callback reads the timeline through a ref so a line change that lands
    // between renders cannot leave it holding the previous line's timings; the effect below
    // re-syncs the count on every timeline change, so the ref is only a fast path.
    const timelineRef = useRef(timeline);
    const [typedCount, setTypedCount] = useState(() => countTypedGraphemes(timeline, currentTime.get()));
    useEffect(() => {
        timelineRef.current = timeline;
        setTypedCount(countTypedGraphemes(timeline, currentTime.get()));
    }, [timeline, currentTime]);
    useMotionValueEvent(currentTime, 'change', (latest: number) => {
        const next = countTypedGraphemes(timelineRef.current, latest);
        setTypedCount(prev => (next === prev ? prev : next));
    });

    const mainFontSize = `clamp(${(2.25 * lyricsFontScale).toFixed(3)}rem, ${(6 * lyricsFontScale).toFixed(3)}vw, ${(4.5 * lyricsFontScale).toFixed(3)}rem)`;
    const emptyFontSize = `clamp(${(1.5 * lyricsFontScale).toFixed(3)}rem, ${(3.5 * lyricsFontScale).toFixed(3)}vw, ${(2.25 * lyricsFontScale).toFixed(3)}rem)`;
    const neighbourFontSize = `clamp(${(1.25 * lyricsFontScale).toFixed(3)}rem, ${(3 * lyricsFontScale).toFixed(3)}vw, ${(2 * lyricsFontScale).toFixed(3)}rem)`;
    const { translationFontSize, upcomingFontSize } = resolveSubtitleFontSizes(lyricsFontScale);
    const activeGlow = useMemo(
        () => `0 0 24px ${colorWithAlpha(theme.accentColor, 0.55)}, 0 0 64px ${colorWithAlpha(theme.accentColor, 0.3)}`,
        [theme.accentColor],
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
                                        color: theme.accentColor,
                                        fontFamily: resolveThemeFontStack(theme),
                                        fontSize: mainFontSize,
                                        fontWeight: resolveThemeFontWeight(theme, 600),
                                        lineHeight: 1.4,
                                        whiteSpace: 'pre-wrap',
                                        textShadow: activeGlow,
                                    }}
                                >
                                    {timeline.slice(0, typedCount).map((timing, index) => (
                                        <span key={`${timing.startTime}-${index}`}>
                                            {timing.char === ' ' ? '\u00A0' : timing.char}
                                        </span>
                                    ))}
                                    {typedCount > 0 && (
                                        <span
                                            className={theme.animationIntensity === 'calm'
                                                ? 'typewriter-caret typewriter-caret-calm'
                                                : 'typewriter-caret'}
                                            aria-hidden="true"
                                            style={{ backgroundColor: theme.accentColor }}
                                        />
                                    )}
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

export default VisualizerTypewriter;
