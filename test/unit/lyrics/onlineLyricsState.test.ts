import { describe, expect, it } from 'vitest';
import type { LyricData, OnlineLyricsState, SongResult } from '@/types';
import {
    AUTO_LYRIC_MATCH_RETRY_MS,
    AUTO_LYRIC_MATCH_TRANSIENT_RETRY_MS,
    decideAutoLyricMatch,
    guardStructuralVersionLyrics,
    isAutoLyricMatchDue,
    isAutoMatchedLineOnlyOverride,
    resolveOnlineLyrics,
    resolveOnlineLyricsPureMusic,
} from '@/utils/onlineLyricsState';

// test/unit/lyrics/onlineLyricsState.test.ts
// The background automatic pick's write-time guards: legacy hand-picked
// states, upgrade-only acceptance, the re-read before writing, the
// structural-version guard and the negative cache.

const song: SongResult = {
    id: 'song-1',
    name: 'Song',
    artists: [],
    album: { id: 'album', name: 'Album' },
    durationMs: 242_000,
    sourceRef: { kind: 'online', providerId: 'kugou', mediaId: 'song-1' },
};

const line = (text: string): LyricData => ({
    lines: [{ startTime: 0, endTime: 1, fullText: text, words: [] }],
    isWordByWord: false,
});
const word = (text: string): LyricData => ({
    lines: [{ startTime: 0, endTime: 1, fullText: text, words: [{ text, startTime: 0, endTime: 1 }] }],
    isWordByWord: true,
});

const autoLineState = (overrides: Partial<OnlineLyricsState> = {}): OnlineLyricsState => ({
    lyricsSource: 'online',
    hasOnlineOverride: true,
    onlineOverrideLyrics: line('stored'),
    onlineOverrideChosenByHand: false,
    matchedSongId: 'other-1',
    matchedLyricsSource: 'qq',
    ...overrides,
});

const decide = (overrides: Partial<Parameters<typeof decideAutoLyricMatch>[0]> = {}) => {
    const initialState = overrides.initialState ?? autoLineState();
    return decideAutoLyricMatch({
        song,
        initialState,
        freshState: initialState,
        answer: null,
        baseLyrics: line('base'),
        ownProviderId: 'kugou',
        isStructuralVersion: false,
        autoUseBestLyric: () => true,
        now: 1_000_000,
        ...overrides,
    });
};

describe('legacy line-only overrides', () => {
    it('reads a flagless state with a recorded non-pure verdict as hand-picked', () => {
        // Stored before onlineOverrideChosenByHand existed: picking by hand
        // recorded matchedIsPureMusic: false, the automatic pick left it unset.
        expect(isAutoMatchedLineOnlyOverride(autoLineState({
            onlineOverrideChosenByHand: undefined,
            matchedIsPureMusic: false,
        }))).toBe(false);
    });

    it('reads a flagless state with no verdict as the old automatic pick', () => {
        expect(isAutoMatchedLineOnlyOverride(autoLineState({
            onlineOverrideChosenByHand: undefined,
            matchedIsPureMusic: undefined,
        }))).toBe(true);
    });

    it('lets the explicit automatic flag win over the legacy signal', () => {
        expect(isAutoMatchedLineOnlyOverride(autoLineState({
            onlineOverrideChosenByHand: false,
            matchedIsPureMusic: false,
        }))).toBe(true);
    });
});

describe('decideAutoLyricMatch upgrade-only acceptance', () => {
    it('replaces a stored line override only with word-by-word lyrics', () => {
        const rejected = decide({
            answer: { lyrics: line('other'), source: 'netease', id: 'n1' },
        });
        expect(rejected.accepted).toBe(false);
        expect(rejected.lyrics?.lines[0].fullText).toBe('stored');
        expect(rejected.stateToSave?.onlineOverrideLyrics?.lines[0].fullText).toBe('stored');
        expect(rejected.stateToSave?.autoLyricMatchCheckedAt).toBe(1_000_000);

        const accepted = decide({
            answer: { lyrics: word('word'), source: 'netease', id: 'n1' },
        });
        expect(accepted.accepted).toBe(true);
        expect(accepted.stateToSave?.onlineOverrideLyrics?.isWordByWord).toBe(true);
        expect(accepted.stateToSave?.autoLyricMatchCheckedAt).toBeUndefined();
    });

    it('never lets a pure-music verdict delete line lyrics in hand', () => {
        const result = decide({ answer: { isPureMusic: true, source: 'qq', id: 'q1' } });
        expect(result.accepted).toBe(false);
        expect(result.lyrics?.lines[0].fullText).toBe('stored');
        expect(result.stateToSave?.matchedIsPureMusic).toBeUndefined();
        expect(result.stateToSave?.autoLyricMatchCheckedAt).toBe(1_000_000);
    });

    it('still records a pure-music verdict where no lines exist', () => {
        const result = decide({
            initialState: null,
            freshState: null,
            baseLyrics: null,
            answer: { isPureMusic: true, source: 'qq', id: 'q1' },
        });
        expect(result.accepted).toBe(true);
        expect(result.lyrics).toBeNull();
        expect(result.stateToSave?.matchedIsPureMusic).toBe(true);
    });

    it('clears the line override for the own platform word-by-word lyric', () => {
        const result = decide({
            answer: { lyrics: word('own'), source: 'kugou', id: 'song-1' },
        });
        expect(result.accepted).toBe(true);
        expect(result.lyrics?.isWordByWord).toBe(true);
        expect(result.stateToSave?.hasOnlineOverride).toBe(false);
        expect(result.stateToSave?.onlineOverrideLyrics).toBeNull();
    });

    it('stores another entry on the own platform as the override', () => {
        const result = decide({
            answer: { lyrics: word('own other'), source: 'kugou', id: 'song-2' },
        });
        expect(result.accepted).toBe(true);
        expect(result.stateToSave?.hasOnlineOverride).toBe(true);
        expect(result.stateToSave?.matchedSongId).toBe('song-2');
    });

    it('stamps the negative cache where the pick settled on the own lyric', () => {
        const result = decide({
            initialState: null,
            freshState: null,
            baseLyrics: line('own'),
            answer: { lyrics: line('own'), source: 'kugou', id: 'song-1' },
        });
        expect(result.accepted).toBe(true);
        expect(result.stateToSave?.hasOnlineOverride).toBeUndefined();
        expect(result.stateToSave?.autoLyricMatchCheckedAt).toBe(1_000_000);
    });
});

describe('decideAutoLyricMatch write-time re-read', () => {
    it('does not overwrite a hand pick made during the search', () => {
        const handState = autoLineState({
            onlineOverrideLyrics: line('hand'),
            onlineOverrideChosenByHand: true,
            matchedSongId: 'hand-1',
        });
        const result = decide({
            freshState: handState,
            answer: { lyrics: word('word'), source: 'netease', id: 'n1' },
        });
        expect(result.accepted).toBe(false);
        expect(result.stateToSave).toBeNull();
        expect(result.state).toBe(handState);
        expect(result.lyrics?.lines[0].fullText).toBe('hand');
    });

    it('does not overwrite an import made during the search', () => {
        const importedState: OnlineLyricsState = {
            lyricsSource: 'imported',
            importedLyrics: line('imported'),
            importedLyricsName: 'song.lrc',
            hasOnlineOverride: true,
            onlineOverrideLyrics: line('stored'),
            onlineOverrideChosenByHand: false,
        };
        const result = decide({
            freshState: importedState,
            answer: { lyrics: word('word'), source: 'netease', id: 'n1' },
        });
        expect(result.stateToSave).toBeNull();
        expect(result.lyrics?.lines[0].fullText).toBe('imported');
    });

    it('does not write where the setting was turned off during the search', () => {
        const result = decide({
            answer: { lyrics: word('word'), source: 'netease', id: 'n1' },
            autoUseBestLyric: () => false,
        });
        expect(result.accepted).toBe(false);
        expect(result.stateToSave).toBeNull();
        expect(result.lyrics?.lines[0].fullText).toBe('stored');
    });

    it('shows the base lyrics where the choice was cleared during the search', () => {
        // The write is refused (the state changed under the search) and the
        // fresh state holds no choice: what stands is the song's own base
        // lyric, not the initially resolved override the listener cleared.
        const result = decide({
            freshState: null,
            answer: { lyrics: word('word'), source: 'netease', id: 'n1' },
        });
        expect(result.accepted).toBe(false);
        expect(result.stateToSave).toBeNull();
        expect(result.lyrics?.lines[0].fullText).toBe('base');
    });

    it('clears the line override for the own word lyric of a platform that is not a lyric source', () => {
        const result = decide({
            song: { ...song, sourceRef: { kind: 'online', providerId: 'bodian', mediaId: 'song-1' } },
            ownProviderId: 'bodian',
            answer: { lyrics: word('own'), source: 'bodian', id: 'song-1' },
        });
        expect(result.accepted).toBe(true);
        expect(result.lyrics?.isWordByWord).toBe(true);
        expect(result.stateToSave?.hasOnlineOverride).toBe(false);
        expect(result.stateToSave?.onlineOverrideLyrics).toBeNull();
        // A platform id is not a lyric source and is never stored as one.
        expect(result.stateToSave?.matchedLyricsSource).toBeUndefined();
    });

    it('stamps only the short interval where the search failed transiently', () => {
        const result = decide({ answer: null, transientFailure: true, preferredSource: 'qq' });
        expect(result.stateToSave?.autoLyricMatchCheckedAt).toBe(1_000_000);
        expect(result.stateToSave?.autoLyricMatchRetryMs).toBe(AUTO_LYRIC_MATCH_TRANSIENT_RETRY_MS);
        expect(result.stateToSave?.autoLyricMatchPreferredSource).toBe('qq');
        expect(isAutoLyricMatchDue(
            result.stateToSave, 1_000_000 + AUTO_LYRIC_MATCH_TRANSIENT_RETRY_MS - 1, 'qq',
        )).toBe(false);
        expect(isAutoLyricMatchDue(
            result.stateToSave, 1_000_000 + AUTO_LYRIC_MATCH_TRANSIENT_RETRY_MS, 'qq',
        )).toBe(true);
    });

    it('keeps an imported file stored alongside the override', () => {
        const initialState = autoLineState({
            importedLyrics: line('imported'),
            importedLyricsName: 'song.lrc',
        });
        const result = decide({
            initialState,
            freshState: initialState,
            answer: { lyrics: word('word'), source: 'netease', id: 'n1' },
        });
        expect(result.stateToSave?.importedLyrics?.lines[0].fullText).toBe('imported');
        expect(result.stateToSave?.importedLyricsName).toBe('song.lrc');
    });
});

describe('structural-version guard', () => {
    it('hides a stored line override for a DJ track', () => {
        expect(guardStructuralVersionLyrics(true, autoLineState(), line('stored'))).toBeNull();
        expect(guardStructuralVersionLyrics(true, autoLineState(), word('word'))?.isWordByWord).toBe(true);
        expect(guardStructuralVersionLyrics(false, autoLineState(), line('stored'))).not.toBeNull();
    });

    it('keeps a lyric the listener picked or imported for the version', () => {
        const hand = autoLineState({ onlineOverrideChosenByHand: true });
        expect(guardStructuralVersionLyrics(true, hand, hand.onlineOverrideLyrics)).not.toBeNull();
        const imported: OnlineLyricsState = { lyricsSource: 'imported', importedLyrics: line('imported') };
        expect(guardStructuralVersionLyrics(true, imported, imported.importedLyrics)).not.toBeNull();
    });

    it('does not let base lines in under a hand or imported state', () => {
        // The pass is by provenance: the platform's stretched line copy does
        // not become the listener's choice by resolving under their state,
        // least of all where their choice is empty (a manual pure-music
        // pick, an empty import).
        const hand = autoLineState({ onlineOverrideChosenByHand: true });
        expect(guardStructuralVersionLyrics(true, hand, line('base'))).toBeNull();
        expect(guardStructuralVersionLyrics(
            true,
            autoLineState({
                onlineOverrideLyrics: null,
                onlineOverrideChosenByHand: true,
                matchedIsPureMusic: true,
            }),
            line('base'),
        )).toBeNull();
        expect(guardStructuralVersionLyrics(
            true,
            { lyricsSource: 'imported', importedLyrics: { lines: [], isWordByWord: false } },
            line('base'),
        )).toBeNull();
        const imported: OnlineLyricsState = { lyricsSource: 'imported', importedLyrics: line('imported') };
        expect(guardStructuralVersionLyrics(true, imported, line('base'))).toBeNull();
    });

    it('keeps a legacy hand-picked line lyric for a DJ track', () => {
        // No flag, but the recorded non-pure verdict is the legacy hand-pick
        // signal: the guard honours it the same way the re-search does.
        const legacyHand = autoLineState({
            onlineOverrideChosenByHand: undefined,
            matchedIsPureMusic: false,
        });
        expect(guardStructuralVersionLyrics(
            true, legacyHand, legacyHand.onlineOverrideLyrics,
        )).not.toBeNull();
        // The explicit automatic flag still wins over the legacy signal.
        expect(guardStructuralVersionLyrics(
            true,
            autoLineState({ onlineOverrideChosenByHand: false, matchedIsPureMusic: false }),
            line('stored'),
        )).toBeNull();
    });

    it('rejects a line answer for a DJ track even with no stored override', () => {
        const result = decide({
            initialState: null,
            freshState: null,
            baseLyrics: line('own'),
            isStructuralVersion: true,
            answer: { lyrics: line('other'), source: 'netease', id: 'n1' },
        });
        expect(result.accepted).toBe(false);
        expect(result.lyrics).toBeNull();
    });
});

describe('negative cache', () => {
    it('is due only after the retry interval', () => {
        const checkedAt = 1_000_000;
        const state = autoLineState({ autoLyricMatchCheckedAt: checkedAt });
        expect(isAutoLyricMatchDue(state, checkedAt + AUTO_LYRIC_MATCH_RETRY_MS - 1)).toBe(false);
        expect(isAutoLyricMatchDue(state, checkedAt + AUTO_LYRIC_MATCH_RETRY_MS)).toBe(true);
        expect(isAutoLyricMatchDue(null, checkedAt)).toBe(true);
        expect(isAutoLyricMatchDue(autoLineState(), checkedAt)).toBe(true);
    });

    it('is due at once where the stamp is in the future', () => {
        const state = autoLineState({ autoLyricMatchCheckedAt: 2_000_000 });
        expect(isAutoLyricMatchDue(state, 1_000_000)).toBe(true);
    });

    it('is due where the preferred source changed since the stamp', () => {
        const checkedAt = 1_000_000;
        const stamped = autoLineState({
            autoLyricMatchCheckedAt: checkedAt,
            autoLyricMatchPreferredSource: 'qq',
        });
        expect(isAutoLyricMatchDue(stamped, checkedAt + 1, 'qq')).toBe(false);
        expect(isAutoLyricMatchDue(stamped, checkedAt + 1, 'kugou')).toBe(true);
        // A stamp stored before the preference was recorded is stale too.
        const legacy = autoLineState({ autoLyricMatchCheckedAt: checkedAt });
        expect(isAutoLyricMatchDue(legacy, checkedAt + 1, 'qq')).toBe(true);
    });
});

describe('an empty automatic choice never hides line lyrics in hand', () => {
    const empty: LyricData = { lines: [], isWordByWord: false };

    it('falls back to the base lines where an automatic override holds none', () => {
        // An automatic override entry with no renderable lines (a pure-music
        // verdict, an emptied write) used to resolve to nothing and hide the
        // platform's own line lyric for the whole song.
        expect(resolveOnlineLyrics(
            autoLineState({ onlineOverrideLyrics: null, matchedIsPureMusic: true }),
            line('base'),
        )?.lines[0].fullText).toBe('base');
        expect(resolveOnlineLyrics(
            autoLineState({ onlineOverrideLyrics: empty }),
            line('base'),
        )?.lines[0].fullText).toBe('base');
        // The automatic verdict as stored before it recorded the flag: no
        // matched song named, because no match was ever picked.
        expect(resolveOnlineLyrics(
            {
                lyricsSource: 'online',
                hasOnlineOverride: true,
                onlineOverrideLyrics: null,
                matchedIsPureMusic: true,
            },
            line('base'),
        )?.lines[0].fullText).toBe('base');
    });

    it('keeps an empty choice of the listener\'s own empty', () => {
        // A manual pure-music pick and an empty import are choices, not
        // missing lyrics: base lines must not stand in for them.
        expect(resolveOnlineLyrics(
            autoLineState({
                onlineOverrideLyrics: null,
                onlineOverrideChosenByHand: true,
                matchedIsPureMusic: true,
            }),
            line('base'),
        )).toBeNull();
        // The legacy manual shape names the matched song it was picked from.
        expect(resolveOnlineLyrics(
            autoLineState({
                onlineOverrideLyrics: null,
                onlineOverrideChosenByHand: undefined,
                matchedIsPureMusic: true,
            }),
            line('base'),
        )).toBeNull();
        // An empty override of unknown origin cannot be proven automatic.
        expect(resolveOnlineLyrics(
            { lyricsSource: 'online', hasOnlineOverride: true, onlineOverrideLyrics: null },
            line('base'),
        )).toBeNull();
        expect(resolveOnlineLyrics(
            { lyricsSource: 'imported', importedLyrics: empty },
            line('base'),
        )).toBe(empty);
    });

    it('still prefers a renderable stored choice over the base lines', () => {
        expect(resolveOnlineLyrics(autoLineState(), line('base'))?.lines[0].fullText).toBe('stored');
        expect(resolveOnlineLyrics(
            { lyricsSource: 'imported', importedLyrics: line('imported') },
            line('base'),
        )?.lines[0].fullText).toBe('imported');
        expect(resolveOnlineLyrics(autoLineState({ onlineOverrideLyrics: null }), null)).toBeNull();
    });

    it('does not call a song pure music while real lines are in hand', () => {
        const verdict: OnlineLyricsState = {
            lyricsSource: 'online',
            hasOnlineOverride: true,
            onlineOverrideLyrics: null,
            matchedIsPureMusic: true,
        };
        expect(resolveOnlineLyricsPureMusic(verdict, '半句再见\n谁的思念')).toBe(false);
        expect(resolveOnlineLyricsPureMusic(verdict, '纯音乐，请欣赏')).toBe(true);
        expect(resolveOnlineLyricsPureMusic(verdict, '')).toBe(true);
    });

    it('keeps the base lines where the upgrade search answers empty word lyrics', () => {
        const result = decide({
            answer: { lyrics: { lines: [], isWordByWord: true }, source: 'qq', id: 'q1' },
            baseLyrics: line('base'),
        });
        expect(result.accepted).toBe(false);
        expect(result.lyrics?.lines[0].fullText).toBe('stored');
        expect(result.stateToSave?.onlineOverrideLyrics?.lines[0].fullText).toBe('stored');
    });
});

describe('decideAutoLyricMatch refusal reasons and the floor', () => {
    it('does not treat turning the pick off mid-search as clearing the choice', () => {
        // The write is refused, but the selection never changed: lines
        // already shown stay shown instead of the empty result clearing them.
        const result = decide({
            initialState: null,
            freshState: null,
            baseLyrics: null,
            lyricsInHand: line('cached'),
            answer: { lyrics: word('word'), source: 'netease', id: 'n1' },
            autoUseBestLyric: () => false,
        });
        expect(result.accepted).toBe(false);
        expect(result.stateToSave).toBeNull();
        expect(result.selectionChanged).toBe(false);
        expect(result.lyrics?.lines[0].fullText).toBe('cached');
    });

    it('respects an empty result where the choice changed mid-search', () => {
        const result = decide({
            freshState: null,
            baseLyrics: null,
            lyricsInHand: line('cached'),
            answer: { lyrics: word('word'), source: 'netease', id: 'n1' },
        });
        expect(result.selectionChanged).toBe(true);
        expect(result.lyrics).toBeNull();
    });

    it('never stores a pure-music verdict over floor lines on screen', () => {
        // The base and the stored override hold nothing, but cached lines
        // are showing: storing the verdict would leave the state saying
        // pure music while the panel shows lines.
        const result = decide({
            initialState: null,
            freshState: null,
            baseLyrics: null,
            lyricsInHand: line('cached'),
            answer: { isPureMusic: true, source: 'qq', id: 'q1' },
        });
        expect(result.accepted).toBe(false);
        expect(result.lyrics?.lines[0].fullText).toBe('cached');
        expect(result.stateToSave?.matchedIsPureMusic).toBeUndefined();
        expect(result.stateToSave?.hasOnlineOverride).toBeUndefined();
        expect(result.stateToSave?.autoLyricMatchCheckedAt).toBe(1_000_000);
    });

    it('records an accepted pure-music verdict as an automatic choice', () => {
        const result = decide({
            initialState: null,
            freshState: null,
            baseLyrics: null,
            answer: { isPureMusic: true, source: 'qq', id: 'q1' },
        });
        expect(result.accepted).toBe(true);
        expect(result.stateToSave?.onlineOverrideChosenByHand).toBe(false);
        // And so base lines turning up later stand over it, unlike a manual
        // pure-music pick.
        expect(resolveOnlineLyrics(result.stateToSave, line('base'))?.lines[0].fullText).toBe('base');
    });

    it('does not write over a hand pick the search started from', () => {
        const handState = autoLineState({
            onlineOverrideLyrics: null,
            onlineOverrideChosenByHand: true,
            matchedIsPureMusic: true,
        });
        const result = decide({
            initialState: handState,
            freshState: handState,
            answer: { lyrics: word('word'), source: 'netease', id: 'n1' },
        });
        expect(result.accepted).toBe(false);
        expect(result.stateToSave).toBeNull();
        expect(result.selectionChanged).toBe(false);
        expect(result.lyrics).toBeNull();
    });
});
