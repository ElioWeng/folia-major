import type { LyricData, SongResult } from '../../../types';
import { buildTimedWords } from '../estimatedLineTiming';
import { parseLrc } from '../trackLyricParser';
import { hasRenderableLyrics } from '../validity';
import { calculateMatchScoreDetails } from '../matchScore';

// src/utils/lyrics/providers/lrclibProvider.ts
// LRCLIB lyric database, asked straight from the browser (its CORS headers allow it, so no
// server route is needed): an exact lookup by title, artist, album and duration, with one
// fuzzy search as the fallback. Synced lines win; plain text is spread over the song as the
// line-level fallback. Failures stay silent (null) so a miss never breaks the lyric chain.

const LRCLIB_API_BASE_URL = 'https://lrclib.net';
const LRCLIB_TIMEOUT_MS = 5000;
const LRCLIB_CACHE_LIMIT = 200;

export interface LrclibLyricTarget {
    title: string;
    artist: string;
    durationMs: number;
    album?: string;
}

export interface LrclibLyrics {
    /** The lyric entry's id on the service, for fetching it again by id. */
    id: number;
    lyrics: LyricData;
}

interface LrclibEntry {
    id: number;
    trackName: string;
    artistName: string;
    albumName: string;
    /** Seconds, as the service reports it. */
    duration: number;
    plainLyrics: string | null;
    syncedLyrics: string | null;
}

// Follows the existing build-constant pattern: the built app identifies itself with its
// version, commit and repository, and a build without those constants falls back to `dev`.
const getLrclibClientId = (): string => {
    if (typeof __APP_VERSION__ === 'undefined') {
        return 'Folia/dev';
    }
    const commit = typeof __BUILD_COMMIT__ === 'undefined' ? 'dev' : __BUILD_COMMIT__;
    const repo = typeof __BUILD_REPO__ === 'undefined' ? 'unknown' : __BUILD_REPO__;
    return `Folia/${__APP_VERSION__}-${commit} (${repo})`;
};

export const buildLrclibGetUrl = (target: LrclibLyricTarget): string => {
    const params = new URLSearchParams();
    params.set('track_name', target.title);
    params.set('artist_name', target.artist);
    if (target.album?.trim()) {
        params.set('album_name', target.album.trim());
    }
    const durationSec = Math.round(target.durationMs / 1000);
    if (durationSec > 0) {
        params.set('duration', String(durationSec));
    }
    return `${LRCLIB_API_BASE_URL}/api/get?${params}`;
};

export const buildLrclibGetByIdUrl = (id: number): string => (
    `${LRCLIB_API_BASE_URL}/api/get?${new URLSearchParams({ id: String(id) })}`
);

export const buildLrclibSearchUrl = (target: LrclibLyricTarget): string => {
    const params = new URLSearchParams();
    params.set('track_name', target.title);
    params.set('artist_name', target.artist);
    if (target.album?.trim()) {
        params.set('album_name', target.album.trim());
    }
    return `${LRCLIB_API_BASE_URL}/api/search?${params}`;
};

// A miss (404), a limit (429) and any other non-200 are all null, not retries: the caller
// decides whether to try the next source. Network errors, timeouts and unparsable bodies
// are null too, never thrown.
const requestLrclib = async (url: string, signal: AbortSignal): Promise<unknown> => {
    try {
        const response = await fetch(url, {
            credentials: 'omit',
            signal,
            headers: { 'X-User-Agent': getLrclibClientId() },
        });
        if (response.status === 429) {
            console.warn('[LRCLIB] Rate limited by lrclib.net');
        }
        if (response.status !== 200) {
            return null;
        }
        return await response.json() as unknown;
    } catch (error) {
        console.warn('[LRCLIB] Request failed:', error);
        return null;
    }
};

const asLrclibEntry = (value: unknown): LrclibEntry | null => {
    if (!value || typeof value !== 'object') {
        return null;
    }
    const entry = value as Record<string, unknown>;
    if (typeof entry.id !== 'number' || !Number.isSafeInteger(entry.id)) {
        return null;
    }
    if (typeof entry.trackName !== 'string' || typeof entry.artistName !== 'string') {
        return null;
    }
    return {
        id: entry.id,
        trackName: entry.trackName,
        artistName: entry.artistName,
        albumName: typeof entry.albumName === 'string' ? entry.albumName : '',
        duration: typeof entry.duration === 'number' && Number.isFinite(entry.duration) ? entry.duration : 0,
        plainLyrics: typeof entry.plainLyrics === 'string' ? entry.plainLyrics : null,
        syncedLyrics: typeof entry.syncedLyrics === 'string' ? entry.syncedLyrics : null,
    };
};

// Plain text has no timing: spread its lines evenly over the song, so the lines still show
// in order. An unknown duration falls back to four seconds a line.
const plainLrclibLyrics = (plainLyrics: string, durationMs: number): LyricData | null => {
    const texts = plainLyrics.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (texts.length === 0) {
        return null;
    }
    const totalSeconds = durationMs > 0 ? durationMs / 1000 : texts.length * 4;
    const step = totalSeconds / texts.length;
    const lines = texts.map((text, index) => {
        const startTime = index * step;
        const endTime = (index + 1) * step;
        return {
            words: buildTimedWords(text, startTime, endTime),
            startTime,
            endTime,
            fullText: text,
        };
    });
    return { lines, isWordByWord: false };
};

const lyricsFromEntry = (entry: LrclibEntry, durationMs: number): LyricData | null => {
    const synced = entry.syncedLyrics?.trim();
    if (synced) {
        const parsed = parseLrc({ lrc: synced });
        if (hasRenderableLyrics(parsed)) {
            return parsed;
        }
    }
    const plain = entry.plainLyrics?.trim();
    if (plain) {
        return plainLrclibLyrics(plain, durationMs);
    }
    return null;
};

// The fuzzy search's lyric-bearing entries, nearest in duration first.
const searchLrclibEntries = async (
    target: LrclibLyricTarget,
    signal: AbortSignal,
): Promise<LrclibEntry[]> => {
    const body = await requestLrclib(buildLrclibSearchUrl(target), signal);
    if (!Array.isArray(body)) {
        return [];
    }
    const targetSec = target.durationMs / 1000;
    return body
        .map(asLrclibEntry)
        .filter((entry): entry is LrclibEntry => Boolean(
            entry && (entry.syncedLyrics?.trim() || entry.plainLyrics?.trim()),
        ))
        .sort((a, b) => Math.abs(a.duration - targetSec) - Math.abs(b.duration - targetSec));
};

const toLrclibSongResult = (entry: LrclibEntry, fallbackDurationMs: number): SongResult => ({
    id: `lrclib:${entry.id}`,
    name: entry.trackName,
    artists: [{ id: 0, name: entry.artistName }],
    album: { id: 0, name: entry.albumName },
    durationMs: entry.duration > 0 ? Math.round(entry.duration * 1000) : fallbackDurationMs,
    sourceRef: { kind: 'online', providerId: 'lrclib', mediaId: `lrclib:${entry.id}` },
});

const fetchLrclibLyricsUncached = async (target: LrclibLyricTarget): Promise<LrclibLyrics | null> => {
    const title = target.title.trim();
    const artist = target.artist.trim();
    if (!title || !artist) {
        return null;
    }
    // One budget for the whole lookup: the exact call and the fuzzy one share it, so a slow
    // service cannot hold the lyric chain past it.
    const signal = AbortSignal.timeout(LRCLIB_TIMEOUT_MS);
    const cleanTarget: LrclibLyricTarget = { ...target, title, artist };
    const entry = asLrclibEntry(await requestLrclib(buildLrclibGetUrl(cleanTarget), signal));
    if (entry) {
        const lyrics = lyricsFromEntry(entry, target.durationMs);
        if (lyrics) {
            return { id: entry.id, lyrics };
        }
    }
    // The fuzzy search answers by relevance, not by identity: the nearest in duration may
    // be another song by the same artist. Take the nearest entry that still names this
    // song — title and artist by the same thresholds the lyric match scores with — and
    // no entry at all where none does, so the next lyric source gets its turn instead of
    // this song wearing another song's words.
    const nearest = (await searchLrclibEntries(cleanTarget, signal)).find(candidate => {
        const details = calculateMatchScoreDetails(cleanTarget, toLrclibSongResult(candidate, target.durationMs));
        // A title-and-artist match alone cannot tell a version from the original, and a
        // zero-duration entry inherits the target's duration from toLrclibSongResult, which
        // would make durationMatched true for free — so require a real, matching duration.
        return details.titleMatched && details.artistMatched && details.durationMatched === true && candidate.duration > 0;
    });
    if (!nearest) {
        return null;
    }
    const lyrics = lyricsFromEntry(nearest, target.durationMs);
    return lyrics ? { id: nearest.id, lyrics } : null;
};

const fetchLrclibLyricsByIdUncached = async (id: number): Promise<LrclibLyrics | null> => {
    const entry = asLrclibEntry(await requestLrclib(
        buildLrclibGetByIdUrl(id),
        AbortSignal.timeout(LRCLIB_TIMEOUT_MS),
    ));
    if (!entry) {
        return null;
    }
    // The entry carries its own duration; a stored match keeps the duration it was matched on.
    const lyrics = lyricsFromEntry(entry, entry.duration * 1000);
    return lyrics ? { id: entry.id, lyrics } : null;
};

// One in-flight or answered lookup per song a session, as the other lyric database does:
// the automatic pick may ask for the same song twice in one run (its own name, then an
// alias), and the service's limit is unmeasured. Persistent caching stays with the
// playback path's existing store, not here.
const lyricsCache = new Map<string, Promise<LrclibLyrics | null>>();

const cachedLyrics = (key: string, request: () => Promise<LrclibLyrics | null>): Promise<LrclibLyrics | null> => {
    const known = lyricsCache.get(key);
    if (known) {
        return known;
    }
    // A lookup never rejects: a failure to parse what came back is a miss, like a miss
    // from the service.
    const pending = request().catch(() => null);
    lyricsCache.set(key, pending);
    if (lyricsCache.size > LRCLIB_CACHE_LIMIT) {
        const oldestKey = lyricsCache.keys().next().value;
        if (oldestKey) {
            lyricsCache.delete(oldestKey);
        }
    }
    return pending;
};

export const clearLrclibLyricsCache = (): void => {
    lyricsCache.clear();
};

export const fetchLrclibLyrics = (target: LrclibLyricTarget): Promise<LrclibLyrics | null> => {
    const title = target.title.trim();
    const artist = target.artist.trim();
    if (!title || !artist) {
        return Promise.resolve(null);
    }
    const key = [
        'get',
        title.toLowerCase(),
        artist.toLowerCase(),
        (target.album ?? '').trim().toLowerCase(),
        String(Math.round(target.durationMs / 1000)),
    ].join('\n');
    return cachedLyrics(key, () => fetchLrclibLyricsUncached(target));
};

export const fetchLrclibLyricsById = (id: number): Promise<LrclibLyrics | null> => {
    if (!Number.isSafeInteger(id) || id <= 0) {
        return Promise.resolve(null);
    }
    return cachedLyrics(`id:${id}`, () => fetchLrclibLyricsByIdUncached(id));
};

/** The fuzzy search's candidates as songs, for the match windows. */
export const searchLrclibSongs = async (target: LrclibLyricTarget): Promise<SongResult[]> => {
    const title = target.title.trim();
    const artist = target.artist.trim();
    if (!title || !artist) {
        return [];
    }
    const entries = await searchLrclibEntries(
        { ...target, title, artist },
        AbortSignal.timeout(LRCLIB_TIMEOUT_MS),
    );
    return entries.map(entry => toLrclibSongResult(entry, target.durationMs));
};

/** The lyrics of a match-window candidate: by its entry id when it has one, else by title and artist. */
export const fetchLrclibLyricsForSong = (
    song: Pick<SongResult, 'id' | 'name' | 'artists' | 'album' | 'durationMs'>,
): Promise<LrclibLyrics | null> => {
    const byId = typeof song.id === 'string' ? /^lrclib:(\d+)$/.exec(song.id) : null;
    if (byId) {
        return fetchLrclibLyricsById(Number(byId[1]));
    }
    return fetchLrclibLyrics({
        title: song.name,
        artist: song.artists.map(artist => artist.name).filter(Boolean).join(', '),
        durationMs: song.durationMs,
        album: song.album.name,
    });
};
