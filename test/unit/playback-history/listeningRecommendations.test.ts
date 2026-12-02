import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SongResult } from '@/types';
import type { ListeningRecord } from '@/components/app/home/explore/recentPlays';
import { listenerDayOf } from '@/components/app/home/explore/recentPlays';
import { computeRecommendations, frequentSongs } from '@/components/playback-history/listeningRecommendations';

// test/unit/playback-history/listeningRecommendations.test.ts — 智能推荐的算术：固定的一份收听
// 记录算出可预期的推荐与理由——同歌手的歌指着常听的那首代表作，同日共听的歌指着共听天数
// 最多的那首锚点歌；没有关联的歌不推。

const NOW = Date.parse('2026-10-07T10:00:00Z');
const MINUTE = 60 * 1000;
const TODAY = listenerDayOf(NOW);

const song = (id: string, name: string, artists: string[]): SongResult => ({
    id, name,
    artists: artists.map(artist => ({ id: artist, name: artist })),
    album: { id: '', name: '' }, durationMs: 200 * 1000,
    sourceRef: { kind: 'online', providerId: 'ytm', mediaId: id },
} as unknown as SongResult);
const record = (
    id: string, name: string, artists: string[], listenings: number,
    days: number[], lastPlayedAt: number,
): ListeningRecord => ({
    song: song(id, name, artists),
    lastPlayedAt,
    listenings,
    days: days.map(day => ({ day, listenings: 1 })),
});

const records = (): ListeningRecord[] => [
    record('a1', 'Hit A1', ['A'], 10, [TODAY, TODAY - 1, TODAY - 2], NOW),
    record('b1', 'Hit B1', ['B'], 9, [TODAY, TODAY - 1], NOW - MINUTE),
    record('e1', 'Hit E1', ['E'], 8, [TODAY - 3], NOW - 2 * MINUTE),
    record('f1', 'Hit F1', ['F'], 7, [TODAY - 3], NOW - 3 * MINUTE),
    record('g1', 'Hit G1', ['G'], 6, [TODAY - 3], NOW - 4 * MINUTE),
    record('a2', 'Deep A2', ['A'], 2, [TODAY - 4], NOW - 5 * MINUTE),
    record('b2', 'Deep B2', ['B'], 1, [TODAY - 5], NOW - 6 * MINUTE),
    record('c1', 'Mix C1', ['C'], 2, [TODAY, TODAY - 1], NOW - 7 * MINUTE),
    record('d1', 'Lone D1', ['D'], 1, [TODAY - 6], NOW - 8 * MINUTE),
];

describe('recommendations', () => {
    beforeEach(() => {
        vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(0);
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('recommends less-listened songs by the same artist, pointing at the anchor song', () => {
        const recommendations = computeRecommendations(records());
        expect(recommendations.map(entry => String(entry.song.id))).toEqual(['a2', 'b2', 'c1']);
        expect(recommendations[0].reason).toEqual({ kind: 'sameArtist', artist: 'A', anchorSongName: 'Hit A1' });
        expect(recommendations[1].reason).toEqual({ kind: 'sameArtist', artist: 'B', anchorSongName: 'Hit B1' });
    });

    it('recommends songs heard on the same days as an anchor, with how many days they share', () => {
        const recommendations = computeRecommendations(records());
        expect(recommendations[2].reason).toEqual({ kind: 'sameDay', anchorSongName: 'Hit A1', sharedDays: 2 });
    });

    it('never recommends an anchor song or a song with no link to one', () => {
        const recommendations = computeRecommendations(records());
        const ids = recommendations.map(entry => String(entry.song.id));
        expect(ids).not.toContain('a1');
        expect(ids).not.toContain('b1');
        expect(ids).not.toContain('e1');
        expect(ids).not.toContain('f1');
        expect(ids).not.toContain('g1');
        expect(ids).not.toContain('d1');
    });

    it('never recommends a song tied with its anchor on listenings from the same-artist channel', () => {
        // x1 is the fifth anchor (3 listenings); x2, by the same artist X, also has 3 — tied,
        // so the same-artist channel must not pick it, and it shares no day with any anchor,
        // so the same-day channel must not pick it either.
        const tied = [
            record('a1', 'Hit A1', ['A'], 7, [TODAY], NOW),
            record('a2', 'Hit A2', ['B'], 6, [TODAY - 1], NOW - MINUTE),
            record('a3', 'Hit A3', ['C'], 5, [TODAY - 2], NOW - 2 * MINUTE),
            record('a4', 'Hit A4', ['D'], 4, [TODAY - 3], NOW - 3 * MINUTE),
            record('x1', 'Hit X1', ['X'], 3, [TODAY - 4], NOW - 4 * MINUTE),
            record('x2', 'Deep X2', ['X'], 3, [TODAY - 5], NOW - 5 * MINUTE),
            record('a5', 'Hit A5', ['E'], 2, [TODAY - 6], NOW - 6 * MINUTE),
        ];
        expect(computeRecommendations(tied)).toEqual([]);
    });

    it('says nothing when nothing was listened to', () => {
        expect(computeRecommendations([])).toEqual([]);
        expect(frequentSongs([])).toEqual([]);
    });
});

describe('frequentSongs', () => {
    it('ranks the most-listened songs first for the automatic playlist', () => {
        expect(frequentSongs(records()).map(entry => String(entry.id))).toEqual(['a1', 'b1', 'e1', 'f1', 'g1', 'a2', 'c1', 'b2', 'd1']);
    });

    it('caps the playlist at the limit it is given', () => {
        expect(frequentSongs(records(), 2).map(entry => String(entry.id))).toEqual(['a1', 'b1']);
    });
});
