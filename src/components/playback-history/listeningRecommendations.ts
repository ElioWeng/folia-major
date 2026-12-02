import type { SongResult } from '../../types';
import { getPlaybackSongKey } from '../../utils/appPlaybackGuards';
import type { ListeningRecord } from '../app/home/explore/recentPlays';
import { listeningArtistNames } from './listeningStats';

// src/components/playback-history/listeningRecommendations.ts
// 智能推荐的纯函数：只从真实的本地收听记录算，不编造理由。
// 同歌手：常听歌手的其他歌（听得比那位歌手的代表作少的那几首），理由指着那首代表作；
// 同日共听：常和一首常听的歌在同一天听到的歌，理由指着那首歌与共听的天数。
// 「最近常听」自动歌单：按收听次数排的前 20 首常听的歌，界面直接拿它播放或入队。

/** 一次给出的推荐上限。 */
export const RECOMMENDATION_LIMIT = 10;
/** 「最近常听」自动歌单的上限。 */
export const FREQUENT_SONGS_LIMIT = 20;
/** 作推荐锚点的常听歌曲数。 */
const ANCHOR_SONGS_COUNT = 5;

export type RecommendationReason =
    | { kind: 'sameArtist'; artist: string; anchorSongName: string }
    | { kind: 'sameDay'; anchorSongName: string; sharedDays: number };

export type SongRecommendation = {
    song: SongResult;
    reason: RecommendationReason;
};

const byListeningsThenPlayed = (one: ListeningRecord, other: ListeningRecord): number => (
    other.listenings - one.listenings || other.lastPlayedAt - one.lastPlayedAt
);

/** 按收听次数排的前几首常听的歌：最近常听自动歌单的内容。 */
export const frequentSongs = (records: readonly ListeningRecord[], limit: number = FREQUENT_SONGS_LIMIT): SongResult[] => (
    [...records].filter(record => record.listenings > 0).sort(byListeningsThenPlayed).slice(0, limit).map(record => record.song)
);

/**
 * 从收听记录算推荐。锚点是收听最多的几首歌：同歌手先按锚点顺序、每位歌手取听得最多的一首
 * 没推过的歌；不够时按同日共听补——共听天数多、在先，理由都指着锚点那首歌。
 */
export const computeRecommendations = (records: readonly ListeningRecord[], limit: number = RECOMMENDATION_LIMIT): SongRecommendation[] => {
    const listened = [...records].filter(record => record.listenings > 0).sort(byListeningsThenPlayed);
    if (listened.length === 0) return [];
    const anchors = listened.slice(0, ANCHOR_SONGS_COUNT);
    const anchorKeys = new Set(anchors.map(record => getPlaybackSongKey(record.song)));
    const picked = new Map<string, SongRecommendation>();
    const pick = (record: ListeningRecord, reason: RecommendationReason): void => {
        const key = getPlaybackSongKey(record.song);
        if (anchorKeys.has(key) || picked.has(key)) return;
        picked.set(key, { song: record.song, reason });
    };
    // 同歌手：每位锚点、每位歌手取听得最多的那首还没推过的歌（只推听得比锚点少的）。
    // 并列时不推是刻意的规则：听得和锚点一样多的歌不算“听得少”，不是漏推。
    for (const anchor of anchors) {
        for (const artist of listeningArtistNames(anchor.song)) {
            const best = listened.find(candidate => candidate.listenings < anchor.listenings
                && listeningArtistNames(candidate.song).includes(artist)
                && !anchorKeys.has(getPlaybackSongKey(candidate.song))
                && !picked.has(getPlaybackSongKey(candidate.song)));
            if (best) pick(best, { kind: 'sameArtist', artist, anchorSongName: anchor.song.name });
            if (picked.size >= limit) return [...picked.values()];
        }
    }
    // 同日共听：共听的天数多、在先；天数一样听得多的在先。
    const sharedDays = new Map<string, number>();
    for (const anchor of anchors) {
        const anchorDays = new Set(anchor.days.map(entry => entry.day));
        for (const candidate of listened) {
            const key = getPlaybackSongKey(candidate.song);
            if (anchorKeys.has(key) || picked.has(key)) continue;
            const shared = candidate.days.filter(entry => anchorDays.has(entry.day)).length;
            if (shared > 0) {
                const best = sharedDays.get(key);
                if (best === undefined || shared > best) sharedDays.set(key, shared);
            }
        }
    }
    const byKey = new Map(listened.map(record => [getPlaybackSongKey(record.song), record]));
    const bySharedDays = [...sharedDays.entries()]
        .map(([key, days]) => ({ record: byKey.get(key), days }))
        .filter((entry): entry is { record: ListeningRecord; days: number } => entry.record !== undefined)
        .sort((one, other) => other.days - one.days || byListeningsThenPlayed(one.record, other.record));
    // 理由指着共听天数最多的那首锚点歌。
    const anchorDays = new Map(anchors.map(anchor => [getPlaybackSongKey(anchor.song), new Set(anchor.days.map(entry => entry.day))]));
    for (const { record, days } of bySharedDays) {
        if (picked.size >= limit) break;
        let anchorName = '';
        let most = 0;
        for (const anchor of anchors) {
            const days = anchorDays.get(getPlaybackSongKey(anchor.song)) ?? new Set<number>();
            const shared = record.days.filter(entry => days.has(entry.day)).length;
            if (shared > most) {
                most = shared;
                anchorName = anchor.song.name;
            }
        }
        if (anchorName) pick(record, { kind: 'sameDay', anchorSongName: anchorName, sharedDays: days });
    }
    return [...picked.values()];
};
