import { describe, expect, it } from 'vitest';
import type { LyricData, OnlineLyricsState, SongResult } from '@/types';
import {
    AUTO_LYRIC_MATCH_RETRY_MS,
    decideAutoLyricMatch,
    guardStructuralVersionLyrics,
    isAutoLyricMatchDue,
    isAutoMatchedLineOnlyOverride,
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
        existingLyrics: line('stored'),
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
            existingLyrics: null,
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
            existingLyrics: line('own'),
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
        expect(guardStructuralVersionLyrics(
            true,
            autoLineState({ onlineOverrideChosenByHand: true }),
            line('hand'),
        )).not.toBeNull();
        expect(guardStructuralVersionLyrics(
            true,
            { lyricsSource: 'imported', importedLyrics: line('imported') },
            line('imported'),
        )).not.toBeNull();
    });

    it('rejects a line answer for a DJ track even with no stored override', () => {
        const result = decide({
            initialState: null,
            freshState: null,
            existingLyrics: line('own'),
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
});
