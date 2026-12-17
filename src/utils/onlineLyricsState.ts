import { getFromCacheWithMigration, saveToCache } from '../services/db';
import { getSongResourceCacheKey } from '../services/onlineMusic/resourceKeys';
import type { LyricData, LyricProviderSource, OnlineLyricsState, SongResult } from '../types';
import { hasRenderableLyrics } from './lyrics/validity';
import type { MigrationResult } from './lyrics/renderHints';
import { migrateLyricDataRenderHints as migrateLyrics } from './lyrics/renderHints';
import { isPureMusicLyricText } from './lyrics/pureMusic';
import { isLyricProviderSource } from './lyrics/lyricSources';

// src/utils/onlineLyricsState.ts

const ONLINE_LYRICS_STATE_SUFFIX = '_state';

const migrateOnlineLyricsState = (value: OnlineLyricsState): MigrationResult<OnlineLyricsState> => {
    const importedMigration = migrateLyrics(value.importedLyrics);
    const overrideMigration = migrateLyrics(value.onlineOverrideLyrics);

    return {
        value: {
            ...value,
            importedLyrics: importedMigration.value,
            onlineOverrideLyrics: overrideMigration.value,
        },
        changed: importedMigration.changed || overrideMigration.changed,
    };
};

export const getOnlineLyricsStateCacheKey = (song: SongResult) =>
    `${getSongResourceCacheKey('lyric', song)}${ONLINE_LYRICS_STATE_SUFFIX}`;

export const loadOnlineLyricsState = async (song: SongResult): Promise<OnlineLyricsState | null> => {
    const key = getOnlineLyricsStateCacheKey(song);
    return getFromCacheWithMigration<OnlineLyricsState>(key, migrateOnlineLyricsState);
};

export const saveOnlineLyricsState = async (song: SongResult, state: OnlineLyricsState): Promise<void> => {
    const key = getOnlineLyricsStateCacheKey(song);
    await saveToCache(key, migrateOnlineLyricsState(state).value);
};

export const resolveOnlineLyrics = (
    state: OnlineLyricsState | null | undefined,
    fallbackLyrics: OnlineLyricsState['onlineOverrideLyrics']
) => {
    if (!state) {
        return fallbackLyrics ?? null;
    }

    if (state.lyricsSource === 'imported' && state.importedLyrics) {
        return state.importedLyrics;
    }

    if (state.hasOnlineOverride) {
        return state.onlineOverrideLyrics ?? null;
    }

    return fallbackLyrics ?? null;
};

/**
 * Whether the stored lyrics mean "instrumental", decided the way cached playback decides it:
 * an online match that recorded a verdict is trusted as-is; anything else (an imported file, or a
 * match from before the verdict was stored) falls back to reading the lyric text.
 */
export const resolveOnlineLyricsPureMusic = (
    state: OnlineLyricsState | null | undefined,
    lyricsText: string,
): boolean => (
    state?.lyricsSource === 'online' && typeof state.matchedIsPureMusic === 'boolean'
        ? state.matchedIsPureMusic
        : isPureMusicLyricText(lyricsText)
);

export const getOnlineLyricsSourceLabel = (state: OnlineLyricsState | null | undefined): 'online' | 'imported' =>
    state?.lyricsSource === 'imported' ? 'imported' : 'online';

/**
 * Whether the stored override is the listener's own choice. The explicit flag
 * says so where it exists; a state stored before the flag existed carries
 * none either way, and the writers of that era still differ in one stored
 * field: picking by hand (and the listener asking for the best lyric)
 * recorded `matchedIsPureMusic: false`, while the automatic pick in
 * playback/prefetch left it unset. So a flagless override with a recorded
 * `false` reads as suspected hand-picked. Every guard that spares a hand
 * choice - the re-search, the structural-version guard - reads it through
 * here, so the legacy signal cannot be honoured in one and missed in another.
 */
export const isOnlineOverrideChosenByHand = (
    state: OnlineLyricsState | null | undefined,
): boolean => Boolean(
    state?.hasOnlineOverride
    && (state.onlineOverrideChosenByHand === true
        || (state.onlineOverrideChosenByHand === undefined
            && state.matchedIsPureMusic === false)),
);

/**
 * A stored override the automatic pick settled for, timed by line only: not a
 * choice the listener made, so it must not end the search. The first play of
 * a song could save such lines while the word-by-word source timed out (its
 * search alone measured 3.6 s, past the cap of the day), and with the stored
 * override blocking every later auto-match the song kept those lines - for
 * one song ~0.65 s ahead of the vocal, the reported "lyrics run fast"
 * (2026-12-17) - even after the caps were widened. Such a state is shown
 * while the pick runs again and is replaced the moment a word-by-word lyric
 * lands. A hand-picked match, a word-by-word result and a pure-music verdict
 * are settled answers and never re-searched.
 */
export const isAutoMatchedLineOnlyOverride = (
    state: OnlineLyricsState | null | undefined,
): boolean => Boolean(
    state?.hasOnlineOverride
    // A suspected hand pick (isOnlineOverrideChosenByHand) is settled and
    // never re-searched or overwritten; only a flagless state with no verdict
    // at all reads as the old automatic pick. The trade-off: a legacy state
    // some other writer stamped `false` on keeps its lines until the listener
    // re-picks - never overwriting a suspected hand choice is worth that.
    // New automatic picks store `onlineOverrideChosenByHand: false`
    // explicitly and are unaffected.
    && !isOnlineOverrideChosenByHand(state)
    && !state.matchedIsPureMusic
    && state.onlineOverrideLyrics
    && !state.onlineOverrideLyrics.isWordByWord,
);

/**
 * How long a concluded automatic pick that found no word-by-word upgrade
 * stands before the pick runs again. Without it a song with no word-by-word
 * lyric anywhere paid the full multi-source search on every play and every
 * prefetch pass. Six hours bounds that to a few searches a day while a
 * transient timeout that hid the word-by-word source still heals the same
 * day; the line lyrics in hand are shown meanwhile either way.
 */
export const AUTO_LYRIC_MATCH_RETRY_MS = 6 * 60 * 60 * 1000;

/**
 * How long a search some source failed or timed out in stands before the pick
 * runs again. Such a search never concluded there is no word-by-word lyric -
 * the source that had it may simply not have answered - so it must not stand
 * for the full interval; ten minutes still keeps a provider that is down
 * from being re-asked on every play and every prefetch pass.
 */
export const AUTO_LYRIC_MATCH_TRANSIENT_RETRY_MS = 10 * 60 * 1000;

/**
 * Whether the automatic pick may run for this state yet (negative cache).
 * `preferredSource` is the listener's current preference: a stamp left by a
 * search under another preference (or by one stored before the preference
 * was recorded) is stale, because the source now preferred has not been
 * asked for this song. A stamp in the future - the clock moved, or the state
 * came from a device whose clock was ahead - is due at once rather than
 * locking the song out until real time catches up with it.
 */
export const isAutoLyricMatchDue = (
    state: OnlineLyricsState | null | undefined,
    now: number = Date.now(),
    preferredSource?: LyricProviderSource,
): boolean => {
    const checkedAt = state?.autoLyricMatchCheckedAt;
    if (!checkedAt || !Number.isFinite(checkedAt) || checkedAt > now) return true;
    if (preferredSource !== undefined
        && state.autoLyricMatchPreferredSource !== preferredSource) return true;
    const retryMs = state.autoLyricMatchRetryMs;
    const interval = typeof retryMs === 'number' && Number.isFinite(retryMs) && retryMs > 0
        ? Math.min(retryMs, AUTO_LYRIC_MATCH_RETRY_MS)
        : AUTO_LYRIC_MATCH_RETRY_MS;
    return now - checkedAt >= interval;
};

/**
 * The lyrics a structural version (DJ/remix) may show: only a word-by-word
 * lyric timed to its own version, never a stored line-only override or the
 * platform's stretched line copy. A lyric the listener picked by hand or
 * imported is their own choice for this version and stands. Callers pass
 * the resolved lyrics, so a stored override cannot slip past the guard the
 * way checking only the platform's own lyrics let it.
 */
export const guardStructuralVersionLyrics = (
    isStructuralVersion: boolean,
    state: OnlineLyricsState | null | undefined,
    lyrics: LyricData | null | undefined,
): LyricData | null => {
    if (!lyrics) return null;
    if (!isStructuralVersion || lyrics.isWordByWord) return lyrics;
    const chosenByListener = state?.lyricsSource === 'imported'
        || isOnlineOverrideChosenByHand(state);
    return chosenByListener ? lyrics : null;
};

/**
 * The state to store once auto-match has concluded a track simply has no lyrics.
 *
 * "Every source agrees this one is instrumental" is an ANSWER and has to be persisted like any
 * other match. Storing nothing leaves `hasOnlineOverride` false, which is the flag that decides
 * whether to auto-match at all - so the full multi-provider search runs again on every prefetch
 * pass and every play, forever, for every instrumental in the library.
 *
 * Merged onto whatever was already there rather than replacing it: an imported selection stays
 * imported, and `resolveOnlineLyrics` keeps preferring it, so a background auto-match can never
 * take the listener's own choice away.
 */
export const markOnlineLyricsPureMusic = (
    previous: OnlineLyricsState | null | undefined,
): OnlineLyricsState => ({
    ...previous,
    lyricsSource: previous?.lyricsSource ?? 'online',
    hasOnlineOverride: true,
    // The override IS "there are none". Spelled out rather than left undefined so the stored state
    // reads the same way `resolveOnlineLyrics` will read it.
    onlineOverrideLyrics: null,
    matchedIsPureMusic: true,
    // A settled verdict needs no negative-cache stamp standing over it.
    autoLyricMatchCheckedAt: undefined,
    autoLyricMatchRetryMs: undefined,
    autoLyricMatchPreferredSource: undefined,
});

/** The automatic pick's answer, as the background callers hand it over. */
export type AutoLyricMatchAnswer =
    | {
        lyrics: LyricData;
        /**
         * The lyric source the answer came from, or the song's own platform id
         * where that platform is not a lyric source at all: its own
         * word-by-word lyric is still the upgrade a stored line override
         * waits for, and naming the platform is how the decision recognises
         * the song itself. Only a lyric source is stored as the matched
         * source; a platform id is not one and is never stored as such.
         */
        source: string;
        id: number | string;
        matchedLyricsProviderPlatform?: OnlineLyricsState['matchedLyricsProviderPlatform'];
        isPureMusic?: false;
    }
    | { isPureMusic: true; source?: LyricProviderSource; id?: number | string }
    | null;

export interface PersistAutoLyricMatchOptions {
    song: SongResult;
    /** The state the search started from. */
    initialState: OnlineLyricsState | null;
    /** The stored state re-read at write time, after the search. */
    freshState: OnlineLyricsState | null;
    answer: AutoLyricMatchAnswer;
    /**
     * The song's base lyrics: its own platform's, before any stored choice
     * was resolved over them. This - not the initially resolved lyrics,
     * which may be the very override the listener has since cleared or
     * replaced - is the fallback shown where the write is refused and the
     * fresh state holds no choice of its own.
     */
    baseLyrics: LyricData | null | undefined;
    /** The preferred source the search ran under, stamped with a negative cache. */
    preferredSource?: LyricProviderSource;
    /**
     * Some source failed or timed out during the search, so a conclusion of
     * "no upgrade" is inconclusive and stands only for the short interval.
     */
    transientFailure?: boolean;
    /** The song's own platform id, where it is a lyric source. */
    ownProviderId: string | null;
    /** A DJ/remix track: only a same-version word-by-word lyric may land. */
    isStructuralVersion: boolean;
    /** Re-read at write time: the listener may have turned the pick off mid-search. */
    autoUseBestLyric: () => boolean;
    now?: number;
}

export interface PersistAutoLyricMatchResult {
    /** The state that stands now (the fresh one where the write was refused). */
    state: OnlineLyricsState | null;
    /** The state for the caller to store, where the decision writes one. */
    stateToSave: OnlineLyricsState | null;
    /** Lyrics to show now, already guarded for structural versions. */
    lyrics: LyricData | null;
    /** True where the answer was accepted and stored. */
    accepted: boolean;
}

// What of a state decides whose choice it is. Two states with the same
// fingerprint are the same choice; anything else changed under the search.
const stateFingerprint = (state: OnlineLyricsState | null | undefined): string => {
    if (!state) return 'none';
    const override = state.onlineOverrideLyrics;
    const imported = state.importedLyrics;
    return [
        state.lyricsSource,
        state.hasOnlineOverride ? 'override' : 'no-override',
        String(state.onlineOverrideChosenByHand),
        String(state.matchedSongId ?? ''),
        state.matchedLyricsSource ?? '',
        String(state.matchedIsPureMusic),
        override ? `${override.isWordByWord ? 'word' : 'line'}:${override.lines.length}:${override.lines[0]?.fullText ?? ''}` : 'no-lyrics',
        imported ? `imported:${state.importedLyricsName ?? ''}:${imported.lines.length}` : 'no-import',
    ].join('|');
};

/**
 * Decides what a background automatic pick's answer may store, guarded at
 * write time. The caller re-reads the stored state after the search and
 * stores `stateToSave` where the decision gives one.
 *
 * The search takes seconds, and in them the listener may pick a match by
 * hand, import a lyric file, clear the choice, or turn the automatic pick
 * off - and another background search (prefetch racing playback) may land
 * first. Writing the answer over any of that would silently undo it, so
 * the stored state is re-read here and the write only proceeds where it is
 * still the state the search started from and the setting is still on.
 *
 * Acceptance is upgrade-only where lines are already stored: an automatic
 * line-only override is replaced only by a word-by-word lyric (a different
 * line timing is not an upgrade, it is a coin flip), and a pure-music
 * verdict never deletes line lyrics already in hand. A concluded search
 * with no upgrade stamps the negative cache instead of leaving the song to
 * be re-searched on every play. A word-by-word lyric from the song's own
 * platform is a real upgrade too: where it is the song itself, the line
 * override is cleared so the platform's own timing stands; where the pick
 * found another entry on the same platform, it is stored as the override.
 */
export const decideAutoLyricMatch = (
    options: PersistAutoLyricMatchOptions,
): PersistAutoLyricMatchResult => {
    const { song, initialState, freshState, answer, baseLyrics, ownProviderId, isStructuralVersion } = options;
    const now = options.now ?? Date.now();
    const keptLyrics = () => guardStructuralVersionLyrics(
        isStructuralVersion,
        freshState,
        resolveOnlineLyrics(freshState, baseLyrics ?? null),
    );

    if (!options.autoUseBestLyric()
        || (freshState?.lyricsSource === 'imported' && freshState.importedLyrics)
        || stateFingerprint(freshState) !== stateFingerprint(initialState)) {
        return { state: freshState, stateToSave: null, lyrics: keptLyrics(), accepted: false };
    }

    const upgradingLineOverride = isAutoMatchedLineOnlyOverride(initialState);
    const stampNegativeCache = (): PersistAutoLyricMatchResult => {
        const stamped: OnlineLyricsState = {
            ...freshState,
            lyricsSource: freshState?.lyricsSource ?? 'online',
            autoLyricMatchCheckedAt: now,
            autoLyricMatchRetryMs: options.transientFailure
                ? AUTO_LYRIC_MATCH_TRANSIENT_RETRY_MS
                : undefined,
            autoLyricMatchPreferredSource: options.preferredSource,
        };
        return { state: stamped, stateToSave: stamped, lyrics: keptLyrics(), accepted: false };
    };

    if (answer && 'lyrics' in answer && hasRenderableLyrics(answer.lyrics)) {
        const wordByWord = answer.lyrics.isWordByWord;
        if ((upgradingLineOverride || isStructuralVersion) && !wordByWord) {
            return stampNegativeCache();
        }
        const ownSongItself = answer.source === ownProviderId
            && String(answer.id) === String(song.id);
        if (ownSongItself && !upgradingLineOverride) {
            // Nothing to clear and nothing to override: the platform's own
            // lyric already stands. Stamp the negative cache so the pick
            // that just settled on it is not re-run on every play.
            const stamped = stampNegativeCache();
            return { ...stamped, lyrics: answer.lyrics, accepted: true };
        }
        const nextState: OnlineLyricsState = {
            ...freshState,
            lyricsSource: 'online',
            // The platform's own word timing needs no override to stand once
            // the line override is gone; any other entry is stored as one.
            hasOnlineOverride: !ownSongItself,
            onlineOverrideLyrics: ownSongItself ? null : answer.lyrics,
            onlineOverrideChosenByHand: false,
            matchedSongId: answer.id,
            // Left unset, as the automatic pick has always stored it: a
            // recorded `false` is the legacy hand-picked signal above.
            matchedIsPureMusic: undefined,
            matchedLyricsSource: isLyricProviderSource(answer.source) ? answer.source : undefined,
            matchedLyricsProviderPlatform: answer.matchedLyricsProviderPlatform,
            autoLyricMatchCheckedAt: undefined,
            autoLyricMatchRetryMs: undefined,
            autoLyricMatchPreferredSource: undefined,
        };
        return { state: nextState, stateToSave: nextState, lyrics: answer.lyrics, accepted: true };
    }

    if (answer?.isPureMusic) {
        // A verdict of "instrumental" never deletes line lyrics in hand:
        // where lines exist the verdict is the suspect answer, not them.
        if (hasRenderableLyrics(baseLyrics)
            || hasRenderableLyrics(initialState?.onlineOverrideLyrics)) {
            return stampNegativeCache();
        }
        const pureMusic = markOnlineLyricsPureMusic(freshState);
        return { state: pureMusic, stateToSave: pureMusic, lyrics: null, accepted: true };
    }

    return stampNegativeCache();
};
