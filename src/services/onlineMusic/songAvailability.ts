import type { SongResult, UnifiedSong } from '../../types';
import type { PlaybackStatus, ProviderSongAvailability, ProviderSongReplacement } from '../../types/onlineMusic';
import { getOnlineMusicProviderForSong } from './providerRegistry';
import { getPlaybackSourceRef } from '../../utils/appPlaybackGuards';
import { confirmedPlaybackStatusOf } from './confirmedPlaybackStatus';

// src/services/onlineMusic/songAvailability.ts

const PLAYABLE: ProviderSongAvailability = { state: 'playable' };
const UNKNOWN: ProviderSongAvailability = { state: 'unknown' };

// Resolves provider-owned availability without exposing provider-specific fields to UI code.
export const getSongAvailability = (song: SongResult): ProviderSongAvailability => {
    if (getPlaybackSourceRef(song).kind !== 'online') return PLAYABLE;

    const provider = getOnlineMusicProviderForSong(song);
    return provider?.playback?.getAvailability?.(song) || UNKNOWN;
};

/**
 * What pressing play on `song` can give, in one of the six playback-status labels — or
 * null where no platform can say (a local song, a provider that declares no status, or
 * an out-of-scope provider). The order is the most specific fact first: a status stamped
 * on the song itself (a cross-source match's), what this session's audio answer actually
 * gave for the song (a whole address, a trial clip, or no address for want of a
 * membership — confirmedPlaybackStatus.ts), the provider's per-song refinement, the
 * provider's own taken-down mark, then the provider's declared default. A provider that
 * cannot run here at all (its desktop bridge, or its backend base, is missing) reports
 * 'unavailable': nothing of it plays on this runtime. Nothing here is guessed from the
 * song's own flags: a membership flag is the catalogue's attribute, not this session's
 * permission — a flagged song the backend hands out whole plays free here — so a
 * membership or region limit only the runtime can tell stays the provider's default
 * until the audio answer says otherwise.
 */
export const getPlaybackStatus = (song: SongResult): PlaybackStatus | null => {
    const sourceRef = getPlaybackSourceRef(song);
    if (sourceRef.kind !== 'online') return null;
    if (sourceRef.playbackStatus) return sourceRef.playbackStatus;

    const provider = getOnlineMusicProviderForSong(song);
    if (!provider) return null;
    if (provider.getAvailability?.().configured === false) return 'unavailable';
    const confirmed = confirmedPlaybackStatusOf(song);
    if (confirmed) return confirmed;
    const refined = provider.playback?.getPlaybackStatus?.(song);
    if (refined) return refined;
    if (provider.playback?.getAvailability?.(song).state === 'unavailable') return 'unavailable';
    return provider.playbackStatus ?? null;
};

export const isSongUnavailable = (song: SongResult | null | undefined): boolean => (
    Boolean(song && getSongAvailability(song).state === 'unavailable')
);

export const getSongUnavailableLabel = (
    song: SongResult | null | undefined,
    fallbackLabel: string,
): string => {
    if (!song) return fallbackLabel;
    return getSongAvailability(song).label || fallbackLabel;
};

// The six playback-status texts, from a translate function: the tag labels every song row
// passes to `getSongTag` beside `unavailable` and `video`.
export const getPlaybackStatusLabels = (t: (key: string) => string): Record<PlaybackStatus, string> => ({
    'free-full': t('status.playbackFreeFull'),
    'free-preview': t('status.playbackFreePreview'),
    'premium-required': t('status.playbackPremiumRequired'),
    'official-redirect': t('status.playbackOfficialRedirect'),
    'region-restricted': t('status.playbackRegionRestricted'),
    'unavailable': t('status.playbackUnavailable'),
});

// The labels a song row's tag is made of: why it cannot be played, that its audio is a
// video's, and the six playback-status texts. Rows that do not pass `playbackStatus`
// show no status tag.
export type SongTagLabels = {
    unavailable: string;
    video: string;
    playbackStatus?: Partial<Record<PlaybackStatus, string>>;
};

// The tag a row shows beside a song's name: why it cannot be played, else that its audio is a
// video's, else what pressing play can give — except 'free-full', which is the ordinary case
// and shows nothing. `labels.playbackStatus` carries the six status texts; a row that does
// not pass them shows no status tag. '' where it shows none.
export const getSongTag = (song: SongResult, labels: SongTagLabels): string => {
    if (isSongUnavailable(song)) return getSongUnavailableLabel(song, labels.unavailable);
    if (song.isVideo) return labels.video;
    const status = getPlaybackStatus(song);
    if (status && status !== 'free-full') return labels.playbackStatus?.[status] ?? '';
    return '';
};

export const getSongReplacement = async (
    song: SongResult,
): Promise<ProviderSongReplacement | null> => {
    if (getPlaybackSourceRef(song).kind !== 'online') return null;
    return getOnlineMusicProviderForSong(song)?.playback?.getReplacement?.(song) || null;
};

/**
 * The song `song` is played as in its place (the platform's getPlayedSong), or null; null without
 * a wait where its platform has no such song, and where the platform could not be asked.
 */
export const askPlayedSong = (song: SongResult): Promise<UnifiedSong | null> | null => {
    if (getPlaybackSourceRef(song).kind !== 'online') return null;
    const playback = getOnlineMusicProviderForSong(song)?.playback;
    return playback?.getPlayedSong ? playback.getPlayedSong(song).catch(() => null) : null;
};
