import { describe, expect, it } from 'vitest';
import { resolveLyricEmptyState } from '@/utils/lyrics/lyricEmptyState';

// test/unit/lyrics/lyricEmptyState.test.ts
// No active line means three different things: a gap between lines, no song yet, or a song
// with no lyrics at all. Only the last one gets an explicit message.

describe('resolveLyricEmptyState', () => {
    it('returns null while a line is active', () => {
        expect(resolveLyricEmptyState({ hasSong: true, lineCount: 10, hasActiveLine: true })).toBeNull();
    });

    it('returns null in a gap: the song has lines, just none right now', () => {
        expect(resolveLyricEmptyState({ hasSong: true, lineCount: 10, hasActiveLine: false })).toBeNull();
    });

    it('returns waiting when no song is on screen', () => {
        expect(resolveLyricEmptyState({ hasSong: false, lineCount: 0, hasActiveLine: false })).toBe('waiting');
    });

    it('returns noLyrics when a song is on screen but has no lines', () => {
        expect(resolveLyricEmptyState({ hasSong: true, lineCount: 0, hasActiveLine: false })).toBe('noLyrics');
    });

    it('returns waiting while the lyrics are still loading, not noLyrics', () => {
        expect(resolveLyricEmptyState({ hasSong: true, lineCount: 0, hasActiveLine: false, isLyricsLoading: true })).toBe('waiting');
    });

    it('returns waiting when the lyric fetch failed, not noLyrics', () => {
        expect(resolveLyricEmptyState({ hasSong: true, lineCount: 0, hasActiveLine: false, lyricsLoadFailed: true })).toBe('waiting');
    });

    it('returns noLyrics only once the load has ended empty', () => {
        expect(resolveLyricEmptyState({ hasSong: true, lineCount: 0, hasActiveLine: false, isLyricsLoading: false, lyricsLoadFailed: false })).toBe('noLyrics');
    });

    it('still returns null while loading when the song does have lines', () => {
        expect(resolveLyricEmptyState({ hasSong: true, lineCount: 10, hasActiveLine: false, isLyricsLoading: true })).toBeNull();
    });
});
