import { describe, expect, it } from 'vitest';
import { calculateMatchScore, calculateMatchScoreDetails, getVersionKind, getVersionKinds, isStructuralVersionTitle, isVersionTrackTitle, normalizeLyricMatchText, stripTitleTrailingDashNote } from '@/utils/lyrics/matchScore';

// test/unit/lyrics/matchScore.test.ts

describe('calculateMatchScore', () => {
    it('keeps non-Chinese international letters while removing punctuation', () => {
        expect(normalizeLyricMatchText('さよならの夏 - Café!')).toBe('sayonarano夏 café');
        expect(normalizeLyricMatchText('안녕, мир?')).toBe('안녕 мир');
    });

    it('normalizes accidental ms * 1000 durations before scoring', () => {
        const score = calculateMatchScore(
            {
                title: 'Night of Bloom (feat. nayuta)',
                artist: 'Kirara Magic/Xomu/nayuta',
                durationMs: 286000000
            },
            {
                id: 201,
                name: 'Night of Bloom',
                artists: [
                    { id: 1, name: 'Kirara Magic' },
                    { id: 2, name: 'Xomu' },
                    { id: 3, name: 'nayuta' }
                ],
                album: { id: 1, name: 'Night of Bloom' },
                durationMs: 286000
            }
        );

        expect(score).toBeGreaterThanOrEqual(85);
    });

    it('keeps same-title same-duration candidates below the threshold when both artist and album miss', () => {
        const score = calculateMatchScore(
            {
                title: 'Night of Bloom (feat. nayuta)',
                artist: 'Kirara Magic/Xomu/nayuta',
                album: 'Night of Bloom',
                durationMs: 286000
            },
            {
                id: 202,
                name: 'Night of Bloom',
                artists: [{ id: 1, name: 'Ayrex' }],
                album: { id: 1, name: 'First Love' },
                durationMs: 286000
            }
        );

        expect(score).toBeLessThan(75);
    });

    it('allows a strong album hit to identify providers with unreliable artist fields', () => {
        const details = calculateMatchScoreDetails(
            {
                title: 'SAKURAスキップ',
                artist: '高田憂希/山口愛/戸田めぐみ/竹尾歩美',
                album: 'TVアニメ「NEW GAME!」オープニングテーマ「SAKURAステップ」',
                durationMs: 249000
            },
            {
                id: 401,
                name: 'SAKURAスキップ',
                artists: [{ id: 1, name: 'fourfolium' }],
                album: { id: 1, name: 'TVアニメ「NEW GAME!」オープニングテーマ「SAKURAステップ」' },
                durationMs: 249000
            }
        );

        expect(details.titleMatched).toBe(true);
        expect(details.artistMatched).toBe(false);
        expect(details.albumMatched).toBe(true);
        expect(details.durationMatched).toBe(true);
        expect(details.score).toBeGreaterThanOrEqual(75);
    });

    it('treats parenthesized title translations as aliases but keeps version markers significant', () => {
        const aliasDetails = calculateMatchScoreDetails(
            {
                title: 'SAKURAスキップ',
                artist: '高田憂希/山口愛/戸田めぐみ/竹尾歩美',
                album: 'TVアニメ「NEW GAME!」オープニングテーマ「SAKURAステップ」',
                durationMs: 249000
            },
            {
                id: 402,
                name: 'SAKURAスキップ (樱花跳)',
                artists: [{ id: 1, name: 'fourfolium' }],
                album: { id: 1, name: 'TVアニメ「NEW GAME!」オープニングテーマ「SAKURAステップ」' },
                durationMs: 249000
            }
        );
        const instrumentalDetails = calculateMatchScoreDetails(
            {
                title: 'SAKURAスキップ',
                artist: '高田憂希/山口愛/戸田めぐみ/竹尾歩美',
                album: 'TVアニメ「NEW GAME!」オープニングテーマ「SAKURAステップ」',
                durationMs: 249000
            },
            {
                id: 403,
                name: 'SAKURAスキップ (instrumental)',
                artists: [{ id: 1, name: 'fourfolium' }],
                album: { id: 1, name: 'TVアニメ「NEW GAME!」オープニングテーマ「SAKURAステップ」' },
                durationMs: 249000
            }
        );

        expect(aliasDetails.titleMatched).toBe(true);
        expect(aliasDetails.score).toBeGreaterThanOrEqual(75);
        expect(instrumentalDetails.score).toBeLessThan(aliasDetails.score);
    });

    it('keeps a DJ version distinct from the original instead of collapsing it', () => {
        const djTarget = {
            title: '光年之外 (DJ版)',
            artist: '邓紫棋',
            durationMs: 229224,
        };
        const originalCandidate = {
            id: 501,
            name: '光年之外',
            artists: [{ id: 1, name: '邓紫棋' }],
            album: { id: 1, name: '新的心跳' },
            durationMs: 235505,
        };
        const djCandidate = {
            id: 502,
            name: '光年之外 (DJ版)',
            artists: [{ id: 1, name: '邓紫棋' }],
            album: { id: 1, name: '新的心跳' },
            durationMs: 229224,
        };

        const originalDetails = calculateMatchScoreDetails(djTarget, originalCandidate);
        expect(originalDetails.titleMatched).toBe(false);
        expect(originalDetails.score).toBeLessThan(75);

        const djDetails = calculateMatchScoreDetails(djTarget, djCandidate);
        expect(djDetails.titleMatched).toBe(true);
        expect(djDetails.score).toBeGreaterThanOrEqual(75);
    });

    it('treats a trailing film-theme note after a dash as a note, not the song', () => {
        const notedDetails = calculateMatchScoreDetails(
            {
                title: '半句再見 - From "At Café 6" / Main Theme Song',
                artist: '孫燕姿',
                album: '半句再見',
                durationMs: 242000,
            },
            {
                id: 601,
                name: '半句再见',
                artists: [{ id: 1, name: '孙燕姿' }],
                album: { id: 1, name: '半句再见' },
                durationMs: 242000,
            },
        );
        expect(notedDetails.titleMatched).toBe(true);
        expect(notedDetails.score).toBe(100);
    });

    it('keeps a dash version marker significant, like a parenthetical one', () => {
        const liveDetails = calculateMatchScoreDetails(
            {
                title: '半句再见 - Live',
                artist: '孙燕姿',
                album: '半句再见',
                durationMs: 269000,
            },
            {
                id: 602,
                name: '半句再见',
                artists: [{ id: 1, name: '孙燕姿' }],
                album: { id: 1, name: '半句再见' },
                durationMs: 242000,
            },
        );
        expect(liveDetails.titleMatched).toBe(false);
        expect(liveDetails.score).toBeLessThan(75);
    });

    it('gives duration enough weight to penalize otherwise similar wrong-length results', () => {
        const exactDurationScore = calculateMatchScore(
            {
                title: 'Song Title',
                artist: 'Artist Name',
                album: 'Album Name',
                durationMs: 200000
            },
            {
                id: 301,
                name: 'Song Title',
                artists: [{ id: 1, name: 'Artist Name' }],
                album: { id: 1, name: 'Album Name' },
                durationMs: 200000
            }
        );
        const wrongDurationScore = calculateMatchScore(
            {
                title: 'Song Title',
                artist: 'Artist Name',
                album: 'Album Name',
                durationMs: 200000
            },
            {
                id: 302,
                name: 'Song Title',
                artists: [{ id: 1, name: 'Artist Name' }],
                album: { id: 1, name: 'Album Name' },
                durationMs: 245000
            }
        );

        expect(exactDurationScore).toBe(100);
        expect(wrongDurationScore).toBeLessThan(75);
    });

    it('marks duration as matched only when the difference is at most three seconds', () => {
        const target = {
            title: 'Song Title',
            artist: 'Artist Name',
            durationMs: 200000
        };
        const result = {
            id: 303,
            name: 'Song Title',
            artists: [{ id: 1, name: 'Artist Name' }],
            album: { id: 1, name: 'Album Name' }
        };

        expect(calculateMatchScoreDetails(target, { ...result, durationMs: 203000 }).durationMatched).toBe(true);
        expect(calculateMatchScoreDetails(target, { ...result, durationMs: 203001 }).durationMatched).toBe(false);
    });

    it('strips feat. tags from album and handles partial artist arrays safely', () => {
        const details = calculateMatchScoreDetails(
            {
                title: 'イグニッション',
                artist: '*Luna, ゆある, ねんね',
                album: 'イグニッション',
                durationMs: 200000
            },
            {
                id: 501,
                name: 'イグニッション (feat. Yuaru、Nenne)',
                artists: [{ id: 1, name: '*Luna' }],
                album: { id: 1, name: 'イグニッション (feat. Yuaru、Nenne)' },
                durationMs: 200000
            }
        );

        expect(details.titleMatched).toBe(true);
        expect(details.artistMatched).toBe(true);
        expect(details.albumMatched).toBe(true);
        expect(details.score).toBeGreaterThanOrEqual(90);
    });

    it('normalizes traditional chinese to simplified and katakana to romaji', () => {
        const details = calculateMatchScoreDetails(
            {
                title: '深藍',
                artist: 'ルルティア',
                album: 'NODE from R',
                durationMs: 200000
            },
            {
                id: 601,
                name: '深蓝',
                artists: [{ id: 1, name: 'RURUTIA' }],
                album: { id: 1, name: 'NODE from R' },
                durationMs: 200000
            }
        );

        expect(details.titleMatched).toBe(true);
        expect(details.artistMatched).toBe(true);
        expect(details.score).toBeGreaterThanOrEqual(95);
    });
});

describe('getVersionKind / isVersionTrackTitle', () => {
    it('names the DJ kind for DJ cuts and none for the bare original', () => {
        expect(getVersionKind('光年之外(DJ版)')).toBe('dj');
        expect(getVersionKind('光年之外 (DJ高燃版)')).toBe('dj');
        expect(getVersionKind('光年之外')).toBeNull();
        expect(isVersionTrackTitle('光年之外(DJ版)')).toBe(true);
        expect(isVersionTrackTitle('光年之外')).toBe(false);
    });

    it('names other version kinds (remix, live, cover, 电音)', () => {
        expect(getVersionKind('Song (Remix)')).toBe('remix');
        expect(getVersionKind('Song (Live)')).toBe('live');
        expect(getVersionKind('Song (Cover)')).toBe('cover');
        expect(getVersionKind('Song 电音版')).toBe('电音');
        expect(getVersionKind('Song')).toBeNull();
    });

    it('treats only speed-changing versions (DJ, remix, 电音) as structural', () => {
        expect(isStructuralVersionTitle('光年之外(DJ版)')).toBe(true);
        expect(isStructuralVersionTitle('Song (Remix)')).toBe(true);
        expect(isStructuralVersionTitle('Song 电音版')).toBe(true);
        expect(isStructuralVersionTitle('夜に駆ける (Live)')).toBe(false);
        expect(isStructuralVersionTitle('Song (Cover)')).toBe(false);
        expect(isStructuralVersionTitle('光年之外')).toBe(false);
    });
});

describe('getVersionKinds', () => {
    it('collects every marker, not just the first', () => {
        expect(getVersionKinds('Live (DJ Mix)')).toEqual(['dj', 'live', 'mix']);
        expect(getVersionKinds('Cover Me (DJ版)')).toEqual(['cover', 'dj']);
        expect(getVersionKinds('Shape of You (DJ版) (Live)')).toEqual(['dj', 'live']);
        expect(getVersionKinds('光年之外')).toEqual([]);
    });

    it('normalizes aliases to one kind', () => {
        expect(getVersionKinds('Song (Version 2)')).toEqual(['version']);
        expect(getVersionKinds('Song (Ver. 2)')).toEqual(['version']);
        expect(getVersionKinds('Song (Inst)')).toEqual(['instrumental']);
        expect(getVersionKinds('Song (Instrumental)')).toEqual(['instrumental']);
        expect(getVersionKinds('Song (Remastered)')).toEqual(['remaster']);
    });
});

describe('stripTitleTrailingDashNote', () => {
    it('strips a trailing film-theme note but keeps version markers and artist-title names', () => {
        expect(stripTitleTrailingDashNote('半句再見 - From "At Café 6" / Main Theme Song')).toBe('半句再見');
        expect(stripTitleTrailingDashNote('半句再见 - Live')).toBe('半句再见 - Live');
        expect(stripTitleTrailingDashNote('Ed Sheeran - Shape of You')).toBe('Ed Sheeran - Shape of You');
        expect(stripTitleTrailingDashNote('Shape of You')).toBe('Shape of You');
    });

    it('keeps a song title that only contains a note word inside another word', () => {
        expect(stripTitleTrailingDashNote('Test Song - Ghost')).toBe('Test Song - Ghost');
        expect(stripTitleTrailingDashNote('Test Song - Lost in Translation')).toBe('Test Song - Lost in Translation');
        expect(stripTitleTrailingDashNote('Test Song - Almost Home')).toBe('Test Song - Almost Home');
        expect(stripTitleTrailingDashNote('Test Song - Cost of Love')).toBe('Test Song - Cost of Love');
        expect(stripTitleTrailingDashNote('Test Song - Fromage')).toBe('Test Song - Fromage');
    });

    it('still strips a real OST note and a whole-word theme note', () => {
        expect(stripTitleTrailingDashNote('Test Song - OST')).toBe('Test Song');
        expect(stripTitleTrailingDashNote('Test Song - Theme Song')).toBe('Test Song');
        expect(stripTitleTrailingDashNote('Test Song - Original Soundtrack OST')).toBe('Test Song');
    });

    it('strips a trailing video note but keeps a version marker after the dash', () => {
        expect(stripTitleTrailingDashNote('Test Song - Official Video')).toBe('Test Song');
        expect(stripTitleTrailingDashNote('Test Song - Official Music Video')).toBe('Test Song');
        expect(stripTitleTrailingDashNote('Test Song - Official Audio')).toBe('Test Song');
        expect(stripTitleTrailingDashNote('Test Song - MV')).toBe('Test Song');
        expect(stripTitleTrailingDashNote('Test Song - DJ Mix')).toBe('Test Song - DJ Mix');
    });
});

