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
import { buildPostLyricLayoutUnits, buildDisplayWordsFromLayoutUnits } from '../../../utils/lyrics/cjkSemanticLayout';
import { resolveThemeFontStack, resolveThemeFontWeight } from '../../../utils/fontStacks';
import { resolveWordColor } from '../wordColoring';
import { GlowWord } from '../GlowWord';
import { getGlowWordLineContainerMotion, resolveGlowWordRenderProfile } from '../glowWordTiming';
import { buildGlowWordLayoutVariants, glowWordBodyVariants } from '../glowWordVariants';
import { buildNeonDropShadowFilter, buildNeonTextShadow, buildNeonTubeBoxShadow } from './neonGlow';

// src/components/visualizer/neon/VisualizerNeon.tsx
// Neon sign lyrics: the current line is set in GlowWord (classic's per-word glow) and haloed
// with the theme accent colour like a lit tube, with the previous and next lines dimmed
// above and below it. No tuning: the look is the accent colour, nothing else to adjust.

type VisualizerProps = VisualizerSharedProps;

const VisualizerNeon: React.FC<VisualizerProps> = (props) => {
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
    const activeLineRenderProfile = activeLine ? resolveGlowWordRenderProfile(activeLine) : null;
    const activeLineContainerMotion = getGlowWordLineContainerMotion(activeLineRenderProfile);

    const displayWords = useMemo(() => {
        if (!activeLine) return [];
        const layoutUnits = buildPostLyricLayoutUnits(activeLine, { semantic: true, sticky: true });
        return buildDisplayWordsFromLayoutUnits(layoutUnits);
    }, [activeLine]);

    const mainFontSize = `clamp(${(2.25 * lyricsFontScale).toFixed(3)}rem, ${(6 * lyricsFontScale).toFixed(3)}vw, ${(4.5 * lyricsFontScale).toFixed(3)}rem)`;
    const emptyFontSize = `clamp(${(1.5 * lyricsFontScale).toFixed(3)}rem, ${(3.5 * lyricsFontScale).toFixed(3)}vw, ${(2.25 * lyricsFontScale).toFixed(3)}rem)`;
    const neighbourFontSize = `clamp(${(1.25 * lyricsFontScale).toFixed(3)}rem, ${(3 * lyricsFontScale).toFixed(3)}vw, ${(2 * lyricsFontScale).toFixed(3)}rem)`;
    const { translationFontSize, upcomingFontSize } = resolveSubtitleFontSizes(lyricsFontScale);

    const layoutVariants = useMemo(
        () => buildGlowWordLayoutVariants(theme.animationIntensity, false),
        [theme.animationIntensity],
    );
    const neonTextShadow = useMemo(() => buildNeonTextShadow(theme.accentColor), [theme.accentColor]);
    const neonDropShadow = useMemo(() => buildNeonDropShadowFilter(theme.accentColor), [theme.accentColor]);
    const neonTubeShadow = useMemo(() => buildNeonTubeBoxShadow(theme.accentColor), [theme.accentColor]);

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
                                textShadow: neonTextShadow,
                            }}
                        >
                            {previousLine?.fullText ?? ''}
                        </div>

                        <AnimatePresence mode="popLayout">
                            {activeLine && activeLineRenderProfile && (
                                <motion.div
                                    key={activeLine.startTime}
                                    initial={activeLineContainerMotion.initial}
                                    animate={activeLineContainerMotion.animate}
                                    exit={activeLineContainerMotion.exit}
                                    dir={resolveLyricTextDirection(activeLine.fullText)}
                                    className="flex flex-wrap w-full max-w-6xl content-center justify-center items-center"
                                    style={{ filter: neonDropShadow }}
                                >
                                    {displayWords.map((word, idx) => {
                                        const activeColor = resolveWordColor(word.text, theme.wordColors, theme.accentColor);
                                        const wordConfig = {
                                            id: `${word.text}-${idx}-${activeLine.startTime}`,
                                            x: 0,
                                            y: 0,
                                            rotate: 0,
                                            scale: 1,
                                            marginRight: '0.6em',
                                            alignSelf: 'auto' as const,
                                            passedRotate: 0,
                                        };
                                        return (
                                            <GlowWord
                                                key={`${word.text}-${idx}-${activeLine.startTime}`}
                                                word={word}
                                                config={wordConfig}
                                                currentTime={currentTime}
                                                theme={theme}
                                                layoutVariants={layoutVariants}
                                                bodyVariants={glowWordBodyVariants}
                                                baseColor={theme.primaryColor}
                                                activeColor={activeColor}
                                                renderProfile={activeLineRenderProfile}
                                                isChorus={activeLine.isChorus}
                                                fontSize={mainFontSize}
                                                layoutStyle={{ marginInlineEnd: wordConfig.marginRight }}
                                            />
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

                        {/* The lit tube under the active line: a thin accent bar with a soft halo. */}
                        {activeLine && (
                            <div
                                className="mt-6 h-[3px] w-2/5 rounded-full"
                                style={{ backgroundColor: theme.accentColor, boxShadow: neonTubeShadow }}
                            />
                        )}

                        <div
                            className="text-center opacity-25 mt-8 max-w-4xl truncate"
                            style={{
                                color: theme.primaryColor,
                                fontFamily: resolveThemeFontStack(theme),
                                fontSize: neighbourFontSize,
                                fontWeight: resolveThemeFontWeight(theme, 500),
                                textShadow: neonTextShadow,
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

export default VisualizerNeon;
