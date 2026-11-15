import React, { useEffect, useState } from 'react';
import { resolveThemeFontStack, resolveThemeFontWeight, resolveThemeTranslationFontStack } from '../../../utils/fontStacks';
import { parseColorChannels } from '../colorMix';
import type { VisualizerSharedProps } from '../definition';
import VisualizerShell from '../VisualizerShell';

// src/components/visualizer/neural/VisualizerNeural.tsx
// Renders the AI-theme lyric style: the same three-line window as Still (previous / current /
// next), with the current line lit in the theme accent colour, a soft static glow, and a
// terminal-style `›` prompt at its head. The glow is a plain text-shadow, never a filter, so
// it costs nothing per frame. Unplayed lines stay dimmed; translations follow Still.
const VisualizerNeural: React.FC<VisualizerSharedProps> = ({
    currentLineIndex,
    lines,
    theme,
    subtitleTheme,
    lyricsFontScale = 1,
    subtitleFontScale = 1,
    hideTranslationSubtitle = false,
    isDaylight = false,
    showText = true,
    audioPower,
    audioBands,
    ...sharedProps
}) => {
    const [effectiveIndex, setEffectiveIndex] = useState(() => Math.max(0, currentLineIndex));

    useEffect(() => {
        if (currentLineIndex !== -1) {
            setEffectiveIndex(currentLineIndex);
        } else if (effectiveIndex >= lines.length) {
            setEffectiveIndex(0);
        }
    }, [currentLineIndex, effectiveIndex, lines.length]);

    const resolvedSubtitleTheme = subtitleTheme ?? theme;
    const accentChannels = parseColorChannels(theme.accentColor);
    const accentGlow = accentChannels
        ? `rgba(${accentChannels.r}, ${accentChannels.g}, ${accentChannels.b}, 0.45)`
        : theme.accentColor;
    const accentGlowSoft = accentChannels
        ? `rgba(${accentChannels.r}, ${accentChannels.g}, ${accentChannels.b}, 0.22)`
        : theme.accentColor;

    return (
        <VisualizerShell
            theme={theme}
            audioPower={audioPower}
            audioBands={audioBands}
            sharedProps={{
                ...sharedProps,
                isDaylight,
            }}
            className="visualizer-neural"
        >
            <div
                className={`absolute inset-0 z-0 pointer-events-none ${isDaylight ? 'opacity-30 mix-blend-multiply' : 'opacity-[0.65]'} bg-[radial-gradient(ellipse_at_center,transparent_0%,#000_100%)]`}
            />

            {showText && (
                <div className="absolute inset-0 z-0 flex flex-col items-center justify-center pointer-events-none px-12 pb-16 gap-8">
                    {[-1, 0, 1].map((offset) => {
                        const lineIndex = effectiveIndex + offset;
                        // Like Still, a negative index is an empty slot, never a wrap-around:
                        // lines.at(-1) would return the last line here.
                        const line = lineIndex < 0 ? undefined : lines.at(lineIndex);
                        if (!line) {
                            return <div key={`empty-${offset}`} className="h-20" />;
                        }

                        const isCurrent = offset === 0;
                        return (
                            <div key={lineIndex} className="flex flex-col items-center w-full max-w-4xl">
                                {line.fullText && (
                                    <div
                                        className={`drop-shadow-md text-center tracking-[0.02em] ${isCurrent ? 'text-[2.5rem] opacity-100 leading-tight' : 'text-3xl opacity-30'}`}
                                        style={{
                                            color: isCurrent ? theme.accentColor : theme.primaryColor,
                                            fontFamily: resolveThemeFontStack(theme),
                                            scale: lyricsFontScale,
                                            fontWeight: resolveThemeFontWeight(theme, isCurrent ? 700 : 600),
                                            textShadow: isCurrent ? `0 0 18px ${accentGlow}, 0 0 42px ${accentGlowSoft}` : undefined,
                                        }}
                                    >
                                        {isCurrent && (
                                            <span aria-hidden="true" className="mr-3 opacity-80">›</span>
                                        )}
                                        {line.fullText}
                                    </div>
                                )}
                                {/* Neural reads line.translation directly and ignores subtitleContentMode, so the 'both' option changes nothing here (phase 2). */}
                                {line.translation && !hideTranslationSubtitle && (
                                    <div
                                        className={`drop-shadow-sm text-center tracking-wide ${isCurrent ? 'text-2xl opacity-80 mt-3' : 'text-xl opacity-30 mt-2'}`}
                                        style={{
                                            color: resolvedSubtitleTheme.secondaryColor,
                                            fontFamily: resolveThemeTranslationFontStack(resolvedSubtitleTheme),
                                            scale: lyricsFontScale * subtitleFontScale,
                                            fontWeight: resolveThemeFontWeight(resolvedSubtitleTheme, isCurrent ? 500 : 400),
                                        }}
                                    >
                                        {line.translation}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
        </VisualizerShell>
    );
};

export default VisualizerNeural;
