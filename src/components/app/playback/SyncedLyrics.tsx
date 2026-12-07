// src/components/app/playback/SyncedLyrics.tsx
//
// The synced-lyrics tab: the current song's lines, highlighted and centered
// as it plays. The clock is the audio clock, not a timer: a requestAnimationFrame
// loop reads `lyricCurrentTime` (driven every frame from the sounding deck)
// and binary-searches the active line, so no high-frequency time ever enters
// the Zustand store. A manual scroll pauses auto-centering for 3 seconds;
// tapping a line seeks the player there and resumes playback.
//
// Lyrics come from the store first. When the store has none for the current
// online song, one attempt per song goes through `/api/track` (the resolved
// track's own lyrics, cached in Dexie) — a fallback, never a second pipeline.

import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Music2, RotateCcw } from 'lucide-react';
import type { Line, Theme } from '../../../types';
import { lyricCurrentTime } from '../../../stores/motionSignals';
import { selectDisplayLyrics, selectDisplaySong, usePlaybackStore } from '../../../stores/usePlaybackStore';
import { omni } from '../../../services/onlineMusic/omni';
import { PreviewNotice, RescuedAudioLabel } from '../../floating-player/PreviewNotice';
import { isPureMusicLyricLines } from '../../../utils/lyrics/pureMusic';
import { getDisplayedLyricSourceLabel } from '../../../utils/lyrics/lyricSourceLabels';
import { resolveThemeFontWeight } from '../../../utils/fontStacks';
import { QISHUI_AUTH_EXPIRED_CODE, QISHUI_AUTH_REQUIRED_CODE, resolveTrackPlayDetailed } from '../../../services/trackPlayService';
import { useQishuiCookieStore } from '../../../stores/useQishuiCookieStore';
import { nextManualScrollPauseUntil, resolveActiveLineIndex, shouldAutoScroll } from './syncedLyricsModel';

interface SyncedLyricsProps {
    theme?: Pick<Theme, 'fontWeight'> | null;
    onLyricLineSeek?: (timeSec: number) => void;
}

// Module constant so the rAF effect below does not get a fresh array
// (and restart) on every render while there are no lines.
const EMPTY_LYRIC_LINES: Line[] = [];

const SyncedLyrics: React.FC<SyncedLyricsProps> = ({ theme, onLyricLineSeek }) => {
    const { t } = useTranslation();
    const song = usePlaybackStore(selectDisplaySong);
    const storeLyrics = usePlaybackStore(selectDisplayLyrics);
    const isLyricsLoading = usePlaybackStore(state => state.isLyricsLoading);
    const lyricsLoadFailed = usePlaybackStore(state => state.lyricsLoadFailed);
    // Whether the audio now sounding is only a trial clip: the same check App.tsx makes for
    // `isCurrentPreview` (the address, not the song record, says it is a preview).
    const audioSrc = usePlaybackStore(state => state.audioSrc);
    const isPreview = audioSrc ? omni.isPreviewAudioSource(audioSrc) : false;

    const onlineSource = song?.sourceRef?.kind === 'online' ? song.sourceRef : null;
    const providerId = onlineSource?.providerId;
    const trackId = onlineSource?.mediaId;
    const songKey = providerId && trackId ? `${providerId}:${trackId}` : null;

    const [fallbackLines, setFallbackLines] = useState<Line[] | null>(null);
    const [fallbackPureMusic, setFallbackPureMusic] = useState(false);
    // The /api/track fallback said the bound Qishui login has expired: the lyrics pane says so
    // and points at Settings to re-bind. Lyrics failing never skips the song — the player is
    // unaffected, only this pane has nothing to show.
    const [qishuiAuthExpired, setQishuiAuthExpired] = useState(false);
    // The same fallback, anonymous: the upstream refuses without a login, so the pane asks
    // for a binding instead of claiming an expired credential.
    const [qishuiAuthRequired, setQishuiAuthRequired] = useState(false);
    // Whether the binding the fallback may send is in place: re-binding (or signing out)
    // retries the same song, so the banner below follows the new result.
    const qishuiBound = useQishuiCookieStore(state => state.bound);
    const [retryNonce, setRetryNonce] = useState(0);
    const attemptedRef = useRef<string | null>(null);
    const [activeIndex, setActiveIndex] = useState(-1);
    const activeIndexRef = useRef(-1);
    const manualScrollPauseUntilRef = useRef<number | null>(null);
    const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);

    // Store lyrics win; otherwise one `/api/track` attempt per song.
    useEffect(() => {
        // The banner belongs to the song that produced the auth failure: clear it
        // before any early return, so switching to another song — or to a local
        // one, which has no song key — never leaves the previous song's banner behind.
        setQishuiAuthExpired(false);
        setQishuiAuthRequired(false);
        if (storeLyrics && storeLyrics.lines.length > 0) {
            setFallbackLines(null);
            setFallbackPureMusic(false);
            return;
        }
        if (isLyricsLoading || !songKey || !providerId || !trackId) {
            return;
        }
        // The binding state is part of the attempt: re-binding (or signing out)
        // retries the same song instead of trusting the attempt already made.
        const attemptKey = `${songKey}:${retryNonce}:${qishuiBound}`;
        if (attemptedRef.current === attemptKey) {
            return;
        }
        attemptedRef.current = attemptKey;
        let cancelled = false;
        void resolveTrackPlayDetailed({ providerId, trackId }).then(({ payload, failure }) => {
            if (cancelled) {
                return;
            }
            setQishuiAuthExpired(failure?.code === QISHUI_AUTH_EXPIRED_CODE);
            setQishuiAuthRequired(failure?.code === QISHUI_AUTH_REQUIRED_CODE);
            if (!payload) {
                return;
            }
            setFallbackLines(payload.lyrics);
            setFallbackPureMusic(payload.isPureMusic);
        });
        return () => {
            cancelled = true;
        };
    }, [storeLyrics, isLyricsLoading, songKey, providerId, trackId, retryNonce, qishuiBound]);

    const displayLines = storeLyrics && storeLyrics.lines.length > 0
        ? storeLyrics.lines
        : fallbackLines ?? EMPTY_LYRIC_LINES;
    // The source of the lines on screen, where one is known: the matched source when the
    // lyrics came from cross-source matching, else the song's own platform's. Only the store
    // lyrics carry that provenance — the fallback below is another pipeline's answer, so it
    // is shown without a source rather than with a wrong one.
    const hasStoreLyrics = Boolean(storeLyrics && storeLyrics.lines.length > 0);
    const lyricSourceLabel = hasStoreLyrics ? getDisplayedLyricSourceLabel(song) : null;
    const isPureMusic = song?.isPureMusic === true
        || fallbackPureMusic
        || (displayLines.length > 0 && isPureMusicLyricLines(displayLines));

    // The follow loop: read the audio clock, highlight the line it is on,
    // and center it — only when the line changes, and never while the
    // listener scrolled manually in the last 3 seconds.
    useEffect(() => {
        activeIndexRef.current = -1;
        setActiveIndex(-1);
        let raf = 0;
        const tick = () => {
            const next = resolveActiveLineIndex(displayLines, lyricCurrentTime.get());
            if (next !== activeIndexRef.current) {
                activeIndexRef.current = next;
                setActiveIndex(next);
                if (next >= 0 && shouldAutoScroll(manualScrollPauseUntilRef.current, performance.now())) {
                    lineRefs.current[next]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
            }
            raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [displayLines]);

    const handleManualScroll = () => {
        manualScrollPauseUntilRef.current = nextManualScrollPauseUntil(performance.now());
    };

    const activeWeight = resolveThemeFontWeight(theme, 600);

    if (!song) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-zinc-500">
                <Music2 size={20} />
                <p className="text-sm">{t('syncedLyrics.noSong')}</p>
            </div>
        );
    }

    if (isLyricsLoading && displayLines.length === 0) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-zinc-500">
                <Loader2 size={20} className="animate-spin" />
                <p className="text-sm">{t('syncedLyrics.loading')}</p>
            </div>
        );
    }

    if (lyricsLoadFailed && displayLines.length === 0) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-zinc-500">
                <Music2 size={20} />
                <p className="text-sm">{t('syncedLyrics.failed')}</p>
                {qishuiAuthExpired && <p className="text-sm text-amber-400/90">{t('qishui.cookieAuthExpired')}</p>}
                {qishuiAuthRequired && <p className="text-sm text-amber-400/90">{t('qishui.cookieAuthRequired')}</p>}
                <button
                    type="button"
                    onClick={() => setRetryNonce(nonce => nonce + 1)}
                    className="mt-1 flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/15"
                >
                    <RotateCcw size={13} />
                    {t('syncedLyrics.retry')}
                </button>
            </div>
        );
    }

    if (isPureMusic) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-zinc-500">
                <Music2 size={20} />
                <p className="text-sm">{t('syncedLyrics.pureMusic')}</p>
            </div>
        );
    }

    if (displayLines.length === 0) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-zinc-500">
                <Music2 size={20} />
                <p className="text-sm">{t('syncedLyrics.none')}</p>
                {qishuiAuthExpired && <p className="text-sm text-amber-400/90">{t('qishui.cookieAuthExpired')}</p>}
                {qishuiAuthRequired && <p className="text-sm text-amber-400/90">{t('qishui.cookieAuthRequired')}</p>}
            </div>
        );
    }

    return (
        <div className="flex h-full flex-col overflow-hidden">
            <div className="shrink-0 px-4 pb-2 pt-1 text-xs text-zinc-500">
                {song.name}
                {song.artists.length > 0 ? ` · ${song.artists.map(artist => artist.name).join(', ')}` : ''}
                {lyricSourceLabel && (
                    <span className="block pt-0.5">{t('syncedLyrics.source', { source: lyricSourceLabel })}</span>
                )}
            </div>
            {isPreview && (
                <div className="shrink-0 px-4 pb-1 text-zinc-500">
                    <PreviewNotice className="justify-start" />
                </div>
            )}
            <div className="shrink-0 px-4 pb-1 text-zinc-500">
                <RescuedAudioLabel className="justify-start" />
            </div>
            <div
                className="flex-1 overflow-y-auto px-4 pb-24 pt-2"
                onWheel={handleManualScroll}
                onTouchMove={handleManualScroll}
            >
                {displayLines.map((line, index) => {
                    const isActive = index === activeIndex;
                    return (
                        <button
                            key={line.id ?? `${line.startTime}-${index}`}
                            ref={element => {
                                lineRefs.current[index] = element;
                            }}
                            type="button"
                            onClick={() => onLyricLineSeek?.(line.startTime)}
                            className={`block w-full rounded-lg px-2 py-2.5 text-left transition-colors ${
                                isActive ? 'bg-white/10 text-white' : 'text-zinc-500 hover:bg-white/5 hover:text-zinc-300'
                            }`}
                            style={isActive ? { fontWeight: activeWeight } : undefined}
                        >
                            <span className="block text-[15px] leading-relaxed">{line.fullText}</span>
                            {line.translation ? (
                                <span className={`mt-0.5 block text-[13px] leading-relaxed ${isActive ? 'text-zinc-300' : 'text-zinc-600'}`}>
                                    {line.translation}
                                </span>
                            ) : null}
                        </button>
                    );
                })}
            </div>
        </div>
    );
};

export default SyncedLyrics;
