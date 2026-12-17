import { LyricData, LyricProviderSource, SongResult } from '../../types';
import { getOnlineMusicProvider } from '../../services/onlineMusic/providerRegistry';
import type { OnlineProviderId, ProviderLyricSearchAlias, ProviderLyricsResult } from '../../types/onlineMusic';
import { fetchAmllDbLyrics, getAmllDbMusicIds } from './providers/amllDbProvider';
import { fetchLrclibLyrics } from './providers/lrclibProvider';
import { applyChorusRangesByTime } from './chorusEffects';
import type { ChorusRange } from './chorusEffects';
import { normalizeLyricMatchDurationMs } from './duration';
import { calculateMatchScoreDetails, getVersionKind, isStructuralVersionTitle } from './matchScore';
import { buildLyricSearchQuery, normalizeSongTitleForLyricSearch } from './searchQuery';
import { buildLyricSourceOrder } from './sourcePriority';
import { resolveProviderLyricsChorus } from './chorusResolver';
import { hasRenderableLyrics } from './validity';
import { getLyricSourceAccess, isLyricMatchSourceOffered } from './lyricMatchSources';
import { getLyricSource } from './lyricSources';
import type { PlatformLyricSource } from './lyricSources';
import type { LocalSongMetadataLyricCandidate } from './localSongMatchContext';
import { asksBeforeOwnWordTiming, keepsOwnWordTiming } from './ownWordTiming';

// src/utils/lyrics/autoMatchBestLyric.ts
// Utility module for preferring word-by-word lyrics while retaining a usable line-by-line fallback.

// The pick runs behind playback (the song's own lyrics are handed over first), so
// these caps only bound how long a better lyric can take to arrive, never the
// audio. They have to clear a slow phone network plus the web lyric proxy: the
// preferred word-by-word source's search alone measured 3.6 s through the
// Preview proxy on 2026-12-17, already past the old 3.5 s search cap, and its
// lyric endpoint is slower still - capped at 5 s the word-by-word lyric timed
// out and the pick fell back to the song's own line-by-line lyric, whose
// timestamps for that song sat ~0.65 s ahead of the vocal (measured against the
// aggregate full track and the word timing), which is the "lyrics run fast" the
// listener reported. 9 s stays under the web proxy function's ~10 s kill.
const PROVIDER_SEARCH_TIMEOUT_MS = 8000;
const PROVIDER_LYRIC_TIMEOUT_MS = 9000;
// The per-step caps above are not a bound on the pick: the sources are asked one
// after another, and a miss under the given name is asked again under an alias or
// another artist name, so a slow network could keep the pick running for minutes.
// That held up everything waiting on it - a version track's lyrics withheld until
// the pick gave up, a local song's online-first start, the prefetch of the next
// song. The whole pick, reruns included, gets one budget instead: each step keeps
// its own cap, clipped to what is left, and once the budget is spent no further
// source and no rerun is started. 20 s still clears the measured slow path (the
// 3.6 s search plus its lyric fetch) with room for a second source to answer.
const AUTO_MATCH_TOTAL_BUDGET_MS = 20000;
const AUTO_MATCH_SEARCH_LIMIT = 10;
const AUTO_MATCH_MIN_SCORE = 75;
const SHOULD_LOG_MATCH_DETAILS = import.meta.env.DEV;

const hasChorusMarkers = (lyrics: LyricData | null): boolean => (
    Boolean(lyrics?.lines.some(line => line.isChorus))
);

const getProviderChorusRanges = (providerId: OnlineProviderId, song: SongResult) => (
    getOnlineMusicProvider(providerId)?.lyrics?.getChorusRanges?.(song.id) ?? Promise.resolve([])
);

export interface AutoMatchProviderCandidate {
    /** The lyric source the song's own platform is (getPlatformLyricSource). */
    providerId: PlatformLyricSource;
    song: SongResult;
    lyricsResult: ProviderLyricsResult;
}

export interface AutoMatchBestLyricOptions {
    album?: string;
    preferredSource?: LyricProviderSource;
    metadataCandidate?: LocalSongMetadataLyricCandidate;
    exactMatchOnly?: boolean;
    providerCandidate?: AutoMatchProviderCandidate;
    /**
     * The listener's setting to keep a platform's own word timing (`prefersOwnWordByWord`) over
     * every source but the preferred one; on when left out. Off, those lyrics are matched like
     * any other source's.
     */
    keepOwnWordTiming?: boolean;
    /** Another name the artist may be listed under; asked for only when the given one finds nothing. */
    alternateArtist?: () => Promise<string | null>;
    /**
     * Another title and artist the song's own provider lists the same song under (its original
     * name, say); asked for only when the given ones find no word-level lyric.
     */
    searchAlias?: () => Promise<ProviderLyricSearchAlias | null>;
    /**
     * Called where a step of the pick failed outright - a source threw or
     * timed out, the total budget ran out before every source was asked, an
     * alias lookup failed - so a caller storing a "no upgrade" conclusion
     * knows it is inconclusive and must not stand for long. A source plainly
     * answering with nothing is not a failure and never calls this.
     */
    onTransientFailure?: () => void;
    /** @deprecated Use providerCandidate so the baseline follows the song's provider. */
    neteaseCandidate?: {
        id: number | string;
        lyrics: LyricData | null;
        isPureMusic?: boolean;
        chorusRanges?: ChorusRange[];
    };
}

export type AutoMatchBestLyricMatch = {
    lyrics: LyricData;
    source: LyricProviderSource;
    id: number | string;
    qqMid?: string;
    kgHash?: string;
    song: SongResult;
    matchedLyricsProviderPlatform?: 'ncm' | 'qq';
    isPureMusic?: false;
};

export type AutoMatchBestLyricPureMusic = {
    isPureMusic: true;
    source?: LyricProviderSource;
    id?: number | string;
};

export type AutoMatchBestLyricResult = AutoMatchBestLyricMatch | AutoMatchBestLyricPureMusic | null;

// Whether `song` is the song picked for `source` in the metadata dialog.
const isSelectedMetadataCandidate = (
    source: LyricProviderSource,
    song: SongResult,
    candidate?: AutoMatchBestLyricOptions['metadataCandidate'],
): boolean => {
    if (!candidate || candidate.source !== source) return false;
    const { songKey } = getLyricSourceAccess(source);
    return songKey(song) === songKey({ id: candidate.songId });
};

function selectBestCandidate(
    source: LyricProviderSource,
    songs: SongResult[],
    target: { title: string; artist: string; durationMs: number; album?: string }
): SongResult | null {
    const isReliableCandidate = (details: ReturnType<typeof calculateMatchScoreDetails>) =>
        details.titleMatched && (details.artistMatched || details.albumMatched === true)
        // Without a duration on either side the pick cannot tell a version (a DJ cut, say)
        // from the original: title and artist alone are not a reliable cross-platform
        // replacement, so a missing duration fails the match instead of passing.
        && details.durationMatched !== null;

    // A DJ/remix/version track must never be served the original artist's lyrics: the
    // lyrics have to be the version's own, timed to its own speed. A candidate whose title
    // carries no version marker of the target's kind is the original (or another version),
    // so it is not a candidate at all here, whatever its score says. The target's own
    // version on another platform still passes: same kind, same artist, same duration.
    // This only binds structural versions (a DJ cut, a remix): a live take keeps the
    // song's words and roughly its timing, so it is matched as before.
    const targetVersionKind = isStructuralVersionTitle(target.title) ? getVersionKind(target.title) : null;
    const versionSongs = targetVersionKind === null
        ? songs
        : songs.filter(song => getVersionKind(song.name || '') === targetVersionKind);
    if (targetVersionKind !== null && versionSongs.length === 0) {
        console.log(`[autoMatchBestLyric] Skipping ${source} candidates because none is the same "${targetVersionKind}" version as "${target.title}"`);
        return null;
    }

    const scored = versionSongs
        .slice(0, AUTO_MATCH_SEARCH_LIMIT)
        .map(song => ({
            song,
            details: calculateMatchScoreDetails(target, song)
        }))
        .sort((a, b) => b.details.score - a.details.score);

    if (SHOULD_LOG_MATCH_DETAILS) {
        for (const item of scored) {
            console.log(
                `[autoMatchBestLyric] ${source} candidate "${item.song.name}" score=${item.details.score} ` +
                `(title=${item.details.titleMatched ? 'hit' : 'miss'}, artist=${item.details.artistMatched ? 'hit' : 'miss'}, ` +
                `album=${item.details.albumMatched === null ? 'n/a' : (item.details.albumMatched ? 'hit' : 'miss')}, ` +
                `duration=${item.details.durationMatched === null ? 'n/a' : (item.details.durationMatched ? 'hit' : 'miss')})`
            );
        }
    }

    const best = scored.find(item => isReliableCandidate(item.details)) ?? scored[0];
    if (!best) {
        return null;
    }

    console.log(`[autoMatchBestLyric] Best ${source} candidate: "${best.song.name}" score=${best.details.score}`);
    if (!isReliableCandidate(best.details)) {
        console.log(`[autoMatchBestLyric] Skipping ${source} candidate because title and identity fields did not match`);
        return null;
    }
    if (best.details.score < AUTO_MATCH_MIN_SCORE) {
        console.log(`[autoMatchBestLyric] Skipping ${source} candidate because score ${best.details.score} is below ${AUTO_MATCH_MIN_SCORE}`);
        return null;
    }

    return best.song;
}

// Bounds slow remote providers so one source cannot block the whole automatic match.
// The work is a thunk so a step the total budget no longer covers is never started.
async function withTimeout<T>(work: Promise<T> | (() => Promise<T>), timeoutMs: number, label: string, fallback: T, onTimeout?: () => void): Promise<T> {
    if (timeoutMs <= 0) {
        onTimeout?.();
        return fallback;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
        return await Promise.race([
            typeof work === 'function' ? work() : work,
            new Promise<T>((resolve) => {
                timer = setTimeout(() => {
                    console.warn(`[autoMatchBestLyric] ${label} timed out after ${timeoutMs}ms`);
                    onTimeout?.();
                    resolve(fallback);
                }, timeoutMs);
            })
        ]);
    } finally {
        if (timer) {
            clearTimeout(timer);
        }
    }
}

/**
 * Searches and matches the best lyric across the lyric sources of lyricSources.ts.
 * Source priority follows the configured preference, while word-by-word lyrics outrank line-by-line lyrics.
 * A match is considered perfect if duration difference is <= 3s and title is matched.
 * Returns the parsed lyrics and matching details, or null if no reliable match is found.
 */
async function matchUnderArtist(
    title: string,
    artist: string,
    durationMs: number,
    options: AutoMatchBestLyricOptions,
    deadlineMs: number
): Promise<AutoMatchBestLyricResult> {
    // One step of the pick, capped by its own limit and by what is left of the
    // total budget (AUTO_MATCH_TOTAL_BUDGET_MS); spent, the step is not started.
    // A chorus-ranges step timing out loses decoration, not the lyric itself,
    // so only the search and fetch steps report a transient failure.
    const bounded = <T>(work: () => Promise<T>, capMs: number, label: string, fallback: T, transientOnTimeout = true): Promise<T> => (
        withTimeout(work, Math.min(capMs, deadlineMs - Date.now()), label, fallback,
            transientOnTimeout ? options.onTransientFailure : undefined)
    );
    // A video title ("Artist - Title (Official Video)") is cleaned once here, so every source
    // in this run — the search query, the score target and the title-and-artist lookup — is
    // asked for the song, not the video. A version marker (a DJ cut, a remix) survives the
    // cleaning, so a version is still only ever matched to its own version.
    title = normalizeSongTitleForLyricSearch(title, artist);
    const searchQuery = buildLyricSearchQuery(title, artist, options.album);
    const normalizedDurationMs = normalizeLyricMatchDurationMs(durationMs);
    console.log(`[autoMatchBestLyric] Initiating best lyric auto-match for "${searchQuery}" (Duration: ${normalizedDurationMs}ms)`);
    const targetSong = { title, artist, album: options.album, durationMs: normalizedDurationMs };
    // A DJ/remix/version track is only ever served a lyric timed to its own version: a
    // line-level lyric for a version is often a stretched copy of the original's timeline
    // (the database never timed it to the DJ cut), so it is not kept as the fallback here.
    // Only a word-by-word lyric for the same version can win; otherwise there is no lyric.
    // This only binds structural versions (a DJ cut, a remix); a live take keeps the
    // song's words and roughly its timing, so it is matched as before.
    const isVersionTarget = isStructuralVersionTitle(title);
    const providerCandidate = options.providerCandidate ?? (options.neteaseCandidate ? {
        providerId: 'netease' as const,
        song: {
            id: options.neteaseCandidate.id,
            name: title,
            artists: artist ? [{ id: 0, name: artist }] : [],
            album: { id: 0, name: options.album || '' },
            durationMs: normalizedDurationMs,
            sourceRef: { kind: 'online' as const, providerId: 'netease', mediaId: String(options.neteaseCandidate.id) },
        },
        lyricsResult: {
            lyrics: options.neteaseCandidate.lyrics,
            isPureMusic: options.neteaseCandidate.isPureMusic ?? false,
            chorusRanges: options.neteaseCandidate.chorusRanges ?? [],
        },
    } : undefined);
    const activeProviderChorusRanges: ChorusRange[] = providerCandidate?.lyricsResult.chorusRanges ?? [];
    // The chorus ranges a source that shares them (NetEase) gave in this run.
    let sharedChorusRanges: ChorusRange[] = [];
    const bestCandidates = new Map<LyricProviderSource, SongResult | null>();
    // Written by the steps below; the cast keeps the type wide for the reads after them.
    let lineByLineFallback = null as AutoMatchBestLyricMatch | null;

    // A preferred source that is not on offer (Spotify with no account signed in) counts as none
    // chosen; the song's own platform is always on offer, its lyrics being in hand.
    const preferredSource = options.preferredSource
        && (options.preferredSource === providerCandidate?.providerId || isLyricMatchSourceOffered(options.preferredSource))
        ? options.preferredSource
        : undefined;
    const searchOrder = options.exactMatchOnly && options.metadataCandidate
        ? [options.metadataCandidate.source]
        : buildLyricSourceOrder(preferredSource);

    // A platform source's song for the title and artist: the active song when it is that
    // platform's own, the song picked in the metadata dialog when there is one, else the best of
    // one search, made only while the source is on offer. Found once in a run.
    const getBestCandidate = async (source: LyricProviderSource): Promise<SongResult | null> => {
        const found = bestCandidates.get(source);
        if (found !== undefined) return found;
        const candidate = await findBestCandidate(source);
        bestCandidates.set(source, candidate);
        return candidate;
    };

    const findBestCandidate = async (source: LyricProviderSource): Promise<SongResult | null> => {
        if (providerCandidate?.providerId === source) return providerCandidate.song;
        if (!isLyricMatchSourceOffered(source)) return null;
        const access = getLyricSourceAccess(source);
        const picked = options.metadataCandidate?.source === source ? options.metadataCandidate : undefined;
        if (picked && access.knownById) {
            const songId = access.knownById(picked.songId);
            return songId === null ? null : {
                id: songId,
                name: title,
                artists: artist ? [{ id: 0, name: artist }] : [],
                album: { id: 0, name: options.album || '' },
                durationMs: normalizedDurationMs,
                sourceRef: { kind: 'online', providerId: source, mediaId: String(songId) },
            };
        }

        const songs = (await bounded(
            () => access.search(searchQuery, AUTO_MATCH_SEARCH_LIMIT, targetSong),
            PROVIDER_SEARCH_TIMEOUT_MS,
            `${source} search`,
            []
        )) ?? [];
        if (picked) {
            const exactCandidate = songs.find(song => isSelectedMetadataCandidate(source, song, picked));
            if (exactCandidate || options.exactMatchOnly) {
                return exactCandidate ?? null;
            }
        }
        return selectBestCandidate(source, songs, targetSong);
    };

    // The source's lyrics for `song`: those already in hand when it is the active song, else fetched.
    const getProcessed = async (source: LyricProviderSource, song: SongResult): Promise<ProviderLyricsResult | null> => {
        const access = getLyricSourceAccess(source);
        if (providerCandidate?.providerId === source && access.songKey(providerCandidate.song) === access.songKey(song)) {
            return providerCandidate.lyricsResult;
        }

        return await bounded(
            () => access.fetch(song, {
                chorusRanges: activeProviderChorusRanges.length > 0
                    ? activeProviderChorusRanges
                    : sharedChorusRanges,
            }),
            PROVIDER_LYRIC_TIMEOUT_MS,
            `${source} lyric fetch for ${song.id}`,
            null,
        );
    };

    // Applies chorus behavior from the active provider result to whichever lyric source wins.
    const resolveMatchedLyrics = async (
        lyrics: LyricData,
        sourceResult: ProviderLyricsResult | null,
        source: LyricProviderSource,
        sourceSong: SongResult,
    ): Promise<LyricData> => {
        // A song whose platform has lines only (Spotify) has no chorus data to lend: the winner's
        // own text marks its chorus lines.
        const lender = providerCandidate && !getLyricSource(providerCandidate.providerId).linesOnly
            ? providerCandidate
            : undefined;
        const providerResult = lender
            ? { ...lender.lyricsResult, lyrics, isPureMusic: false }
            : { ...(sourceResult ?? { isPureMusic: false }), lyrics, isPureMusic: false };
        const resolved = await resolveProviderLyricsChorus(providerResult, {
            providerId: lender?.providerId ?? source,
            songId: lender?.song.id ?? sourceSong.id,
        });
        return resolved.result.lyrics ?? lyrics;
    };

    const tryAmllDbCandidate = async (
        platform: 'ncm' | 'qq',
        song: any,
    ): Promise<AutoMatchBestLyricMatch | null> => {
        console.log(`[autoMatchBestLyric] Probing AMLLDB ${platform}/${song.id} for "${song.name || title}"`);
        // QQ 要依次试 mid 和数字 ID，每次请求各有超时，外层按 ID 个数放宽，否则第一次慢了第二个 ID 就轮不到
        const musicIds = getAmllDbMusicIds(platform, song);
        const lyrics = await bounded(
            () => fetchAmllDbLyrics(platform, musicIds),
            PROVIDER_LYRIC_TIMEOUT_MS * Math.max(1, musicIds.length),
            `AMLLDB lyric fetch for ${platform}/${song.id}`,
            null
        );
        if (!hasRenderableLyrics(lyrics)) {
            console.log(`[autoMatchBestLyric] AMLLDB ${platform}/${song.id} returned no TTML lyrics. Continuing with the next source.`);
            return null;
        }
        const chorusRanges = !hasChorusMarkers(lyrics)
            ? activeProviderChorusRanges.length > 0
                ? activeProviderChorusRanges
                : platform === 'ncm'
                    ? (sharedChorusRanges.length > 0
                        ? sharedChorusRanges
                        : await bounded(() => getProviderChorusRanges('netease', song), PROVIDER_SEARCH_TIMEOUT_MS, 'NetEase chorus ranges', [], false))
                    : []
            : [];
        const decoratedLyrics = chorusRanges.length > 0
            ? applyChorusRangesByTime(lyrics, chorusRanges)
            : lyrics;

        console.log(`[autoMatchBestLyric] Found AMLLDB ${lyrics.isWordByWord ? 'word-by-word' : 'line-by-line'} lyric match from ${platform}!`);
        return {
            lyrics: decoratedLyrics,
            source: 'amll',
            id: song.id,
            song,
            matchedLyricsProviderPlatform: platform,
            ...(platform === 'qq' ? { qqMid: song.qqMid } : {}),
        };
    };

    // Asks one platform source for its candidate's lyrics. Answers what ends the pick (a
    // word-by-word match, the lines of the song picked in the metadata dialog when only that song
    // is wanted, or a pure-music verdict); any other lines are kept as the fallback.
    const tryPlatformSource = async (source: LyricProviderSource): Promise<AutoMatchBestLyricResult> => {
        const { linesOnly } = getLyricSource(source);
        // Lines-only lyrics can be the fallback, never the word-by-word match, so such a source
        // is not asked once another source has given lines.
        if (linesOnly && lineByLineFallback) return null;

        const song = await getBestCandidate(source);
        if (!song) return null;
        console.log(`[autoMatchBestLyric] Checking ${source} candidate: "${song.name}" by "${song.artists?.map(artist => artist.name).join(', ')}"`);
        const processed = await getProcessed(source, song);
        if (!processed) return null;

        const access = getLyricSourceAccess(source);
        if (!linesOnly) {
            if (processed.isPureMusic) {
                console.log(`[autoMatchBestLyric] ${source} candidate "${song.name}" is pure music. Skipping alternative lyric sources.`);
                return { isPureMusic: true, source, id: song.id };
            }
            if (access.sharesChorusRanges && processed.chorusRanges && processed.chorusRanges.length > 0) {
                sharedChorusRanges = processed.chorusRanges;
            }
        }
        if (!hasRenderableLyrics(processed.lyrics)) return null;

        const match: AutoMatchBestLyricMatch = {
            lyrics: await resolveMatchedLyrics(processed.lyrics, processed, source, song),
            source,
            id: song.id,
            qqMid: song.qqMid,
            kgHash: song.kgHash,
            song,
        };
        const acceptsExactNonWordByWord = options.exactMatchOnly
            && isSelectedMetadataCandidate(source, song, options.metadataCandidate);
        if (!linesOnly && (processed.lyrics.isWordByWord || acceptsExactNonWordByWord)) {
            console.log(`[autoMatchBestLyric] Found accepted ${source} lyric match!`);
            return match;
        }
        if (!isVersionTarget) {
            lineByLineFallback ??= match;
            console.log(`[autoMatchBestLyric] Keeping ${source} line-by-line lyrics as fallback while checking for word-by-word lyrics.`);
        } else {
            console.log(`[autoMatchBestLyric] Not keeping ${source} line-by-line lyrics as fallback for a version track.`);
        }
        return null;
    };

    // AMLL DB uses NetEase and QQ song IDs: try the metadata-selected candidate first.
    // The NetEase candidate follows when available.
    const tryAmllDb = async (): Promise<AutoMatchBestLyricResult> => {
        if (options.metadataCandidate?.source === 'qq') {
            const qqCandidate = await getBestCandidate('qq');
            if (qqCandidate && isSelectedMetadataCandidate('qq', qqCandidate, options.metadataCandidate)) {
                const result = await tryAmllDbCandidate('qq', qqCandidate);
                if (result) {
                    if (result.lyrics.isWordByWord) {
                        return result;
                    }
                    if (!isVersionTarget) {
                        lineByLineFallback ??= result;
                    }
                }
            }
        }

        const neteaseCandidate = await getBestCandidate('netease');
        if (!neteaseCandidate) {
            console.log('[autoMatchBestLyric] Skipping AMLLDB auto probe because no reliable NetEase candidate id was found.');
            return null;
        }

        const result = await tryAmllDbCandidate('ncm', neteaseCandidate);
        if (result) {
            if (result.lyrics.isWordByWord) {
                return result;
            }
            if (!isVersionTarget) {
                lineByLineFallback ??= result;
            }
        }
        console.log('[autoMatchBestLyric] AMLLDB auto probe finished after NCM miss; QQ AMLLDB probing is reserved for manual matching.');
        return null;
    };

    // A lyric source that is not a platform and has no songs of its own to search: asked by
    // title and artist, in its turn in the source order. Its lines are timed by line at best,
    // so they are kept as the fallback while a word-level match can still win, and the
    // chorus of the song's own provider marks them the way it marks any other winner.
    const tryLrclib = async (): Promise<AutoMatchBestLyricResult> => {
        const fetched = await bounded(
            () => fetchLrclibLyrics({
                title,
                artist,
                durationMs: normalizedDurationMs,
                album: options.album,
            }),
            PROVIDER_LYRIC_TIMEOUT_MS,
            'LRCLIB lyric fetch',
            null,
        );
        if (!fetched || !hasRenderableLyrics(fetched.lyrics)) {
            return null;
        }
        const song: SongResult = {
            id: `lrclib:${fetched.id}`,
            name: title,
            artists: artist ? [{ id: 0, name: artist }] : [],
            album: { id: 0, name: options.album || '' },
            durationMs: normalizedDurationMs,
            sourceRef: { kind: 'online', providerId: 'lrclib', mediaId: `lrclib:${fetched.id}` },
        };
        const match: AutoMatchBestLyricMatch = {
            lyrics: await resolveMatchedLyrics(fetched.lyrics, { lyrics: fetched.lyrics, isPureMusic: false }, 'lrclib', song),
            source: 'lrclib',
            id: song.id,
            song,
        };
        if (fetched.lyrics.isWordByWord) {
            return match;
        }
        if (!isVersionTarget) {
            lineByLineFallback ??= match;
        }
        return null;
    };

    // A source that is not a platform has no songs of its own to search, and a step of its own
    // here: AMLL DB is asked by its song ids, the other one by title and artist. A further
    // source that is not a platform has none yet and is passed over.
    const trySource = async (source: LyricProviderSource): Promise<AutoMatchBestLyricResult> => {
        try {
            return getLyricSource(source).platform
                ? await tryPlatformSource(source)
                : source === 'amll' ? await tryAmllDb() : source === 'lrclib' ? await tryLrclib() : null;
        } catch (error) {
            console.error(`[autoMatchBestLyric] ${source} search/fetch failed:`, error);
            options.onTransientFailure?.();
            return null;
        }
    };

    // A provider whose own word timing is kept (Apple) ends the pick on that timing: another
    // source may have words too, but not this song's own timing. Only the preferred source is
    // asked first, and its word-level match wins: the listener chose it, for its translations,
    // say (issue #1127). The rule lives here so every caller - playback, prefetch, a match
    // window - obeys it without repeating it.
    const ownLyrics = providerCandidate?.lyricsResult.lyrics;
    if (providerCandidate && ownLyrics && keepsOwnWordTiming({
        ownSource: providerCandidate.providerId,
        prefersOwn: getOnlineMusicProvider(providerCandidate.providerId)?.lyrics?.prefersOwnWordByWord === true,
        lyrics: ownLyrics,
        keepOwn: options.keepOwnWordTiming !== false,
    })) {
        const first = searchOrder[0];
        if (first && first !== providerCandidate.providerId && !getLyricSource(first).linesOnly) {
            const preferred = await trySource(first);
            // Its lines, or a pure-music verdict, do not outweigh the words the song has.
            if (preferred && !preferred.isPureMusic && preferred.lyrics.isWordByWord) {
                console.log(`[autoMatchBestLyric] Preferred source ${first} has word-level lyrics; taking them over ${providerCandidate.providerId}'s own timing`);
                return preferred;
            }
        }
        console.log(`[autoMatchBestLyric] ${providerCandidate.providerId} keeps its own word timing`);
        return {
            lyrics: ownLyrics,
            source: providerCandidate.providerId,
            id: providerCandidate.song.id,
            song: providerCandidate.song,
            ...(providerCandidate.song.qqMid ? { qqMid: providerCandidate.song.qqMid } : {}),
            ...(providerCandidate.song.kgHash ? { kgHash: providerCandidate.song.kgHash } : {}),
        };
    }

    for (const source of searchOrder) {
        if (Date.now() >= deadlineMs) {
            console.log('[autoMatchBestLyric] Total budget spent; asking no further source.');
            // Sources never asked might have had the word-by-word lyric: the
            // conclusion is inconclusive, not a plain no-match.
            options.onTransientFailure?.();
            break;
        }
        const settled = await trySource(source);
        if (settled) return settled;
    }

    // The budget running out must not take the song's own lyrics with it: they are
    // already in hand, and had their source been reached they would have been the
    // fallback (or, word-by-word, the match). A version track's own line-level
    // lyric is still not served, exactly as when its source is reached.
    if (!lineByLineFallback && Date.now() >= deadlineMs && providerCandidate) {
        const own = providerCandidate.lyricsResult;
        if (own.isPureMusic && !getLyricSource(providerCandidate.providerId).linesOnly) {
            return { isPureMusic: true, source: providerCandidate.providerId, id: providerCandidate.song.id };
        }
        if (hasRenderableLyrics(own.lyrics) && (own.lyrics.isWordByWord || !isVersionTarget)) {
            console.log(`[autoMatchBestLyric] Budget spent before ${providerCandidate.providerId} was asked; delivering its own lyrics.`);
            return {
                lyrics: own.lyrics,
                source: providerCandidate.providerId,
                id: providerCandidate.song.id,
                song: providerCandidate.song,
                ...(providerCandidate.song.qqMid ? { qqMid: providerCandidate.song.qqMid } : {}),
                ...(providerCandidate.song.kgHash ? { kgHash: providerCandidate.song.kgHash } : {}),
            };
        }
    }

    if (lineByLineFallback) {
        console.log(`[autoMatchBestLyric] No word-by-word lyric match found; using ${lineByLineFallback.source} line-by-line fallback.`);
        return lineByLineFallback;
    }

    console.log(`[autoMatchBestLyric] No reliable lyric match found across any source.`);
    return null;
}

const INSTRUMENTAL_MARKER = /instrumental|\binst\b|off\s*vocal|karaoke|伴奏|カラオケ|インスト/iu;

// A song's provider may name the artist differently from the lyric sources, which then find
// nothing; `options.alternateArtist` gives the search one more go under the other name.
export async function autoMatchBestLyric(
    title: string,
    artist: string,
    durationMs: number,
    options: AutoMatchBestLyricOptions = {}
): Promise<AutoMatchBestLyricResult> {
    const deadlineMs = Date.now() + AUTO_MATCH_TOTAL_BUDGET_MS;
    const match = await matchUnderArtist(title, artist, durationMs, options, deadlineMs);
    // The song's own word timing is not final while the source asked first may still list the
    // song under its original name (a title in Latin letters, say).
    const ownWordsAfterAsking = match !== null && !match.isPureMusic
        && match.source === options.providerCandidate?.providerId
        && getOnlineMusicProvider(match.source)?.lyrics?.prefersOwnWordByWord === true
        && asksBeforeOwnWordTiming(match.source, options.preferredSource);
    if (match && (match.isPureMusic || match.lyrics.isWordByWord) && !ownWordsAfterAsking) return match;
    // The alias comes from the song's own provider, not the active Omni one: the caller asks it,
    // since a platform that is not a lyric source has no providerCandidate here.
    const searchAlias = options.searchAlias;
    if (searchAlias && Date.now() < deadlineMs) {
        const alias = await withTimeout(
            () => searchAlias().catch(() => {
                options.onTransientFailure?.();
                return null;
            }),
            Math.min(10000, deadlineMs - Date.now()),
            'Song alias',
            null,
            options.onTransientFailure,
        );
        // An original name leaves the bracketed part out, and that may be what said the song is the
        // backing track: the match score keeps such markers apart, the alias would lose them.
        const dropsInstrumental = alias !== null && INSTRUMENTAL_MARKER.test(title) && !INSTRUMENTAL_MARKER.test(alias.title);
        // The same holds for a structural version: an alias that drops the version marker
        // (a DJ cut listed under its bare original name, say) would match the original's
        // lyrics, which a DJ/remix track must never be served. Skip the alias when it loses
        // the target's version kind. A live take keeps the song's words, so its alias is
        // still asked.
        const dropsVersion = alias !== null
            && isStructuralVersionTitle(title)
            && getVersionKind(alias.title) !== getVersionKind(title);
        if (alias && alias.title !== title && !dropsInstrumental && !dropsVersion) {
            console.log(`[autoMatchBestLyric] Searching again as "${alias.title}" by "${alias.artist}"`);
            const result = await matchUnderArtist(alias.title, alias.artist, durationMs, { ...options, album: alias.album || options.album }, deadlineMs);
            if (result && (!match || (!result.isPureMusic && result.lyrics.isWordByWord))) return result;
        }
    }
    const alternateArtist = options.alternateArtist;
    if (match || !alternateArtist || Date.now() >= deadlineMs) return match;
    const alternate = await withTimeout(
        () => alternateArtist().catch(() => {
            options.onTransientFailure?.();
            return null;
        }),
        Math.min(PROVIDER_SEARCH_TIMEOUT_MS, deadlineMs - Date.now()),
        'Alternate artist name',
        null,
        options.onTransientFailure,
    );
    if (!alternate || alternate === artist) return null;
    console.log(`[autoMatchBestLyric] Searching again with the artist as "${alternate}"`);
    return matchUnderArtist(title, alternate, durationMs, options, deadlineMs);
}
