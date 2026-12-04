import { hasLyricTiming } from '../../../services/onlineMusic/appleMusic/appleMusicLyrics';
import type { AppleMusicLyricsResolution } from '../../../services/onlineMusic/appleMusic/appleMusicLyrics';
import type { AppleMusicResolvedTrack } from '../../../services/onlineMusic/appleMusic/appleMusicResolve';

// src/components/app/appleMusic/appleMusicPreviewLogic.ts
// Pure rules of the trial-clip mode: how a line tap lines the words up with
// the clip, which sound stops when the mode changes, and which prompt the
// panel shows for each missing piece. The component only wires these to the
// <audio> element; nothing here touches the DOM or the network.

/** The two views of one pasted song link: the official embed, or the trial clip with Folia lyrics. */
export type AppleMusicPreviewMode = 'embed' | 'preview';

/** Which sound stops when the mode changes. */
export type AppleMusicPreviewSoundAction = 'stop-embed' | 'pause-preview' | 'none';

/**
 * The sound rule, as a table. The component implements it structurally: the
 * embed unmounts in preview mode, so its sound stops with it; the trial
 * <audio> pauses when it unmounts on the way back. A future third mode must
 * extend this table first, not the component.
 */
export const previewModeSoundAction = (from: AppleMusicPreviewMode, to: AppleMusicPreviewMode): AppleMusicPreviewSoundAction => {
    if (from === 'embed' && to === 'preview') return 'stop-embed';
    if (from === 'preview' && to === 'embed') return 'pause-preview';
    return 'none';
};

/** What the panel knows about the trial clip. */
export type AppleMusicPreviewAvailability =
    | 'loading' // the resolve answer has not arrived yet
    | 'ready' // the lookup gave a trial clip address
    | 'absent' // the lookup answered and gave no trial clip address
    | 'unknown'; // the resolve request failed, so the panel cannot say

/** Reads the availability from the resolve state: a failed request is 'unknown', never 'absent'. */
export const previewAvailabilityOf = (resolving: boolean, resolvedTrack: AppleMusicResolvedTrack | null): AppleMusicPreviewAvailability => {
    if (resolving) return 'loading';
    if (!resolvedTrack) return 'unknown';
    return resolvedTrack.previewUrl ? 'ready' : 'absent';
};

/** What the panel knows about the lyrics for this link. */
export type AppleMusicPreviewLyricsState =
    | 'loading'
    | 'ready'
    | 'no-info'
    | 'no-lyrics'
    | 'no-timing';

/** Reads the lyrics state from a remembered or fresh resolution; untimed words cannot follow the clip. */
export const previewLyricsStateOf = (resolution: AppleMusicLyricsResolution | null): AppleMusicPreviewLyricsState => {
    if (resolution === null) return 'loading';
    if (resolution.status === 'no-info') return 'no-info';
    if (resolution.status === 'no-lyrics') return 'no-lyrics';
    return hasLyricTiming(resolution.lyrics) ? 'ready' : 'no-timing';
};

/** Which prompt the panel shows; 'ready' means clip and timed words are both in hand. */
export type AppleMusicPreviewPanelState =
    | 'checking-preview'
    | 'no-preview'
    | 'preview-unknown'
    | 'loading-lyrics'
    | 'no-info'
    | 'no-lyrics'
    | 'no-timing'
    | 'ready';

/** The clip is checked first: without it there is nothing for the words to follow. */
export const resolvePreviewPanelState = (
    preview: AppleMusicPreviewAvailability,
    lyrics: AppleMusicPreviewLyricsState,
): AppleMusicPreviewPanelState => {
    if (preview === 'loading') return 'checking-preview';
    if (preview === 'absent') return 'no-preview';
    if (preview === 'unknown') return 'preview-unknown';
    if (lyrics === 'loading') return 'loading-lyrics';
    if (lyrics === 'no-info') return 'no-info';
    if (lyrics === 'no-lyrics') return 'no-lyrics';
    if (lyrics === 'no-timing') return 'no-timing';
    return 'ready';
};

/**
 * The offset a line tap sets while uncalibrated: the line being sung starts at
 * lineStartSec, and the clip is at audioCurrentSec. It may be negative — the
 * clip may start later in the song than the words do.
 */
export const calibrationOffset = (lineStartSec: number, audioCurrentSec: number): number => lineStartSec - audioCurrentSec;

/** The lyric clock for a clip position: the clip time plus the calibration, never before the first line. */
export const effectiveLyricTime = (audioCurrentSec: number, offsetSec: number): number => Math.max(0, audioCurrentSec + offsetSec);

/** Where a calibrated line tap moves the clip: the line's start minus the calibration, never before the clip starts. */
export const seekTargetForLine = (lineStartSec: number, offsetSec: number): number => Math.max(0, lineStartSec - offsetSec);
