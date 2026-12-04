import { currentTime } from '../../../../stores/motionSignals';
import { setDuration, usePlaybackStore } from '../../../../stores/usePlaybackStore';
import type { SongResult } from '../../../../types';

// src/components/app/playback/start/resetProgressDisplay.ts
// What the mini player shows for the song a play has just asked for, from the moment its address
// is requested - not from when it lands. Until then the bar would keep showing the song before
// it, its time still advancing on the deck, against a load that already belongs to this one.
//
// The reset is a one-off write at the track-change instant, not per-frame time: the frame loop
// owns the clock after it (see `shouldHoldDeckClock` below), and nothing here puts the running
// time into the store - SyncedLyrics keeps it out of Zustand for the same reason.

/**
 * Clears the shown progress for `song` and puts its known length on the bar: the record's
 * `durationMs`, or nothing when it has none (the real length still arrives on loadedmetadata).
 */
export const resetProgressDisplayForSong = (song: SongResult): void => {
    currentTime.set(0);
    setDuration(song.durationMs > 0 ? song.durationMs / 1000 : 0);
};

/**
 * Puts the shown length back on the song the store still shows: a play that gave up after the
 * request-start reset wrote the incoming song's length over it, while the song before it keeps
 * playing. The clock itself is left alone: the frame loop writes the sounding deck's time back
 * on its next frame, once the loading mark is gone (see `shouldHoldDeckClock` below). Nothing
 * to put back when no song is shown.
 */
export const restoreProgressDisplayForCurrentSong = (): void => {
    const currentSong = usePlaybackStore.getState().currentSong;
    if (!currentSong) return;
    setDuration(currentSong.durationMs > 0 ? currentSong.durationMs / 1000 : 0);
};

/**
 * True while the frame loop must not write the sounding deck's time into the progress clock: a
 * new song is loading to play, so its clock has not started yet, and the picture is live. A blend
 * holds the picture on the outgoing track on purpose, and its clock stays on that deck.
 */
export const shouldHoldDeckClock = (isLoadingToPlay: boolean, isPictureHeld: boolean): boolean =>
    isLoadingToPlay && !isPictureHeld;
