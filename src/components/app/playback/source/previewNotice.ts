import { omni } from '../../../../services/onlineMusic/omni';
import { noteConfirmedPlaybackStatus } from '../../../../services/onlineMusic/confirmedPlaybackStatus';
import { isProvenWholeSongLength, TRIAL_CLIP_MAX_SECONDS, whyNotTheSongPlayed } from '../../../../services/wholeSongCheck';
import { usePlaybackStore } from '../../../../stores/usePlaybackStore';
import { setStatusMessage, useStatusMessageStore } from '../../../../stores/useStatusMessageStore';
import type { SongResult } from '../../../../types';
import { getOnlineProviderIdForSong, getPlaybackSongKey } from '../../../../utils/appPlaybackGuards';
import { askedSongKeyRef, startOfAskedSong } from '../currentSong';

// src/components/app/playback/source/previewNotice.ts
// The notice for an online song whose platform gave this account a preview clip of it: the clip
// plays, and this says so (with the platform's mark).
//
// Told from one place, the player starting to play: the active deck's `playing` (App.tsx), with the
// address it plays. So every route that hands the player a clip is covered (a play, the restore of
// the last song, the next song of a blend, which plays the prefetched address), and the notice
// shows when the clip is heard, not when it is loaded: a restore that does not play shows nothing
// until play is pressed. Once per start of a song (`startOfAskedSong`): a pause, a stall, the
// recovery giving the same song a new address, or a blend cancelled back onto the song does not
// tell it again; playing the song again does.

// The start of each song the notice was told for, a few songs back: a cancelled blend puts back the
// song before the one it was going to.
const told = new Map<string, number>();
// The preview notice last told, bound to its song and start, so a duration that
// later proves that same play whole can take that exact toast back down
// (noteUnmarkedTrialClip) — and no other song's correction can, however alike
// the texts are.
let lastPreviewNotice: { songKey: string; start: number; text: string; providerId?: string } | null = null;
const TOLD_LIMIT = 8;

const addressOf = (url: string): string => {
    try {
        return new URL(url).href;
    } catch {
        return url;
    }
};

/** The active deck started playing `src`: tells the listener once per start of a song if it is a preview clip. */
export const notePreviewPlaying = (src: string, t: (key: string) => string): void => {
    if (!src || !omni.isPreviewAudioSource(src)) return;
    // Only what the store shows and asks for, from the address it names. Between a new song being
    // asked for and its address being written, the deck can still report `playing` for the source
    // before it; that is not the new song's start, and must not use its notice up.
    const { currentSong, audioSrc } = usePlaybackStore.getState();
    const songKey = currentSong ? getPlaybackSongKey(currentSong) : null;
    if (!songKey || songKey !== askedSongKeyRef.current || !audioSrc || addressOf(audioSrc) !== addressOf(src)) return;
    const start = startOfAskedSong();
    if (told.get(songKey) === start) return;
    told.delete(songKey);
    told.set(songKey, start);
    while (told.size > TOLD_LIMIT) {
        const oldest = told.keys().next().value;
        if (oldest === undefined) break;
        told.delete(oldest);
    }
    const providerId = getOnlineProviderIdForSong(currentSong);
    const text = t(providerId ? omni.previewNoticeKey(providerId) : 'status.songPreviewOnly');
    lastPreviewNotice = { songKey, start, text, ...(providerId ? { providerId } : {}) };
    setStatusMessage({
        type: 'info',
        text,
        ...(providerId ? { providerId } : {}),
    });
};

// The last correction direction per song start: once per direction, not once per
// `loadedmetadata`/`durationchange` refire — but a reversal is a new correction.
// A duration that first proves a trial (36 s) and later the whole song (242 s),
// or the other way round, must be followed both ways; a shared once-per-start
// mark blocked exactly that second, correcting, step.
const corrected = new Map<string, { start: number; direction: 'trial' | 'whole' }>();
const CORRECTED_LIMIT = 8;
const noteCorrection = (songKey: string, start: number, direction: 'trial' | 'whole'): boolean => {
    const last = corrected.get(songKey);
    if (last?.start === start && last.direction === direction) return false;
    corrected.delete(songKey);
    corrected.set(songKey, { start, direction });
    while (corrected.size > CORRECTED_LIMIT) {
        const oldest = corrected.keys().next().value;
        if (oldest === undefined) break;
        corrected.delete(oldest);
    }
    return true;
};

/**
 * A supposedly whole address that turns out to be a trial clip: the element's duration
 * proved it, since the provider's answer carried no preview mark. Corrects the session
 * verdict, marks the URL a preview in omni's registry (so the notice, no-loop,
 * no-cache and no-profile guards all treat it as a clip), and logs. Called from
 * `onLoadedMetadata`, once per start of a song. The clip itself plays to its end
 * with the notice — swapping the deck's source mid-play would restart the song.
 *
 * Per-play, not durable: the next audio resolution for the same song re-notes
 * 'free-full' (the provider notes it for any returned URL), until `loadedmetadata`
 * corrects it again. A durable fix would need the provider to remember corrected
 * songs per session — a provider-layer change, not attempted here.
 */
export const noteUnmarkedTrialClip = (song: SongResult | null, src: string, playLength: number): void => {
    // Only provider audio can be an unmarked trial; local files have no membership trials.
    if (!song || song.sourceRef?.kind !== 'online') return;
    // Live streams report Infinity/NaN; `loadedmetadata` can fire before a duration exists.
    if (!Number.isFinite(playLength) || playLength <= 0) return;
    // Below 60 s a "clip" is indistinguishable from the song itself (a 30 s song's trial
    // *is* the song), and the harm of mislabelling outweighs the notice.
    if (!song.durationMs || song.durationMs / 1000 < 60) return;
    // Only the play the store shows and asks for, from the address it names —
    // the same guard as the notice itself. A `durationchange` from the deck
    // before, or for a song already superseded, must not re-mark the new song's
    // verdict, registry entry or toast.
    const songKey = getPlaybackSongKey(song);
    const { currentSong, audioSrc } = usePlaybackStore.getState();
    if (songKey !== askedSongKeyRef.current
        || !currentSong || getPlaybackSongKey(currentSong) !== songKey
        || !audioSrc || addressOf(audioSrc) !== addressOf(src)) return;
    const start = startOfAskedSong();
    // The other direction: an address noted as a trial whose element duration
    // proves the whole song. A trial file can first report its segment length
    // (00:36) and only later the file's whole length (04:02) as more of it
    // arrives; the preview mark, the session verdict and the notice must
    // follow the duration, or the player keeps calling a whole track a trial
    // (reported 2026-12-17). Called on `durationchange` as well as
    // `loadedmetadata` for exactly that late update.
    if (omni.isPreviewAudioSource(src) && playLength > TRIAL_CLIP_MAX_SECONDS
        && isProvenWholeSongLength(song, playLength)) {
        if (!noteCorrection(songKey, start, 'whole')) return;
        noteConfirmedPlaybackStatus(song, 'free-full');
        omni.markAudioSourceAsWhole(src);
        // The notice for this start is spent in reverse: if the duration later
        // proves a trial again, the listener is told again.
        if (told.get(songKey) === start) told.delete(songKey);
        const message = useStatusMessageStore.getState().message;
        if (lastPreviewNotice?.songKey === songKey && lastPreviewNotice.start === start
            && message && message.text === lastPreviewNotice.text
            && message.providerId === lastPreviewNotice.providerId) {
            setStatusMessage(null);
        }
        if (lastPreviewNotice?.songKey === songKey && lastPreviewNotice.start === start) {
            lastPreviewNotice = null;
        }
        console.log('[Audio] trial mark corrected to whole track by duration', {
            songKey, playLength, statedLength: song.durationMs / 1000, src: src.slice(-40),
        });
        return;
    }
    // The 0.5× rule alone misfires when `durationMs` names another version (a 150 s radio
    // edit of a 326 s stated song is 0.46×). No provider trial is longer than ~60 s.
    if (playLength > TRIAL_CLIP_MAX_SECONDS) return;
    // Marked clips already flow through the notice/verdict paths; correcting them again
    // would double-note. (`whyNotTheSongPlayed` also answers non-null for them, so this
    // guard must come first.)
    if (omni.isPreviewAudioSource(src)) return;
    const reason = whyNotTheSongPlayed(song, src, playLength);
    if (reason === null) return;
    if (!noteCorrection(songKey, start, 'trial')) return;
    noteConfirmedPlaybackStatus(song, 'premium-required');
    omni.markAudioSourceAsPreview(src);
    console.warn('[Audio] unmarked trial clip corrected', {
        songKey, reason, playLength, statedLength: song.durationMs / 1000, src: src.slice(-40),
    });
};
