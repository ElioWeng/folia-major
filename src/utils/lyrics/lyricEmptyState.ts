// src/utils/lyrics/lyricEmptyState.ts
// What the lyric area shows when no line is active: nothing during an interlude gap (the
// song has lines, just none right now), a waiting blank with no song, and an explicit
// "no lyrics" message when a song is on screen but has none.
//
// "Has none" means the load for this song has ended and came back empty. While it is still
// running, or it failed and so landed null, the area stays blank as before: a fetch in
// flight or a failed one is not "this song has no lyrics".

export type LyricEmptyState = 'waiting' | 'noLyrics';

export const resolveLyricEmptyState = ({
    hasSong,
    lineCount,
    hasActiveLine,
    isLyricsLoading = false,
    lyricsLoadFailed = false,
}: {
    /** A song is on screen (its title is known). */
    hasSong: boolean;
    /** How many lyric lines the song has; 0 means none loaded. */
    lineCount: number;
    /** Whether a line is active right now. */
    hasActiveLine: boolean;
    /** Whether the lyrics for this song are still being fetched. */
    isLyricsLoading?: boolean;
    /** Whether the lyric fetch for this song failed and so landed null. */
    lyricsLoadFailed?: boolean;
}): LyricEmptyState | null => {
    if (hasActiveLine || lineCount > 0) {
        return null;
    }

    // Loading or failed: the empty result is not settled, so say nothing instead of
    // reporting "no lyrics" for a song whose lyrics may still arrive, or never did.
    if (isLyricsLoading || lyricsLoadFailed) {
        return 'waiting';
    }

    return hasSong ? 'noLyrics' : 'waiting';
};
