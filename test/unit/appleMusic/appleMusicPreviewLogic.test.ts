import { describe, expect, it } from 'vitest';
import type { LyricData, UnifiedSong } from '@/types';
import type { AppleMusicLyricsResolution } from '@/services/onlineMusic/appleMusic/appleMusicLyrics';
import type { AppleMusicResolvedTrack } from '@/services/onlineMusic/appleMusic/appleMusicResolve';
import {
    calibrationOffset,
    effectiveLyricTime,
    previewAvailabilityOf,
    previewLyricsStateOf,
    previewModeSoundAction,
    resolvePreviewPanelState,
    seekTargetForLine,
} from '@/components/app/appleMusic/appleMusicPreviewLogic';

// test/unit/appleMusic/appleMusicPreviewLogic.test.ts
// The trial-clip mode's pure rules: a line tap lines the words up with the
// clip (calibration, then seeking by the offset), the mode switch stops one
// sound at a time, and the panel names each missing piece instead of showing
// words as if they followed a clip that is not there.

const track = {
    trackId: '1193701392',
    name: 'Shape of You',
    artist: 'Ed Sheeran',
    albumName: '÷ (Divide)',
    coverUrl: 'https://example.com/cover.jpg',
    durationMs: 233713,
};

const matchedSong: UnifiedSong = {
    id: '451703096',
    name: 'Shape of You',
    durationMs: 233713,
    artists: [{ id: '1', name: 'Ed Sheeran' }],
    album: { id: '1', name: '÷ (Divide)', coverUrl: '' },
    sourceRef: { kind: 'online', providerId: 'netease', mediaId: '451703096' },
};

const timedLyrics = (): LyricData => ({
    lines: [
        { words: [], startTime: 0, endTime: 2, fullText: 'line one' },
        { words: [], startTime: 2, endTime: 5, fullText: 'line two' },
        { words: [], startTime: 9.48, endTime: 12, fullText: 'line three' },
    ],
});

const untimedLyrics = (): LyricData => ({
    lines: [
        { words: [], startTime: 0, endTime: 0, fullText: 'line one' },
        { words: [], startTime: 0, endTime: 0, fullText: 'line two' },
    ],
});

const readyWith = (lyrics: LyricData): AppleMusicLyricsResolution => ({
    status: 'ready',
    track,
    matchedSongName: 'Shape of You',
    matchedArtistName: 'Ed Sheeran',
    matchedSong,
    lyrics,
    lyricsProvider: 'netease',
});

const resolvedWithPreview: AppleMusicResolvedTrack = {
    id: '1193701392',
    storefront: 'us',
    title: 'Shape of You',
    artist: 'Ed Sheeran',
    album: '÷ (Divide)',
    cover: 'https://example.com/cover.jpg',
    durationMs: 233713,
    embedUrl: 'https://embed.music.apple.com/us/album/shape-of-you/1193701079?i=1193701392',
    previewUrl: 'https://example.com/preview.m4a',
};

const resolvedWithoutPreview: AppleMusicResolvedTrack = {
    id: '1193701392',
    storefront: 'us',
    title: 'Shape of You',
    artist: 'Ed Sheeran',
    album: '÷ (Divide)',
    cover: 'https://example.com/cover.jpg',
    durationMs: 233713,
    embedUrl: 'https://embed.music.apple.com/us/album/shape-of-you/1193701079?i=1193701392',
};

describe('calibrating the words to the clip', () => {
    it('takes the line being sung minus the clip position as the offset', () => {
        // The clip is at 3.2s and the line being sung starts at 9.48s.
        expect(calibrationOffset(9.48, 3.2)).toBeCloseTo(6.28, 10);
        expect(calibrationOffset(0, 0)).toBe(0);
        // The clip may start later in the song than the words do.
        expect(calibrationOffset(2, 5)).toBe(-3);
    });

    it('reads the lyric clock from the clip time plus the offset, never before the first line', () => {
        expect(effectiveLyricTime(3.2, 6.28)).toBeCloseTo(9.48, 10);
        expect(effectiveLyricTime(10, 0)).toBe(10);
        expect(effectiveLyricTime(0, -5)).toBe(0);
    });

    it('moves the clip to the line minus the offset, never before the clip starts', () => {
        expect(seekTargetForLine(9.48, 6.28)).toBeCloseTo(3.2, 10);
        expect(seekTargetForLine(20, 0)).toBe(20);
        expect(seekTargetForLine(5, 10)).toBe(0);
    });
});

describe('the mode switch never sounds twice', () => {
    it('stops the embed going in and pauses the clip coming back, and nothing else', () => {
        expect(previewModeSoundAction('embed', 'preview')).toBe('stop-embed');
        expect(previewModeSoundAction('preview', 'embed')).toBe('pause-preview');
        expect(previewModeSoundAction('embed', 'embed')).toBe('none');
        expect(previewModeSoundAction('preview', 'preview')).toBe('none');
    });
});

describe('what the panel knows about the trial clip', () => {
    it('waits while resolving, reads ready from a clip address, absent without one', () => {
        expect(previewAvailabilityOf(true, null)).toBe('loading');
        expect(previewAvailabilityOf(false, resolvedWithPreview)).toBe('ready');
        expect(previewAvailabilityOf(false, resolvedWithoutPreview)).toBe('absent');
    });

    it('cannot say when the resolve request failed — that is not the same as no clip', () => {
        expect(previewAvailabilityOf(false, null)).toBe('unknown');
    });
});

describe('what the panel knows about the lyrics', () => {
    it('waits without a resolution and names no-info and no-lyrics', () => {
        expect(previewLyricsStateOf(null)).toBe('loading');
        expect(previewLyricsStateOf({ status: 'no-info' })).toBe('no-info');
        expect(previewLyricsStateOf({ status: 'no-lyrics', track })).toBe('no-lyrics');
    });

    it('reads ready from timed words and no-timing from words with no clock', () => {
        expect(previewLyricsStateOf(readyWith(timedLyrics()))).toBe('ready');
        expect(previewLyricsStateOf(readyWith(untimedLyrics()))).toBe('no-timing');
    });
});

describe('which prompt the panel shows', () => {
    it('checks the clip first: without it there is nothing for the words to follow', () => {
        expect(resolvePreviewPanelState('loading', 'loading')).toBe('checking-preview');
        expect(resolvePreviewPanelState('absent', 'loading')).toBe('no-preview');
        expect(resolvePreviewPanelState('unknown', 'ready')).toBe('preview-unknown');
        expect(resolvePreviewPanelState('absent', 'ready')).toBe('no-preview');
    });

    it('then names each missing piece of the words', () => {
        expect(resolvePreviewPanelState('ready', 'loading')).toBe('loading-lyrics');
        expect(resolvePreviewPanelState('ready', 'no-info')).toBe('no-info');
        expect(resolvePreviewPanelState('ready', 'no-lyrics')).toBe('no-lyrics');
        expect(resolvePreviewPanelState('ready', 'no-timing')).toBe('no-timing');
    });

    it('is ready only when the clip and timed words are both in hand', () => {
        expect(resolvePreviewPanelState('ready', 'ready')).toBe('ready');
    });
});
