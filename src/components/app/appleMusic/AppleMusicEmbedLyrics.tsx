import React, { useEffect, useRef } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { AppleMusicEmbedTarget } from '../../../services/onlineMusic/appleMusic/appleMusicEmbed';
import { useAppleMusicEmbedLyrics } from './useAppleMusicEmbedLyrics';
import type { UnifiedSong } from '../../../types';

// src/components/app/appleMusic/AppleMusicEmbedLyrics.tsx
// The lyrics panel under the Apple Music embed: the matched song's words over its
// cover art, driven by the local clock from useAppleMusicEmbedLyrics. The clock is
// manual on purpose — the embed never reports its position — so the panel says so
// next to the controls instead of pretending to follow the song.

const formatClock = (seconds: number): string => {
    const total = Math.max(0, Math.floor(seconds));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

type AppleMusicEmbedLyricsProps = {
    target: AppleMusicEmbedTarget | null;
    /** The app's own play path, handed down from the search page: without it there is no play button. */
    onPlayTrack?: (track: UnifiedSong) => void;
    /** The app's own seek, for a line tap once the NetEase copy is playing. */
    onSeekTrack?: (seconds: number) => void;
};

const AppleMusicEmbedLyrics: React.FC<AppleMusicEmbedLyricsProps> = ({ target, onPlayTrack, onSeekTrack }) => {
    const { t } = useTranslation();
    const lyrics = useAppleMusicEmbedLyrics(target, { onPlayTrack, onSeekTrack });
    const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const { activeLineIndex, autoScroll } = lyrics;

    useEffect(() => {
        if (!autoScroll || activeLineIndex < 0) return;
        lineRefs.current[activeLineIndex]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, [activeLineIndex, autoScroll]);

    if (!target || lyrics.status === 'idle') return null;

    if (lyrics.status === 'loading') {
        return (
            <p className="mt-2 text-sm opacity-70">{t('appleMusicLyrics.loading')}</p>
        );
    }

    if (lyrics.status === 'no-info') {
        return (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
                <span className="opacity-70">{t('appleMusicLyrics.noInfo')}</span>
                <button type="button" onClick={lyrics.retry} className="search-flat-button">
                    <RotateCcw size={14} />
                    {t('appleMusicLyrics.retry')}
                </button>
            </div>
        );
    }

    if (lyrics.status === 'no-lyrics') {
        return (
            <div className="mt-2 flex flex-col gap-2 text-sm">
                {lyrics.track && (
                    <p className="font-semibold">
                        {lyrics.track.name}{lyrics.track.artist ? ` — ${lyrics.track.artist}` : ''}
                    </p>
                )}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <span className="opacity-70">{t('appleMusicLyrics.noLyrics')}</span>
                    <button type="button" onClick={lyrics.retry} className="search-flat-button">
                        <RotateCcw size={14} />
                        {t('appleMusicLyrics.retry')}
                    </button>
                </div>
            </div>
        );
    }

    const lines = lyrics.lyrics?.lines ?? [];
    // The following line names the trial when the copy is only a clip.
    const followingHint = lyrics.followingPlayer
        ? (lyrics.playingPreview ? 'appleMusicLyrics.playingOnNeteasePreview' : 'appleMusicLyrics.playingOnNetease')
        : 'appleMusicLyrics.manualHint';
    // While the play is being checked or started, the manual hint and the Start
    // button stay hidden: the play button itself already says what is happening,
    // and the manual clock is not the state the panel is in. Both come back if
    // the play fails.
    const showManualControls = !lyrics.followingPlayer && lyrics.playState !== 'checking' && lyrics.playState !== 'starting';
    return (
        <div className="relative mt-2 overflow-hidden rounded-xl">
            {lyrics.track?.coverUrl ? (
                <div
                    aria-hidden="true"
                    className="absolute inset-0"
                    style={{
                        backgroundImage: `url(${lyrics.track.coverUrl})`,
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
                    {lyrics.track?.coverUrl && (
                        <img src={lyrics.track.coverUrl} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" />
                    )}
                    <div className="min-w-0">
                        <p className="truncate text-sm font-bold">
                            {lyrics.track?.name}{lyrics.track?.artist ? ` — ${lyrics.track.artist}` : ''}
                        </p>
                        <p className="truncate text-xs opacity-70">
                            {t(lyrics.lyricsProvider === 'qq' ? 'appleMusicLyrics.sourceQq' : 'appleMusicLyrics.source', { song: lyrics.matchedSongName, artist: lyrics.matchedArtistName })}
                        </p>
                    </div>
                </div>
                {(lyrics.followingPlayer || showManualControls) && (
                    <p className="text-xs opacity-70">
                        {t(followingHint)}
                    </p>
                )}
                {lyrics.canPlayOnNetease && (
                    <p className="text-xs opacity-70">
                        {t('appleMusicLyrics.pauseAppleMusicFirst')}
                    </p>
                )}
                {lyrics.canPlayOnNetease && lyrics.playState !== 'following' && (
                    <div className="flex flex-wrap items-center gap-2">
                        {lyrics.playState === 'failed' && lyrics.playFailure && (
                            <p role="alert" className="text-xs font-semibold opacity-90">
                                {lyrics.playFailure.title}
                                {lyrics.playFailure.note ? ` ${lyrics.playFailure.note}` : ''}
                            </p>
                        )}
                        <button
                            type="button"
                            onClick={lyrics.playOnNetease}
                            disabled={lyrics.playState === 'checking' || lyrics.playState === 'starting'}
                            className="search-flat-button"
                        >
                            {lyrics.playState === 'checking' ? (
                                t('appleMusicLyrics.playChecking')
                            ) : lyrics.playState === 'starting' ? (
                                t('appleMusicLyrics.playStarting')
                            ) : (
                                <>
                                    <Play size={14} />
                                    {t('appleMusicLyrics.playOnNetease')}
                                </>
                            )}
                        </button>
                        {lyrics.playState === 'failed' && (
                            <span className="text-xs opacity-70">{t('appleMusicLyrics.playAppleFallback')}</span>
                        )}
                    </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                    {showManualControls && (
                        <button type="button" onClick={lyrics.toggleRunning} className="search-flat-button" aria-pressed={lyrics.running}>
                            {lyrics.running ? <Pause size={14} /> : <Play size={14} />}
                            {lyrics.running ? t('appleMusicLyrics.pause') : t('appleMusicLyrics.start')}
                        </button>
                    )}
                    <span className="text-xs tabular-nums opacity-70">
                        {formatClock(lyrics.elapsedSec)} / {formatClock(lyrics.durationSec)}
                    </span>
                    <button type="button" onClick={lyrics.toggleAutoScroll} className="search-flat-button" aria-pressed={lyrics.autoScroll}>
                        {t('appleMusicLyrics.autoScroll')}{lyrics.autoScroll ? ' · ✓' : ''}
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
                            onClick={() => lyrics.seekTo(line.startTime)}
                            className={`block w-full rounded-lg px-2 py-1.5 text-left text-sm leading-6 transition-opacity ${index === lyrics.activeLineIndex ? 'font-bold opacity-100' : 'opacity-55 hover:opacity-85'}`}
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

export default AppleMusicEmbedLyrics;
