import { beforeEach, describe, expect, it } from 'vitest';
import { currentTime } from '@/stores/motionSignals';
import { usePlaybackStore } from '@/stores/usePlaybackStore';
import { resetProgressDisplayForSong, shouldHoldDeckClock } from '@/components/app/playback/start/resetProgressDisplay';
import type { SongResult } from '@/types';

// test/unit/playback/progressDisplayReset.test.ts
// Pins the display reset a track change makes at the moment the new song's address is requested:
// the shown progress is cleared and the bar takes the new song's known length, so the mini player
// never shows the song before it while the new one loads. And pins when the frame loop must hold
// the deck clock at that reset value instead of writing the old deck's time back over it.

const song = (durationMs: number): SongResult => ({
    id: '1',
    name: 'Perfect',
    artists: [],
    album: { id: '', name: '' },
    durationMs,
    sourceRef: { kind: 'online', providerId: 'bodian', mediaId: '1' },
});

beforeEach(() => {
    // The song before it, heard at 21 seconds of 30.
    currentTime.set(21);
    usePlaybackStore.setState({ duration: 30 });
});

describe('resetProgressDisplayForSong', () => {
    it('clears the shown progress and puts the new song\'s known length on the bar', () => {
        resetProgressDisplayForSong(song(240000));
        expect(currentTime.get()).toBe(0);
        expect(usePlaybackStore.getState().duration).toBe(240);
    });

    it('clears the duration when the new song has no known length', () => {
        resetProgressDisplayForSong(song(0));
        expect(currentTime.get()).toBe(0);
        expect(usePlaybackStore.getState().duration).toBe(0);
    });
});

describe('shouldHoldDeckClock', () => {
    it('holds the clock while a song loads and the picture is live', () => {
        expect(shouldHoldDeckClock(true, false)).toBe(true);
    });

    it('does not hold once the song has started', () => {
        expect(shouldHoldDeckClock(false, false)).toBe(false);
    });

    it('does not hold while a blend keeps the picture on the outgoing track', () => {
        expect(shouldHoldDeckClock(true, true)).toBe(false);
    });
});
