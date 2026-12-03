import React from 'react';
import { ExternalLink, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { AppleMusicEmbedControls } from './useAppleMusicEmbed';
import AppleMusicEmbedLyrics from './AppleMusicEmbedLyrics';
import type { UnifiedSong } from '../../../types';

// src/components/app/appleMusic/AppleMusicEmbedPlayer.tsx
// 官方嵌入播放器（embed.music.apple.com 的 iframe）与它下面的提示：「试听 · 无会员时仅 30 秒」
// 与「在 Apple Music 打开」。iframe 跨域，加载失败测不出来，加载提示一直留着。
// 下面的歌词面板还能把匹配到的网易云版本交给搜索页自己的播歌路径（“在网易云播放”）：
// 声音进了 Folia 自己的播放器，歌词就跟着播放进度走；embed 本身留在原处。

type AppleMusicEmbedPlayerProps = {
    controls: AppleMusicEmbedControls;
    /** The search page's own play path: without it the panel has no play button. */
    onPlayTrack?: (track: UnifiedSong) => void;
    /** The app's own seek, for a line tap once the NetEase copy is playing. */
    onSeekTrack?: (seconds: number) => void;
};

const AppleMusicEmbedPlayer: React.FC<AppleMusicEmbedPlayerProps> = ({ controls, onPlayTrack, onSeekTrack }) => {
    const { t } = useTranslation();
    const { target, openFailed, resolvedTrack, resolving } = controls;
    // SearchWorkspace only mounts the player once a link has loaded; without one there is
    // nothing to show.
    if (!target) return null;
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
