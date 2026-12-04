import type { LyricData, UnifiedSong } from '../../../types';
import { omni } from '../omni';
import { calculateMatchScoreDetails, normalizeLyricMatchText } from '../../../utils/lyrics/matchScore';
import { buildLyricSearchQuery } from '../../../utils/lyrics/searchQuery';
import { hasRenderableLyrics } from '../../../utils/lyrics/validity';
import type { AppleMusicEmbedTarget } from './appleMusicEmbed';
import { pickLyricCandidate } from './lyricsJudge';

// src/services/onlineMusic/appleMusic/appleMusicLyrics.ts
// Lyrics for a pasted Apple Music link: the song is identified through the public
// metadata lookup, and the words come from the lyric provider the UI copy names
// (asked by title and artist below, then scored the way the automatic lyric match
// scores). Sound stays in Apple's own embed player; these lyrics are a separate
// panel driven by a local timer, because the cross-origin iframe never reports
// where the song is playing.
//
// The ?i= value is normally the store track id, but a pasted share link can carry
// a stale id that Lookup cannot resolve (Shape of You's share link carries
// ?i=1193701080, but the store track id is 1193701392 and the Lookup for
// 1193701080 answers resultCount 0). When the direct lookup comes back empty,
// the album's track list is read instead and the link's title slug is matched
// against the track names — the slug is the track's own slug on a ?i= link, so
// the match names the song without guessing.
//
// The words are asked from the first provider; only when it has no usable timed
// words is the fallback provider asked, and the panel names whichever one
// answered — the words are never relabelled as coming from the other one.

export interface AppleMusicTrackInfo {
    trackId: string;
    name: string;
    artist: string;
    albumName: string;
    coverUrl: string;
    durationMs: number;
}

// The two lyric providers the panel can name: the first is asked first, and the
// fallback is only asked when the first has no usable timed words.
export type AppleMusicLyricsProvider = 'netease' | 'qq';

export type AppleMusicLyricsResolution =
    | { status: 'ready'; track: AppleMusicTrackInfo; matchedSongName: string; matchedArtistName: string; matchedSong: UnifiedSong; lyrics: LyricData; lyricsProvider: AppleMusicLyricsProvider }
    | { status: 'no-info' }
    | { status: 'no-lyrics'; track: AppleMusicTrackInfo };

// Same floor as the automatic lyric match: a candidate only counts when its score
// reaches it (autoMatchBestLyric.ts keeps the same number), unless its title and
// its artist both match — that names the song even when the album part scores 0.
const MIN_MATCH_SCORE = 75;

// The search asks for a few answers so the best-scoring one wins, not just the first.
const SEARCH_LIMIT = 5;

// Two reliable answers within this many points are a close call: only then is
// the judge asked, so a clear winner never costs a request.
const LYRICS_JUDGE_SCORE_GAP = 10;

// The judge only ever sees the top few reliable answers: the choice is among
// the real contenders, and the question stays short.
const LYRICS_JUDGE_MAX_CANDIDATES = 3;

// A line only counts as timed when it starts after the beginning or actually spans
// time; a lyric file with every line at 0:00 has no clock to follow.
export const hasLyricTiming = (lyrics: LyricData): boolean =>
    lyrics.lines.some(line => line.startTime > 0 || line.endTime > line.startTime);

// An album's track list, read whole: albums rarely pass two hundred tracks, and
// the slug match below needs the full list, not a first page.
const ALBUM_TRACKS_LIMIT = 200;

const toTrackInfo = (detail: UnifiedSong | null, trackId: string): AppleMusicTrackInfo | null => {
    if (!detail || !detail.name) return null;
    return {
        trackId,
        name: detail.name,
        artist: detail.artists.map(artist => artist.name).join(', '),
        albumName: detail.album.name,
        coverUrl: detail.album.coverUrl ?? '',
        durationMs: detail.durationMs,
    };
};

/**
 * A direct lookup by one id, read from the store the link itself names: a track
 * only exists in its own store, so a Taiwan link looked up in the US store
 * answers nothing (Jay Chou's 稻香 is not in the US store at all). No storefront
 * reads as the US store, which is what every lookup has used so far. A miss or
 * a failure reads as no song, never an error.
 */
const lookupTrack = async (songId: string, storefront?: string): Promise<AppleMusicTrackInfo | null> => {
    let detail: UnifiedSong | null;
    try {
        detail = await omni.getSongDetail('itunes', songId, { country: storefront });
    } catch {
        return null;
    }
    return toTrackInfo(detail, songId);
};

/**
 * A link slug names a track when it normalises to the track's title: hyphens are
 * word separators on both sides, punctuation and case do not matter, and a version
 * tag stays part of the name — "shape-of-you" matches "Shape of You" but not
 * "Shape of You (Live)", so a live cut is never taken for the studio track.
 */
const slugMatchesTitle = (slug: string, title: string): boolean => {
    const wanted = normalizeLyricMatchText(slug.replace(/-/g, ' '));
    if (!wanted) return false;
    return normalizeLyricMatchText(title.replace(/-/g, ' ')) === wanted;
};

/**
 * The song a pasted link points at, read from the public metadata lookup. An album
 * link only names a song when it picks one track (?i=); a bare album link has no
 * single song, so it reads as no song at all. A lookup that fails or answers
 * nothing is the same outcome, not an error the panel has to explain.
 */
export const resolveAppleMusicTrack = async (target: AppleMusicEmbedTarget): Promise<AppleMusicTrackInfo | null> => {
    const songId = target.trackId ?? (target.kind === 'song' ? target.id : undefined);
    if (songId) {
        const direct = await lookupTrack(songId, target.storefront);
        if (direct) return direct;
    }
    // The ?i= value is not always a store track id, so the direct lookup above can
    // come back empty for a real song. An album link still names its album and
    // carries the track's slug: read the album's track list and take the one whose
    // title the slug names. A /song/ link carries no album id, so there is nothing
    // to fall back to there — its id is the track id by Apple's own URL form.
    // The track list is read from the link's own store, for the same reason as
    // the direct lookup above: an album that is not in the US store has no
    // track list there either.
    if (target.kind !== 'album' || !target.trackId || !target.slug) return null;
    const slug = target.slug;
    let page;
    try {
        page = await omni.getCollectionTracks(
            { providerId: 'itunes', id: target.id, name: slug, type: 'album', storefront: target.storefront },
            { limit: ALBUM_TRACKS_LIMIT, offset: 0 },
        );
    } catch {
        return null;
    }
    const match = page.items.find(song => slugMatchesTitle(slug, song.name));
    if (!match) return null;
    return toTrackInfo(match, String(match.id));
};

/**
 * One provider's best answer for a track, by the same reliability rule as
 * the automatic match (title matched, and artist or album matched, score at the
 * floor) — except that a title and an artist that both match name the song even
 * when the album part scores 0, because some album names carry no matchable text
 * at all. A miss, a failed request, an unrenderable file, or a file with no
 * timing all read as no lyrics: never another song's words standing in for this one.
 */
const findLyricsOnProvider = async (track: AppleMusicTrackInfo, providerId: AppleMusicLyricsProvider): Promise<{ song: UnifiedSong; lyrics: LyricData; provider: AppleMusicLyricsProvider } | null> => {
    const query = buildLyricSearchQuery(track.name, track.artist, track.albumName);
    let page;
    try {
        page = await omni.searchProviderSongs(providerId, query, { limit: SEARCH_LIMIT, offset: 0 });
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
    // A close call goes to the judge: the reliable answers that also clear the
    // floor (or the title-and-artist bypass above) are the contenders, and only
    // when the top two sit within the gap is the model asked to pick one. Any
    // failure there falls back to the same top answer below, so the words never
    // depend on the judge being up.
    let chosen = best;
    const contenders = scored.filter(item =>
        item.details.titleMatched && (item.details.artistMatched || item.details.albumMatched === true)
        && (item.details.score >= MIN_MATCH_SCORE || (item.details.artistMatched && item.details.durationMatched !== false)));
    if (contenders.length > 1 && contenders[0].details.score - contenders[1].details.score <= LYRICS_JUDGE_SCORE_GAP) {
        const picked = await pickLyricCandidate(
            providerId,
            { title: track.name, artist: track.artist, album: track.albumName, durationMs: track.durationMs },
            contenders.slice(0, LYRICS_JUDGE_MAX_CANDIDATES),
        );
        if (picked !== null) chosen = contenders[picked];
    }
    let result;
    try {
        result = await omni.getLyrics(chosen.song);
    } catch {
        return null;
    }
    const lyrics = result.lyrics;
    if (!hasRenderableLyrics(lyrics) || !hasLyricTiming(lyrics)) return null;
    return { song: chosen.song, lyrics, provider: providerId };
};

/**
 * Timestamped words for a track: the first provider is asked first, and the
 * fallback is only asked when the first has no usable words — no search, no
 * match, no lyrics, or words with no timing. A miss on both reads as no
 * lyrics, never another song's words standing in for this one.
 */
export const findAppleMusicLyrics = async (track: AppleMusicTrackInfo): Promise<{ song: UnifiedSong; lyrics: LyricData; provider: AppleMusicLyricsProvider } | null> => {
    const first = await findLyricsOnProvider(track, 'netease');
    if (first) return first;
    return findLyricsOnProvider(track, 'qq');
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
        // The song itself, so the panel can hand it to the player's own play path:
        // the words came from this provider's copy, and that copy is the one to play.
        matchedSong: match.song,
        lyrics: match.lyrics,
        lyricsProvider: match.provider,
    };
};
