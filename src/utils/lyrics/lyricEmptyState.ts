// src/utils/lyrics/lyricEmptyState.ts
// What the lyric area shows when no line is active: nothing during an interlude gap (the
// song has lines, just none right now), a waiting blank with no song, and an explicit
// "no lyrics" message when a song is on screen but has none.

export type LyricEmptyState = 'waiting' | 'noLyrics';

export const resolveLyricEmptyState = ({
    hasSong,
    lineCount,
    hasActiveLine,
}: {
    /** A song is on screen (its title is known). */
    hasSong: boolean;
    /** How many lyric lines the song has; 0 means none loaded. */
    lineCount: number;
    /** Whether a line is active right now. */
    hasActiveLine: boolean;
}): LyricEmptyState | null => {
    if (hasActiveLine || lineCount > 0) {
        return null;
    }

    return hasSong ? 'noLyrics' : 'waiting';
};
