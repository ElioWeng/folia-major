import { describe, expect, it } from 'vitest';
import { buildKugouLyricSearchQuery, buildLyricSearchQuery, getTitlePrefixArtist, normalizeSongTitleForLyricSearch } from '@/utils/lyrics/searchQuery';

// test/unit/lyrics/searchQuery.test.ts
// Covers lyric search query construction edge cases.

describe('buildLyricSearchQuery', () => {
    it('trims noisy tail content from very long album names', () => {
        const query = buildLyricSearchQuery(
            'SAKURAスキップ',
            '高田憂希/山口愛/戸田めぐみ/竹尾歩美',
            'TVアニメ「NEW GAME!」オープニングテーマ「SAKURAステップ」 歌：fourfolium（高田憂希／山口愛／戸田めぐみ／竹尾歩美） ※読み：fourfolium＝フォーフォリウム'
        );

        expect(query).toBe('SAKURAスキップ - 高田憂希/山口愛/戸田めぐみ/竹尾歩美 - TVアニメ「NEW GAME!」オープニングテーマ「SAKURAステップ」');
    });

    it('keeps normal album names unchanged', () => {
        expect(buildLyricSearchQuery('Night of Bloom', 'Kirara Magic/Xomu/nayuta', 'Night of Bloom'))
            .toBe('Night of Bloom - Kirara Magic/Xomu/nayuta - Night of Bloom');
    });

    it('removes a duplicated provider artist prefix before building the query', () => {
        expect(buildLyricSearchQuery(
            'HOYO-MiX、AURORA - 挪德卡莱 Nod-Krai',
            'HOYO-MiX, AURORA',
            '原神-幽暮衬映之月 Outside It Is Growing Dark',
        )).toBe('挪德卡莱 Nod-Krai - HOYO-MiX, AURORA - 原神-幽暮衬映之月 Outside It Is Growing Dark');
    });

    it('does not remove a title prefix that is not the supplied artist', () => {
        expect(normalizeSongTitleForLyricSearch('Part I - Nod-Krai', 'HOYO-MiX')).toBe('Part I - Nod-Krai');
    });

    // A video title names the video, not the song: the artist prefix and the trailing video
    // note are both stripped for the lyric query, so the matcher asks for the song itself.
    it('cleans a video title to the song title for the lyric query', () => {
        expect(normalizeSongTitleForLyricSearch('Rick Astley - Never Gonna Give You Up (Official Video)', 'Rick Astley'))
            .toBe('Never Gonna Give You Up');
        expect(buildLyricSearchQuery('Rick Astley - Never Gonna Give You Up (Official Video)', 'Rick Astley'))
            .toBe('Never Gonna Give You Up - Rick Astley');
        expect(normalizeSongTitleForLyricSearch('Rick Astley - Never Gonna Give You Up (Official Music Video)', 'Rick Astley'))
            .toBe('Never Gonna Give You Up');
        expect(normalizeSongTitleForLyricSearch('Rick Astley - Never Gonna Give You Up [Official Video]', 'Rick Astley'))
            .toBe('Never Gonna Give You Up');
        expect(normalizeSongTitleForLyricSearch('Rick Astley - Never Gonna Give You Up（官方视频）', 'Rick Astley'))
            .toBe('Never Gonna Give You Up');
        expect(normalizeSongTitleForLyricSearch('Rick Astley - Never Gonna Give You Up - Official Video', 'Rick Astley'))
            .toBe('Never Gonna Give You Up');
    });

    // A version marker is part of the song, not a video note: it survives the cleaning, so a
    // DJ/remix version is still only ever matched to its own version's lyrics.
    it('keeps a DJ/remix version marker when cleaning a video title', () => {
        expect(normalizeSongTitleForLyricSearch('Rick Astley - Never Gonna Give You Up (DJ Mix)', 'Rick Astley'))
            .toBe('Never Gonna Give You Up (DJ Mix)');
        expect(normalizeSongTitleForLyricSearch('Artist - Song Title (DJ版)', 'Artist'))
            .toBe('Song Title (DJ版)');
        expect(normalizeSongTitleForLyricSearch('Song Title - DJ Mix', 'Artist'))
            .toBe('Song Title - DJ Mix');
        expect(normalizeSongTitleForLyricSearch('光年之外 (DJ版)', 'G.E.M. 邓紫棋'))
            .toBe('光年之外 (DJ版)');
    });
});

describe('getTitlePrefixArtist', () => {
    it('takes the artist from a "Artist - Title" video title', () => {
        expect(getTitlePrefixArtist('Rick Astley - Never Gonna Give You Up (Official Video)')).toBe('Rick Astley');
    });

    it('answers null where there is no artist prefix to take', () => {
        expect(getTitlePrefixArtist('Never Gonna Give You Up')).toBeNull();
        expect(getTitlePrefixArtist(' - Never Gonna Give You Up')).toBeNull();
        expect(getTitlePrefixArtist('Rick Astley - ')).toBeNull();
        expect(getTitlePrefixArtist(null)).toBeNull();
    });
});

describe('buildKugouLyricSearchQuery', () => {
    it('uses only the title segment from structured metadata queries', () => {
        expect(buildKugouLyricSearchQuery(
            'SAKURAスキップ - 高田憂希/山口愛/戸田めぐみ/竹尾歩美 - TVアニメ「NEW GAME!」オープニングテーマ「SAKURAステップ」'
        )).toBe('SAKURAスキップ');
    });

    it('keeps unstructured manual keywords unchanged', () => {
        expect(buildKugouLyricSearchQuery('SAKURAスキップ fourfolium')).toBe('SAKURAスキップ fourfolium');
    });
});
