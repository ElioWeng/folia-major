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
import { bubblesWordState } from './bubblesLayout';

// src/components/visualizer/bubbles/VisualizerBubbles.tsx
// Bubbles lyrics: every word of the current line sits in its own bubble, floating slowly
// upward while it sways side to side; the bubble being sung lights up in the theme accent
// colour (or its word colour), grows a little and glows, like a lit bubble. The previous
// and next lines rest in smaller, dimmer bubbles above and below. No tuning: the look is
// the theme colours, nothing else to adjust. The rise is time-driven, so the motion-value
// callback writes each bubble's transform straight to the DOM instead of setState: no
// per-frame React work while the bubbles float.

type VisualizerProps = VisualizerSharedProps;

/** The lit bubble's fill: the lit colour at this alpha, so the bubble reads as lit glass. */
const BUBBLES_LIT_FILL_ALPHA = 0.14;

const VisualizerBubbles: React.FC<VisualizerProps> = (props) => {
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

    // The motion-value callback reads the words, the line and the theme through refs, so
    // a line or theme change that lands between renders cannot leave it floating the
    // previous line's bubbles in the previous theme's colours. The lit colour of each
    // word is resolved once per words/theme change, not once per frame.
    const wordsRef = useRef(displayWords);
    const activeLineRef = useRef(activeLine);
    const themeRef = useRef(theme);
    const litColorsRef = useRef<string[]>([]);
    const litColors = useMemo(
        () => displayWords.map(word => resolveWordColor(word.text, theme.wordColors, theme.accentColor)),
        [displayWords, theme.wordColors, theme.accentColor],
    );
    // One bubble shell per word, in word order; a stale slot is null after its word unmounts.
    const bubbleRefs = useRef<Array<HTMLSpanElement | null>>([]);
    const syncBubbles = (timeSeconds: number) => {
        const line = activeLineRef.current;
        const words = wordsRef.current;
        const currentTheme = themeRef.current;
        if (!line) return;
        const lineEndTime = getLineRenderEndTime(line);
        for (let index = 0; index < words.length; index += 1) {
            const bubble = bubbleRefs.current[index];
            if (!bubble) continue;
            const word = words[index]!;
            const state = bubblesWordState(
                word.startTime,
                word.endTime,
                index,
                line.startTime,
                lineEndTime,
                timeSeconds,
            );
            const litColor = litColorsRef.current[index] ?? currentTheme.accentColor;
            bubble.style.transform = `translate(${state.xPx.toFixed(2)}px, ${state.yPx.toFixed(2)}px) scale(${state.scale.toFixed(3)})`;
            bubble.style.opacity = state.opacity.toFixed(3);
            bubble.style.color = state.isLit ? litColor : currentTheme.primaryColor;
            bubble.style.borderColor = state.isLit ? litColor : currentTheme.primaryColor;
            // 填充用 CSS color-mix：hex/rgb/具名色/hsl 通吃，按点亮进度混入透明色。
            // 不用 colorWithAlpha——它对具名色/hsl 是原样返回不带 alpha，填充会变成
            // 与文字同色的实色、字不可读（color-mix 在仓库内已有使用先例，见
            // ExploreParts.tsx；Electron 43 / 现代浏览器均支持）。
            bubble.style.backgroundColor = state.isLit
                ? `color-mix(in srgb, ${litColor} ${Math.round(BUBBLES_LIT_FILL_ALPHA * state.litProgress * 100)}%, transparent)`
                : 'transparent';
            bubble.style.boxShadow = state.isLit
                ? `0 0 ${Math.round(18 * state.litProgress)}px ${litColor}`
                : 'none';
        }
    };
    useEffect(() => {
        wordsRef.current = displayWords;
        activeLineRef.current = activeLine;
        themeRef.current = theme;
        litColorsRef.current = litColors;
        bubbleRefs.current.length = displayWords.length;
        syncBubbles(currentTime.get());
    }, [displayWords, activeLine, litColors, theme, currentTime]);
    useMotionValueEvent(currentTime, 'change', (latest: number) => {
        syncBubbles(latest);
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
                        {/* 上一行：静置的小气泡，整句一个。 */}
                        <div
                            className="text-center opacity-25 mb-8 max-w-4xl truncate rounded-full border px-5 py-1"
                            style={{
                                color: theme.primaryColor,
                                borderColor: theme.primaryColor,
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
                                        lineHeight: 2.2,
                                    }}
                                >
                                    {displayWords.map((word, wordIndex) => (
                                        <span
                                            key={`${word.startTime}-${wordIndex}`}
                                            ref={(element) => {
                                                bubbleRefs.current[wordIndex] = element;
                                            }}
                                            className="inline-block whitespace-nowrap rounded-full border-[1.5px] px-[0.45em] py-[0.05em] will-change-transform"
                                            style={{
                                                color: theme.primaryColor,
                                                borderColor: theme.primaryColor,
                                                marginInlineEnd: '0.35em',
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

                        {/* 下一行：静置的小气泡，整句一个。 */}
                        <div
                            className="text-center opacity-25 mt-8 max-w-4xl truncate rounded-full border px-5 py-1"
                            style={{
                                color: theme.primaryColor,
                                borderColor: theme.primaryColor,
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

export default VisualizerBubbles;
