import type { LyricData, UnifiedSong } from '../../../types';
import { omni } from '../omni';
import { calculateMatchScoreDetails } from '../../../utils/lyrics/matchScore';
import { buildLyricSearchQuery } from '../../../utils/lyrics/searchQuery';
import { hasRenderableLyrics } from '../../../utils/lyrics/validity';
import type { AppleMusicEmbedTarget } from './appleMusicEmbed';

// src/services/onlineMusic/appleMusic/appleMusicLyrics.ts
// Lyrics for a pasted Apple Music link: the song is identified through the public
// metadata lookup, and the words come from the lyric provider the UI copy names
// (asked by title and artist below, then scored the way the automatic lyric match
// scores). Sound stays in Apple's own embed player; these lyrics are a separate
// panel driven by a local timer, because the cross-origin iframe never reports
// where the song is playing.

export interface AppleMusicTrackInfo {
    trackId: string;
    name: string;
    artist: string;
    albumName: string;
    coverUrl: string;
    durationMs: number;
}

export type AppleMusicLyricsResolution =
    | { status: 'ready'; track: AppleMusicTrackInfo; matchedSongName: string; matchedArtistName: string; lyrics: LyricData }
    | { status: 'no-info' }
    | { status: 'no-lyrics'; track: AppleMusicTrackInfo };

// Same floor as the automatic lyric match: a candidate only counts when its score
// reaches it (autoMatchBestLyric.ts keeps the same number), unless its title and
// its artist both match — that names the song even when the album part scores 0.
const MIN_MATCH_SCORE = 75;

// The search asks for a few answers so the best-scoring one wins, not just the first.
const SEARCH_LIMIT = 5;

// A line only counts as timed when it starts after the beginning or actually spans
// time; a lyric file with every line at 0:00 has no clock to follow.
const hasLyricTiming = (lyrics: LyricData): boolean =>
    lyrics.lines.some(line => line.startTime > 0 || line.endTime > line.startTime);

/**
 * The song a pasted link points at, read from the public metadata lookup. An album
 * link only names a song when it picks one track (?i=); a bare album link has no
 * single song, so it reads as no song at all. A lookup that fails or answers
 * nothing is the same outcome, not an error the panel has to explain.
 */
export const resolveAppleMusicTrack = async (target: AppleMusicEmbedTarget): Promise<AppleMusicTrackInfo | null> => {
    const songId = target.trackId ?? (target.kind === 'song' ? target.id : undefined);
    if (!songId) return null;
    let detail: UnifiedSong | null;
    try {
        detail = await omni.getSongDetail('itunes', songId);
    } catch {
        return null;
    }
    if (!detail || !detail.name) return null;
    return {
        trackId: songId,
        name: detail.name,
        artist: detail.artists.map(artist => artist.name).join(', '),
        albumName: detail.album.name,
        coverUrl: detail.album.coverUrl ?? '',
        durationMs: detail.durationMs,
    };
};

/**
 * The lyric provider's best answer for a track, by the same reliability rule as
 * the automatic match (title matched, and artist or album matched, score at the
 * floor) — except that a title and an artist that both match name the song even
 * when the album part scores 0, because some album names carry no matchable text
 * at all. A miss, a failed request, an unrenderable file, or a file with no
 * timing all read as no lyrics: never another song's words standing in for this one.
 */
export const findAppleMusicLyrics = async (track: AppleMusicTrackInfo): Promise<{ song: UnifiedSong; lyrics: LyricData } | null> => {
    const query = buildLyricSearchQuery(track.name, track.artist, track.albumName);
    let page;
    try {
        page = await omni.searchProviderSongs('netease', query, { limit: SEARCH_LIMIT, offset: 0 });
    } catch {
        return null;
    }
    const wanted = {
        title: track.name,
        artist: track.artist,
        durationMs: track.durationMs,
        album: track.albumName || undefined,
    };
    const scored = page.items
        .map(song => ({ song, details: calculateMatchScoreDetails(wanted, song) }))
        .sort((a, b) => b.details.score - a.details.score);
    const best = scored.find(item =>
        item.details.titleMatched && (item.details.artistMatched || item.details.albumMatched === true));
    // A title and an artist that both match name the song, even when the album
    // name carries no matchable text: Ed Sheeran's '÷ (Divide)' normalises to
    // nothing, so its album part scores 0 and the total stops at 70. The album
    // part is corroboration, not the identity; the 75 floor still guards every
    // match where the title or the artist does not agree. The bypass also skips
    // the duration multiplier, so it still refuses a candidate whose duration
    // clearly disagrees — a live, remix, or extended version of the same song
    // would carry the wrong timeline. An unknown duration (null) does not block.
    if (!best || (best.details.score < MIN_MATCH_SCORE && !(best.details.titleMatched && best.details.artistMatched && best.details.durationMatched !== false))) return null;
    let result;
    try {
        result = await omni.getLyrics(best.song);
    } catch {
        return null;
    }
    const lyrics = result.lyrics;
    if (!hasRenderableLyrics(lyrics) || !hasLyricTiming(lyrics)) return null;
    return { song: best.song, lyrics };
};

/** A pasted link, resolved all the way to timestamped words, or the reason it stops. */
export const resolveAppleMusicLyrics = async (target: AppleMusicEmbedTarget): Promise<AppleMusicLyricsResolution> => {
    const track = await resolveAppleMusicTrack(target);
    if (!track) return { status: 'no-info' };
    const match = await findAppleMusicLyrics(track);
    if (!match) return { status: 'no-lyrics', track };
    return {
        status: 'ready',
        track,
        matchedSongName: match.song.name,
        matchedArtistName: match.song.artists.map(artist => artist.name).join(', '),
        lyrics: match.lyrics,
    };
};
