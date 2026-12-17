import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SongResult } from '@/types';

// test/unit/playback/previewNotice.test.ts
// A preview clip is told of when the player starts to play it (the active deck's `playing`), once
// per start of the song. `playing` comes again after every pause and every stall, the recovery
// gives a running song a new address, and a cancelled blend or a play that gave up puts the song
// back that was playing: none of these is a new start. And a `playing` of the source before, while
// a new song is being set up, is not the new song's start.

const markedPreviews = vi.hoisted(() => new Set<string>());
const markedWholes = vi.hoisted(() => new Set<string>());
vi.mock('@/services/onlineMusic/omni', () => ({
    omni: {
        isPreviewAudioSource: (url: string) => !markedWholes.has(url)
            && (url.includes('trial') || markedPreviews.has(url)),
        previewNoticeKey: () => 'status.songPreviewOnly',
        markAudioSourceAsPreview: (url: string) => { markedPreviews.add(url); markedWholes.delete(url); },
        markAudioSourceAsWhole: (url: string) => { markedWholes.add(url); markedPreviews.delete(url); },
    },
}));

const { notePreviewPlaying, noteUnmarkedTrialClip } = await import('@/components/app/playback/source/previewNotice');
const { confirmedPlaybackStatusOf } = await import('@/services/onlineMusic/confirmedPlaybackStatus');
const { askForSong, makeSongCurrent, showSong, withdrawAsk } = await import('@/components/app/playback/currentSong');
const { setAudioSrc } = await import('@/stores/usePlaybackStore');
const { setStatusMessage, useStatusMessageStore } = await import('@/stores/useStatusMessageStore');

const songOf = (id: string) => ({
    id, name: `Song ${id}`, artists: [], album: { id: '', name: '' }, durationMs: 200_000,
    sourceRef: { kind: 'online', providerId: 'netease', mediaId: id },
}) as unknown as SongResult;
const clipOf = (id: string, n = 1) => `https://m701.music.126.net/trial-${id}-${n}.mp3`;
const wholeOf = (id: string) => `https://m701.music.126.net/whole-${id}.mp3`;
const t = (key: string) => key;
const told = () => {
    const message = useStatusMessageStore.getState().message;
    setStatusMessage(null);
    return message;
};
/** playSong as far as the player: asked for, shown, its address written, playing. */
const play = (song: SongResult, src: string) => {
    makeSongCurrent(song);
    setAudioSrc(src);
    notePreviewPlaying(src, t);
};

describe('notePreviewPlaying', () => {
    beforeEach(() => setStatusMessage(null));

    it('tells once per start of the song, with the platform\'s mark', () => {
        play(songOf('1'), clipOf('1'));
        expect(told()).toEqual({ type: 'info', text: 'status.songPreviewOnly', providerId: 'netease' });

        // A pause and a resume, then the recovery's new address for the same song.
        notePreviewPlaying(clipOf('1'), t);
        setAudioSrc(clipOf('1', 2));
        notePreviewPlaying(clipOf('1', 2), t);
        expect(told()).toBeNull();

        // The song played again.
        play(songOf('1'), clipOf('1', 2));
        expect(told()).toMatchObject({ text: 'status.songPreviewOnly' });
    });

    it('says nothing for a URL that is not a clip', () => {
        play(songOf('2'), wholeOf('2'));
        notePreviewPlaying('', t);
        expect(told()).toBeNull();
    });

    // A blend into the next song is cancelled by a pause or a seek: the outgoing clip goes on.
    it.each([['a whole song', wholeOf('4')], ['a clip', clipOf('4')]])('does not tell again of a clip a blend into %s was cancelled back onto', (_next, nextSrc) => {
        play(songOf('3'), clipOf('3'));
        expect(told()).not.toBeNull();
        play(songOf('4'), nextSrc);
        told();

        // What App.tsx's cancel does: the outgoing source, the outgoing song, put back.
        setAudioSrc(clipOf('3'));
        showSong(songOf('3'));
        askForSong(songOf('3'), { putBack: true });
        notePreviewPlaying(clipOf('3'), t);
        expect(told()).toBeNull();
    });

    it('does not tell again of a clip a play that gave up left playing', () => {
        play(songOf('5'), clipOf('5'));
        told();

        askForSong(songOf('6'));
        withdrawAsk(songOf('6'));
        notePreviewPlaying(clipOf('5'), t);
        expect(told()).toBeNull();
    });

    // playSong asks for the new song before it shows it and writes its address; the deck still plays
    // the source before in between, and can say `playing` for it.
    it('does not let a playing of the source before use up the new song\'s notice', () => {
        play(songOf('7'), clipOf('7'));
        told();

        askForSong(songOf('8'));
        notePreviewPlaying(clipOf('7'), t);
        showSong(songOf('8'));
        setAudioSrc(null);
        notePreviewPlaying(clipOf('7'), t);
        expect(told()).toBeNull();

        setAudioSrc(clipOf('8'));
        notePreviewPlaying(clipOf('8'), t);
        expect(told()).toMatchObject({ text: 'status.songPreviewOnly' });
    });
});

describe('noteUnmarkedTrialClip', () => {
    beforeEach(() => { setStatusMessage(null); markedPreviews.clear(); markedWholes.clear(); });
    const qqSongOf = (id: string, durationMs?: number) => ({
        ...songOf(id), durationMs,
        sourceRef: { kind: 'online', providerId: 'qq', mediaId: id },
    }) as unknown as SongResult;

    it('corrects a 60s QQ file of a 326s song to premium-required and marks the URL a preview', () => {
        const song = qqSongOf('q1', 326_000);
        const url = wholeOf('q1');
        play(song, url);
        noteUnmarkedTrialClip(song, url, 60);
        expect(confirmedPlaybackStatusOf(song)).toBe('premium-required');
        notePreviewPlaying(url, t);
        expect(told()).toEqual({ type: 'info', text: 'status.songPreviewOnly', providerId: 'qq' });
    });

    it('does not correct a 150s file of a 326s song', () => {
        const song = qqSongOf('q2', 326_000);
        const url = wholeOf('q2');
        play(song, url);
        noteUnmarkedTrialClip(song, url, 150);
        expect(confirmedPlaybackStatusOf(song)).toBeNull();
        notePreviewPlaying(url, t);
        expect(told()).toBeNull();
    });

    it('does not correct a 90s file of a 326s song', () => {
        const song = qqSongOf('q2b', 326_000);
        const url = wholeOf('q2b');
        play(song, url);
        noteUnmarkedTrialClip(song, url, 90);
        expect(confirmedPlaybackStatusOf(song)).toBeNull();
        notePreviewPlaying(url, t);
        expect(told()).toBeNull();
    });

    it('does not correct a live stream or a song with no stated length', () => {
        const live = qqSongOf('q3', 326_000);
        play(live, wholeOf('q3'));
        noteUnmarkedTrialClip(live, wholeOf('q3'), Number.POSITIVE_INFINITY);
        expect(confirmedPlaybackStatusOf(live)).toBeNull();

        const noLength = qqSongOf('q4');
        play(noLength, wholeOf('q4'));
        noteUnmarkedTrialClip(noLength, wholeOf('q4'), 60);
        expect(confirmedPlaybackStatusOf(noLength)).toBeNull();
    });

    it('does not correct an already-marked preview', () => {
        const song = qqSongOf('q5', 326_000);
        play(song, clipOf('q5'));
        noteUnmarkedTrialClip(song, clipOf('q5'), 30);
        expect(confirmedPlaybackStatusOf(song)).toBeNull();
    });

    it('takes the trial mark back when the duration later proves the whole song', () => {
        // The phone report: the trial first reports its segment length (36 s of
        // a 242 s song), then the whole file's length (242 s) as more arrives,
        // and the player kept calling the whole track a trial.
        const song = { ...songOf('w1'), durationMs: 242_000 } as SongResult;
        const url = clipOf('w1');
        play(song, url);
        expect(told()).toMatchObject({ text: 'status.songPreviewOnly' });
        setStatusMessage({ type: 'info', text: 'status.songPreviewOnly', providerId: 'netease' });

        noteUnmarkedTrialClip(song, url, 36);
        expect(confirmedPlaybackStatusOf(song)).toBeNull();
        expect(useStatusMessageStore.getState().message).not.toBeNull();

        noteUnmarkedTrialClip(song, url, 242);
        expect(confirmedPlaybackStatusOf(song)).toBe('free-full');
        // The preview toast is taken back down, and playing says nothing more.
        expect(useStatusMessageStore.getState().message).toBeNull();
        notePreviewPlaying(url, t);
        expect(told()).toBeNull();
    });

    it('does not correct a 20s file of a 40s song', () => {
        const song = qqSongOf('q6', 40_000);
        play(song, wholeOf('q6'));
        noteUnmarkedTrialClip(song, wholeOf('q6'), 20);
        expect(confirmedPlaybackStatusOf(song)).toBeNull();
    });

    it('follows the duration both ways: marked trial, then whole, then trial again', () => {
        // First the segment length marks an unmarked address a trial; then the
        // whole length takes the mark back; then a short length marks it again.
        // A shared once-per-start correction record blocked the second step.
        const song = { ...songOf('r1'), durationMs: 242_000 } as SongResult;
        const url = wholeOf('r1');
        play(song, url);

        noteUnmarkedTrialClip(song, url, 36);
        expect(confirmedPlaybackStatusOf(song)).toBe('premium-required');
        notePreviewPlaying(url, t);
        expect(told()).toMatchObject({ text: 'status.songPreviewOnly' });
        setStatusMessage({ type: 'info', text: 'status.songPreviewOnly', providerId: 'netease' });

        noteUnmarkedTrialClip(song, url, 242);
        expect(confirmedPlaybackStatusOf(song)).toBe('free-full');
        expect(useStatusMessageStore.getState().message).toBeNull();

        noteUnmarkedTrialClip(song, url, 36);
        expect(confirmedPlaybackStatusOf(song)).toBe('premium-required');
        // And the listener is told again: the earlier notice was taken back.
        notePreviewPlaying(url, t);
        expect(told()).toMatchObject({ text: 'status.songPreviewOnly' });
    });

    it('does not take the trial mark back for a length far past the song', () => {
        const song = { ...songOf('r2'), durationMs: 242_000 } as SongResult;
        const url = clipOf('r2');
        play(song, url);
        told();
        // 500 s is not this 242 s song whole; it is some other, longer thing.
        noteUnmarkedTrialClip(song, url, 500);
        expect(confirmedPlaybackStatusOf(song)).toBeNull();
    });

    it('ignores a correction for a superseded song or a different address', () => {
        const stale = { ...songOf('r3'), durationMs: 242_000 } as SongResult;
        const staleUrl = clipOf('r3');
        play(stale, staleUrl);
        told();

        const current = { ...songOf('r4'), durationMs: 242_000 } as SongResult;
        const currentUrl = wholeOf('r4');
        play(current, currentUrl);
        // A toast with the same text, but not the stale song's notice.
        setStatusMessage({ type: 'info', text: 'status.songPreviewOnly', providerId: 'netease' });

        noteUnmarkedTrialClip(stale, staleUrl, 242);
        expect(confirmedPlaybackStatusOf(stale)).toBeNull();
        expect(useStatusMessageStore.getState().message).not.toBeNull();

        // Right song, wrong address: also not this play's correction.
        noteUnmarkedTrialClip(current, clipOf('r4'), 242);
        expect(confirmedPlaybackStatusOf(current)).toBeNull();
        expect(useStatusMessageStore.getState().message).not.toBeNull();
    });
});
