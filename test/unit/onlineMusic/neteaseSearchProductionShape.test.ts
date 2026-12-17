import { beforeEach, describe, expect, it, vi } from 'vitest';
import { neteaseApi } from '@/services/onlineMusic/netease/netease';
import type * as neteaseModule from '@/services/onlineMusic/netease/netease';
import { neteaseProvider } from '@/services/onlineMusic/netease/neteaseProvider';
import type { UnifiedSong } from '@/types';

// test/unit/onlineMusic/neteaseSearchProductionShape.test.ts
// 生产形态集成：cloudSearch 交回 provider 的歌曲已经过真实 normalizeSongResult
// 正规化（netease.ts 里 mergeSongsWithPrivileges），不是原始 cloudsearch 形态。
// 这里 mock 的 cloudSearch 按生产路径做同样的正规化，normalizeSongResult 用真货，
// 抓住「正规化把 pop/originCoverType/alia 剥掉、重排读不到」这类只在生产发生的病。

vi.mock('@/services/onlineMusic/netease/netease', async importOriginal => {
    const original = await importOriginal() as unknown as typeof neteaseModule;
    return {
        ...original,
        getNeteaseRemoteApiBase: () => null,
        neteaseAnswerHadSession: vi.fn(() => true),
        neteaseApi: {
            // 真货：生产路径就是它把原始歌曲正规化后交回 provider。
            normalizeSongResult: original.neteaseApi.normalizeSongResult,
            getSongUrl: vi.fn(),
            getLyric: vi.fn(),
            getUnavailableSongReplacement: vi.fn(),
            cloudSearch: vi.fn(),
            legacySearch: vi.fn(),
            hasAccountSession: vi.fn(() => false),
            beginAnonymousIdentityRefresh: vi.fn(() => vi.fn()),
            getSongDetail: vi.fn(),
            getAlbum: vi.fn(),
            getArtistDetail: vi.fn(),
            getArtistAlbums: vi.fn(),
            getArtistSongs: vi.fn(),
            getPersonalizedPlaylists: vi.fn(),
            getLikedSongs: vi.fn(),
            getUserPlaylists: vi.fn(),
            getUserRecord: vi.fn(),
            checkQr: vi.fn(),
            getQrKey: vi.fn(),
            createQr: vi.fn(),
            scrobbleV1: vi.fn(),
            getLoginStatus: vi.fn(),
            getUserAccount: vi.fn(),
            updatePlaylistTracks: vi.fn(),
            getDailyStyleConfigs: vi.fn(),
            getDailyStyleSongs: vi.fn(),
            setDailyStyle: vi.fn(),
        },
    };
});

vi.mock('@/utils/lyrics/workerClient', () => ({
    parseLyricsAsync: vi.fn(),
}));

// 原始 cloudsearch 歌曲形态（2026-12-17 实测字段：ar/al/dt/alia/tns/pop/originCoverType）。
const rawCloudSong = (partial: Record<string, unknown>) => ({
    id: 1,
    name: '歌',
    ar: [{ id: 1, name: '佚名', tns: [], alias: [] }],
    al: { id: 1, name: '专辑', picUrl: 'https://example.test/cover.jpg' },
    dt: 240_000,
    alia: [],
    tns: [],
    fee: 0,
    pop: 5,
    originCoverType: 0,
    privilege: { id: 1, fee: 0, st: 0, pl: 320000 },
    ...partial,
});

// 按生产路径回答：原始歌曲先经真实 normalizeSongResult，再交回 provider。
const answerLikeProduction = (rawSongs: Array<Record<string, unknown>>, songCount: number) => {
    vi.mocked(neteaseApi.cloudSearch).mockImplementation(async () => ({
        code: 200,
        result: {
            songs: rawSongs.map(raw => neteaseApi.normalizeSongResult(raw)),
            songCount,
        },
    }) as any);
};

describe('netease search production shape', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(neteaseApi.hasAccountSession).mockReturnValue(false);
        vi.mocked(neteaseApi.beginAnonymousIdentityRefresh).mockReturnValue(vi.fn());
    });

    it('keeps pop, originCoverType, aliases and artist spellings through normalization', () => {
        const normalized = neteaseApi.normalizeSongResult(rawCloudSong({
            id: 548556869,
            name: '半句再见',
            ar: [{ id: 6452, name: '孙燕姿', tns: [], alias: ['Stefanie Sun'] }],
            al: { id: 1, name: '半句再见', picUrl: 'https://example.test/cover.jpg' },
            dt: 242_490,
            alia: ['At Café 6 Theme'],
            pop: 100,
            originCoverType: 1,
        })) as UnifiedSong;
        expect(normalized).toMatchObject({
            id: 548556869,
            name: '半句再见',
            pop: 100,
            originCoverType: 1,
            aliases: ['At Café 6 Theme'],
            durationMs: 242_490,
        });
        expect(normalized.artists[0]).toMatchObject({ name: '孙燕姿', alias: ['Stefanie Sun'] });
        expect(normalized.album.name).toBe('半句再见');
    });

    // Ma 的会话形态：上游把同名冷门歌排前面、原唱挤到池子末尾。生产正规化之后
    // 重排仍要把孙燕姿《半句再见》原唱救回首屏前列。
    it('rescues the original to the first screen through the production shape', async () => {
        const rawSongs = [
            rawCloudSong({
                id: 1, name: '一句再见', pop: 10, originCoverType: 2,
                ar: [{ id: 2, name: '倪宁宇', tns: [], alias: [] }],
                al: { id: 2, name: '一句再见', picUrl: '' },
            }),
            ...Array.from({ length: 58 }, (_, index) => rawCloudSong({
                id: 100 + index, name: '半句再见', pop: 10, originCoverType: 2,
                ar: [{ id: 100 + index, name: `翻唱者${index}`, tns: [], alias: [] }],
                al: { id: 100 + index, name: '半句再见', picUrl: '' },
            })),
            rawCloudSong({
                id: 548556869, name: '半句再见', pop: 100, originCoverType: 1, dt: 242_490,
                ar: [{ id: 6452, name: '孙燕姿', tns: [], alias: ['Stefanie Sun'] }],
                al: { id: 3, name: '半句再见', picUrl: 'https://example.test/cover.jpg' },
            }),
        ];
        answerLikeProduction(rawSongs, 303);

        const page = await neteaseProvider.search!.searchSongs('一句再见', 30, 0, { session: 'production-shape' });
        expect(neteaseApi.cloudSearch).toHaveBeenCalledWith('一句再见', 100, 0, 1, undefined, undefined);
        expect(page.items).toHaveLength(30);
        expect(page.items[0]).toMatchObject({ id: 548556869, name: '半句再见', pop: 100, originCoverType: 1 });
        expect(page.items.slice(0, 5).map(item => item.id)).toContain(548556869);
        expect(page.items[0].artists[0].name).toBe('孙燕姿');
    });
});
