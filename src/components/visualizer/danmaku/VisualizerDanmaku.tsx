import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMotionValueEvent } from 'framer-motion';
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
import { danmakuLineState, danmakuVisibleLineIndices } from './danmakuLayout';

// src/components/visualizer/danmaku/VisualizerDanmaku.tsx
// Danmaku lyrics: each line drifts across the screen right to left like a bullet comment,
// entering a little before it is sung and fading out as it leaves. The line being sung is
// enlarged and highlighted; the rest ride their own tracks at half opacity. No tuning:
// the look is the theme colours, nothing else to adjust. The flight is time-driven —
// the motion-value callback writes each row's transform straight to the DOM, and React
// state only changes when the set of visible lines changes, so there is no per-frame
// setState while a line flies.

type VisualizerProps = VisualizerSharedProps;

const VisualizerDanmaku: React.FC<VisualizerProps> = (props) => {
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
    const activeLine: Line | null = currentLineIndex >= 0 && currentLineIndex < lines.length
        ? lines[currentLineIndex]
        : null;

    // The motion-value callback reads the lines through refs, so a line change that lands
    // between renders cannot leave it flying the previous song's lines.
    const linesRef = useRef(lines);
    const currentLineIndexRef = useRef(currentLineIndex);
    useEffect(() => {
        linesRef.current = lines;
        currentLineIndexRef.current = currentLineIndex;
    }, [lines, currentLineIndex]);
    // One row element per visible line, by line index; a stale slot is removed on unmount.
    const rowRefs = useRef(new Map<number, HTMLDivElement | null>());
    const visibleRef = useRef<number[]>([]);
    const [visibleIndices, setVisibleIndices] = useState<number[]>(() =>
        danmakuVisibleLineIndices(lines, currentLineIndex, currentTime.get(), getLineRenderEndTime));

    // Moves every visible row to where the clock says it is, and only re-renders when the
    // set of visible lines changes (a line flying in or out), never once per frame.
    // It reads lines and the current line through refs, so its identity never changes.
    const syncRows = useCallback((timeSeconds: number) => {
        const songLines = linesRef.current;
        const next = danmakuVisibleLineIndices(songLines, currentLineIndexRef.current, timeSeconds, getLineRenderEndTime);
        for (const index of next) {
            const element = rowRefs.current.get(index);
            const line = songLines[index];
            if (!element || !line) continue;
            const state = danmakuLineState(
                line.startTime,
                getLineRenderEndTime(line),
                index,
                currentLineIndexRef.current,
                timeSeconds,
            );
            if (!state) continue;
            // The translation lives on the row and the scale on the inner span: scaling the
            // row would scale its own translateX as well and push it off course.
            element.style.transform = `translateX(${state.xVw.toFixed(2)}vw)`;
            element.style.opacity = state.opacity.toFixed(3);
            const inner = element.firstElementChild as HTMLElement | null;
            if (inner) inner.style.transform = `scale(${state.scale})`;
        }
        if (next.join(',') !== visibleRef.current.join(',')) {
            visibleRef.current = next;
            setVisibleIndices(next);
        }
    }, []);
    useMotionValueEvent(currentTime, 'change', (latest: number) => {
        syncRows(latest);
    });
    // A newly mounted row starts at the browser's default position until the next clock
    // tick moves it; sync it as soon as the visible set (and its rows) lands.
    useEffect(() => {
        syncRows(currentTime.get());
    }, [visibleIndices, syncRows, currentTime]);
    // 切歌时 lines 换了但时钟可能不 tick（旧歌停在 0 秒）：立即按新歌重算可见集，
    // 不等下一 tick，旧行不会先闪一下再归位。
    useEffect(() => {
        syncRows(currentTime.get());
    }, [lines, syncRows, currentTime]);

    const mainFontSize = `clamp(${(2 * lyricsFontScale).toFixed(3)}rem, ${(5 * lyricsFontScale).toFixed(3)}vw, ${(3.75 * lyricsFontScale).toFixed(3)}rem)`;
    const emptyFontSize = `clamp(${(1.5 * lyricsFontScale).toFixed(3)}rem, ${(3.5 * lyricsFontScale).toFixed(3)}vw, ${(2.25 * lyricsFontScale).toFixed(3)}rem)`;
    const { translationFontSize, upcomingFontSize } = resolveSubtitleFontSizes(lyricsFontScale);

    const visibleLines = useMemo(
        () => visibleIndices.map(index => ({ index, line: lines[index]! })).filter(({ line }) => Boolean(line)),
        [visibleIndices, lines],
    );

    return (
        <VisualizerShell
            theme={theme}
            audioPower={audioPower}
            audioBands={audioBands}
            sharedProps={props}
        >
            <div className="relative z-10 w-full h-[70vh] overflow-hidden pointer-events-none">
                {showText && visibleLines.map(({ index, line }) => {
                    const state = danmakuLineState(
                        line.startTime,
                        getLineRenderEndTime(line),
                        index,
                        currentLineIndex,
                        currentTime.get(),
                    );
                    // The row mounts with its track and colour; the motion-value callback
                    // (and the visible-set effect) owns its transform and opacity from here.
                    return (
                        <div
                            key={`${line.startTime}-${index}`}
                            ref={(element) => {
                                if (element) rowRefs.current.set(index, element);
                                else rowRefs.current.delete(index);
                            }}
                            className="absolute left-0 whitespace-nowrap will-change-transform"
                            style={{ top: `${state?.topPercent ?? 10}%` }}
                        >
                            <span
                                dir={resolveLyricTextDirection(line.fullText)}
                                className="inline-block origin-left whitespace-nowrap"
                                style={{
                                    color: index === currentLineIndex ? theme.accentColor : theme.primaryColor,
                                    fontFamily: resolveThemeFontStack(theme),
                                    fontSize: mainFontSize,
                                    fontWeight: resolveThemeFontWeight(theme, index === currentLineIndex ? 700 : 500),
                                    lineHeight: 1.4,
                                    textShadow: index === currentLineIndex
                                        ? `0 0 24px ${theme.accentColor}`
                                        : undefined,
                                }}
                            >
                                {line.fullText}
                            </span>
                        </div>
                    );
                })}

                {showText && visibleLines.length === 0 && (
                    <div
                        className="absolute inset-0 flex items-center justify-center text-2xl opacity-50"
                        style={{
                            color: theme.secondaryColor,
                            fontSize: emptyFontSize,
                        }}
                    >
                        {t('ui.waitingForMusic')}
                    </div>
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

export default VisualizerDanmaku;
