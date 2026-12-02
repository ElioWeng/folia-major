import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SongResult } from '@/types';
import type { ListeningRecord } from '@/components/app/home/explore/recentPlays';
import { listenerDayOf } from '@/components/app/home/explore/recentPlays';
import { computeListeningStats, mergeListeningRecords } from '@/components/playback-history/listeningStats';

// test/unit/playback-history/listeningStats.test.ts — 听歌统计的算术：固定的一份收听记录算出
// 可预期的总数、常听歌手与歌曲、按已知时长估算的听歌时长、最近 7 天的每日收听，以及几份来源
// 的记录合成一份。

const NOW = Date.parse('2026-10-07T10:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const TODAY = listenerDayOf(NOW);

const song = (id: string, artists: string[], durationMs: number): SongResult => ({
    id, name: `Song ${id}`,
    artists: artists.map(name => ({ id: name, name })),
    album: { id: '', name: '' }, durationMs,
    sourceRef: { kind: 'online', providerId: 'ytm', mediaId: id },
} as unknown as SongResult);
const record = (
    id: string, artists: string[], durationMs: number, listenings: number,
    days: [number, number][], lastPlayedAt: number,
): ListeningRecord => ({
    song: song(id, artists, durationMs),
    lastPlayedAt,
    listenings,
    days: days.map(([day, count]) => ({ day, listenings: count })),
});

// s1、s2 是歌手 A 的歌，s3 是歌手 B 的，s4 是 B 与 C 合唱的，s5 只放过没听够。
const records = (): ListeningRecord[] => [
    record('s1', ['A'], 200 * 1000, 5, [[TODAY, 3], [TODAY - 1, 2]], NOW),
    record('s2', ['A'], 180 * 1000, 3, [[TODAY, 3]], NOW - MINUTE),
    record('s3', ['B'], 0, 2, [[TODAY - 1, 2]], NOW - 2 * MINUTE),
    record('s4', ['B', 'C'], 240 * 1000, 1, [[TODAY - 2, 1]], NOW - 3 * MINUTE),
    record('s5', ['B'], 200 * 1000, 0, [], NOW - 4 * MINUTE),
];

describe('listening stats', () => {
    beforeEach(() => {
        vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(0);
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('adds up plays, listenings and the estimated listening time from known durations', () => {
        const stats = computeListeningStats(records(), NOW);
        expect(stats.windowDays).toBe(30);
        expect(stats.songsPlayed).toBe(5);
        expect(stats.totalListenings).toBe(11);
        // 只有 s1、s2、s4 有已知时长且被收听过：5×200s + 3×180s + 1×240s。
        expect(stats.listeningMs).toBe((5 * 200 + 3 * 180 + 1 * 240) * 1000);
        expect(stats.songsWithDuration).toBe(3);
        expect(stats.artistCount).toBe(3);
    });

    it('counts no listening time when every listened song has an unknown length', () => {
        const unknown = [
            record('s1', ['A'], 0, 2, [[TODAY, 2]], NOW),
            record('s2', ['B'], 0, 1, [[TODAY, 1]], NOW - MINUTE),
        ];
        const stats = computeListeningStats(unknown, NOW);
        expect(stats.totalListenings).toBe(3);
        expect(stats.listeningMs).toBe(0);
        expect(stats.songsWithDuration).toBe(0);
    });

    it('ranks artists by listenings and counts each artist once per song', () => {
        const stats = computeListeningStats(records(), NOW);
        expect(stats.topArtists).toEqual([
            { name: 'A', listenings: 8, songs: 2 },
            { name: 'B', listenings: 3, songs: 2 },
            { name: 'C', listenings: 1, songs: 1 },
        ]);
    });

    it('ranks songs by listenings and leaves out songs never listened to', () => {
        const stats = computeListeningStats(records(), NOW);
        expect(stats.topSongs.map(entry => [String(entry.song.id), entry.listenings])).toEqual([
            ['s1', 5], ['s2', 3], ['s3', 2], ['s4', 1],
        ]);
    });

    it('counts listenings per listener day for the last seven days, oldest first', () => {
        const stats = computeListeningStats(records(), NOW);
        expect(stats.daily.map(entry => [entry.day, entry.listenings])).toEqual([
            [TODAY - 6, 0], [TODAY - 5, 0], [TODAY - 4, 0], [TODAY - 3, 0],
            [TODAY - 2, 1], [TODAY - 1, 4], [TODAY, 6],
        ]);
        expect(stats.daily[6].start).toBeGreaterThan(stats.daily[5].start);
    });

    it('says nothing when nothing was listened to', () => {
        const stats = computeListeningStats([], NOW);
        expect(stats.totalListenings).toBe(0);
        expect(stats.topArtists).toEqual([]);
        expect(stats.topSongs).toEqual([]);
        expect(stats.daily.every(entry => entry.listenings === 0)).toBe(true);
    });
});

describe('mergeListeningRecords', () => {
    it('adds up one song kept under two scopes, keeping the later play', () => {
        const one = record('s1', ['A'], 200 * 1000, 2, [[TODAY, 2]], NOW - DAY);
        const other = record('s1', ['A'], 200 * 1000, 3, [[TODAY, 1], [TODAY - 1, 2]], NOW);
        const merged = mergeListeningRecords([[one], [other]]);
        expect(merged).toHaveLength(1);
        expect(merged[0].listenings).toBe(5);
        expect(merged[0].lastPlayedAt).toBe(NOW);
        expect(merged[0].days).toEqual([{ day: TODAY, listenings: 3 }, { day: TODAY - 1, listenings: 2 }]);
    });

    it('keeps different songs apart, newest first', () => {
        const merged = mergeListeningRecords([
            [record('s1', ['A'], 0, 1, [[TODAY, 1]], NOW - DAY)],
            [record('s2', ['B'], 0, 1, [[TODAY, 1]], NOW)],
        ]);
        expect(merged.map(entry => String(entry.song.id))).toEqual(['s2', 's1']);
    });
});
