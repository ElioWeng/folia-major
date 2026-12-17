import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NeteaseLoginHttpError, neteaseAnswerHadSession, neteaseApi } from '@/services/onlineMusic/netease/netease';
import { describeNeteaseFailure } from '@/services/onlineMusic/netease/neteaseFailure';
import { NETEASE_SONG_DETAIL_BATCH, neteaseProvider } from '@/services/onlineMusic/netease/neteaseProvider';
import { clearConfirmedPlaybackStatuses, confirmedPlaybackStatusOf } from '@/services/onlineMusic/confirmedPlaybackStatus';
import type { UnifiedSong } from '@/types';
import { OnlineProviderError } from '@/types/onlineMusic';
import { parseLyricsAsync } from '@/utils/lyrics/workerClient';

// test/unit/onlineMusic/neteaseProvider.test.ts

vi.mock('@/services/onlineMusic/netease/netease', async importOriginal => ({
    ...await importOriginal<typeof import('@/services/onlineMusic/netease/netease')>(),
    isSongMarkedUnavailable: (candidate: UnifiedSong) => candidate.privilege?.st === -200,
    getNeteaseRemoteApiBase: () => null,
    neteaseAnswerHadSession: vi.fn(),
    neteaseApi: {
        normalizeSongResult: vi.fn((raw: unknown) => raw),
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
}));

vi.mock('@/utils/lyrics/workerClient', () => ({
    parseLyricsAsync: vi.fn(),
}));

const song: UnifiedSong = {
    id: 42,
    name: 'Song',
    artists: [],
    album: { id: 1, name: 'Album' },
    durationMs: 1000,
    sourceRef: { kind: 'online', providerId: 'netease', mediaId: '42' },
};

describe('neteaseProvider', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        // 默认没有登录、空结果重试走换匿名身份；个别用例自己改。
        vi.mocked(neteaseApi.hasAccountSession).mockReturnValue(false);
        vi.mocked(neteaseApi.beginAnonymousIdentityRefresh).mockReturnValue(vi.fn());
        vi.mocked(neteaseAnswerHadSession).mockReset();
    });

    it('maps semantic high quality to the NetEase exhigh value', async () => {
        vi.mocked(neteaseApi.getSongUrl).mockResolvedValue({ data: [{ url: 'http://music.test/song.mp3' }] } as any);
        await expect(neteaseProvider.playback!.getAudioSource(song, 'high')).resolves.toMatchObject({
            url: 'https://music.test/song.mp3',
            quality: 'high',
        });
        expect(neteaseApi.getSongUrl).toHaveBeenCalledWith(42, 'exhigh');
    });

    it('maps NetEase track gain from the URL response and keeps negative dB values', async () => {
        vi.mocked(neteaseApi.getSongUrl).mockResolvedValue({
            data: [{ url: 'https://music.test/song.flac', gain: -7.25 }],
        } as any);

        await expect(neteaseProvider.playback!.getAudioSource(song, 'lossless')).resolves.toMatchObject({
            replayGain: { trackGain: -7.25 },
        });
    });

    it('does not create ReplayGain metadata when NetEase omits gain', async () => {
        vi.mocked(neteaseApi.getSongUrl).mockResolvedValue({
            data: [{ url: 'https://music.test/song.mp3' }],
        } as any);

        const source = await neteaseProvider.playback!.getAudioSource(song, 'high');

        expect(source?.replayGain).toBeUndefined();
    });

    it('exposes NetEase romanization alongside the parsed lyric result', async () => {
        vi.mocked(parseLyricsAsync).mockResolvedValue({
            lines: [{
                words: [],
                fullText: '君のことが好き',
                startTime: 1,
                endTime: 2,
                translation: '我喜欢你',
                romanization: 'Kimi no koto ga suki',
            }],
        });
        vi.mocked(neteaseApi.getLyric).mockResolvedValue({
            lrc: { lyric: '[00:01.00]君のことが好き' },
            tlyric: { lyric: '[00:01.00]我喜欢你' },
            romalrc: { lyric: '[00:01.00]Kimi no koto ga suki' },
        } as any);

        await expect(neteaseProvider.lyrics!.getLyrics(song)).resolves.toMatchObject({
            romanizationText: '[00:01.00]Kimi no koto ga suki',
            lyrics: {
                lines: [{
                    translation: '我喜欢你',
                    romanization: 'Kimi no koto ga suki',
                }],
            },
        });
    });

    it('normalizes search results and paging metadata', async () => {
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValue({
            result: { songs: [{ ...song, sourceRef: undefined }], songCount: 2 },
        } as any);
        const page = await neteaseProvider.search!.searchSongs('song', 1, 0);
        expect(page.items[0].sourceRef).toEqual({ kind: 'online', providerId: 'netease', mediaId: '42' });
        expect(page).toMatchObject({ total: 2, hasMore: true, nextOffset: 1 });
    });

    // 首屏拉 100 条候选池重排、只交一页，加载更多从池子里按重排顺序切，不再问上游；
    // 池子切完后从上游已取到的位置接着要。
    it('reranks a first-page pool and serves load-more from it', async () => {
        const poolSong = (id: number, name: string, artist: string, pop: number, originCoverType: number) => ({
            id, name, artists: [{ id, name: artist }], album: { id, name },
            durationMs: 240_000, pop, originCoverType,
        });
        const pool = [
            poolSong(1, '一句再见', '倪宁宇', 10, 2),
            ...Array.from({ length: 58 }, (_, index) => poolSong(100 + index, '半句再见', `翻唱者${index}`, 10, 2)),
            poolSong(548556869, '半句再见', '孙燕姿', 100, 1),
        ];
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValueOnce({
            result: { songs: pool, songCount: 303 },
        } as any);
        const first = await neteaseProvider.search!.searchSongs('一句再见', 30, 0);
        expect(neteaseApi.cloudSearch).toHaveBeenLastCalledWith('一句再见', 100, 0, 1, undefined, undefined);
        expect(first.items).toHaveLength(30);
        expect(first.items[0]).toMatchObject({ id: 548556869, name: '半句再见' });
        expect(first).toMatchObject({ total: 303, hasMore: true, nextOffset: 30 });

        const second = await neteaseProvider.search!.searchSongs('一句再见', 30, 30);
        expect(neteaseApi.cloudSearch).toHaveBeenCalledTimes(1);
        expect(second.items).toHaveLength(30);
        expect(second).toMatchObject({ total: 303, hasMore: true, nextOffset: 60 });
        const seenIds = [...first.items, ...second.items].map(item => item.id);
        expect(new Set(seenIds).size).toBe(60);

        // 池子切完后从上游已取到的位置接着要，一次补满一页。
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValueOnce({
            result: {
                songs: Array.from({ length: 30 }, (_, index) => poolSong(900 + index, '再见', '某人', 5, 0)),
                songCount: 90,
            },
        } as any);
        const third = await neteaseProvider.search!.searchSongs('一句再见', 30, 60);
        expect(neteaseApi.cloudSearch).toHaveBeenLastCalledWith('一句再见', 30, 60, 1, undefined, undefined);
        expect(third.items).toHaveLength(30);
        expect(third).toMatchObject({ total: 90, hasMore: false, nextOffset: 90 });
    });

    const poolSongOf = (id: number, name: string, pop = 5) => ({
        id, name, artists: [{ id, name: '某人' }], album: { id, name },
        durationMs: 240_000, pop, originCoverType: 0,
    });
    const poolOf = (count: number, name: string, startId = 1) => Array.from(
        { length: count }, (_, index) => poolSongOf(startId + index, name),
    );

    // 池子按会话分开：别的会话搜别的查询，不顶掉本会话的池子；只要 10 条的
    // 歌词匹配不放大、不清池。
    it('keeps search pools apart per session and never pools a 10-item search', async () => {
        const host = { session: 'pool-host' };
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValueOnce({
            result: { songs: poolOf(60, '甲歌'), songCount: 60 },
        } as any);
        await neteaseProvider.search!.searchSongs('甲歌', 30, 0, host);
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValueOnce({
            result: { songs: poolOf(60, '乙歌', 1000), songCount: 60 },
        } as any);
        await neteaseProvider.search!.searchSongs('乙歌', 30, 0, { session: 'lyric-match' });
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValueOnce({
            result: { songs: poolOf(10, '丙歌', 2000), songCount: 10 },
        } as any);
        const lyricPage = await neteaseProvider.search!.searchSongs('丙歌', 10, 0, host);
        expect(neteaseApi.cloudSearch).toHaveBeenLastCalledWith('丙歌', 10, 0, 1, undefined, undefined);
        expect(lyricPage.items).toHaveLength(10);

        const callsBefore = vi.mocked(neteaseApi.cloudSearch).mock.calls.length;
        const second = await neteaseProvider.search!.searchSongs('甲歌', 30, 30, host);
        expect(second.items).toHaveLength(30);
        expect(vi.mocked(neteaseApi.cloudSearch).mock.calls.length).toBe(callsBefore);
    });

    // 池子被新查询覆盖/过期/重搜报错清掉后，加载更多重新拉一池按重排坐标切，
    // 不拿重排 offset 直接问上游。
    it('repulls the pool instead of asking upstream at a reranked offset', async () => {
        const ctx = { session: 'pool-repull' };
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValueOnce({
            result: { songs: poolOf(60, '甲歌'), songCount: 60 },
        } as any);
        await neteaseProvider.search!.searchSongs('甲歌', 30, 0, ctx);
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValueOnce({
            result: { songs: poolOf(60, '乙歌', 1000), songCount: 60 },
        } as any);
        await neteaseProvider.search!.searchSongs('乙歌', 30, 0, ctx);

        vi.mocked(neteaseApi.cloudSearch).mockResolvedValueOnce({
            result: { songs: poolOf(60, '甲歌'), songCount: 60 },
        } as any);
        const repulled = await neteaseProvider.search!.searchSongs('甲歌', 30, 30, ctx);
        expect(neteaseApi.cloudSearch).toHaveBeenLastCalledWith('甲歌', 100, 0, 1, undefined, undefined);
        expect(repulled.items.map(item => item.id)).toEqual(poolOf(30, '甲歌', 31).map(item => item.id));

        // 过期同样重拉。
        const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60_000);
        try {
            vi.mocked(neteaseApi.cloudSearch).mockResolvedValueOnce({
                result: { songs: poolOf(60, '甲歌'), songCount: 60 },
            } as any);
            await neteaseProvider.search!.searchSongs('甲歌', 30, 30, ctx);
            expect(neteaseApi.cloudSearch).toHaveBeenLastCalledWith('甲歌', 100, 0, 1, undefined, undefined);
        } finally {
            nowSpy.mockRestore();
        }

        // 重搜报错清旧池：之后加载更多重拉，不切上一轮的歌。
        vi.mocked(neteaseApi.cloudSearch).mockRejectedValueOnce(new Error('boom'));
        await expect(neteaseProvider.search!.searchSongs('甲歌', 30, 0, ctx)).rejects.toThrow('boom');
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValueOnce({
            result: { songs: poolOf(60, '甲歌'), songCount: 60 },
        } as any);
        await neteaseProvider.search!.searchSongs('甲歌', 30, 30, ctx);
        expect(neteaseApi.cloudSearch).toHaveBeenLastCalledWith('甲歌', 100, 0, 1, undefined, undefined);
    });

    // 慢的旧查询晚回来不覆盖新查询的池子。
    it('does not let a slow older search overwrite a newer pool', async () => {
        const ctx = { session: 'pool-slow' };
        let resolveSlow: (value: unknown) => void = () => undefined;
        vi.mocked(neteaseApi.cloudSearch).mockImplementationOnce(
            () => new Promise(resolve => { resolveSlow = resolve; }) as any,
        );
        const slow = neteaseProvider.search!.searchSongs('旧查询', 30, 0, ctx);
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValueOnce({
            result: { songs: poolOf(60, '新歌', 1000), songCount: 60 },
        } as any);
        await neteaseProvider.search!.searchSongs('新歌', 30, 0, ctx);
        resolveSlow({ result: { songs: poolOf(60, '旧歌'), songCount: 60 } });
        await slow;

        const callsBefore = vi.mocked(neteaseApi.cloudSearch).mock.calls.length;
        const second = await neteaseProvider.search!.searchSongs('新歌', 30, 30, ctx);
        expect(second.items).toHaveLength(30);
        expect(vi.mocked(neteaseApi.cloudSearch).mock.calls.length).toBe(callsBefore);
    });

    // 并发加载更多串行续池：同一块上游只问一次，两边拿到同一页。
    it('serializes concurrent load-more so a chunk is fetched once', async () => {
        const ctx = { session: 'pool-concurrent' };
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValueOnce({
            result: { songs: poolOf(60, '甲歌'), songCount: 90 },
        } as any);
        await neteaseProvider.search!.searchSongs('甲歌', 30, 0, ctx);
        await neteaseProvider.search!.searchSongs('甲歌', 30, 30, ctx);
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValueOnce({
            result: { songs: poolOf(30, '甲歌', 61), songCount: 90 },
        } as any);
        const [a, b] = await Promise.all([
            neteaseProvider.search!.searchSongs('甲歌', 30, 60, ctx),
            neteaseProvider.search!.searchSongs('甲歌', 30, 60, ctx),
        ]);
        expect(a.items.map(item => item.id)).toEqual(b.items.map(item => item.id));
        expect(a.items).toHaveLength(30);
        // 首池 1 次 + 续池 1 次。
        expect(neteaseApi.cloudSearch).toHaveBeenCalledTimes(2);
    });

    // 续要的一块全是已有的歌就再要下一块补满一页，不交空页；一块回空则
    // total 收敛、hasMore 关掉，之后不再空转问上游。
    it('keeps fetching past duplicate chunks and stops on an empty chunk', async () => {
        const ctx = { session: 'pool-chunks' };
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValueOnce({
            result: { songs: poolOf(60, '甲歌'), songCount: 303 },
        } as any);
        await neteaseProvider.search!.searchSongs('甲歌', 30, 0, ctx);
        vi.mocked(neteaseApi.cloudSearch)
            .mockResolvedValueOnce({ result: { songs: poolOf(30, '甲歌', 31), songCount: 303 } } as any)
            .mockResolvedValueOnce({ result: { songs: poolOf(30, '甲歌', 61), songCount: 303 } } as any);
        const page = await neteaseProvider.search!.searchSongs('甲歌', 30, 60, ctx);
        expect(page.items.map(item => item.id)).toEqual(poolOf(30, '甲歌', 61).map(item => item.id));
        expect(page).toMatchObject({ total: 303, nextOffset: 90 });

        vi.mocked(neteaseApi.cloudSearch).mockResolvedValueOnce({
            result: { songs: [], songCount: 303 },
        } as any);
        const empty = await neteaseProvider.search!.searchSongs('甲歌', 30, 90, ctx);
        expect(empty.items).toEqual([]);
        expect(empty).toMatchObject({ total: 90, hasMore: false, nextOffset: 90 });
        const callsBefore = vi.mocked(neteaseApi.cloudSearch).mock.calls.length;
        const again = await neteaseProvider.search!.searchSongs('甲歌', 30, 90, ctx);
        expect(again.items).toEqual([]);
        expect(vi.mocked(neteaseApi.cloudSearch).mock.calls.length).toBe(callsBefore);
    });

    // 续要一直给重复歌时单页最多问 8 块，不无限空转。
    it('caps chunk fetches per page when upstream keeps repeating songs', async () => {
        const ctx = { session: 'pool-chunk-cap' };
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValueOnce({
            result: { songs: poolOf(60, '甲歌'), songCount: 100_000 },
        } as any);
        await neteaseProvider.search!.searchSongs('甲歌', 30, 0, ctx);
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValue({
            result: { songs: poolOf(30, '甲歌', 31), songCount: 100_000 },
        } as any);
        const page = await neteaseProvider.search!.searchSongs('甲歌', 30, 60, ctx);
        expect(page.items).toEqual([]);
        expect(page.hasMore).toBe(true);
        expect(neteaseApi.cloudSearch).toHaveBeenCalledTimes(1 + 8);
    });

    // 首池去重：同一 id 多条只留一条，分页不重复。
    it('dedupes the first pool by song id', async () => {
        const ctx = { session: 'pool-dedupe' };
        const songs = [...poolOf(40, '甲歌'), ...poolOf(20, '甲歌')];
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValueOnce({
            result: { songs, songCount: 60 },
        } as any);
        const first = await neteaseProvider.search!.searchSongs('甲歌', 30, 0, ctx);
        const second = await neteaseProvider.search!.searchSongs('甲歌', 30, 30, ctx);
        const ids = [...first.items, ...second.items].map(item => item.id);
        expect(ids).toHaveLength(40);
        expect(new Set(ids).size).toBe(40);
    });

    // limit 100 回空降级原 limit，整条链都用原 limit；降级后写池，
    // 加载更多从上游已取位置续要。
    it('degrades to the original limit when the 100-item pool answers empty', async () => {
        const ctx = { session: 'pool-degrade' };
        // 100 条回空却报 songCount 90：自相矛盾，立刻降级原 limit 问。
        vi.mocked(neteaseApi.cloudSearch)
            .mockResolvedValueOnce({ result: { songs: [], songCount: 90 } } as any)
            .mockResolvedValueOnce({ result: { songs: poolOf(30, '甲歌'), songCount: 90 } } as any);
        const first = await neteaseProvider.search!.searchSongs('甲歌', 30, 0, ctx);
        expect(first.items).toHaveLength(30);
        expect(vi.mocked(neteaseApi.cloudSearch).mock.calls.map(call => call[1])).toEqual([100, 30]);

        vi.mocked(neteaseApi.cloudSearch).mockResolvedValueOnce({
            result: { songs: poolOf(30, '甲歌', 31), songCount: 90 },
        } as any);
        const second = await neteaseProvider.search!.searchSongs('甲歌', 30, 30, ctx);
        expect(neteaseApi.cloudSearch).toHaveBeenLastCalledWith('甲歌', 30, 30, 1, undefined, undefined);
        expect(second.items).toHaveLength(30);
    });

    // 首池来自旧路线时续页走旧路线；降级后换身份/旧路线也都用原 limit。
    it('continues a legacy-route pool on the legacy route', async () => {
        const ctx = { session: 'pool-legacy' };
        // 100 条回空 songCount 0：走假空重试链，换身份与旧路线都降级原 limit。
        vi.mocked(neteaseApi.cloudSearch)
            .mockResolvedValueOnce({ result: { songs: [], songCount: 0 } } as any)
            .mockResolvedValueOnce({ result: { songs: [], songCount: 0 } } as any);
        vi.mocked(neteaseApi.legacySearch).mockResolvedValueOnce({
            result: { songs: poolOf(60, '甲歌'), songCount: 90 },
        } as any);
        const first = await neteaseProvider.search!.searchSongs('甲歌', 30, 0, ctx);
        expect(first.items).toHaveLength(30);
        expect(vi.mocked(neteaseApi.cloudSearch).mock.calls.map(call => call[1])).toEqual([100, 30]);
        expect(neteaseApi.legacySearch).toHaveBeenLastCalledWith('甲歌', 30, 0, expect.any(Number), undefined);

        const cloudCallsBefore = vi.mocked(neteaseApi.cloudSearch).mock.calls.length;
        const second = await neteaseProvider.search!.searchSongs('甲歌', 30, 30, ctx);
        expect(second.items).toHaveLength(30);
        vi.mocked(neteaseApi.legacySearch).mockResolvedValueOnce({
            result: { songs: poolOf(30, '甲歌', 61), songCount: 90 },
        } as any);
        const third = await neteaseProvider.search!.searchSongs('甲歌', 30, 60, ctx);
        expect(third.items).toHaveLength(30);
        expect(neteaseApi.legacySearch).toHaveBeenLastCalledWith('甲歌', 30, 60, undefined, undefined);
        expect(vi.mocked(neteaseApi.cloudSearch).mock.calls.length).toBe(cloudCallsBefore);
    });

    // 歌手的 tns / alias 取自 2026-11-05 cloudsearch type 1 的实测回答。
    it('keeps the other spelling of the artists from cloudsearch for the lyric search', async () => {
        let nextId = 42;
        const withArtists = (ar: Array<{ name: string; tns?: string[]; alias?: string[] }>) => ({
            ...song, id: nextId++, sourceRef: undefined, ar,
            artists: ar.map((artist, index) => ({ id: index, name: artist.name })),
        });
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValue({
            result: {
                songs: [
                    withArtists([{ name: '陈奕迅', tns: [], alias: ['Eason Chan'] }]),
                    withArtists([{ name: 'Oasis', tns: ['绿洲乐队'], alias: [] }]),
                    // 王菲的 alias 先列旧名「王靖雯」：要的是另一种文字的写法。
                    withArtists([{ name: '王菲', tns: [], alias: ['王靖雯', 'Faye Wong', 'Shirley Wong'] }, { name: '那英', tns: [], alias: [] }]),
                    withArtists([{ name: '周杰伦', tns: [], alias: ['周董'] }]),
                ],
                songCount: 4,
            },
        } as any);
        const page = await neteaseProvider.search!.searchSongs('song', 4, 0);
        const other = (index: number) => neteaseProvider.lyrics!.getAlternateArtistName!(page.items[index]);

        await expect(other(0)).resolves.toBe('Eason Chan');
        await expect(other(1)).resolves.toBe('绿洲乐队');
        await expect(other(2)).resolves.toBe('Faye Wong, 那英');
        await expect(other(3)).resolves.toBeNull();
        expect(page.items[3].sourceRef).toEqual({ kind: 'online', providerId: 'netease', mediaId: '45' });
        // 缓存水合：正规化过的歌曲再正规化一次，另一种写法还在。
        const hydrated = neteaseProvider.normalizeSong!(page.items[0]);
        expect(hydrated.sourceRef).toEqual(page.items[0].sourceRef);
        expect(hydrated.sourceRef).toMatchObject({ providerData: { otherArtistNames: 'Eason Chan' } });
        await expect(neteaseProvider.lyrics!.getAlternateArtistName!(song)).resolves.toBeNull();
    });

    // 字段取自 2026-10-31 cloudsearch type 10 / 1000 的实测回答（裁剪过）。
    it('searches albums and playlists through cloudsearch and normalizes them as collections', async () => {
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValueOnce({
            result: {
                albums: [{
                    id: 18909, name: 'Partners 拍档', type: '专辑', size: 13, publishTime: 1019750400000,
                    picUrl: 'https://p4.music.126.net/cover.jpg', company: '北京亚歆',
                    artists: [{ id: 6452, name: '周杰伦' }, { id: 12203406, name: '方文山' }],
                }],
                albumCount: 592,
            },
        } as any);
        const albums = await neteaseProvider.search!.searchAlbums!('周杰伦', 30, 0);
        expect(neteaseApi.cloudSearch).toHaveBeenLastCalledWith('周杰伦', 30, 0, 10, undefined, undefined);
        expect(albums).toMatchObject({ total: 592, hasMore: true, nextOffset: 1 });
        expect(albums.items[0]).toMatchObject({
            providerId: 'netease', id: 18909, type: 'album', name: 'Partners 拍档', trackCount: 13,
            coverUrl: 'https://p4.music.126.net/cover.jpg', publishedAt: 1019750400000,
            artists: [{ name: '周杰伦' }, { name: '方文山' }],
        });

        vi.mocked(neteaseApi.cloudSearch).mockResolvedValueOnce({
            result: {
                playlists: [{
                    id: 6792103822, name: '周杰伦-Jay', coverImgUrl: 'http://p1.music.126.net/list.jpg', trackCount: 144,
                    playCount: 34324836, creator: { nickname: 'Buradarrr', userId: 361038766 },
                }],
                playlistCount: 1,
            },
        } as any);
        const playlists = await neteaseProvider.search!.searchPlaylists!('周杰伦', 30, 0);
        expect(neteaseApi.cloudSearch).toHaveBeenLastCalledWith('周杰伦', 30, 0, 1000, undefined, undefined);
        expect(playlists).toMatchObject({ total: 1, hasMore: false, nextOffset: 1 });
        expect(playlists.items[0]).toMatchObject({
            providerId: 'netease', id: 6792103822, type: 'playlist', trackCount: 144, playCount: 34324836,
            creator: { nickname: 'Buradarrr' },
        });
    });

    // 后端连不上网易云时回 HTTP 502、body 只有 {code: 502}、没有 result：以前这里读成空
    // 列表，搜索页显示“未找到相关结果”；现在按拒绝回答失败，搜索页显示报错和重试。
    it('fails a search the backend refused instead of showing it as no results', async () => {
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValue({ code: 502, msg: 'bad gateway' } as any);

        const pending = neteaseProvider.search!.searchSongs('一句再见', 30, 0);
        await expect(pending).rejects.toMatchObject({ code: 'unavailable' });
        await expect(pending).rejects.toThrow('code 502');
    });

    it('fails an album search the backend refused instead of showing it as no results', async () => {
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValue({ code: 301, msg: '需要登录' } as any);

        await expect(neteaseProvider.search!.searchAlbums!('周杰伦', 30, 0)).rejects.toMatchObject({
            code: 'auth-required',
        });
    });

    // 注册失败、请求没带身份时回的空结果不可信：搜“再见”这种有歌的词回 0 条，说明这次
    // 请求本身有问题，不是真的没歌——失败走报错和重试，不显示“未找到相关结果”。
    it('fails an empty search that went out without a session instead of showing no results', async () => {
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValue({
            code: 200,
            result: { songs: [], songCount: 0 },
        } as any);
        vi.mocked(neteaseApi.legacySearch).mockResolvedValue({
            code: 200,
            result: { songCount: 0 },
        } as any);
        vi.mocked(neteaseAnswerHadSession).mockReturnValue(false);

        await expect(neteaseProvider.search!.searchSongs('再见', 30, 0)).rejects.toMatchObject({
            code: 'unavailable',
        });
    });

    // 真的没歌：带身份的请求回 200、0 条，仍是空结果，不是报错。
    it('still answers a real empty search as no results', async () => {
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValue({
            code: 200,
            result: { songs: [], songCount: 0 },
        } as any);
        vi.mocked(neteaseApi.legacySearch).mockResolvedValue({
            code: 200,
            result: { songCount: 0 },
        } as any);
        vi.mocked(neteaseAnswerHadSession).mockReturnValueOnce(true);

        await expect(neteaseProvider.search!.searchSongs('zzzqqqxxyywwvvuu', 30, 0)).resolves.toMatchObject({
            items: [],
            total: 0,
            hasMore: false,
            nextOffset: 0,
        });
    });

    // 没被 fetchWithCreds 记过的回答读作未知，不是“没身份”：同样是真的空结果。
    it('treats an answer with no recorded session as a real empty result', async () => {
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValue({
            code: 200,
            result: { songs: [], songCount: 0 },
        } as any);
        vi.mocked(neteaseApi.legacySearch).mockResolvedValue({
            code: 200,
            result: { songCount: 0 },
        } as any);
        vi.mocked(neteaseAnswerHadSession).mockReturnValueOnce(undefined);

        await expect(neteaseProvider.search!.searchSongs('zzzqqqxxyywwvvuu', 30, 0)).resolves.toMatchObject({
            items: [],
            total: 0,
        });
    });

    // 上游带身份回 0 条、其实有歌（2026-12-11 手机实测）：换旧搜索接口重试一次，拿到歌就照常出结果。
    it('retries an empty first page through the older search route and returns its songs', async () => {
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValue({
            code: 200,
            result: { songCount: 0 },
        } as any);
        vi.mocked(neteaseApi.legacySearch).mockResolvedValue({
            code: 200,
            result: { songs: [{ ...song, sourceRef: undefined }], songCount: 352 },
        } as any);

        const page = await neteaseProvider.search!.searchSongs('一句再见', 30, 0);

        expect(page).toMatchObject({ total: 352, hasMore: true, nextOffset: 1 });
        expect(page.items[0].sourceRef).toEqual({ kind: 'online', providerId: 'netease', mediaId: '42' });
        expect(neteaseApi.legacySearch).toHaveBeenCalledTimes(1);
        const budgetMs = vi.mocked(neteaseApi.legacySearch).mock.calls[0][3];
        expect(budgetMs).toBeGreaterThan(0);
        expect(budgetMs).toBeLessThanOrEqual(15_000);
    });

    // 空结果先换匿名身份再搜（2026-12-14 手机实测假空）：旧身份回 0 条，扔掉它重新
    // 注册后同一词有歌，旧接口不用再问。
    it('retries an empty first page with a fresh anonymous identity and returns its songs', async () => {
        vi.mocked(neteaseApi.cloudSearch)
            .mockResolvedValueOnce({ code: 200, result: { songCount: 0 } } as any)
            .mockResolvedValueOnce({
                code: 200,
                result: { songs: [{ ...song, sourceRef: undefined }], songCount: 352 },
            } as any);

        const page = await neteaseProvider.search!.searchSongs('一句再见', 30, 0);

        expect(page).toMatchObject({ total: 352, hasMore: true, nextOffset: 1 });
        expect(neteaseApi.beginAnonymousIdentityRefresh).toHaveBeenCalledTimes(1);
        expect(neteaseApi.cloudSearch).toHaveBeenCalledTimes(2);
        const budgetMs = vi.mocked(neteaseApi.cloudSearch).mock.calls[1][4];
        expect(budgetMs).toBeGreaterThan(0);
        expect(budgetMs).toBeLessThanOrEqual(15_000);
        expect(neteaseApi.legacySearch).not.toHaveBeenCalled();
    });

    // 登录态的空结果绝不扔身份：请求带的是登录 cookie，换匿名身份没有用，只走旧接口。
    it('never drops an identity for an empty search while signed in', async () => {
        vi.mocked(neteaseApi.hasAccountSession).mockReturnValue(true);
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValue({ code: 200, result: { songCount: 0 } } as any);
        vi.mocked(neteaseApi.legacySearch).mockResolvedValue({
            code: 200,
            result: { songs: [{ ...song, sourceRef: undefined }], songCount: 352 },
        } as any);

        const page = await neteaseProvider.search!.searchSongs('一句再见', 30, 0);

        expect(page).toMatchObject({ total: 352 });
        expect(neteaseApi.beginAnonymousIdentityRefresh).not.toHaveBeenCalled();
        expect(neteaseApi.cloudSearch).toHaveBeenCalledTimes(1);
        expect(neteaseApi.legacySearch).toHaveBeenCalledTimes(1);
    });

    // 新身份也回 0 条且 songCount 0，是真空；旧接口再确认一次也空，照常显示未找到。
    it('answers no results only when the fresh identity also finds nothing', async () => {
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValue({ code: 200, result: { songs: [], songCount: 0 } } as any);
        vi.mocked(neteaseApi.legacySearch).mockResolvedValue({ code: 200, result: { songCount: 0 } } as any);
        vi.mocked(neteaseAnswerHadSession).mockReturnValue(true);

        await expect(neteaseProvider.search!.searchSongs('zzzqqqxxyywwvvuu', 30, 0)).resolves.toMatchObject({
            items: [], total: 0,
        });
        expect(neteaseApi.beginAnonymousIdentityRefresh).toHaveBeenCalledTimes(1);
        expect(neteaseApi.cloudSearch).toHaveBeenCalledTimes(2);
    });

    // 新身份已确认真空，旧接口这一额外确认失败不把真空变成报错。
    it('keeps a trusted empty when the older-route check then fails', async () => {
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValue({ code: 200, result: { songs: [], songCount: 0 } } as any);
        vi.mocked(neteaseApi.legacySearch).mockRejectedValue(new OnlineProviderError('unavailable', 'timed out', 'netease'));
        vi.mocked(neteaseAnswerHadSession).mockReturnValue(true);

        await expect(neteaseProvider.search!.searchSongs('zzzqqqxxyywwvvuu', 30, 0)).resolves.toMatchObject({
            items: [], total: 0,
        });
    });

    // 换身份那一次本身失败（超时），旧接口还能救：它路上会重新注册。
    it('falls through to the older route when the fresh-identity retry fails', async () => {
        vi.mocked(neteaseApi.cloudSearch)
            .mockResolvedValueOnce({ code: 200, result: { songCount: 0 } } as any)
            .mockRejectedValueOnce(new OnlineProviderError('unavailable', 'timed out', 'netease'));
        vi.mocked(neteaseApi.legacySearch).mockResolvedValue({
            code: 200,
            result: { songs: [{ ...song, sourceRef: undefined }], songCount: 352 },
        } as any);

        const page = await neteaseProvider.search!.searchSongs('一句再见', 30, 0);

        expect(page).toMatchObject({ total: 352 });
        expect(neteaseApi.legacySearch).toHaveBeenCalledTimes(1);
    });

    it('does not retry a search that found songs, or an empty later page', async () => {
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValue({
            code: 200,
            result: { songs: [{ ...song, sourceRef: undefined }], songCount: 1 },
        } as any);
        await neteaseProvider.search!.searchSongs('song', 30, 0);
        expect(neteaseApi.legacySearch).not.toHaveBeenCalled();

        vi.mocked(neteaseApi.cloudSearch).mockResolvedValue({
            code: 200,
            result: { songCount: 0 },
        } as any);
        await expect(neteaseProvider.search!.searchSongs('song', 30, 30)).resolves.toMatchObject({ items: [], total: 0 });
        expect(neteaseApi.legacySearch).not.toHaveBeenCalled();
    });

    // 换身份重试和旧接口重试都失败：把失败交出去，搜索页显示报错和重试，不显示“未找到相关结果”。
    it('fails when both empty-result retries fail', async () => {
        vi.mocked(neteaseApi.cloudSearch)
            .mockResolvedValueOnce({ code: 200, result: { songCount: 0 } } as any)
            .mockRejectedValueOnce(new OnlineProviderError('unavailable', 'timed out', 'netease'));
        vi.mocked(neteaseApi.legacySearch).mockRejectedValue(new OnlineProviderError('unavailable', 'timed out', 'netease'));

        await expect(neteaseProvider.search!.searchSongs('一句再见', 30, 0)).rejects.toMatchObject({
            code: 'unavailable',
        });
    });

    // 两条路都回 200 却没有 result：说不清有没有歌，按不可用失败，不当真空结果。
    it('fails when both search routes answer without a result object', async () => {
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValue({ code: 200 } as any);
        vi.mocked(neteaseApi.legacySearch).mockResolvedValue({ code: 200 } as any);

        await expect(neteaseProvider.search!.searchSongs('一句再见', 30, 0)).rejects.toMatchObject({
            code: 'unavailable',
        });
    });

    // 两条路都回空列表却报 songCount > 0：歌存在但没列出来，不能显示“未找到相关结果”。
    it('fails when both search routes answer empty while reporting a song count', async () => {
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValue({
            code: 200,
            result: { songs: [], songCount: 352 },
        } as any);
        vi.mocked(neteaseApi.legacySearch).mockResolvedValue({
            code: 200,
            result: { songs: [], songCount: 352 },
        } as any);

        await expect(neteaseProvider.search!.searchSongs('一句再见', 30, 0)).rejects.toMatchObject({
            code: 'unavailable',
        });
    });

    // 第一次空结果已经花掉大半总预算：不再重试，空答案不可信，按报错加重试失败。
    it('fails an empty search that arrived too slowly to retry within the total cap', async () => {
        const now = vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(38_000);
        try {
            vi.mocked(neteaseApi.cloudSearch).mockResolvedValue({
                code: 200,
                result: { songCount: 0 },
            } as any);

            await expect(neteaseProvider.search!.searchSongs('一句再见', 30, 0)).rejects.toMatchObject({
                code: 'unavailable',
            });
            expect(neteaseApi.legacySearch).not.toHaveBeenCalled();
            expect(neteaseApi.beginAnonymousIdentityRefresh).not.toHaveBeenCalled();
        } finally {
            now.mockRestore();
        }
    });

    // 新身份已确认真空、但封顶只剩不到 3 秒：旧接口不再问，真空照常返回。
    it('returns a trusted empty when the fresh identity used up the total cap', async () => {
        const now = vi.spyOn(Date, 'now')
            .mockReturnValueOnce(0)
            .mockReturnValueOnce(20_000)
            .mockReturnValue(39_000);
        try {
            vi.mocked(neteaseApi.cloudSearch).mockResolvedValue({ code: 200, result: { songs: [], songCount: 0 } } as any);
            vi.mocked(neteaseAnswerHadSession).mockReturnValue(true);

            await expect(neteaseProvider.search!.searchSongs('zzzqqqxxyywwvvuu', 30, 0)).resolves.toMatchObject({
                items: [], total: 0,
            });
            expect(neteaseApi.legacySearch).not.toHaveBeenCalled();
        } finally {
            now.mockRestore();
        }
    });

    // 换身份那问失败、封顶又只剩不到 3 秒：把那问的失败交出去，不问旧接口。
    it('throws the fresh-identity failure when no cap is left for the older route', async () => {
        const now = vi.spyOn(Date, 'now')
            .mockReturnValueOnce(0)
            .mockReturnValueOnce(20_000)
            .mockReturnValue(39_000);
        try {
            const failure = new OnlineProviderError('unavailable', 'timed out', 'netease');
            vi.mocked(neteaseApi.cloudSearch)
                .mockResolvedValueOnce({ code: 200, result: { songCount: 0 } } as any)
                .mockRejectedValueOnce(failure);

            await expect(neteaseProvider.search!.searchSongs('一句再见', 30, 0)).rejects.toBe(failure);
            expect(neteaseApi.legacySearch).not.toHaveBeenCalled();
        } finally {
            now.mockRestore();
        }
    });

    // 登录态空结果来得太慢、封顶只剩不到 3 秒：旧接口也不问，按不可用失败。
    it('fails a signed-in empty search that arrived too slowly to retry', async () => {
        const now = vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(38_000);
        try {
            vi.mocked(neteaseApi.hasAccountSession).mockReturnValue(true);
            vi.mocked(neteaseApi.cloudSearch).mockResolvedValue({ code: 200, result: { songCount: 0 } } as any);

            await expect(neteaseProvider.search!.searchSongs('一句再见', 30, 0)).rejects.toMatchObject({
                code: 'unavailable',
            });
            expect(neteaseApi.legacySearch).not.toHaveBeenCalled();
            expect(neteaseApi.beginAnonymousIdentityRefresh).not.toHaveBeenCalled();
        } finally {
            now.mockRestore();
        }
    });

    // 新身份已确认真空，旧接口回空却报 songCount > 0（或没有 result）：以真空为准，
    // 不把这一自相矛盾的额外确认变成报错。
    it('keeps a trusted empty when the older route answers empty with a song count', async () => {
        vi.mocked(neteaseApi.cloudSearch).mockResolvedValue({ code: 200, result: { songs: [], songCount: 0 } } as any);
        vi.mocked(neteaseApi.legacySearch).mockResolvedValue({ code: 200, result: { songs: [], songCount: 352 } } as any);
        vi.mocked(neteaseAnswerHadSession).mockReturnValue(true);

        await expect(neteaseProvider.search!.searchSongs('zzzqqqxxyywwvvuu', 30, 0)).resolves.toMatchObject({
            items: [], total: 0,
        });
    });

    // 竞速输家已被 abort：空结果也不换身份、不问旧接口，副作用停在原地。
    it('does not refresh the identity for a search that was already aborted', async () => {
        const controller = new AbortController();
        vi.mocked(neteaseApi.cloudSearch).mockImplementation(async () => {
            controller.abort();
            return { code: 200, result: { songCount: 0 } } as any;
        });

        await expect(neteaseProvider.search!.searchSongs('一句再见', 30, 0, { signal: controller.signal }))
            .rejects.toMatchObject({ name: 'AbortError' });
        expect(neteaseApi.beginAnonymousIdentityRefresh).not.toHaveBeenCalled();
        expect(neteaseApi.legacySearch).not.toHaveBeenCalled();
    });

    // 换身份那问之后恢复步骤必跑：新身份没写上时由它把旧身份放回去（netease.ts 里测）。
    it('runs the identity restore step after the fresh-identity ask', async () => {
        const restore = vi.fn();
        vi.mocked(neteaseApi.beginAnonymousIdentityRefresh).mockReturnValue(restore);
        vi.mocked(neteaseApi.cloudSearch)
            .mockResolvedValueOnce({ code: 200, result: { songCount: 0 } } as any)
            .mockRejectedValueOnce(new OnlineProviderError('unavailable', 'timed out', 'netease'));
        vi.mocked(neteaseApi.legacySearch).mockResolvedValue({ code: 200, result: { songCount: 0 } } as any);

        await neteaseProvider.search!.searchSongs('一句再见', 30, 0).catch(() => undefined);

        expect(restore).toHaveBeenCalledTimes(1);
    });

    // `/song/detail` takes many ids: songs looked up together go 50 to a request, one request after another.
    it('looks many songs up 50 to a request, in the order of the ids, null for one NetEase does not have', async () => {
        const detail = (id: number) => ({ ...song, id, name: `Song ${id}`, sourceRef: undefined });
        let running = 0;
        let most = 0;
        vi.mocked(neteaseApi.getSongDetail).mockImplementation(async (ids: number[] | number) => {
            running += 1;
            most = Math.max(most, running);
            await new Promise(resolve => setTimeout(resolve, 1));
            running -= 1;
            // NetEase leaves out an id it has no song by, and need not answer in the order asked.
            const asked = (Array.isArray(ids) ? ids : [ids]).filter(id => id !== 404);
            return { songs: asked.reverse().map(detail) } as any;
        });
        const ids = [...Array.from({ length: 119 }, (_, index) => index + 1), 404];
        ids.splice(3, 0, 2);

        const songs = await neteaseProvider.playback!.getSongDetails!([...ids.map(String), 'not-a-number']);

        expect(vi.mocked(neteaseApi.getSongDetail).mock.calls.map(([asked]) => (asked as number[]).length)).toEqual([50, 50, 20]);
        expect(most).toBe(1);
        expect(songs).toHaveLength(ids.length + 1);
        expect(songs[0]).toMatchObject({ id: 1, name: 'Song 1', sourceRef: { kind: 'online', providerId: 'netease', mediaId: '1' } });
        expect(songs[3]?.name).toBe('Song 2');
        expect(songs[ids.length - 2]?.name).toBe('Song 119');
        expect(songs.slice(-2)).toEqual([null, null]);
    });

    // A refusing answer says nothing of which songs NetEase has: the call fails, it does not answer
    // "none of these" (a lookup would take every id for gone). `/song/detail` still leaves `songs`
    // on it, empty (netease.ts's getSongDetail).
    it.each([
        ['the local service cannot reach NetEase', { code: 502, msg: 'getaddrinfo ENOTFOUND interfacepc.music.163.com' }, 'unavailable'],
        ['NetEase refuses the request', { code: -462, message: '绑定手机号后才能继续操作' }, 'unavailable'],
        ['the session is signed out', { code: 301 }, 'auth-required'],
    ])('rejects a batch when %s, instead of answering null for every id', async (_label, response, errorCode) => {
        vi.mocked(neteaseApi.getSongDetail).mockResolvedValue({ ...response, songs: [] } as any);
        await expect(neteaseProvider.playback!.getSongDetails!(['1', '2'])).rejects.toMatchObject({
            code: errorCode,
            providerId: 'netease',
            cause: { code: response.code },
        });
    });

    it('rejects when a later batch is refused, though an earlier one was answered', async () => {
        vi.mocked(neteaseApi.getSongDetail)
            .mockResolvedValueOnce({ code: 200, songs: [{ ...song, id: 1, sourceRef: undefined }] } as any)
            .mockResolvedValueOnce({ code: 502, songs: [] } as any);
        const ids = Array.from({ length: 51 }, (_, index) => String(index + 1));

        await expect(neteaseProvider.playback!.getSongDetails!(ids)).rejects.toMatchObject({ code: 'unavailable' });
        expect(neteaseApi.getSongDetail).toHaveBeenCalledTimes(2);
    });

    // omni.getSongDetails hands it groups of this many, each its own request through the caller's runner.
    it('says how many ids one song detail request carries', () => {
        expect(neteaseProvider.playback?.songDetailsPerRequest).toBe(NETEASE_SONG_DETAIL_BATCH);
        expect(NETEASE_SONG_DETAIL_BATCH).toBe(50);
    });

    it('normalizes album collection metadata into provider fields', async () => {
        vi.mocked(neteaseApi.getArtistAlbums).mockResolvedValue({
            hotAlbums: [{
                id: 7,
                name: 'Album',
                picUrl: 'https://example.test/album.jpg',
                artist: { id: 9, name: 'Artist' },
                alias: ['Alias'],
                publishTime: 1704067200000,
                company: 'Publisher',
            }],
            more: false,
        } as any);

        const page = await neteaseProvider.catalog!.getArtistAlbums!(9, 10, 0);
        expect(page.items[0]).toMatchObject({
            id: 7,
            coverUrl: 'https://example.test/album.jpg',
            artists: [{ id: 9, name: 'Artist' }],
            aliases: ['Alias'],
            publishedAt: 1704067200000,
            publisher: 'Publisher',
        });
    });

    it("pages an artist's songs with the whole count NetEase answers (#918)", async () => {
        vi.mocked(neteaseApi.getArtistSongs).mockResolvedValue({ songs: [{ id: 1, name: 'One', ar: [], al: { id: 0, name: '' } }], more: true, total: 418 } as any);
        await expect(neteaseProvider.catalog!.getArtistSongs!(9, 50, 50)).resolves.toMatchObject({ hasMore: true, nextOffset: 51, total: 418 });
        expect(neteaseApi.getArtistSongs).toHaveBeenCalledWith(9, 50, 50);

        // 没给总数（或给的不是正数）时不编一个出来：补页照 more 走。
        vi.mocked(neteaseApi.getArtistSongs).mockResolvedValue({ songs: [], more: false, total: '0' } as any);
        const page = await neteaseProvider.catalog!.getArtistSongs!(9, 50, 0);
        expect(page.total).toBeUndefined();
        expect(page.hasMore).toBe(false);
    });

    it('reads an album as an album whatever release type NetEase gives it', async () => {
        vi.mocked(neteaseApi.getAlbum).mockResolvedValue({
            album: { id: 7, name: 'Album', type: '专辑', subType: '录音室版', size: 10 },
            songs: [],
        } as any);
        vi.mocked(neteaseApi.getArtistAlbums).mockResolvedValue({
            hotAlbums: [{ id: 8, name: 'Single', type: 'EP/Single' }, { id: 9, name: 'LP', type: '专辑' }],
            more: false,
        } as any);

        await expect(neteaseProvider.catalog!.getAlbumDetail!(7)).resolves.toMatchObject({ id: 7, type: 'album' });
        const page = await neteaseProvider.catalog!.getArtistAlbums!(3, 10, 0);
        expect(page.items.map((album) => album.type)).toEqual(['album', 'album']);
    });

    // As for the song details: a refusal says nothing of whether the album or the artist is there. It
    // used to come back as the collection asked with (an album) or null (an artist), which a caller that
    // asks with an id alone reads as "no such album / artist".
    it.each([
        ['the local service cannot reach NetEase', { code: 502, msg: 'getaddrinfo ENOTFOUND interfacepc.music.163.com' }, 'unavailable'],
        ['NetEase refuses the request', { code: -462, message: '绑定手机号后才能继续操作' }, 'unavailable'],
        ['the session is signed out', { code: 301 }, 'auth-required'],
    ])('rejects an album or artist detail when %s, instead of answering none', async (_label, response, errorCode) => {
        vi.mocked(neteaseApi.getAlbum).mockResolvedValue(response as any);
        vi.mocked(neteaseApi.getArtistDetail).mockResolvedValue(response as any);
        const asked = { providerId: 'netease', id: 7, type: 'album' as const, name: '' };
        await expect(neteaseProvider.catalog!.getAlbumDetail!(7, asked)).rejects.toMatchObject({
            code: errorCode,
            providerId: 'netease',
            cause: { code: response.code },
        });
        await expect(neteaseProvider.catalog!.getArtistDetail!(9)).rejects.toMatchObject({
            code: errorCode,
            providerId: 'netease',
            cause: { code: response.code },
        });
    });

    it('still answers none for an album or artist NetEase answers without one', async () => {
        const asked = { providerId: 'netease', id: 7, type: 'album' as const, name: 'Kept' };
        vi.mocked(neteaseApi.getAlbum).mockResolvedValue({ code: 200, songs: [] } as any);
        vi.mocked(neteaseApi.getArtistDetail).mockResolvedValue({ code: 200, data: {} } as any);
        await expect(neteaseProvider.catalog!.getAlbumDetail!(7, asked)).resolves.toBe(asked);
        await expect(neteaseProvider.catalog!.getArtistDetail!(9)).resolves.toBeNull();
    });

    it('normalizes artist and full album biographies into the unified description field', async () => {
        vi.mocked(neteaseApi.getArtistDetail).mockResolvedValue({
            data: {
                artist: {
                    id: 9,
                    name: 'Artist',
                    briefDesc: 'Artist biography',
                    musicSize: 12,
                    albumSize: 3,
                },
            },
        } as any);
        vi.mocked(neteaseApi.getAlbum).mockResolvedValue({
            album: {
                id: 7,
                name: 'Album',
                picUrl: 'https://example.test/album.jpg',
                briefDesc: 'Album biography',
                artist: { id: 9, name: 'Artist' },
                size: 10,
            },
            songs: [],
        } as any);

        await expect(neteaseProvider.catalog!.getArtistDetail!(9)).resolves.toMatchObject({
            description: 'Artist biography',
        });
        await expect(neteaseProvider.catalog!.getAlbumDetail!(7)).resolves.toMatchObject({
            description: 'Album biography',
            artists: [{ id: 9, name: 'Artist' }],
        });
    });

    it('maps personalized playlist copywriter into the unified description field', async () => {
        vi.mocked(neteaseApi.getPersonalizedPlaylists).mockResolvedValue({
            result: [{
                id: 7,
                name: 'Recommended Playlist',
                picUrl: 'https://example.test/playlist.jpg',
                copywriter: '猜你喜欢的歌单',
            }],
        } as any);

        const collections = await neteaseProvider.recommendations!.getRecommendedCollections!(10);
        expect(collections[0]).toMatchObject({
            name: 'Recommended Playlist',
            description: '猜你喜欢的歌单',
        });
    });

    // What NetEase's answer means is said in neteaseFailure.ts; the provider throws, and asks once: no
    // lower level on the client's side.
    it('throws what the song URL request threw where it never reached the API, or got no JSON back', async () => {
        const tagged = Object.assign(
            new Error('NetEase API request /song/url/v1 failed: fetch failed', { cause: new TypeError('fetch failed') }),
            { networkFailure: true },
        );
        vi.mocked(neteaseApi.getSongUrl).mockRejectedValue(tagged);
        const unreached = await neteaseProvider.playback!.getAudioSource(song, 'high').catch((thrown: unknown) => thrown);
        expect(unreached).toBe(tagged);
        expect(describeNeteaseFailure('audio', unreached)).toEqual({ case: 'unreachable' });

        const unread = Object.assign(new Error('NetEase API /song/url/v1 returned HTTP 503 without a JSON body: (empty)'), { httpStatus: 503 });
        vi.mocked(neteaseApi.getSongUrl).mockRejectedValue(unread);
        const error = await neteaseProvider.playback!.getAudioSource(song, 'high').catch((thrown: unknown) => thrown);
        expect(describeNeteaseFailure('audio', error)).toEqual({ case: 'unknown', httpStatus: 503 });
    });

    it.each([
        [{ code: 200, data: [{ url: null, code: -110, fee: 1 }] }, { case: 'subscription-required', code: '-110' }],
        [{ code: 200, data: [{ url: null, code: -110, fee: 4 }] }, { case: 'purchase-required', code: '-110' }],
        [{ code: 200, data: [{ url: null, code: -110, fee: 8 }] }, { case: 'entitlement-required', code: '-110' }],
        [{ code: 200, data: [{ url: null, code: 404 }] }, { case: 'no-audio', code: '404' }],
        [{ code: 200, data: [] }, { case: 'no-audio' }],
        [{ code: 301, msg: '需要登录' }, { code: '301', message: '需要登录' }],
    ])('throws for the song URL answer %j, which reads as %j', async (response, detail) => {
        vi.mocked(neteaseApi.getSongUrl).mockResolvedValue(response as any);
        const error = await neteaseProvider.playback!.getAudioSource(song, 'high').catch((thrown: unknown) => thrown);
        expect(error).toBeInstanceOf(OnlineProviderError);
        expect(describeNeteaseFailure('audio', error)).toEqual(detail);
        expect(neteaseApi.getSongUrl).toHaveBeenCalledTimes(1);
    });

    it('decides availability from the privilege itself, not from isSongMarkedUnavailable', () => {
        // L10 的 mock 只认 st === -200；新逻辑对 -300 给 unknown，对有可播档位的 -200 也给 unknown。
        expect(neteaseProvider.playback!.getAvailability!({ ...song, privilege: { st: -300 } })).toEqual({
            state: 'unknown',
            reason: 'restricted',
        });
        expect(neteaseProvider.playback!.getAvailability!({ ...song, privilege: { st: -200, pl: 320000 } })).toEqual({
            state: 'unknown',
            reason: 'restricted',
        });
        expect(neteaseProvider.playback!.getAvailability!({ ...song, privilege: { st: -200, cs: true } })).toEqual({
            state: 'unknown',
            reason: 'restricted',
        });
        expect(neteaseProvider.playback!.getAvailability!({
            ...song,
            privilege: { st: -200 },
            noCopyrightRcmd: { typeDesc: '其它版本可播' },
        })).toEqual({ state: 'unavailable', reason: 'taken-down', label: '其它版本可播' });
        expect(neteaseProvider.playback!.getAvailability!(song)).toEqual({ state: 'playable' });
    });

    // omni.getSongReplacement says what a failed lookup means (runRequest): the provider hands the error on.
    it('throws a failed replacement lookup as it was thrown', async () => {
        const unavailableSong = { ...song, privilege: { st: -200 } };
        const tagged = Object.assign(new Error('NetEase API request /song/copyright/rcmd failed: fetch failed'), { networkFailure: true });
        vi.mocked(neteaseApi.getUnavailableSongReplacement).mockRejectedValueOnce(tagged);
        await expect(neteaseProvider.playback!.getReplacement!(unavailableSong)).rejects.toBe(tagged);
    });

    it('owns unavailable status and replacement normalization inside the provider', async () => {
        const unavailableSong = { ...song, privilege: { st: -200 } };
        expect(neteaseProvider.playback!.getAvailability!(unavailableSong)).toMatchObject({
            state: 'unavailable',
        });

        vi.mocked(neteaseApi.getUnavailableSongReplacement).mockResolvedValue({
            replacementSong: { ...song, id: 43 },
            replacementSongId: 43,
            typeDesc: '版权替代版本',
        } as any);
        await expect(neteaseProvider.playback!.getReplacement!(unavailableSong)).resolves.toMatchObject({
            label: '版权替代版本',
            song: { id: 43, sourceRef: { providerId: 'netease', mediaId: '43' } },
        });
    });

    it.each([
        [801, 'waiting'],
        [802, 'scanned'],
        [803, 'confirmed'],
        [800, 'expired'],
    ])('maps QR code %s to %s', async (code, state) => {
        vi.mocked(neteaseApi.checkQr).mockResolvedValue({ code } as any);
        await expect(neteaseProvider.auth!.checkLogin!('key')).resolves.toMatchObject({ state });
    });

    // NetEase's own 502, which its docs say can follow a scan: the local backend hands it on with HTTP 200
    // (util/request.js lets 502 through as an answer), so it reaches checkLogin as an answer, not a throw.
    it('keeps NetEase\'s code and words on an unmapped QR response', async () => {
        vi.mocked(neteaseApi.checkQr).mockResolvedValue({ code: 502, message: 'NetEase said 502' } as any);
        await expect(neteaseProvider.auth!.checkLogin!('key')).resolves.toEqual({
            state: 'error',
            message: 'code 502: NetEase said 502',
            failure: { code: '502', message: 'NetEase said 502' },
        });
    });

    // The local backend could not reach NetEase (a reset connection, a refused proxy): it answers HTTP 502,
    // and the code is still good at NetEase, so the window checks again.
    it.each(['read ECONNRESET', 'socket hang up', 'connect ECONNREFUSED 127.0.0.1:7890'])(
        'reads a check the local backend answered 502 (%s) as a passing error, with the backend\'s words',
        async msg => {
            vi.mocked(neteaseApi.checkQr).mockRejectedValue(new NeteaseLoginHttpError(502, { code: 502, msg }));
            await expect(neteaseProvider.auth!.checkLogin!('key')).resolves.toEqual({
                state: 'error',
                message: `HTTP 502: code 502: ${msg}`,
                failure: { httpStatus: 502, code: '502', message: msg },
                transient: true,
            });
        },
    );

    it('throws instead of handing out an empty QR key or image, carrying the backend response', async () => {
        vi.mocked(neteaseApi.getQrKey).mockResolvedValue({ code: 200, data: { unikey: 'k1' } } as any);
        await expect(neteaseProvider.auth!.startLogin!()).resolves.toBe('k1');
        const refused = { code: 400, msg: 'no key' };
        vi.mocked(neteaseApi.getQrKey).mockResolvedValue(refused as any);
        await expect(neteaseProvider.auth!.startLogin!()).rejects.toMatchObject({
            code: 'invalid-response',
            message: 'NetEase gave no QR key: code 400: no key',
            cause: refused,
        });

        vi.mocked(neteaseApi.createQr).mockResolvedValue({ code: 200, data: { qrimg: 'data:image/png;base64,AAAA' } } as any);
        await expect(neteaseProvider.auth!.createQr!('k1')).resolves.toBe('data:image/png;base64,AAAA');
        vi.mocked(neteaseApi.createQr).mockResolvedValue({ code: 400, msg: 'key is required' } as any);
        await expect(neteaseProvider.auth!.createQr!('k1')).rejects.toMatchObject({
            code: 'invalid-response',
            message: 'NetEase QR image request failed: code 400: key is required',
        });
    });
});

// 谁登录着：null 只在网易云自己说没有登录时给（accountRead.ts 据此删掉保存的登录）。没问到的回答抛错，登录留着。
describe('neteaseProvider login status', () => {
    const profile = { userId: 7, nickname: 'Listener' };
    const signedIn = { data: { code: 200, account: { id: 7 }, profile } };
    const account = { code: 200, account: { id: 7 }, profile };

    beforeEach(() => vi.clearAllMocks());

    it('names the user where both checks name the same one', async () => {
        vi.mocked(neteaseApi.getLoginStatus).mockResolvedValue(signedIn as any);
        vi.mocked(neteaseApi.getUserAccount).mockResolvedValue(account as any);
        await expect(neteaseProvider.auth!.getLoginStatus()).resolves.toMatchObject({ id: 7, nickname: 'Listener' });
    });

    // What the local backend answers where it cannot reach NetEase (HTTP 502), and what NetEase refuses with.
    it.each([
        ['the local service cannot reach NetEase', { code: 502, msg: 'connect ECONNREFUSED 127.0.0.1:7890' }],
        ['NetEase answers a server error', { code: 503, msg: 'Request failed with status code 503' }],
        ['NetEase refuses the request', { code: -462, message: '绑定手机号后才能继续操作' }],
        ['NetEase answers another code', { code: 400 }],
    ])('rejects, instead of answering nobody, where %s', async (_label, response) => {
        const refusal = { code: 'unavailable', providerId: 'netease', cause: { code: response.code } };
        vi.mocked(neteaseApi.getLoginStatus).mockResolvedValue(response as any);
        await expect(neteaseProvider.auth!.getLoginStatus()).rejects.toMatchObject(refusal);
        expect(neteaseApi.getUserAccount).not.toHaveBeenCalled();

        vi.mocked(neteaseApi.getLoginStatus).mockResolvedValue(signedIn as any);
        vi.mocked(neteaseApi.getUserAccount).mockResolvedValue(response as any);
        await expect(neteaseProvider.auth!.getLoginStatus()).rejects.toMatchObject(refusal);
    });

    it.each([301, 401, 403])('answers nobody where NetEase says code %s', async code => {
        vi.mocked(neteaseApi.getLoginStatus).mockResolvedValue({ code } as any);
        await expect(neteaseProvider.auth!.getLoginStatus()).resolves.toBeNull();

        vi.mocked(neteaseApi.getLoginStatus).mockResolvedValue(signedIn as any);
        vi.mocked(neteaseApi.getUserAccount).mockResolvedValue({ code } as any);
        await expect(neteaseProvider.auth!.getLoginStatus()).resolves.toBeNull();
    });

    it('answers nobody where NetEase answers without a profile', async () => {
        vi.mocked(neteaseApi.getLoginStatus).mockResolvedValue({ data: { code: 200, account: null, profile: null } } as any);
        await expect(neteaseProvider.auth!.getLoginStatus()).resolves.toBeNull();

        vi.mocked(neteaseApi.getLoginStatus).mockResolvedValue(signedIn as any);
        vi.mocked(neteaseApi.getUserAccount).mockResolvedValue({ code: 200, account: null, profile: null } as any);
        await expect(neteaseProvider.auth!.getLoginStatus()).resolves.toBeNull();
    });

    // A remote API's gateway answering on its own, or an empty answer: NetEase said nothing, so it is not nobody.
    it.each([
        ['an answer without a code', {}],
        ['a gateway error of its own', { error: { message: 'Bad Gateway' } }],
    ])('rejects, instead of answering nobody, where the answer is %s', async (_label, response) => {
        const refusal = { code: 'unavailable', providerId: 'netease' };
        vi.mocked(neteaseApi.getLoginStatus).mockResolvedValue(response as any);
        await expect(neteaseProvider.auth!.getLoginStatus()).rejects.toMatchObject(refusal);

        vi.mocked(neteaseApi.getLoginStatus).mockResolvedValue(signedIn as any);
        vi.mocked(neteaseApi.getUserAccount).mockResolvedValue(response as any);
        await expect(neteaseProvider.auth!.getLoginStatus()).rejects.toMatchObject(refusal);
    });
});

// 网易云 `/user/playlist` 的「我喜欢的音乐」是 `specialType: 5`（数字）；首页特殊集合靠 isLiked 认它。
describe('neteaseProvider user playlists', () => {
    beforeEach(() => vi.clearAllMocks());

    it('marks its own specialType 5 playlist as liked and leaves the rest alone', async () => {
        vi.mocked(neteaseApi.getUserPlaylists).mockResolvedValue({
            playlist: [
                { id: 11, name: 'amtx喜欢的音乐', specialType: 5, subscribed: false, creator: { userId: 7, nickname: 'amtx' } },
                { id: 12, name: '自建歌单', specialType: 0, subscribed: false, creator: { userId: 7, nickname: 'amtx' } },
                // 收藏来的别人的「喜欢的音乐」也是 5：不能当成自己的（移除会变成取消自己的喜欢）。
                { id: 13, name: '别人喜欢的音乐', specialType: 5, subscribed: true, creator: { userId: 8, nickname: 'other' } },
            ],
        } as any);

        const page = await neteaseProvider.library!.getUserPlaylists!(7, 30, 0);

        expect(neteaseApi.getUserPlaylists).toHaveBeenCalledWith(7, 30, 0);
        expect(page.items.map(item => [item.id, item.isLiked])).toEqual([[11, true], [12, undefined], [13, undefined]]);
        // 归一化结果进缓存后回灌（omni.normalizeCachedCollection）仍是「我喜欢的音乐」。
        expect(neteaseProvider.normalizeCollection!(page.items[0]).isLiked).toBe(true);
        expect(neteaseProvider.normalizeCollection!(page.items[1]).isLiked).toBeUndefined();
    });
});

describe('neteaseProvider liked song ids', () => {
    beforeEach(() => vi.clearAllMocks());

    it('returns the ids of a successful response', async () => {
        vi.mocked(neteaseApi.getLikedSongs).mockResolvedValue({ code: 200, ids: [1, 2, 3] } as any);
        await expect(neteaseProvider.library!.getLikedSongIds!(7)).resolves.toEqual({ ids: [1, 2, 3], whole: true });
        expect(neteaseApi.getLikedSongs).toHaveBeenCalledWith(7);
    });

    it('keeps an empty list when the account really likes nothing', async () => {
        vi.mocked(neteaseApi.getLikedSongs).mockResolvedValue({ code: 200, ids: [] } as any);
        await expect(neteaseProvider.library!.getLikedSongIds!(7)).resolves.toEqual({ ids: [], whole: true });
    });

    // An error body must not read as "likes nothing": the caller would clear every heart.
    it.each([
        ['a server error', { code: 502 }, 'unavailable'],
        ['a missing ids list', { code: 200 }, 'unavailable'],
        ['no status code', { msg: 'busy' }, 'unavailable'],
        ['a signed-out session', { code: 301 }, 'auth-required'],
    ])('rejects %s instead of answering with no likes', async (_label, response, errorCode) => {
        vi.mocked(neteaseApi.getLikedSongs).mockResolvedValue(response as any);
        await expect(neteaseProvider.library!.getLikedSongIds!(7)).rejects.toMatchObject({ code: errorCode });
    });

    it('counts the liked list by the list itself, in one request, and fails where the list cannot be read', async () => {
        vi.mocked(neteaseApi.getLikedSongs).mockResolvedValue({ code: 200, ids: [1, 2, 3] } as any);
        await expect(neteaseProvider.library!.getLikedSongCount!(7)).resolves.toBe(3);
        expect(neteaseApi.getLikedSongs).toHaveBeenCalledTimes(1);

        // An error body is not a list of no songs.
        vi.mocked(neteaseApi.getLikedSongs).mockResolvedValue({ code: 502 } as any);
        await expect(neteaseProvider.library!.getLikedSongCount!(7)).rejects.toMatchObject({ code: 'unavailable' });
    });
});

describe('neteaseProvider listening reports', () => {
    const reported: UnifiedSong = {
        ...song,
        name: '歌名',
        artists: [{ id: 7, name: '歌手 A' }, { id: 8, name: '歌手 B' }],
    };

    beforeEach(() => vi.clearAllMocks());

    // The id must name a track of the catalogue: a play of anything else is a play of no song.
    it.each([
        ['a catalogue track', { kind: 'online', providerId: 'netease', mediaId: '186016' }, true],
        ['a song stored without a source', undefined, true],
        ['a cloud-disk upload', { kind: 'online', providerId: 'netease', mediaId: '186016', variant: 'cloud' }, false],
        ['an id that is not a number', { kind: 'online', providerId: 'netease', mediaId: 'abc' }, false],
        ['the id zero', { kind: 'online', providerId: 'netease', mediaId: '0' }, false],
    ])('takes a report of %s: %s', (_label, sourceRef, expected) => {
        const canReport = neteaseProvider.playbackReports!.canReport!;
        expect(canReport({ ...reported, sourceRef } as UnifiedSong)).toBe(expected);
    });

    it('sends the played seconds and never a source id', async () => {
        vi.mocked(neteaseApi.scrobbleV1).mockResolvedValue({ code: 200 } as any);

        await neteaseProvider.playbackReports!.reportPlayback(reported, {
            playedSeconds: 45.6,
            totalSeconds: 240,
            quality: 'high',
        });

        const params = vi.mocked(neteaseApi.scrobbleV1).mock.calls[0][0];
        expect(params).toEqual({
            id: 42,
            time: 46,
            name: '歌名',
            artist: '歌手 A, 歌手 B',
            level: 'exhigh',
            bitrate: 320,
            total: 240,
        });
        expect(params).not.toHaveProperty('sourceid');
    });

    it.each([
        ['standard', 'standard', 128],
        ['high', 'exhigh', 320],
        ['lossless', 'lossless', 999],
        ['hires', 'hires', 1999],
    ] as const)('maps %s quality to level %s', async (quality, level, bitrate) => {
        vi.mocked(neteaseApi.scrobbleV1).mockResolvedValue({ code: 200 } as any);

        await neteaseProvider.playbackReports!.reportPlayback(reported, { playedSeconds: 45, quality });

        expect(vi.mocked(neteaseApi.scrobbleV1).mock.calls[0][0]).toMatchObject({ level, bitrate });
    });

    it('rejects a report the account was not signed in for', async () => {
        vi.mocked(neteaseApi.scrobbleV1).mockResolvedValue({ code: 301 } as any);

        await expect(neteaseProvider.playbackReports!.reportPlayback(reported, { playedSeconds: 45 }))
            .rejects.toMatchObject({ code: 'auth-required' });
    });

    it('rejects a response that carries no status code at all', async () => {
        // A gateway error page, or an API build with no /scrobble/v1 route: valid JSON, no `code`.
        vi.mocked(neteaseApi.scrobbleV1).mockResolvedValue({ message: 'Not Found' } as any);

        await expect(neteaseProvider.playbackReports!.reportPlayback(reported, { playedSeconds: 45 }))
            .rejects.toMatchObject({ code: 'unavailable' });
    });

    it('rejects any other non-success code', async () => {
        vi.mocked(neteaseApi.scrobbleV1).mockResolvedValue({ code: 500 } as any);

        await expect(neteaseProvider.playbackReports!.reportPlayback(reported, { playedSeconds: 45 }))
            .rejects.toMatchObject({ code: 'unavailable' });
    });

    it('accepts a playlist change the API wraps as a success', async () => {
        vi.mocked(neteaseApi.updatePlaylistTracks).mockResolvedValue({ status: 200, body: { code: 200, trackIds: '[1,2]' } } as any);

        await expect(neteaseProvider.mutations!.updatePlaylistTracks!('add', { providerId: 'netease', id: 7, name: 'P', type: 'playlist' }, [
            { id: 1 } as any, { id: 2 } as any,
        ])).resolves.toBeUndefined();
        expect(neteaseApi.updatePlaylistTracks).toHaveBeenCalledWith('add', 7, [1, 2]);
    });

    it('throws when NetEase refuses a playlist change behind an HTTP 200', async () => {
        // The API passes NetEase's refusal through as the body, with status 200 (a song already in the list).
        vi.mocked(neteaseApi.updatePlaylistTracks).mockResolvedValue({ code: 502, message: '歌单内歌曲重复' } as any);
        await expect(neteaseProvider.mutations!.updatePlaylistTracks!('add', { providerId: 'netease', id: 7, name: 'P', type: 'playlist' }, [{ id: 1 } as any]))
            .rejects.toMatchObject({ code: 'unavailable' });

        vi.mocked(neteaseApi.updatePlaylistTracks).mockResolvedValue({ code: 301 } as any);
        await expect(neteaseProvider.mutations!.updatePlaylistTracks!('add', { providerId: 'netease', id: 7, name: 'P', type: 'playlist' }, [{ id: 1 } as any]))
            .rejects.toMatchObject({ code: 'auth-required' });
    });

    it('reads the daily style groups and the pick the style songs were made for (#938)', async () => {
        const recommendations = neteaseProvider.recommendations!;
        vi.mocked(neteaseApi.getDailyStyleConfigs).mockResolvedValue({
            code: 200,
            data: {
                categorys: [
                    { categoryId: 1000, categoryName: '曲风', tagVOList: [{ categoryId: 1000, tagId: 10004, tagName: '电音' }, { tagName: 'no id' }] },
                    { categoryId: 3000, categoryName: '情绪', tagVOList: [] },
                ],
            },
        } as any);
        await expect(recommendations.getDailyStyleGroups!()).resolves.toEqual([
            { id: '1000', name: '曲风', tags: [{ id: '10004', name: '电音' }] },
        ]);

        vi.mocked(neteaseApi.getDailyStyleSongs).mockResolvedValue({
            code: 200,
            data: { tags: { categoryId: 1000, categoryName: '曲风', tagVOList: [{ tagId: 10004, tagName: '电音' }, { tagId: 10015, tagName: '二次元' }] } },
            songs: [song],
        } as any);
        const answer = await recommendations.getDailyStyleSongs!();
        expect(answer.selection).toEqual({ groupId: '1000', tagIds: ['10004', '10015'] });
        expect(answer.songs).toHaveLength(1);

        vi.mocked(neteaseApi.getDailyStyleSongs).mockResolvedValue({ code: 200, data: { tags: null }, songs: [] } as any);
        await expect(recommendations.getDailyStyleSongs!()).resolves.toEqual({ songs: [], selection: null });
    });

    it('saves a daily style pick as numbers and throws when NetEase refuses it (#938)', async () => {
        const recommendations = neteaseProvider.recommendations!;
        vi.mocked(neteaseApi.setDailyStyle).mockResolvedValue({ code: 200, data: { saveSuccess: true } } as any);
        await recommendations.setDailyStyle!({ groupId: '1000', tagIds: ['10004', '10015'] });
        expect(neteaseApi.setDailyStyle).toHaveBeenCalledWith(1000, [10004, 10015]);

        vi.mocked(neteaseApi.setDailyStyle).mockResolvedValue({ code: 200, data: { saveSuccess: false } } as any);
        await expect(recommendations.setDailyStyle!({ groupId: '1000', tagIds: ['10004'] })).rejects.toBeInstanceOf(OnlineProviderError);
        vi.mocked(neteaseApi.setDailyStyle).mockResolvedValue({ code: 301 } as any);
        await expect(recommendations.setDailyStyle!({ groupId: '1000', tagIds: ['10004'] })).rejects.toMatchObject({ code: 'auth-required' });
    });
});

describe('neteaseProvider listening ranking', () => {
    beforeEach(() => vi.clearAllMocks());

    const listener = { id: 7, nickname: 'Listener', avatarUrl: 'https://img.test/avatar.jpg' };
    // `/user/record`'s rows, as the upstream module names them: { playCount, score, song }.
    const row = (id: number, playCount: unknown, cover?: string) => ({
        playCount, score: 100,
        song: { id, name: `Song ${id}`, ar: [], album: { id: 1, name: 'Album', ...(cover ? { coverUrl: cover } : {}) }, dt: 1000 },
    });

    it('asks type 1 for the last week and 0 for all time, and makes an entry a span that has songs', async () => {
        vi.mocked(neteaseApi.getUserRecord).mockImplementation(async (_uid: number, type: 0 | 1) => (type === 1
            ? { code: 200, weekData: [row(1, 12, 'https://img.test/1.jpg'), row(2, 3)] }
            : { code: 200, allData: [] }) as any);

        const entries = await neteaseProvider.library!.getListeningRankCollections!(listener);

        expect(vi.mocked(neteaseApi.getUserRecord).mock.calls).toEqual([[7, 1], [7, 0]]);
        expect(entries).toEqual([expect.objectContaining({
            providerId: 'netease', id: 'listening-rank-week-7', type: 'listening_rank', listeningRank: 'week',
            trackCount: 2, coverUrl: 'https://img.test/1.jpg', isOwned: false, creator: listener,
        })]);
    });

    it('fails where NetEase refuses, -2 (无权限访问, as an anonymous request is answered) too, rather than reading no songs', async () => {
        vi.mocked(neteaseApi.getUserRecord).mockResolvedValue({ code: -2, msg: '无权限访问' } as any);
        await expect(neteaseProvider.library!.getListeningRankCollections!(listener)).rejects.toMatchObject({ code: 'unavailable', cause: { code: -2 } });
        await expect(neteaseProvider.catalog!.getListeningRankTracks!('week', 10, 0, {
            providerId: 'netease', id: 'listening-rank-week-7', type: 'listening_rank', name: 'Week', listeningRank: 'week', creator: listener,
        })).rejects.toMatchObject({ code: 'unavailable' });

        vi.mocked(neteaseApi.getUserRecord).mockResolvedValue({ code: 301 } as any);
        await expect(neteaseProvider.library!.getListeningRankCollections!(listener)).rejects.toMatchObject({ code: 'auth-required' });

        vi.mocked(neteaseApi.getUserRecord).mockResolvedValue({ code: 200 } as any);
        await expect(neteaseProvider.library!.getListeningRankCollections!(listener)).rejects.toMatchObject({ code: 'invalid-response' });
    });

    it("reads the entry's user's songs in NetEase's order, each with its play count, a page a slice", async () => {
        vi.mocked(neteaseApi.getUserRecord).mockResolvedValue({ code: 200, allData: [row(5, 40), row(6, '9'), row(7, null)] } as any);
        const entry = { providerId: 'netease', id: 'listening-rank-all-7', type: 'listening_rank', name: 'All', listeningRank: 'all' as const, creator: listener };

        const first = await neteaseProvider.catalog!.getListeningRankTracks!('all', 2, 0, entry);
        expect(neteaseApi.getUserRecord).toHaveBeenCalledWith(7, 0);
        expect(first.items.map(item => [item.id, item.listenCount])).toEqual([[5, 40], [6, 9]]);
        expect(first).toMatchObject({ total: 3, hasMore: true, nextOffset: 2 });

        const rest = await neteaseProvider.catalog!.getListeningRankTracks!('all', 2, 2, entry);
        expect(rest.items.map(item => item.id)).toEqual([7]);
        expect(rest.items[0]).not.toHaveProperty('listenCount');
        expect(rest).toMatchObject({ hasMore: false, nextOffset: 3 });

        await expect(neteaseProvider.catalog!.getListeningRankTracks!('all', 2, 0, { ...entry, creator: undefined }))
            .rejects.toMatchObject({ code: 'invalid-response' });
    });
});

describe('neteaseProvider confirmed playback status', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        clearConfirmedPlaybackStatuses();
    });

    // A flagged song, anonymously: no login is stubbed anywhere in this file.
    const flaggedSong: UnifiedSong = { ...song, fee: 1 };

    it('notes a whole address for a flagged song as free-full', async () => {
        vi.mocked(neteaseApi.getSongUrl).mockResolvedValue({ data: [{ url: 'http://music.test/song.mp3' }] } as any);

        const source = await neteaseProvider.playback!.getAudioSource(flaggedSong, 'standard');

        expect(source?.preview).toBeUndefined();
        expect(confirmedPlaybackStatusOf(flaggedSong)).toBe('free-full');
    });

    it('notes a trial clip for a flagged song as premium-required', async () => {
        vi.mocked(neteaseApi.getSongUrl).mockResolvedValue({
            data: [{ url: 'http://music.test/song.mp3', freeTrialInfo: { start: 0, end: 30000 } }],
        } as any);

        const source = await neteaseProvider.playback!.getAudioSource(flaggedSong, 'standard');

        expect(source?.preview).toBe(true);
        expect(confirmedPlaybackStatusOf(flaggedSong)).toBe('premium-required');
    });

    it.each([
        ['a null freeTrialInfo is a whole song', null, undefined, 'free-full'],
        ['the unlock path writing the string null is a whole song', 'null', undefined, 'free-full'],
        ['a zero freeTrialInfo is a whole song', 0, undefined, 'free-full'],
        ['an empty-string freeTrialInfo is a whole song', '', undefined, 'free-full'],
        ['a numeric freeTrialInfo is a trial clip, not a whole song', 1, true, 'premium-required'],
        ['a non-empty string freeTrialInfo other than null is a trial clip', 'trial', true, 'premium-required'],
    ] as const)('F3: %s', async (_label, freeTrialInfo, expectedPreview, expectedVerdict) => {
        // Only the two known whole-song forms (null, and the unlock path's 'null'
        // string) count as whole: any other truthy shape is treated as a trial clip,
        // so a trial is never silently played as a whole song.
        vi.mocked(neteaseApi.getSongUrl).mockResolvedValue({
            data: [{ url: 'http://music.test/song.mp3', freeTrialInfo }],
        } as any);

        const source = await neteaseProvider.playback!.getAudioSource(flaggedSong, 'standard');

        expect(source?.preview).toBe(expectedPreview);
        expect(confirmedPlaybackStatusOf(flaggedSong)).toBe(expectedVerdict);
    });

    it('notes no address for want of a membership as premium-required', async () => {
        vi.mocked(neteaseApi.getSongUrl).mockResolvedValue({ data: [{ url: null, code: -110, fee: 1 }] } as any);

        await expect(neteaseProvider.playback!.getAudioSource(flaggedSong, 'standard'))
            .rejects.toMatchObject({ code: 'not-playable' });
        expect(confirmedPlaybackStatusOf(flaggedSong)).toBe('premium-required');
    });

    it('notes a string -110 code for want of a membership as premium-required', async () => {
        // The failure classifier reads the code with Number(...) (neteaseFailure.ts); the
        // no-address check here must read it the same way, or the row label and the
        // playback-failure reason contradict each other.
        vi.mocked(neteaseApi.getSongUrl).mockResolvedValue({ data: [{ url: null, code: '-110', fee: 1 }] } as any);

        await expect(neteaseProvider.playback!.getAudioSource(flaggedSong, 'standard'))
            .rejects.toMatchObject({ code: 'not-playable' });
        expect(confirmedPlaybackStatusOf(flaggedSong)).toBe('premium-required');
    });

    it('notes nothing where no address came back for no stated permission reason', async () => {
        vi.mocked(neteaseApi.getSongUrl).mockResolvedValue({ data: [{ url: null, code: -460, fee: 0 }] } as any);

        await expect(neteaseProvider.playback!.getAudioSource(flaggedSong, 'standard'))
            .rejects.toMatchObject({ code: 'not-playable' });
        expect(confirmedPlaybackStatusOf(flaggedSong)).toBeNull();
    });
});
