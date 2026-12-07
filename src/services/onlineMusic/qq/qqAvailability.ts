import type { SongResult, UnifiedSong } from '../../../types';
import type { PlaybackStatus, ProviderSongAvailability, ProviderSongReplacement } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';
import { normalizeQqSong, qqSongMidOf } from './qqNormalize';
import { hasUsableQqSession, requestQq } from './qqTransport';

// src/services/onlineMusic/qq/qqAvailability.ts
// QQ 歌曲的静态可用性（playback.getAvailability）与下架歌的替代版本（playback.getReplacement）。会员、地区这些限制
// 照旧在播放时才知道，这里一律 unknown；一次播放失败也不回写到这里。行标签的会员标记
// （playback.getPlaybackStatus）也不凭上游条目自带的 `pay.pay_play`（1 = 播放要会员）说：那是歌本身的属性，
// 不是这个账号这一次能不能放整首，后端也会给标记歌发整首地址；整首还是试听、没地址是不是因为会员，只在真正
// 要到音频时才知道，由 getAudioSource 记下，共享的解析器再读回来。

const fieldOf = (value: unknown, key: string): unknown => (
    value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>)[key] : undefined
);

/**
 * 歌曲级的静态可用性。下架只认 QQ 歌曲条目的 `action.switch` bit 27（`0x8000000`，qqNormalize 记成
 * providerData.takenDown）：官方各端都放不了（下架，多数只剩 MV）的歌才有，可播的歌都没有。每次交回同样的对象：
 * 宿主画行时就问（热路径），每个对象只转一次形状。
 */
const qqSongAvailabilityOf = (): ((song: SongResult) => ProviderSongAvailability) => {
    const takenDown: ProviderSongAvailability = { state: 'unavailable', reason: 'taken-down' };
    const unknown: ProviderSongAvailability = { state: 'unknown' };
    return song => (song.sourceRef?.kind === 'online' && song.sourceRef.providerId === 'qq'
        && song.sourceRef.providerData?.takenDown === true ? takenDown : unknown);
};

export const qqSongAvailability = qqSongAvailabilityOf();

/**
 * 这首歌要不要会员才能听整首，搜索时从正规化时存下的 `pay.pay_play` 标记读不出来：1 = 播放
 * 要会员只是歌本身的属性，不是这个账号这一次能不能放整首——后端也会给标记歌发整首地址。
 * 所以这里不凭标记说 'premium-required'（null，落回默认，不猜）；整首还是试听、没地址是不是
 * 因为会员，只在真正要到音频时才知道，由 getAudioSource 在 qqProvider 里记下，共享的解析器
 * 再读回来。没存下标记同样不知道，也是 null。
 */
export const getQqSongPlaybackStatus = (): PlaybackStatus | null => null;

const MID_PATTERN = /^[A-Za-z0-9]{1,64}$/;

/**
 * 下架的歌找一个能放的其他版本（后端 `/song/replacement`，3.3.6 起有，要会话；3.3.9 起下架的歌也会找）。后端以真拿到
 * 链接为准，回包不带链接，播放照常走 getAudioSource。没会话、旧后端（404）、没有能放的版本都回 null；其他失败照抛，
 * 宿主据此说「查不到替代」，而不是「没有替代」。
 */
export const getQqSongReplacement = async (
    song: SongResult,
): Promise<ProviderSongReplacement | null> => {
    const mid = qqSongMidOf(song);
    if (!MID_PATTERN.test(mid) || !hasUsableQqSession()) return null;
    let response: unknown;
    try {
        response = await requestQq('song_replacement', { mid });
    } catch (error) {
        if (error instanceof OnlineProviderError && error.code === 'unsupported') return null;
        throw error;
    }
    const replacement = fieldOf(response, 'song');
    if (!replacement || typeof replacement !== 'object') {
        const reason = fieldOf(response, 'reason');
        console.info('[QQProvider] replacement:none', { reason: typeof reason === 'string' ? reason : undefined });
        return null;
    }
    const found: UnifiedSong = normalizeQqSong(replacement);
    // 后端跳过了原曲；回来的还是同一首就当没有。
    if (!qqSongMidOf(found) || qqSongMidOf(found) === mid) return null;
    const rawLabel = fieldOf(response, 'label');
    const label = typeof rawLabel === 'string' && rawLabel.trim() ? rawLabel.trim() : undefined;
    console.info('[QQProvider] replacement:found', { labeled: Boolean(label) });
    return { song: found, ...(label ? { label } : {}) };
};
