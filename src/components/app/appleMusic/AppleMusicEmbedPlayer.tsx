import React, { useEffect, useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { selectDisplayPlayerState, usePlaybackStore } from '../../../stores/usePlaybackStore';
import { PlayerState, type UnifiedSong } from '../../../types';
import type { AppleMusicEmbedControls } from './useAppleMusicEmbed';
import AppleMusicEmbedLyrics from './AppleMusicEmbedLyrics';
import AppleMusicPreviewMode from './AppleMusicPreviewMode';
import { previewAvailabilityOf } from './appleMusicPreviewLogic';

// src/components/app/appleMusic/AppleMusicEmbedPlayer.tsx
// 官方嵌入播放器（embed.music.apple.com 的 iframe）与它下面的提示：「试听 · 无会员时仅 30 秒」
// 与「在 Apple Music 打开」。iframe 跨域，加载失败测不出来，加载提示一直留着。
// 下面的歌词面板还能把匹配到的网易云版本交给搜索页自己的播歌路径（“在网易云播放”）：
// 声音进了 Folia 自己的播放器，歌词就跟着播放进度走；embed 本身留在原处。
// A trial-clip mode sits beside this player (AppleMusicPreviewMode): while it
// is open this iframe is not mounted, so the two can never sound together.
// Entering it also pauses the app's own player through the real transport
// pause (onPauseAppPlayback, drilled from App): the trial panel's warning
// stays only as the fallback, for a pause that did not take.

type AppleMusicPreviewModeName = 'embed' | 'preview';

type AppleMusicEmbedPlayerProps = {
    controls: AppleMusicEmbedControls;
    /** The search page's own play path: without it the panel has no play button. */
    onPlayTrack?: (track: UnifiedSong) => void;
    /** The app's own seek, for a line tap once the NetEase copy is playing. */
    onSeekTrack?: (seconds: number) => void;
    /** The app's own pause: entering the trial-clip mode calls it when the player is playing. */
    onPauseAppPlayback?: () => void;
};

const AppleMusicEmbedPlayer: React.FC<AppleMusicEmbedPlayerProps> = ({ controls, onPlayTrack, onSeekTrack, onPauseAppPlayback }) => {
    const { t } = useTranslation();
    const { target, openFailed, resolvedTrack, resolving } = controls;
    const [mode, setMode] = useState<AppleMusicPreviewModeName>('embed');
    // The app's own player, read through the display state (a blend's lead-out
    // deck counts as playing, same as the trial panel's warning does).
    const appPlaying = usePlaybackStore(selectDisplayPlayerState) === PlayerState.PLAYING;
    // A new link goes back to the embed: the trial panel belongs to the old link.
    useEffect(() => {
        setMode('embed');
    }, [target]);
    // SearchWorkspace only mounts the player once a link has loaded; without one there is
    // nothing to show.
    if (!target) return null;
    // Only a link that names one track can have a trial clip: a plain album link has none.
    const single = target.kind === 'song' || !!target.trackId;
    if (mode === 'preview') {
        // The iframe is not mounted here at all: its sound stops with it, and
        // the trial panel pauses its own <audio> when it unmounts on the way
        // back, so the two can never sound together.
        return (
            <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
                    <button type="button" onClick={() => { setMode('embed'); }} className="search-flat-button">
                        {t('appleMusicPreview.backToEmbed')}
                    </button>
                    <button type="button" onClick={controls.handleClear} className="search-flat-button">
                        <X size={14} />
                        {t('appleMusicEmbed.clear')}
                    </button>
                </div>
                <AppleMusicPreviewMode
                    target={target}
                    previewAvailability={previewAvailabilityOf(resolving, resolvedTrack)}
                    previewUrl={resolvedTrack?.previewUrl}
                    onOpenInAppleMusic={controls.openInAppleMusic}
                />
            </div>
        );
    }
    return (
        <div className="flex flex-col gap-2">
            <iframe
                key={target.embedUrl}
                src={target.embedUrl}
                title={t('appleMusicEmbed.playerTitle')}
                height={target.kind === 'album' ? 450 : 175}
                allow="autoplay *; encrypted-media *; fullscreen *; clipboard-write"
                sandbox="allow-forms allow-popups allow-same-origin allow-scripts allow-storage-access-by-user-activation allow-top-navigation-by-user-activation"
                loading="lazy"
                style={{ width: '100%', border: 0, borderRadius: 10, overflow: 'hidden' }}
            />
            {/* What /api/apple/resolve said this link is: the name, the artist and the
                cover, nothing else. The answer is display-only — no audio comes with
                it, and it never reaches the player. */}
            {resolving && !resolvedTrack && (
                <p className="text-sm opacity-70">{t('appleMusicResolve.resolving')}</p>
            )}
            {resolvedTrack && (
                <div className="flex items-center gap-3">
                    {resolvedTrack.cover && (
                        <img
                            src={resolvedTrack.cover}
                            alt=""
                            loading="lazy"
                            className="h-12 w-12 shrink-0 rounded-md object-cover"
                        />
                    )}
                    <div className="min-w-0">
                        <p className="truncate text-sm font-bold">{resolvedTrack.title}</p>
                        <p className="truncate text-sm opacity-70">{resolvedTrack.artist}</p>
                    </div>
                </div>
            )}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
                <span className="font-bold">{t('appleMusicEmbed.previewLabel')}</span>
                <span className="opacity-70">{t('appleMusicEmbed.previewHint')}</span>
                <button type="button" onClick={() => { void controls.openInAppleMusic(); }} className="search-flat-button">
                    <ExternalLink size={14} />
                    {t('appleMusicEmbed.openInAppleMusic')}
                </button>
                {single && (
                    <button type="button" onClick={() => {
                        // Pause first, then switch: the app's player must be quiet
                        // before the trial clip can sound. Only when it is actually
                        // playing — an already-quiet player gets no repeat call.
                        if (appPlaying) onPauseAppPlayback?.();
                        setMode('preview');
                    }} className="search-flat-button">
                        {t('appleMusicPreview.modeButton')}
                    </button>
                )}
                <button type="button" onClick={controls.handleClear} className="search-flat-button">
                    <X size={14} />
                    {t('appleMusicEmbed.clear')}
                </button>
            </div>
            {openFailed && (
                <p role="alert" className="text-sm font-semibold opacity-80">
                    {t('appleMusicEmbed.openFailed')}
                </p>
            )}
            {/* The iframe is cross-origin, so a failed load cannot be detected
                reliably; this hint stays visible either way. */}
            <p className="text-xs opacity-60">{t('appleMusicEmbed.loadHint')}</p>
            <AppleMusicEmbedLyrics target={target} onPlayTrack={onPlayTrack} onSeekTrack={onSeekTrack} />
        </div>
    );
};

export default AppleMusicEmbedPlayer;
