import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { findLatestActiveLineIndex, formatTime } from '../../../utils/appPlaybackHelpers';
import { selectDisplayPlayerState, usePlaybackStore } from '../../../stores/usePlaybackStore';
import { PlayerState, type Line } from '../../../types';
import type { AppleMusicEmbedTarget } from '../../../services/onlineMusic/appleMusic/appleMusicEmbed';
import { resolveAppleMusicLyrics, type AppleMusicLyricsResolution } from '../../../services/onlineMusic/appleMusic/appleMusicLyrics';
import { appleMusicLyricsResolutionKey, useAppleMusicEmbedStore } from './appleMusicEmbedStore';
import { rememberedResolution } from './useAppleMusicEmbedLyrics';
import {
    calibrationOffset,
    effectiveLyricTime,
    previewLyricsStateOf,
    resolvePreviewPanelState,
    seekTargetForLine,
    type AppleMusicPreviewAvailability,
} from './appleMusicPreviewLogic';

// src/components/app/appleMusic/AppleMusicPreviewMode.tsx
// The trial-clip mode: the store's own trial clip address plays through the
// page's native <audio>, and the matched timestamped words follow that
// element's real position — no local clock pretends to follow the song. The
// clip's starting point is not known, so the words start unaligned: tap the
// line being sung and the panel lines them up from there. The embed is not
// mounted while this mode is open, so the two can never sound together.

type AppleMusicPreviewModeProps = {
    target: AppleMusicEmbedTarget;
    /** What the resolve answer said about the trial clip. */
    previewAvailability: AppleMusicPreviewAvailability;
    /** The trial clip address, only when the availability is 'ready'. */
    previewUrl?: string;
    /** Opens the track in the store app. */
    onOpenInAppleMusic: () => Promise<void>;
};

const AppleMusicPreviewMode: React.FC<AppleMusicPreviewModeProps> = ({ target, previewAvailability, previewUrl, onOpenInAppleMusic }) => {
    const { t } = useTranslation();
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
    // A resolution remembered for this link, so a remount reuses it instead of
    // resolving all over again; a retry always asks again.
    const [resolution, setResolution] = useState<AppleMusicLyricsResolution | null>(
        () => rememberedResolution(target),
    );
    const [attempt, setAttempt] = useState(0);
    const [audioTime, setAudioTime] = useState(0);
    const [audioDuration, setAudioDuration] = useState(0);
    const [audioFailed, setAudioFailed] = useState(false);
    const [offsetSec, setOffsetSec] = useState(0);
    const [calibrated, setCalibrated] = useState(false);
    const [autoScroll, setAutoScroll] = useState(true);
    // The element reports its position often: the panel re-renders with each
    // new value, about 4 times a second, and that rate is fine. The check
    // below only skips a write when the value is exactly unchanged — a
    // repeated report, or a seek back to the same position — it does not
    // throttle the reports.
    const lastAudioTimeRef = useRef(-1);
    const applyAudioTime = useCallback((seconds: number) => {
        if (seconds === lastAudioTimeRef.current) return;
        lastAudioTimeRef.current = seconds;
        setAudioTime(seconds);
    }, []);
    // The app's own player keeps sounding on its own: warn instead of playing over it.
    const appPlaying = usePlaybackStore(selectDisplayPlayerState) === PlayerState.PLAYING;
    // The latest clip answer, for the lookup effect below: it is a ref so the
    // answer arriving does not restart the lookup.
    const availabilityRef = useRef(previewAvailability);
    useEffect(() => {
        availabilityRef.current = previewAvailability;
    });

    useEffect(() => {
        // Without a clip there is nothing for the words to follow: do not ask
        // for them at all. While the answer is still coming in, ask in
        // parallel, so the words are ready when the clip arrives. The answer
        // itself is read through a ref, not a dependency: the resolve request
        // arriving must not start the lookup all over again.
        if (availabilityRef.current === 'absent' || availabilityRef.current === 'unknown') {
            setResolution(null);
            return;
        }
        if (attempt === 0) {
            const remembered = rememberedResolution(target);
            if (remembered) {
                setResolution(remembered);
                return;
            }
        }
        let cancelled = false;
        setResolution(null);
        void resolveAppleMusicLyrics(target).then(
            (next) => {
                if (cancelled) return;
                useAppleMusicEmbedStore.getState().setLyricsResolution(appleMusicLyricsResolutionKey(target), next);
                setResolution(next);
            },
            () => {
                if (cancelled) return;
                setResolution({ status: 'no-info' });
            },
        );
        return () => {
            cancelled = true;
        };
    }, [target, attempt]);

    // Leaving this mode unmounts the panel: stop the trial clip with it, so it
    // can never sound together with the embed that comes back. The ref callback
    // pauses the element the moment it detaches, whatever unmounted it — an
    // effect would miss the element when the words arrive after the first paint.
    const handleAudioRef = useCallback((element: HTMLAudioElement | null) => {
        if (element === null) {
            audioRef.current?.pause();
            audioRef.current = null;
            return;
        }
        audioRef.current = element;
    }, []);

    const readyResolution = resolution?.status === 'ready' ? resolution : null;
    const lines = readyResolution?.lyrics.lines ?? [];
    const track = readyResolution?.track ?? (resolution?.status === 'no-lyrics' ? resolution.track : null);
    const lyricsProvider = readyResolution?.lyricsProvider ?? '';
    const lyricsState = previewLyricsStateOf(resolution);
    const panelState = resolvePreviewPanelState(previewAvailability, lyricsState);
    // The highlight is a pure function of the clip's real position: pausing
    // freezes it, seeking moves it, and no timer of ours ever advances it.
    const effectiveTime = calibrated ? effectiveLyricTime(audioTime, offsetSec) : null;
    const activeLineIndex = effectiveTime === null || lines.length === 0 ? -1 : findLatestActiveLineIndex(lines, effectiveTime);

    useEffect(() => {
        if (!autoScroll || activeLineIndex < 0) return;
        lineRefs.current[activeLineIndex]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, [activeLineIndex, autoScroll]);

    const handleLineClick = (line: Line) => {
        const audio = audioRef.current;
        if (!audio) return;
        if (!calibrated) {
            // Nothing is being sung before the clip starts: only calibrate
            // once it has a position to line the words up against.
            if (audio.currentTime <= 0) return;
            setOffsetSec(calibrationOffset(line.startTime, audio.currentTime));
            setCalibrated(true);
            return;
        }
        const targetTime = seekTargetForLine(line.startTime, offsetSec);
        audio.currentTime = targetTime;
        applyAudioTime(targetTime);
    };

    // The panel states, in the order the listener meets them: the clip first,
    // then the words. Every missing piece says so in words — the words are
    // never shown as if they followed a clip that is not there.
    if (panelState === 'checking-preview') {
        return (
            <p className="mt-2 text-sm opacity-70">{t('appleMusicResolve.resolving')}</p>
        );
    }

    if (panelState === 'no-preview' || panelState === 'preview-unknown') {
        return (
            <div className="mt-2 flex flex-col gap-2 text-sm">
                <p className="opacity-70">{t(panelState === 'no-preview' ? 'appleMusicPreview.noPreview' : 'appleMusicPreview.noPreviewUnknown')}</p>
                <div className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={() => { void onOpenInAppleMusic(); }} className="search-flat-button">
                        <ExternalLink size={14} />
                        {t('appleMusicEmbed.openInAppleMusic')}
                    </button>
                </div>
            </div>
        );
    }

    if (panelState === 'loading-lyrics') {
        return (
            <p className="mt-2 text-sm opacity-70">{t('appleMusicLyrics.loading')}</p>
        );
    }

    if (panelState === 'no-info' || panelState === 'no-lyrics') {
        return (
            <div className="mt-2 flex flex-col gap-2 text-sm">
                {track && (
                    <p className="font-semibold">
                        {track.name}{track.artist ? ` — ${track.artist}` : ''}
                    </p>
                )}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <span className="opacity-70">{t(panelState === 'no-info' ? 'appleMusicLyrics.noInfo' : 'appleMusicLyrics.noLyrics')}</span>
                    <button type="button" onClick={() => { setAttempt((count) => count + 1); }} className="search-flat-button">
                        <RotateCcw size={14} />
                        {t('appleMusicLyrics.retry')}
                    </button>
                </div>
            </div>
        );
    }

    if (panelState === 'no-timing') {
        return (
            <div className="mt-2 flex flex-col gap-2 text-sm">
                <p className="opacity-70">{t('appleMusicPreview.noTiming')}</p>
                <div className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={() => { void onOpenInAppleMusic(); }} className="search-flat-button">
                        <ExternalLink size={14} />
                        {t('appleMusicEmbed.openInAppleMusic')}
                    </button>
                </div>
            </div>
        );
    }

    // Ready: the clip and the timed words are both in hand.
    return (
        <div className="relative mt-2 overflow-hidden rounded-xl">
            {track?.coverUrl ? (
                <div
                    aria-hidden="true"
                    className="absolute inset-0"
                    style={{
                        backgroundImage: `url(${track.coverUrl})`,
                        backgroundSize: 'cover',
                        backgroundPosition: 'center',
                        filter: 'blur(28px) brightness(0.45) saturate(1.3)',
                        transform: 'scale(1.15)',
                    }}
                />
            ) : (
                <div
                    aria-hidden="true"
                    className="absolute inset-0"
                    style={{ background: 'linear-gradient(160deg, #1c1c22, #000)' }}
                />
            )}
            <div className="relative flex flex-col gap-2 p-3 text-white">
                <div className="flex items-center gap-3">
                    {track?.coverUrl && (
                        <img src={track.coverUrl} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" />
                    )}
                    <div className="min-w-0">
                        <p className="truncate text-sm font-bold">
                            {track?.name}{track?.artist ? ` — ${track.artist}` : ''}
                        </p>
                        <p className="truncate text-xs opacity-70">
                            {t(lyricsProvider === 'qq' ? 'appleMusicLyrics.sourceQq' : 'appleMusicLyrics.source', { song: readyResolution?.matchedSongName ?? '', artist: readyResolution?.matchedArtistName ?? '' })}
                        </p>
                    </div>
                </div>
                {/* The trial clip itself: the browser's own controls, streaming
                    from the store. No download control, no fetch of the bytes,
                    nothing cached. */}
                <audio
                    ref={handleAudioRef}
                    controls
                    controlsList="nodownload"
                    preload="metadata"
                    src={previewUrl}
                    className="w-full"
                    onTimeUpdate={(event) => { applyAudioTime(event.currentTarget.currentTime); }}
                    onSeeked={(event) => { applyAudioTime(event.currentTarget.currentTime); }}
                    onLoadedMetadata={(event) => { setAudioDuration(event.currentTarget.duration); }}
                    onError={() => { setAudioFailed(true); }}
                    onPlaying={() => { setAudioFailed(false); }}
                    onCanPlay={() => { setAudioFailed(false); }}
                />
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <p className="text-xs opacity-70">{t('appleMusicPreview.attribution')}</p>
                    <button type="button" onClick={() => { void onOpenInAppleMusic(); }} className="search-flat-button">
                        <ExternalLink size={14} />
                        {t('appleMusicEmbed.openInAppleMusic')}
                    </button>
                </div>
                <p className="text-xs opacity-70">{t('appleMusicPreview.previewLength')}</p>
                {audioFailed && (
                    <p role="alert" className="text-xs font-semibold opacity-90">
                        {t('appleMusicPreview.loadFailed')}
                    </p>
                )}
                {appPlaying && (
                    <p className="text-xs opacity-70">
                        {t('appleMusicPreview.playerStillPlaying')}
                    </p>
                )}
                <p className="text-xs opacity-70">
                    {calibrated ? t('appleMusicPreview.calibratedHint') : t('appleMusicPreview.calibrateHint')}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs tabular-nums opacity-70">
                        {formatTime(audioTime)}{audioDuration > 0 ? ` / ${formatTime(audioDuration)}` : ''}
                    </span>
                    {calibrated && (
                        <button type="button" onClick={() => { setCalibrated(false); setOffsetSec(0); }} className="search-flat-button">
                            <RotateCcw size={14} />
                            {t('appleMusicPreview.recalibrate')}
                        </button>
                    )}
                    <button type="button" onClick={() => { setAutoScroll((value) => !value); }} className="search-flat-button" aria-pressed={autoScroll}>
                        {t('appleMusicLyrics.autoScroll')}{autoScroll ? ' · ✓' : ''}
                    </button>
                </div>
                <div className="max-h-80 overflow-y-auto pr-1">
                    {lines.map((line, index) => (
                        <button
                            key={line.id ?? `${line.startTime}-${index}`}
                            ref={element => {
                                lineRefs.current[index] = element;
                            }}
                            type="button"
                            onClick={() => handleLineClick(line)}
                            className={`block w-full rounded-lg px-2 py-1.5 text-left text-sm leading-6 transition-opacity ${index === activeLineIndex ? 'font-bold opacity-100' : 'opacity-55 hover:opacity-85'}`}
                        >
                            {line.fullText || ' '}
                            {line.translation ? (
                                <span className="block text-xs opacity-70">{line.translation}</span>
                            ) : null}
                        </button>
                    ))}
                </div>
            </div>
        </div>
    );
};

export default AppleMusicPreviewMode;
