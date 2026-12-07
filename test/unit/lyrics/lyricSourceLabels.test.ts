import { describe, expect, it } from 'vitest';
import i18n from '@/i18n/config';
import { getDisplayedLyricSourceLabel, getLyricProviderLabel, getOnlineLyricSourceLabel, getSongNativeLyricProviderSource } from '@/utils/lyrics/lyricSourceLabels';

// test/unit/lyrics/lyricSourceLabels.test.ts

describe('getSongNativeLyricProviderSource', () => {
    it('uses the online playback provider as the native lyric source', () => {
        expect(getSongNativeLyricProviderSource({
            sourceRef: { kind: 'online', providerId: 'kugou', mediaId: 'HASH' },
        })).toBe('kugou');
        expect(getSongNativeLyricProviderSource({
            sourceRef: { kind: 'online', providerId: 'netease', mediaId: '1' },
        })).toBe('netease');
    });

    it('does not invent a lyric source for unrelated playback providers', () => {
        expect(getSongNativeLyricProviderSource({
            sourceRef: { kind: 'online', providerId: 'future-provider', mediaId: '1' },
        })).toBeUndefined();
    });
});

describe('getOnlineLyricSourceLabel', () => {
    const ytmSong = { sourceRef: { kind: 'online' as const, providerId: 'ytm', mediaId: 'm9SMT5ipbxk' } };
    const qqSong = { sourceRef: { kind: 'online' as const, providerId: 'qq', mediaId: '1' } };

    it('names the platform the lyrics were matched from', () => {
        expect(getOnlineLyricSourceLabel(ytmSong, { matchedLyricsSource: 'qq' }, 'YT Music')).toBe(getLyricProviderLabel('qq'));
        expect(getOnlineLyricSourceLabel(ytmSong, { matchedLyricsSource: 'amll', matchedLyricsProviderPlatform: 'ncm' }, 'YT Music'))
            .toBe(getLyricProviderLabel('amll', 'ncm'));
    });

    // Without a match the lyrics on screen are the song's own platform's, not NetEase's.
    it('names the song\'s own platform when nothing was matched', () => {
        expect(getOnlineLyricSourceLabel(ytmSong, null, 'YT Music')).toBe('YT Music');
        expect(getOnlineLyricSourceLabel(ytmSong, {}, 'YT Music')).toBe('YT Music');
        expect(getOnlineLyricSourceLabel(ytmSong, null, 'YT Music')).not.toBe(getLyricProviderLabel('netease'));
        expect(getOnlineLyricSourceLabel(qqSong, null, 'QQ')).toBe(getLyricProviderLabel('qq'));
    });

    // A platform with no lyrics endpoint of its own is not a lyric source: with nothing
    // matched, the label says there is no source rather than naming the playback platform.
    it('does not name a platform with no lyrics of its own as the lyric source', () => {
        const youtubeSong = { sourceRef: { kind: 'online' as const, providerId: 'youtube', mediaId: 'dQw4w9WgXcQ' } };
        expect(getOnlineLyricSourceLabel(youtubeSong, null, 'YouTube')).toBe(i18n.t('localMusic.statusNone'));
        expect(getOnlineLyricSourceLabel(youtubeSong, {}, 'YouTube')).toBe(i18n.t('localMusic.statusNone'));
        expect(getOnlineLyricSourceLabel(youtubeSong, { matchedLyricsSource: 'lrclib' }, 'YouTube'))
            .toBe(getLyricProviderLabel('lrclib'));
    });
});

describe('getDisplayedLyricSourceLabel', () => {
    const youtubeSong = { sourceRef: { kind: 'online' as const, providerId: 'youtube', mediaId: 'dQw4w9WgXcQ' } };
    const neteaseSong = { sourceRef: { kind: 'online' as const, providerId: 'netease', mediaId: '1' } };

    it('names the source a cross-source match supplied', () => {
        expect(getDisplayedLyricSourceLabel({
            ...youtubeSong,
            onlineLyricsState: { lyricsSource: 'online', hasOnlineOverride: true, matchedLyricsSource: 'lrclib' },
        })).toBe(getLyricProviderLabel('lrclib'));
        expect(getDisplayedLyricSourceLabel({
            ...youtubeSong,
            onlineLyricsState: { lyricsSource: 'online', hasOnlineOverride: true, matchedLyricsSource: 'amll', matchedLyricsProviderPlatform: 'ncm' },
        })).toBe(getLyricProviderLabel('amll', 'ncm'));
    });

    it('names the song\'s own platform when its lyrics are its own', () => {
        expect(getDisplayedLyricSourceLabel(neteaseSong)).toBe(getLyricProviderLabel('netease'));
    });

    it('says nothing for imported lyrics, or where there is no lyric source at all', () => {
        expect(getDisplayedLyricSourceLabel({
            ...neteaseSong,
            onlineLyricsState: { lyricsSource: 'imported', importedLyrics: { lines: [], isWordByWord: false } },
        })).toBeNull();
        expect(getDisplayedLyricSourceLabel(youtubeSong)).toBeNull();
    });
});
