import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SongResult } from '@/types';
import { DAY_BEGINS_HOUR, listenerDayOf, listenerDayStart, listeningRecordsOf, noteSongListened, noteSongPlayed, resetRecentPlays } from '@/components/app/home/explore/recentPlays';

// test/unit/playback-history/listeningRecords.test.ts — 收听记录的读法：每首歌在保留的 30 天里
// 被收听了几次、在哪几个听者日上，只放过没听够的不计收听，以及听者日的编号与本地 04:00 的换算。

const song = (id: string, extra: Partial<SongResult> = {}): SongResult => ({
    id, name: `Song ${id}`, artists: [], album: { id: '', name: '' }, durationMs: 0,
    sourceRef: { kind: 'online', providerId: 'ytm', mediaId: id }, ...extra,
} as unknown as SongResult);
const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const SONG_MS = 4 * MINUTE;
const START = Date.parse('2026-10-07T10:00:00Z');
const TODAY = Math.floor((START - DAY_BEGINS_HOUR * 60 * 60 * 1000) / DAY);

describe('listening records', () => {
    const storage = { getItem: vi.fn<(key: string) => string | null>(), setItem: vi.fn<(key: string, value: string) => void>() };

    beforeEach(() => {
        vi.resetAllMocks();
        vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(0);
        vi.useFakeTimers();
        vi.setSystemTime(START);
        storage.getItem.mockReturnValue(null);
        vi.stubGlobal('localStorage', storage);
        resetRecentPlays();
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('counts listenings by listener day and keeps a song that was only played', () => {
        const listen = (id: string) => {
            noteSongPlayed(song(id), 'me');
            noteSongListened(song(id), 'me', SONG_MS, false);
        };
        listen('a');
        vi.advanceTimersByTime(5 * MINUTE);
        listen('a');
        noteSongPlayed(song('b'), 'me');
        vi.advanceTimersByTime(DAY);
        listen('a');
        const scope = { kind: 'online', providerId: 'ytm', accountId: 'me' } as const;
        const records = listeningRecordsOf(scope);
        expect(records.map(record => record.song.id)).toEqual(['a', 'b']);
        const a = records[0];
        expect(a.listenings).toBe(3);
        expect(a.days).toEqual([{ day: TODAY + 1, listenings: 1 }, { day: TODAY, listenings: 2 }]);
        expect(a.lastPlayedAt).toBe(START + DAY + 5 * MINUTE);
        const b = records[1];
        expect(b.listenings).toBe(0);
        expect(b.days).toEqual([]);
    });

    it('refreshes the last-played time when the newest song is played again', () => {
        noteSongPlayed(song('a'), 'me');
        noteSongListened(song('a'), 'me', SONG_MS, false);
        const scope = { kind: 'online', providerId: 'ytm', accountId: 'me' } as const;
        expect(listeningRecordsOf(scope)[0].lastPlayedAt).toBe(START);
        // Played again, with no new listening: the shortcut in `note` only moves its time in
        // place, on the same list — the cached records must still read the new time.
        vi.advanceTimersByTime(5 * MINUTE);
        noteSongPlayed(song('a'), 'me');
        const records = listeningRecordsOf(scope);
        expect(records[0].lastPlayedAt).toBe(START + 5 * MINUTE);
        expect(records[0].listenings).toBe(1);
    });

    it('forgets songs not played in the last thirty days', () => {
        noteSongPlayed(song('a'), 'me');
        noteSongListened(song('a'), 'me', SONG_MS, false);
        vi.advanceTimersByTime(31 * DAY);
        const scope = { kind: 'online', providerId: 'ytm', accountId: 'me' } as const;
        expect(listeningRecordsOf(scope)).toEqual([]);
    });

    it('turns a listener day number back into 04:00 local time of that day', () => {
        const start = listenerDayStart(TODAY);
        expect(new Date(start).getUTCHours()).toBe(DAY_BEGINS_HOUR);
        expect(listenerDayOf(start)).toBe(TODAY);
        expect(listenerDayOf(start + 23 * 60 * 60 * 1000)).toBe(TODAY);
        expect(listenerDayOf(start - 1)).toBe(TODAY - 1);
    });
});
