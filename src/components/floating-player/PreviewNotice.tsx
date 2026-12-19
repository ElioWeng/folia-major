import React from 'react';
import { useTranslation } from 'react-i18next';
import { Timer } from 'lucide-react';
import { usePlaybackStore } from '../../stores/usePlaybackStore';
import { omni } from '../../services/onlineMusic/omni';

// src/components/floating-player/PreviewNotice.tsx
// The persistent preview mark on the player bar: the song on display is only a trial clip, and
// the next track plays when it ends. Unlike previewNotice.ts (a toast told once per start of a
// song), this stays on screen for as long as the clip is the song on display, so a listener who
// missed the toast still knows why the track changes by itself. It only ever renders when the
// caller says the current audio is a preview; it decides nothing itself.

/** The full line, for a row of its own under a title or above a progress bar. */
export const PreviewNotice: React.FC<{ className?: string }> = ({ className = '' }) => {
    const { t } = useTranslation();
    return (
        <span className={`flex items-center justify-center gap-1 text-[11px] leading-4 opacity-70 select-none ${className}`}>
            <Timer size={12} aria-hidden />
            <span className="truncate">{t('player.previewAutoAdvance')}</span>
        </span>
    );
};

/** The short chip, for the one-line title row of the collapsed compact capsule. */
export const PreviewBadge: React.FC = () => {
    const { t } = useTranslation();
    return (
        <span className="shrink-0 rounded-full bg-current/10 px-1.5 py-px text-[10px] font-semibold leading-4 select-none">
            {t('player.previewBadge')}
        </span>
    );
};

/**
 * Where the audio now sounding actually came from, when it is not the song's own
 * provider: the trial-to-full rescue plays a free whole copy of the song from another
 * provider, and the player labels that. Null where the audio is the song's own
 * provider's, or where the rescued provider is the song's own — so a same-provider
 * whole track never shows it. The song itself stays the original; only its audio
 * came from elsewhere.
 */
export const useRescuedAudioProviderId = (): string | null => {
    const sourceProviderId = usePlaybackStore(state => state.currentAudioSourceProviderId);
    const currentSong = usePlaybackStore(state => state.currentSong);
    // A rescue label belongs to an online song only: a local, Navidrome or Stage
    // song shown after a rescued one never clears the field, so without this the
    // label would linger on audio that came from nowhere else.
    if (currentSong?.sourceRef?.kind !== 'online') return null;
    const ownProviderId = currentSong.sourceRef.providerId;
    if (!sourceProviderId || sourceProviderId === ownProviderId) return null;
    return sourceProviderId;
};

/** Display name for a rescued audio source, aggregate fallback identities included. */
const rescuedProviderLabel = (providerId: string): string => {
    if (providerId === 'aggregate-netease') return '网易云（聚合）';
    if (providerId === 'aggregate-kuwo') return '酷我（聚合）';
    if (providerId === 'aggregate-joox') return 'JOOX（聚合）';
    if (providerId === 'aggregate-meting') return '网易云（聚合）';
    return omni.getProviderLabel(providerId);
};

/** The full line, for a row of its own under a title or above a progress bar. */
export const RescuedAudioLabel: React.FC<{ className?: string }> = ({ className = '' }) => {
    const { t } = useTranslation();
    const sourceProviderId = useRescuedAudioProviderId();
    if (!sourceProviderId) return null;
    return (
        <span className={`flex items-center justify-center gap-1 text-[11px] leading-4 opacity-70 select-none ${className}`}>
            <span className="truncate">{t('player.playingFullTrackFrom', { provider: rescuedProviderLabel(sourceProviderId) })}</span>
        </span>
    );
};

/** The short chip, for the one-line title row of the collapsed compact capsule. */
export const RescuedAudioBadge: React.FC = () => {
    const { t } = useTranslation();
    const sourceProviderId = useRescuedAudioProviderId();
    if (!sourceProviderId) return null;
    return (
        <span className="shrink-0 rounded-full bg-current/10 px-1.5 py-px text-[10px] font-semibold leading-4 select-none">
            {t('player.playingFullTrackFrom', { provider: rescuedProviderLabel(sourceProviderId) })}
        </span>
    );
};
