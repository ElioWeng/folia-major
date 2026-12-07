import { SongResult } from '../../types';
import { normalizeLyricMatchDurationMs } from './duration';
import { createProviderSongMetadata } from '../songMetadata';

import * as wanakana from 'wanakana';
import * as OpenCC from 'opencc-js';

// src/utils/lyrics/matchScore.ts

const t2sConverter = OpenCC.Converter({ from: 't', to: 'cn' });

const SCORE_WEIGHTS = {
    title: 45,
    artist: 25,
    album: 30
} as const;
const AUTO_MATCH_COMPONENT_MISS_SCORE_CAP = 74;

export type MatchScoreDetails = {
    score: number;
    titleScore: number;
    artistScore: number;
    albumScore: number;
    durationScore: number;
    durationMultiplier: number;
    titleSimilarity: number;
    artistSimilarity: number;
    albumSimilarity: number | null;
    titleMatched: boolean;
    artistMatched: boolean;
    albumMatched: boolean | null;
    durationMatched: boolean | null;
};

/**
 * Removes punctuation and symbols while preserving letters across languages.
 */
export function normalizeLyricMatchText(value: string): string {
    const romajiValue = wanakana.toRomaji(value);
    const simpValue = t2sConverter(romajiValue);

    return simpValue
        .toLowerCase()
        .replace(/[\p{P}\p{S}]/gu, '')
        .replace(/\s+/g, ' ')
        .trim();
}

// A version marker names the kind of version a title is (a DJ cut, a remix, a live take):
// the word itself, lowercased, so "DJ版" and "DJ高燃版" are both the "dj" kind while the
// bare original has no kind at all. A DJ/remix/version track must never be served the
// original's lyrics, so the auto-match uses this to tell a version from its original.
const VERSION_MARKER_PATTERN = /(instrumental|inst|off\s*vocal|karaoke|remix|mix|dj|version|ver\.?|cover|live|edit|arrange|伴奏|电音|カラオケ|インスト|リミックス|remaster|remastered)/iu;

export function getVersionKind(title: string): string | null {
    const match = VERSION_MARKER_PATTERN.exec(title);
    return match ? match[0].toLowerCase().replace(/\.$/, '') : null;
}

// Aliases that name the same kind of version under different words: "Ver. 2" is
// the same version as "Version 2", "Inst" the same cut as "Instrumental".
const VERSION_KIND_ALIASES: Record<string, string> = {
    ver: 'version',
    inst: 'instrumental',
    remastered: 'remaster',
};

/**
 * Every version kind a title names, not just the first: a title can carry more
 * than one marker ("Live (DJ Mix)" is a live DJ cut, not just "live"), and a word
 * in the song's own name ("Cover Me", "Live") can mask the marker that matters.
 * A version comparison that reads only the first marker lets an original stand
 * in for a DJ cut of the same name. Sorted, so two titles compare by set.
 */
export function getVersionKinds(title: string): string[] {
    const pattern = new RegExp(VERSION_MARKER_PATTERN.source, 'giu');
    const kinds = new Set<string>();
    for (const match of title.matchAll(pattern)) {
        const kind = match[0].toLowerCase().replace(/\.$/, '').replace(/\s+/g, ' ');
        kinds.add(VERSION_KIND_ALIASES[kind] ?? kind);
    }
    return [...kinds].sort();
}

export function isVersionTrackTitle(title: string): boolean {
    return getVersionKind(title) !== null;
}

// A structural version re-times and re-structures the song (a DJ cut, a remix, an
// electronic rework): its speed differs from the original's, so the original's lyrics
// are wrong for it by tens of seconds. A live take or a cover keeps the song's words
// and roughly its timing, so those are not structural versions here.
const STRUCTURAL_VERSION_KINDS = new Set(['dj', 'remix', 'mix', '电音', 'リミックス']);

export function isStructuralVersionTitle(title: string): boolean {
    const kind = getVersionKind(title);
    return kind !== null && STRUCTURAL_VERSION_KINDS.has(kind);
}

// A parenthetical or bracketed note names where the recording is from, not the song itself
// ("(Official Video)", "[Official Audio]"): it is stripped, unless it carries a version
// marker (a DJ cut, a remix), which is part of the song and stays.
export function stripTitleNonVersionNotes(value: string): string {
    return value.replace(/[([（【]([^)\]）】]+)[)\]）】]/gu, (match, content: string) => {
        return VERSION_MARKER_PATTERN.test(content) ? match : '';
    });
}

// A video note in parentheses or brackets ("(Official Video)", "[Official Audio]",
// "（官方视频）") names the video, not the song: only that note is stripped. Anything else
// in parentheses stays: a featured artist or a version marker is part of the song, and the
// search query keeps it.
const VIDEO_NOTE_PATTERN = /(official\s+(music\s+)?video|official\s+audio|official\s+lyric(s)?\s+video|lyric(s)?\s+video|official\s+mv|\bmv\b|官方视频|官方mv)/iu;

export function stripTitleVideoNotes(value: string): string {
    return value.replace(/[([（【]([^)\]）】]+)[)\]）】]/gu, (match, content: string) => {
        return VIDEO_NOTE_PATTERN.test(content) ? '' : match;
    });
}

function normalizeTitleForMatch(value: string): string {
    return normalizeLyricMatchText(
        stripTitleNonVersionNotes(
            stripTitleTrailingDashNote(value)
                .replace(/[([（【]\s*(feat|featuring|ft)\.?\s+[^)\]）】]+[)\]）】]/giu, '')
                .replace(/\b(feat|featuring|ft)\.?\s+.+$/iu, '')
        )
    );
}

// A trailing " - <note>" after a dash names where the song is from, not the song itself
// (a film theme, a series credit): "半句再見 - From "At Café 6" / Main Theme Song" is the
// song 半句再見. A video note ("Official Video", "Official Audio") is the same kind of note:
// a video title's trailing " - Official Video" is not part of the song. A version marker after
// the dash (Live, DJ, remix...) is part of the song and stays, as a parenthetical version
// marker stays above. Only a note-like suffix is stripped, so "Artist - Title" keeps its title
// and a part number keeps its identity.
const DASH_NOTE_WORDS = ['from', 'theme', '主题曲', '插曲', '片头曲', '片尾曲', 'ost', '原声', '电影', '电视剧',
    'official video', 'official music video', 'music video', 'official audio', 'lyric video', 'lyrics video',
    'official lyric video', 'mv', 'official mv', '官方视频', '官方mv'];

// A note word only counts as a word of its own: 'ost' inside 'Ghost', 'Lost', 'Almost'
// or 'Cost' is part of the song's title, not a note. CJK note words (主题曲, 原声 …)
// have no word boundaries, so they still match as substrings.
const matchesDashNoteWord = (lowerNote: string, word: string): boolean => (
    /^[a-z]+$/u.test(word)
        ? new RegExp(`\\b${word}\\b`, 'u').test(lowerNote)
        : lowerNote.includes(word)
);

export function stripTitleTrailingDashNote(value: string): string {
    let stripped = value;
    let dashIndex = stripped.lastIndexOf(' - ');
    while (dashIndex >= 0) {
        const note = stripped.slice(dashIndex + 3);
        if (!note.trim() || VERSION_MARKER_PATTERN.test(note)) break;
        const lowerNote = note.toLowerCase();
        if (!DASH_NOTE_WORDS.some(word => matchesDashNoteWord(lowerNote, word))) break;
        stripped = stripped.slice(0, dashIndex).trimEnd();
        dashIndex = stripped.lastIndexOf(' - ');
    }
    return stripped;
}

/**
 * Calculates Jaccard character similarity between two normalized strings.
 */
function stringSimilarity(s1: string, s2: string, normalizer: (value: string) => string = normalizeLyricMatchText): number {
    const n1 = normalizer(s1);
    const n2 = normalizer(s2);
    if (!n1 || !n2) return 0;
    if (n1 === n2) return 1.0;
    if (n1.includes(n2) || n2.includes(n1)) return Math.min(n1.length, n2.length) / Math.max(n1.length, n2.length);
    
    const set1 = new Set(n1);
    const set2 = new Set(n2);
    let intersection = 0;
    for (const char of set1) {
        if (set2.has(char)) {
            intersection++;
        }
    }
    const union = new Set([...set1, ...set2]).size;
    return union > 0 ? intersection / union : 0;
}

function getArtistText(result: SongResult): string {
    return createProviderSongMetadata(result).artists.map(a => a.name).join(', ');
}

function getAlbumText(result: SongResult): string {
    const album = createProviderSongMetadata(result).album?.name || '';
    return /^unknown album$/i.test(album.trim()) ? '' : album;
}

function calculateDurationScore(targetDurationMs: number, searchDurationMs: number): {
    multiplier: number;
    matched: boolean | null;
} {
    if (targetDurationMs <= 0 || searchDurationMs <= 0) {
        return { multiplier: 0.9, matched: null };
    }

    const diff = Math.abs(targetDurationMs - searchDurationMs);
    if (diff <= 1000) {
        return { multiplier: 1, matched: true };
    }
    if (diff <= 3000) {
        return { multiplier: 0.95, matched: true };
    }
    if (diff <= 5000) {
        return { multiplier: 0.75, matched: false };
    }
    if (diff <= 10000) {
        return { multiplier: 0.35, matched: false };
    }
    return { multiplier: 0.1, matched: false };
}

/**
 * Calculates component scores so automatic matching can distinguish title, artist, album, and duration misses.
 */
function splitArtistsForMatch(artistText: string): string[] {
    return artistText
        .split(/[,&、/]|feat\.?|ft\.?|featuring|与/i)
        .map(a => normalizeLyricMatchText(a))
        .filter(a => a.length > 0);
}

function calculateArtistSimilarity(target: string, search: string): number {
    const tArtists = splitArtistsForMatch(target);
    const sArtists = splitArtistsForMatch(search);
    
    if (tArtists.length === 0 || sArtists.length === 0) {
        return stringSimilarity(target, search);
    }
    
    let matchCount = 0;
    for (const a1 of tArtists) {
        for (const a2 of sArtists) {
            if (a1 === a2 || (a1.length >= 3 && a2.includes(a1)) || (a2.length >= 3 && a1.includes(a2))) {
                matchCount++;
                break;
            }
        }
    }
    
    const tokenSim = matchCount / Math.max(tArtists.length, sArtists.length);
    const isMainArtistMatched = tArtists[0] && sArtists[0] && 
        (tArtists[0] === sArtists[0] || 
        (tArtists[0].length >= 3 && sArtists[0].includes(tArtists[0])) || 
        (sArtists[0].length >= 3 && tArtists[0].includes(sArtists[0])));
        
    const mainBonus = isMainArtistMatched ? Math.max(tokenSim, 0.7) : tokenSim;
    
    return Math.max(mainBonus, stringSimilarity(target, search));
}

export function calculateMatchScoreDetails(
    song: { title: string; artist: string; durationMs: number; album?: string },
    result: SongResult
): MatchScoreDetails {
    const searchTitle = result.name || '';
    const searchArtist = getArtistText(result);
    const searchAlbum = getAlbumText(result);
    const targetDurationMs = normalizeLyricMatchDurationMs(song.durationMs);
    const searchDurationMs = normalizeLyricMatchDurationMs(createProviderSongMetadata(result).durationMs);

    const titleSimilarity = stringSimilarity(song.title, searchTitle, normalizeTitleForMatch);
    const titleScore = titleSimilarity * SCORE_WEIGHTS.title;

    const artistSimilarity = song.artist.trim()
        ? calculateArtistSimilarity(song.artist, searchArtist)
        : 1;
    const artistScore = artistSimilarity * SCORE_WEIGHTS.artist;

    const hasTargetAlbum = Boolean(song.album?.trim());
    const hasSearchAlbum = Boolean(searchAlbum.trim());
    const albumSimilarity = hasTargetAlbum && hasSearchAlbum
        ? stringSimilarity(song.album || '', searchAlbum, normalizeTitleForMatch)
        : null;
    const albumScore = albumSimilarity === null
        ? (hasTargetAlbum ? 0 : SCORE_WEIGHTS.album)
        : albumSimilarity * SCORE_WEIGHTS.album;

    const duration = calculateDurationScore(targetDurationMs, searchDurationMs);
    const identityScore = titleScore + artistScore + albumScore;
    const titleMatched = titleSimilarity >= 0.65;
    const artistMatched = !song.artist.trim() || artistSimilarity >= 0.5;
    const albumMatched = !hasTargetAlbum ? null : (hasSearchAlbum ? (albumSimilarity ?? 0) >= 0.65 : null);
    const hasReliableIdentityMatch = artistMatched || albumMatched === true;
    const cappedIdentityScore = (!titleMatched || !hasReliableIdentityMatch)
        ? Math.min(identityScore, AUTO_MATCH_COMPONENT_MISS_SCORE_CAP)
        : identityScore;
    const finalScore = cappedIdentityScore * duration.multiplier;

    return {
        score: Math.min(100, Math.max(0, Math.round(finalScore))),
        titleScore,
        artistScore,
        albumScore,
        durationScore: duration.multiplier * 100,
        durationMultiplier: duration.multiplier,
        titleSimilarity,
        artistSimilarity,
        albumSimilarity,
        titleMatched,
        artistMatched,
        albumMatched,
        durationMatched: duration.matched
    };
}

/**
 * Calculates a match score between 0% and 100% for a search result compared to the target song.
 */
export function calculateMatchScore(
    song: { title: string; artist: string; durationMs: number; album?: string },
    result: SongResult
): number {
    return calculateMatchScoreDetails(song, result).score;
}
