import i18n from '../../i18n/config';
import type { AmllDbPlatform, LyricProviderSource, SongResult } from '../../types';
import { getOnlineMusicProvider } from '../../services/onlineMusic/providerRegistry';
import { getLyricSource, getPlatformLyricSource, isLyricProviderSource } from './lyricSources';

// src/utils/lyrics/lyricSourceLabels.ts

// A lyric choice stored before sources had names is NetEase's. A stored name that no source has
// is shown the same way.
const UNNAMED_CHOICE_SOURCE: LyricProviderSource = 'netease';

const getSourceName = (source: LyricProviderSource | undefined): string => (
    i18n.t(getLyricSource(isLyricProviderSource(source) ? source : UNNAMED_CHOICE_SOURCE).labelKey)
);

export const getAmllDbPlatformLabel = (platform?: AmllDbPlatform | null): string => (
    getSourceName(platform === 'qq' ? 'qq' : 'netease')
);

export const getLyricProviderLabel = (
    source: LyricProviderSource | undefined,
    platform?: AmllDbPlatform | null,
): string => {
    if (source === 'amll' && platform) {
        return `${getSourceName(source)} · ${getAmllDbPlatformLabel(platform)}`;
    }
    return getSourceName(source);
};

export const getLyricProviderPreferenceLabel = (source: LyricProviderSource): string => getSourceName(source);

export const getSongNativeLyricProviderSource = (
    song?: Pick<SongResult, 'sourceRef'> | null,
): LyricProviderSource | undefined => (
    getPlatformLyricSource(song?.sourceRef?.kind === 'online' ? song.sourceRef.providerId : undefined)?.id
);

// 在线歌曲「在线」歌词的来源名：存了匹配就是匹配到的来源；没有匹配时就是歌曲所在平台自己的歌词，
// 平台不在歌词来源列表里、但自己有歌词（波点、YouTube Music）则用调用方给的平台名；平台自己
// 没有歌词、又没有匹配时，还没有任何歌词来源，就说“无”，而不把播放平台说成歌词来源：一个
// 没有歌词接口的平台不是歌词的来源。
export const getOnlineLyricSourceLabel = (
    song: Pick<SongResult, 'sourceRef'> | null | undefined,
    matched: { matchedLyricsSource?: LyricProviderSource; matchedLyricsProviderPlatform?: AmllDbPlatform | null } | null | undefined,
    providerLabel: string,
): string => {
    const source = matched?.matchedLyricsSource ?? getSongNativeLyricProviderSource(song);
    if (source) return getLyricProviderLabel(source, matched?.matchedLyricsProviderPlatform);
    const providerId = song?.sourceRef?.kind === 'online' ? song.sourceRef.providerId : undefined;
    if (providerId && getOnlineMusicProvider(providerId)?.lyrics) return providerLabel;
    return i18n.t('localMusic.statusNone');
};

// 同步歌词面板里正显示的歌词的来源名：匹配到的来源优先，其次是歌曲所在平台自己的歌词；
// 导入的歌词不是在线歌词，没有在线来源可标；两者都没有时（播放平台自己没有歌词、又没有匹配）
// 不标来源，而不是把播放平台说成来源。
export const getDisplayedLyricSourceLabel = (
    song: Pick<SongResult, 'sourceRef' | 'onlineLyricsState'> | null | undefined,
): string | null => {
    const matched = song?.onlineLyricsState;
    if (matched?.lyricsSource === 'imported') return null;
    if (matched?.matchedLyricsSource) {
        return getLyricProviderLabel(matched.matchedLyricsSource, matched.matchedLyricsProviderPlatform);
    }
    const native = getSongNativeLyricProviderSource(song);
    return native ? getLyricProviderLabel(native) : null;
};
