import type { SongResult } from '../../types';
import { getProviderSongMetadata } from '../../services/onlineMusic/songMetadata';
import { getPlaybackSongKey } from '../../utils/appPlaybackGuards';
import type { ListeningRecord } from '../app/home/explore/recentPlays';
import { listenerDayOf, listenerDayStart } from '../app/home/explore/recentPlays';

// src/components/playback-history/listeningStats.ts
// 听歌统计的纯函数：从真实的本地播放记录（home/explore/recentPlays.ts 的收听记录，各来源
// 合并后的那一份）算出最近 30 天的统计——放过的歌、收听次数、常听歌手与歌曲、按已知时长估算的
// 听歌时长、最近 7 个听者日的每日收听。不读 store、不碰 DOM、不编造数字：没有收听就没有统计。

/** 统计看的窗口：收听记录保留的三十天。 */
export const LISTENING_STATS_WINDOW_DAYS = 30;
/** 列出的常听歌手。 */
export const TOP_ARTISTS_COUNT = 5;
/** 列出的常听歌曲。 */
export const TOP_SONGS_COUNT = 10;
/** 每日收听看的听者日数（含今天）。 */
export const DAILY_DAYS_COUNT = 7;

export type TopArtist = {
    /** 歌手名。 */
    name: string;
    /** 这位歌手的歌一共被收听了几次。 */
    listenings: number;
    /** 这位歌手被收听过的歌有几首。 */
    songs: number;
};

export type TopSong = {
    song: SongResult;
    listenings: number;
};

export type DailyListenings = {
    /** 听者日的编号。 */
    day: number;
    /** 这一天本地 04:00 的时间戳（作标签用）。 */
    start: number;
    listenings: number;
};

export type ListeningStats = {
    /** 统计的窗口（天）。 */
    windowDays: number;
    /** 窗口内放过的歌（去重后）。 */
    songsPlayed: number;
    /** 窗口内的收听总次数。 */
    totalListenings: number;
    /** 按已知时长的歌估算的收听时长（毫秒）：时长未知的歌不计入。 */
    listeningMs: number;
    /** 计入时长估算的歌有几首。 */
    songsWithDuration: number;
    /** 有收听的歌手有几位。 */
    artistCount: number;
    topArtists: TopArtist[];
    topSongs: TopSong[];
    /** 最近几天的每日收听，旧的在前。 */
    daily: DailyListenings[];
};

const byListeningsThenPlayed = (one: { listenings: number; lastPlayedAt: number }, other: { listenings: number; lastPlayedAt: number }): number => (
    other.listenings - one.listenings || other.lastPlayedAt - one.lastPlayedAt
);

/** 一首歌的歌手名（去重、去空白）：合唱的歌算到每一位歌手头上。 */
export const listeningArtistNames = (song: SongResult): string[] => {
    const names = new Set<string>();
    for (const artist of getProviderSongMetadata(song).artists) {
        const name = artist.name.trim();
        if (name) names.add(name);
    }
    return [...names];
};

/**
 * 几份来源的收听记录合成一份：同一首（同一个播放键）只留一条，收听次数与按日的计次相加，
 * 最后一次播放取最晚的、歌取最晚那条的。新的在前。
 */
export const mergeListeningRecords = (lists: readonly (readonly ListeningRecord[])[]): ListeningRecord[] => {
    const merged = new Map<string, { song: SongResult; lastPlayedAt: number; listenings: number; days: Map<number, number> }>();
    for (const list of lists) {
        for (const record of list) {
            const key = getPlaybackSongKey(record.song);
            const kept = merged.get(key);
            if (!kept) {
                merged.set(key, {
                    song: record.song,
                    lastPlayedAt: record.lastPlayedAt,
                    listenings: record.listenings,
                    days: new Map(record.days.map(entry => [entry.day, entry.listenings])),
                });
                continue;
            }
            if (record.lastPlayedAt >= kept.lastPlayedAt) {
                kept.song = record.song;
                kept.lastPlayedAt = record.lastPlayedAt;
            }
            kept.listenings += record.listenings;
            for (const entry of record.days) {
                kept.days.set(entry.day, (kept.days.get(entry.day) ?? 0) + entry.listenings);
            }
        }
    }
    return [...merged.values()]
        .map(entry => ({
            song: entry.song,
            lastPlayedAt: entry.lastPlayedAt,
            listenings: entry.listenings,
            days: [...entry.days].map(([day, listenings]) => ({ day, listenings })).sort((one, other) => other.day - one.day),
        }))
        .sort((one, other) => other.lastPlayedAt - one.lastPlayedAt);
};

/** 从收听记录算出听歌统计。没有收听时各项都是空或零，不编数字。 */
export const computeListeningStats = (records: readonly ListeningRecord[], now: number): ListeningStats => {
    const listened = records.filter(record => record.listenings > 0);
    const totalListenings = listened.reduce((sum, record) => sum + record.listenings, 0);
    let listeningMs = 0;
    let songsWithDuration = 0;
    for (const record of listened) {
        const durationMs = getProviderSongMetadata(record.song).durationMs;
        if (durationMs > 0) {
            listeningMs += record.listenings * durationMs;
            songsWithDuration += 1;
        }
    }
    const artists = new Map<string, { listenings: number; songs: Set<string> }>();
    for (const record of listened) {
        for (const name of listeningArtistNames(record.song)) {
            const kept = artists.get(name) ?? { listenings: 0, songs: new Set<string>() };
            kept.listenings += record.listenings;
            kept.songs.add(getPlaybackSongKey(record.song));
            artists.set(name, kept);
        }
    }
    const topArtists: TopArtist[] = [...artists.entries()]
        .map(([name, kept]) => ({ name, listenings: kept.listenings, songs: kept.songs.size }))
        .sort((one, other) => other.listenings - one.listenings || other.songs - one.songs || (one.name < other.name ? -1 : one.name > other.name ? 1 : 0))
        .slice(0, TOP_ARTISTS_COUNT);
    const topSongs: TopSong[] = [...listened]
        .sort(byListeningsThenPlayed)
        .slice(0, TOP_SONGS_COUNT)
        .map(record => ({ song: record.song, listenings: record.listenings }));
    const today = listenerDayOf(now);
    const daily: DailyListenings[] = Array.from({ length: DAILY_DAYS_COUNT }, (_, index) => {
        const day = today - (DAILY_DAYS_COUNT - 1 - index);
        return {
            day,
            start: listenerDayStart(day),
            listenings: listened.reduce((sum, record) => sum + (record.days.find(entry => entry.day === day)?.listenings ?? 0), 0),
        };
    });
    return {
        windowDays: LISTENING_STATS_WINDOW_DAYS,
        songsPlayed: records.length,
        totalListenings,
        listeningMs,
        songsWithDuration,
        artistCount: artists.size,
        topArtists,
        topSongs,
        daily,
    };
};
