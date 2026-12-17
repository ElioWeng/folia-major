import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSearchKinds, resolveCommandPaletteSearchSource, useSearchNavigationStore } from '@/stores/useSearchNavigationStore';
import { omni } from '@/services/onlineMusic/omni';
import { neteaseApi } from '@/services/onlineMusic/netease/netease';
import { getNavidromeConfig, navidromeApi } from '@/services/navidromeService';
import type { LocalLibraryAssignment, LocalLibraryEntity } from '@/types/localLibrary';

vi.mock('@/services/onlineMusic/netease/netease', () => ({
    neteaseAnswerHadSession: vi.fn(),
    NETEASE_SEARCH_REQUEST_LIMIT_MS: 15_000,
    neteaseApi: {
        cloudSearch: vi.fn(),
        legacySearch: vi.fn(),
        hasAccountSession: vi.fn(() => false),
        beginAnonymousIdentityRefresh: vi.fn(() => () => undefined),
        normalizeSongResult: vi.fn((raw: unknown) => raw),
    },
}));

vi.mock('@/services/navidromeService', () => ({
    getNavidromeConfig: vi.fn(() => null),
    navidromeApi: {
        search: vi.fn(),
        toNavidromeSong: vi.fn(),
    },
}));

describe('useSearchNavigationStore', () => {
    const cloudSearchMock = vi.mocked(neteaseApi.cloudSearch);
    const getNavidromeConfigMock = vi.mocked(getNavidromeConfig);
    const navidromeSearchMock = vi.mocked(navidromeApi.search);
    const toNavidromeSongMock = vi.mocked(navidromeApi.toNavidromeSong);
    const deps = {
        localSongs: [],
        t: (_key: string, fallback?: string) => fallback || '',
    };

    beforeEach(() => {
        cloudSearchMock.mockReset();
        getNavidromeConfigMock.mockReset();
        getNavidromeConfigMock.mockReturnValue(null);
        navidromeSearchMock.mockReset();
        toNavidromeSongMock.mockReset();
        useSearchNavigationStore.setState({
            homeViewTab: 'playlist',
            searchQuery: '',
            searchSourceTab: 'netease',
            searchKind: 'song',
            searchResults: null,
            collectionResults: null,
            resultTotal: null,
            searchReturnView: 'home',
            isSearchOpen: false,
            isSearching: false,
            isLoadingMore: false,
            searchError: null,
            requestId: 0,
            offset: 0,
            limit: 30,
            hasMore: false,
            scrollTop: 0,
            searchCache: {},
        });
    });

    it('uses the active online provider for command palette searches', () => {
        expect(resolveCommandPaletteSearchSource({
            id: 1,
            name: 'NetEase track still playing',
            artists: [],
            album: { id: 1, name: '' },
            durationMs: 1,
        }, 'netease', 'kugou')).toBe('kugou');
        expect(resolveCommandPaletteSearchSource(null, 'netease', 'kugou')).toBe('kugou');
    });

    it('searches albums through omni, keeps the kind and caches the page apart from the songs', async () => {
        cloudSearchMock.mockResolvedValueOnce({
            result: { albums: [{ id: 18909, name: 'Partners', size: 13, artists: [{ id: 6452, name: 'Jay' }] }], albumCount: 40 },
        } as any);

        await useSearchNavigationStore.getState().submitSearch({ query: 'jay', sourceTab: 'netease', kind: 'album', deps });

        let state = useSearchNavigationStore.getState();
        expect(cloudSearchMock).toHaveBeenLastCalledWith('jay', 30, 0, 10, undefined, expect.any(AbortSignal));
        expect(state.searchKind).toBe('album');
        expect(state.searchResults).toEqual([]);
        expect(state.collectionResults).toEqual([expect.objectContaining({ providerId: 'netease', id: 18909, type: 'album' })]);
        expect(state).toMatchObject({ resultTotal: 40, hasMore: true, offset: 1 });

        // Songs of the same query are another search; going back to the albums restores them from the cache.
        cloudSearchMock.mockResolvedValueOnce({ result: { songs: [], songCount: 0 } } as any);
        await useSearchNavigationStore.getState().submitSearch({ query: 'jay', sourceTab: 'netease', kind: 'song', deps });
        expect(useSearchNavigationStore.getState().collectionResults).toEqual([]);

        useSearchNavigationStore.getState().restoreSearch({ query: 'jay', sourceTab: 'netease', kind: 'album' });
        state = useSearchNavigationStore.getState();
        expect(state.searchKind).toBe('album');
        expect(state.collectionResults).toEqual([expect.objectContaining({ id: 18909 })]);
        expect(state.resultTotal).toBe(40);
    });

    it('starts the results of a new search at the top, whatever the list before wrote back while it unmounted', async () => {
        cloudSearchMock.mockImplementationOnce(async () => {
            // The list of the previous results unmounts once the search starts, and writes its scroll position back.
            useSearchNavigationStore.getState().setSearchScrollTop(2000);
            return { result: { albums: [], albumCount: 0 } } as any;
        });

        await useSearchNavigationStore.getState().submitSearch({ query: 'jay', sourceTab: 'netease', kind: 'album', deps });

        expect(useSearchNavigationStore.getState().scrollTop).toBe(0);
        expect(useSearchNavigationStore.getState().submittedQuery).toBe('jay');
    });

    it('loads more of the results on screen by the query that found them, not the one still being typed', async () => {
        cloudSearchMock
            .mockResolvedValueOnce({ result: { songs: [{ id: 1, name: 'A', artists: [], album: { id: 1, name: '' }, durationMs: 1 }], songCount: 2 } } as any)
            .mockResolvedValueOnce({ result: { songs: [{ id: 2, name: 'B', artists: [], album: { id: 2, name: '' }, durationMs: 1 }], songCount: 2 } } as any);
        await useSearchNavigationStore.getState().submitSearch({ query: 'jay', sourceTab: 'netease', kind: 'song', deps });

        useSearchNavigationStore.getState().setSearchQuery('jay cho');
        await useSearchNavigationStore.getState().loadMoreSearchResults({ deps });
        useSearchNavigationStore.getState().setSearchScrollTop(120);

        const state = useSearchNavigationStore.getState();
        expect(cloudSearchMock).toHaveBeenLastCalledWith('jay', 30, 1, 1, undefined, expect.any(AbortSignal));
        expect(state.searchResults).toHaveLength(2);
        expect(state.searchQuery).toBe('jay cho');
        expect(state.searchCache['netease:song:jay']).toMatchObject({ offset: 2, scrollTop: 120 });
        expect(state.searchCache['netease:song:jay cho']).toBeUndefined();
    });

    it('drops a search answer that arrives after another search was restored from history', async () => {
        let answer: (value: unknown) => void = () => undefined;
        cloudSearchMock.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }) as any);
        const pending = useSearchNavigationStore.getState().submitSearch({ query: 'late', sourceTab: 'netease', kind: 'song', deps });

        useSearchNavigationStore.getState().restoreSearch({ query: 'earlier', sourceTab: 'netease', kind: 'song' });
        answer({ result: { songs: [{ id: 9, name: 'Late', artists: [], album: { id: 9, name: '' }, durationMs: 1 }], songCount: 1 } });
        // The caller must not push the dropped search onto the history: that would bring back a search page without results.
        await expect(pending).resolves.toBe(false);

        const state = useSearchNavigationStore.getState();
        expect(state.submittedQuery).toBe('earlier');
        expect(state.searchResults).toBeNull();
        expect(state.isSearching).toBe(false);
    });

    it('searches songs where the source has no album or playlist search', async () => {
        useSearchNavigationStore.setState({ searchKind: 'playlist' });

        await useSearchNavigationStore.getState().submitSearch({ query: 'world', sourceTab: 'local', deps });

        expect(useSearchNavigationStore.getState().searchKind).toBe('song');
        expect(cloudSearchMock).not.toHaveBeenCalled();
    });

    it('submits a local search and opens the overlay', async () => {
        const didSearch = await useSearchNavigationStore.getState().submitSearch({
            query: 'world',
            sourceTab: 'local',
            deps: {
                ...deps,
                localSongs: [
                    {
                        id: '1',
                        fileName: 'hello.mp3',
                        filePath: '/tmp/hello.mp3',
                        duration: 120000,
                        fileSize: 10,
                        mimeType: 'audio/mpeg',
                        addedAt: 1,
                        title: 'Hello World',
                        titleOrigin: 'import',
                        importedMetadata: { title: 'Hello World', titleSource: 'filename', artistNames: ['Singer'], albumName: 'Album' },
                    },
                ],
            },
        });

        const state = useSearchNavigationStore.getState();

        expect(didSearch).toBe(true);
        expect(state.isSearchOpen).toBe(true);
        expect(state.searchQuery).toBe('world');
        expect(state.searchSourceTab).toBe('local');
        expect(state.searchResults).toHaveLength(1);
        expect(state.hasMore).toBe(false);
    });

    it('appends more netease results when loading the next page', async () => {
        cloudSearchMock
            .mockResolvedValueOnce({
                result: {
                    songs: [
                        { id: 1, name: 'Track 1', artists: [], album: { id: 1, name: 'Album 1' }, durationMs: 1000 },
                        { id: 2, name: 'Track 2', artists: [], album: { id: 2, name: 'Album 2' }, durationMs: 1000 },
                    ],
                    songCount: 4,
                },
            } as any)
            .mockResolvedValueOnce({
                result: {
                    songs: [
                        { id: 3, name: 'Track 3', artists: [], album: { id: 3, name: 'Album 3' }, durationMs: 1000 },
                        { id: 4, name: 'Track 4', artists: [], album: { id: 4, name: 'Album 4' }, durationMs: 1000 },
                    ],
                    songCount: 4,
                },
            } as any);

        await useSearchNavigationStore.getState().submitSearch({
            query: 'folio',
            sourceTab: 'netease',
            deps,
        });

        await useSearchNavigationStore.getState().loadMoreSearchResults({ deps });

        const state = useSearchNavigationStore.getState();

        // 首屏拉 100 条候选池重排（neteaseProvider），加载更多从池子坐标续要。
        expect(cloudSearchMock).toHaveBeenNthCalledWith(1, 'folio', 100, 0, 1, undefined, expect.any(AbortSignal));
        expect(cloudSearchMock).toHaveBeenNthCalledWith(2, 'folio', 30, 2, 1, undefined, expect.any(AbortSignal));
        expect(state.searchResults).toHaveLength(4);
        expect(state.hasMore).toBe(false);
        expect(state.offset).toBe(4);
    });

    it('restores the matching cached search results and scroll position', async () => {
        cloudSearchMock.mockResolvedValueOnce({
            result: {
                songs: [{ id: 9, name: 'Cached', artists: [], album: { id: 1, name: 'Album' }, durationMs: 1000 }],
                songCount: 1,
            },
        } as any);
        await useSearchNavigationStore.getState().submitSearch({
            query: 'cached',
            sourceTab: 'netease',
            deps,
        });
        useSearchNavigationStore.getState().setSearchScrollTop(240);
        useSearchNavigationStore.setState({ isSearchOpen: false, searchResults: null, scrollTop: 0 });

        useSearchNavigationStore.getState().restoreSearch({
            query: 'cached',
            sourceTab: 'netease',
        });

        const state = useSearchNavigationStore.getState();
        expect(state.isSearchOpen).toBe(true);
        expect(state.searchQuery).toBe('cached');
        expect(state.searchResults).toHaveLength(1);
        expect(state.scrollTop).toBe(240);
    });

    it('does not reuse cached results from a different query', async () => {
        cloudSearchMock.mockResolvedValueOnce({
            result: {
                songs: [{ id: 9, name: 'Cached', artists: [], album: { id: 1, name: 'Album' }, durationMs: 1000 }],
                songCount: 1,
            },
        } as any);
        await useSearchNavigationStore.getState().submitSearch({
            query: 'cached',
            sourceTab: 'netease',
            deps,
        });

        useSearchNavigationStore.getState().restoreSearch({
            query: 'different',
            sourceTab: 'netease',
        });

        expect(useSearchNavigationStore.getState().searchResults).toBeNull();
    });

    it('searches Navidrome songs through the configured source adapter', async () => {
        getNavidromeConfigMock.mockReturnValue({ baseUrl: 'https://navi.test' } as any);
        navidromeSearchMock.mockResolvedValue({
            song: [{ id: 'song-1', title: 'Navidrome Track' }],
        } as any);
        toNavidromeSongMock.mockReturnValue({
            id: 'song-1',
            name: 'Navidrome Track',
            artists: [{ id: 0, name: 'Artist' }],
            album: { id: 0, name: 'Album' },
            durationMs: 1000,
            isNavidrome: true,
        } as any);

        await useSearchNavigationStore.getState().submitSearch({
            query: 'navi',
            sourceTab: 'navidrome',
            deps,
        });

        expect(navidromeSearchMock).toHaveBeenCalled();
        expect(useSearchNavigationStore.getState().searchResults?.[0]).toEqual(expect.objectContaining({
            name: 'Navidrome Track',
            isNavidrome: true,
        }));
    });

    it('attaches stable local artist and album entity ids to local results', async () => {
        const entities: LocalLibraryEntity[] = [
            {
                id: 'artist-1',
                kind: 'artist',
                displayName: 'Singer',
                aliases: ['Singer'],
                normalizedAliases: ['singer'],
                createdAt: 1,
                updatedAt: 1,
            },
            {
                id: 'album-1',
                kind: 'album',
                displayName: 'Album',
                aliases: ['Album'],
                normalizedAliases: ['album'],
                createdAt: 1,
                updatedAt: 1,
            },
        ];
        const assignments: LocalLibraryAssignment[] = [{
            songId: 'local-1',
            artistEntityIds: ['artist-1'],
            albumEntityId: 'album-1',
            artistOrigin: 'import',
            albumOrigin: 'import',
            updatedAt: 1,
        }];

        await useSearchNavigationStore.getState().submitSearch({
            query: 'local',
            sourceTab: 'local',
            deps: {
                ...deps,
                localSongs: [{
                    id: 'local-1',
                    fileName: 'local.mp3',
                    filePath: '/local.mp3',
                    duration: 1000,
                    fileSize: 1,
                    mimeType: 'audio/mpeg',
                    addedAt: 1,
                    title: 'Local',
                    titleOrigin: 'import',
                    importedMetadata: { title: 'Local', titleSource: 'filename', artistNames: ['Singer'], albumName: 'Album' },
                }],
                localLibraryCatalog: { entities, assignments },
            },
        });

        const [result] = useSearchNavigationStore.getState().searchResults || [];
        expect(result.artists[0]).toEqual(expect.objectContaining({ entityId: 'artist-1' }));
        expect(result.album).toEqual(expect.objectContaining({ entityId: 'album-1' }));
    });

    it('keeps the newest result when an older request resolves later', async () => {
        let resolveFirst: ((value: any) => void) | undefined;
        cloudSearchMock
            .mockImplementationOnce(() => new Promise(resolve => {
                resolveFirst = resolve;
            }))
            .mockResolvedValueOnce({
                result: {
                    songs: [{ id: 2, name: 'Newest', artists: [], album: { id: 2, name: 'Album' }, durationMs: 1000 }],
                    songCount: 1,
                },
            } as any);

        const firstRequest = useSearchNavigationStore.getState().submitSearch({
            query: 'old',
            sourceTab: 'netease',
            deps,
        });
        await useSearchNavigationStore.getState().submitSearch({
            query: 'new',
            sourceTab: 'netease',
            deps,
        });
        resolveFirst?.({
            result: {
                songs: [{ id: 1, name: 'Old', artists: [], album: { id: 1, name: 'Album' }, durationMs: 1000 }],
                songCount: 1,
            },
        });
        await firstRequest;

        expect(useSearchNavigationStore.getState().searchQuery).toBe('new');
        expect(useSearchNavigationStore.getState().searchResults?.[0]?.name).toBe('Newest');
    });

    it('exposes a recoverable error state after a failed search', async () => {
        cloudSearchMock.mockRejectedValueOnce(new Error('network'));

        await useSearchNavigationStore.getState().submitSearch({
            query: 'failure',
            sourceTab: 'netease',
            deps,
        });

        expect(useSearchNavigationStore.getState()).toMatchObject({
            isSearching: false,
            searchResults: [],
            searchError: 'network',
        });
    });

    it('lets the same search succeed on retry after it failed', async () => {
        // 重试按钮走的正是这条路：第一次失败记下报错，第二次同一查询成功后报错清掉、结果出来。
        cloudSearchMock
            .mockRejectedValueOnce(new Error('network'))
            .mockResolvedValueOnce({
                result: {
                    songs: [{ id: 1, name: 'Retried', artists: [], album: { id: 1, name: 'Album' }, durationMs: 1000 }],
                    songCount: 1,
                },
            } as any);

        await useSearchNavigationStore.getState().submitSearch({
            query: 'retry',
            sourceTab: 'netease',
            deps,
        });
        expect(useSearchNavigationStore.getState()).toMatchObject({
            isSearching: false,
            searchResults: [],
            searchError: 'network',
        });

        await useSearchNavigationStore.getState().submitSearch({
            query: 'retry',
            sourceTab: 'netease',
            deps,
        });

        const state = useSearchNavigationStore.getState();
        expect(state.searchError).toBeNull();
        expect(state.isSearching).toBe(false);
        expect(state.searchResults).toHaveLength(1);
        expect(state.searchResults?.[0]?.name).toBe('Retried');
    });

    it('shows a real empty result without an error, so the page says no results instead of failing', async () => {
        // 带身份回的 200 空结果是真的没歌：结果空、没有报错，界面画“未找到相关结果”，
        // 而不是报错与重试。没身份的空结果走另一条路（provider 层抛错，见 neteaseProvider.test.ts）。
        // 空结果先换新匿名身份再搜、再问旧接口（neteaseProvider 的重试链），三路都空才是真空。
        const empty = { code: 200, result: { songs: [], songCount: 0 } } as any;
        cloudSearchMock.mockResolvedValueOnce(empty).mockResolvedValueOnce(empty);
        vi.mocked(neteaseApi.legacySearch).mockResolvedValueOnce(empty);

        await useSearchNavigationStore.getState().submitSearch({
            query: 'zzzqqqxxyywwvvuu',
            sourceTab: 'netease',
            deps,
        });

        expect(useSearchNavigationStore.getState()).toMatchObject({
            isSearching: false,
            searchResults: [],
            searchError: null,
        });
    });

    it('retains paged results and can retry after a load-more error', async () => {
        cloudSearchMock
            .mockResolvedValueOnce({
                result: {
                    songs: [{ id: 1, name: 'First', artists: [], album: { id: 1, name: 'Album' }, durationMs: 1000 }],
                    songCount: 2,
                },
            } as any)
            .mockRejectedValueOnce(new Error('page failed'))
            .mockResolvedValueOnce({
                result: {
                    songs: [{ id: 2, name: 'Second', artists: [], album: { id: 1, name: 'Album' }, durationMs: 1000 }],
                    songCount: 2,
                },
            } as any);

        await useSearchNavigationStore.getState().submitSearch({
            query: 'paged',
            sourceTab: 'netease',
            deps,
        });
        await useSearchNavigationStore.getState().loadMoreSearchResults({ deps });

        expect(useSearchNavigationStore.getState()).toMatchObject({
            searchError: 'page failed',
            hasMore: true,
        });
        expect(useSearchNavigationStore.getState().searchResults).toHaveLength(1);

        await useSearchNavigationStore.getState().loadMoreSearchResults({ deps });

        expect(useSearchNavigationStore.getState().searchError).toBeNull();
        expect(useSearchNavigationStore.getState().searchResults).toHaveLength(2);
        expect(useSearchNavigationStore.getState().hasMore).toBe(false);
    });

    it('keeps the chosen source and its results while it is still offered (a platform switch resets nothing)', () => {
        const results = [{ id: 1, name: 'Kept' }] as any;
        useSearchNavigationStore.setState({ searchSourceTab: 'qq', searchResults: results, searchQuery: 'q', requestId: 3 });

        expect(useSearchNavigationStore.getState().keepSearchSourceWithin(['netease', 'qq', 'local'], 'netease')).toBe(false);

        expect(useSearchNavigationStore.getState()).toMatchObject({
            searchSourceTab: 'qq',
            searchResults: results,
            searchQuery: 'q',
            requestId: 3,
        });
    });

    it('falls back when the chosen source is no longer offered, dropping its results and any search on its way', () => {
        const results = [{ id: 1, name: 'Gone' }] as any;
        useSearchNavigationStore.setState({
            searchSourceTab: 'qq',
            searchKind: 'album',
            searchResults: results,
            collectionResults: [] as any,
            searchQuery: 'q',
            submittedQuery: 'q',
            isSearching: true,
            hasMore: true,
            offset: 30,
            requestId: 3,
        });

        expect(useSearchNavigationStore.getState().keepSearchSourceWithin(['netease', 'local'], 'netease')).toBe(true);

        expect(useSearchNavigationStore.getState()).toMatchObject({
            searchSourceTab: 'netease',
            searchResults: null,
            collectionResults: null,
            searchQuery: 'q',
            submittedQuery: 'q',
            isSearching: false,
            hasMore: false,
            offset: 0,
            requestId: 4,
        });
    });

    it('falls back from a local or Navidrome source that is no longer offered, to songs', () => {
        useSearchNavigationStore.setState({ searchSourceTab: 'navidrome', searchKind: 'song' });
        useSearchNavigationStore.getState().keepSearchSourceWithin(['netease', 'local'], 'netease');
        expect(useSearchNavigationStore.getState().searchSourceTab).toBe('netease');

        useSearchNavigationStore.setState({ searchSourceTab: 'local' });
        useSearchNavigationStore.getState().keepSearchSourceWithin(['netease'], 'netease');
        expect(useSearchNavigationStore.getState()).toMatchObject({ searchSourceTab: 'netease', searchKind: 'song' });
    });

    it('selectSearchSource switches to a link-paste source without searching and keeps the typed query', () => {
        const searchSpy = vi.spyOn(omni, 'searchProviderSongs');
        useSearchNavigationStore.setState({
            searchQuery: 'Shape of You',
            submittedQuery: 'Shape of You',
            searchSourceTab: 'netease',
            searchKind: 'album',
            searchResults: [],
            collectionResults: [],
            resultTotal: 3,
            hasMore: true,
            requestId: 4,
        });
        try {
            useSearchNavigationStore.getState().selectSearchSource('appleMusic');
            expect(useSearchNavigationStore.getState()).toMatchObject({
                searchSourceTab: 'appleMusic',
                searchKind: 'song',
                searchQuery: 'Shape of You',
                submittedQuery: '',
                searchResults: null,
                collectionResults: null,
                resultTotal: null,
                isSearching: false,
                searchError: null,
                hasMore: false,
                requestId: 5,
            });
            expect(searchSpy).not.toHaveBeenCalled();
        } finally {
            searchSpy.mockRestore();
        }
    });

    it('openSearchSource opens the search page on a link-paste source without searching', () => {
        const searchSpy = vi.spyOn(omni, 'searchProviderSongs');
        useSearchNavigationStore.setState({
            searchQuery: 'Shape of You',
            submittedQuery: 'Shape of You',
            searchSourceTab: 'netease',
            searchKind: 'album',
            searchResults: [],
            collectionResults: [],
            resultTotal: 3,
            hasMore: true,
            requestId: 4,
            isSearchOpen: false,
        });
        try {
            useSearchNavigationStore.getState().openSearchSource('appleMusic');
            expect(useSearchNavigationStore.getState()).toMatchObject({
                searchSourceTab: 'appleMusic',
                searchKind: 'song',
                searchQuery: 'Shape of You',
                submittedQuery: '',
                searchResults: null,
                collectionResults: null,
                resultTotal: null,
                isSearching: false,
                searchError: null,
                hasMore: false,
                requestId: 5,
                isSearchOpen: true,
            });
            expect(searchSpy).not.toHaveBeenCalled();
            // Already on that source: the results stay, only the page opens.
            useSearchNavigationStore.setState({ searchResults: [], isSearchOpen: false });
            useSearchNavigationStore.getState().openSearchSource('appleMusic');
            expect(useSearchNavigationStore.getState()).toMatchObject({ searchSourceTab: 'appleMusic', isSearchOpen: true, searchResults: [] });
        } finally {
            searchSpy.mockRestore();
        }
    });

    it('getSearchKinds gives a link-paste source only the song kind, so no kind tabs render', () => {
        // 粘贴链接的来源没有关键词搜索：种类页签点了也不会搜。Apple Music 本来也只声明了单曲搜索，
        // 这里把“只留单曲”写成一条显式规则，免得以后有来源既粘贴链接又声明了专辑/歌单搜索时页签变死控件。
        expect(getSearchKinds('appleMusic')).toEqual(['song']);
    });

    it('submitSearch on a link-paste source calls no provider search and reports no error', async () => {
        const searchSpy = vi.spyOn(omni, 'searchProviderSongs');
        try {
            const didSearch = await useSearchNavigationStore.getState().submitSearch({
                query: 'Shape of You',
                sourceTab: 'appleMusic',
                deps,
            });
            expect(didSearch).toBe(true);
            expect(useSearchNavigationStore.getState()).toMatchObject({
                searchResults: [],
                searchError: null,
                isSearching: false,
                hasMore: false,
            });
            expect(searchSpy).not.toHaveBeenCalled();
        } finally {
            searchSpy.mockRestore();
        }
    });

    it('a search that times out ends the spinner with an error, so the page can offer a retry', async () => {
        // 超时本身在 transport 层证明（neteaseSearchTimeout.test.ts）；这里证明超时到了
        // 搜索页的状态：不再转圈、记下失败，界面据此画错误与重试按钮。
        const { OnlineRequestTimeout } = await import('@/services/onlineMusic/failure/onlineRequestLimit');
        cloudSearchMock.mockRejectedValueOnce(new OnlineRequestTimeout(15_000));

        const didSearch = await useSearchNavigationStore.getState().submitSearch({
            query: '一句再见',
            sourceTab: 'netease',
            kind: 'song',
            deps,
        });

        expect(didSearch).toBe(true);
        const state = useSearchNavigationStore.getState();
        expect(state.isSearching).toBe(false);
        expect(state.searchResults).toEqual([]);
        expect(typeof state.searchError).toBe('string');
        expect(state.searchError).toContain('15 s');
    });

    it('aborts the search still in flight when another is submitted or the kind switches, without an error', async () => {
        // 慢连接上只丢弃旧结果不够：旧请求还占着连接，新搜索排在它后面。重复提交、切种类
        // 都要把上一搜的信号中止掉，信号一路传到平台的搜索请求；中止不是失败，不写 searchError。
        const signals: AbortSignal[] = [];
        cloudSearchMock.mockImplementation((...args: unknown[]) => {
            const signal = args[5] as AbortSignal;
            signals.push(signal);
            return new Promise((_resolve, reject) => {
                signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
            }) as any;
        });
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            const first = useSearchNavigationStore.getState().submitSearch({ query: '一句再见', sourceTab: 'netease', kind: 'song', deps });
            const second = useSearchNavigationStore.getState().submitSearch({ query: '起风了', sourceTab: 'netease', kind: 'song', deps });
            expect(signals).toHaveLength(2);
            expect(signals[0].aborted).toBe(true);
            expect(signals[1].aborted).toBe(false);
            await expect(first).resolves.toBe(false);
            expect(useSearchNavigationStore.getState().searchError).toBeNull();
            expect(useSearchNavigationStore.getState().isSearching).toBe(true);

            const third = useSearchNavigationStore.getState().submitSearch({ query: '起风了', sourceTab: 'netease', kind: 'album', deps });
            expect(signals).toHaveLength(3);
            expect(signals[1].aborted).toBe(true);
            await expect(second).resolves.toBe(false);
            expect(useSearchNavigationStore.getState().searchError).toBeNull();
            expect(errorSpy).not.toHaveBeenCalled();

            // 切来源同样中止在途的那一搜。
            useSearchNavigationStore.getState().selectSearchSource('local');
            expect(signals[2].aborted).toBe(true);
            await expect(third).resolves.toBe(false);
            expect(useSearchNavigationStore.getState().searchError).toBeNull();
        } finally {
            errorSpy.mockRestore();
        }
    });

    it('aborts a load-more still in flight when history is restored, without an error', async () => {
        // 加载更多也是在途搜索：恢复历史先中止它，而不是让它在慢连接上占着、晚到再被丢弃。
        useSearchNavigationStore.setState({
            submittedQuery: 'jay',
            searchQuery: 'jay',
            searchSourceTab: 'netease',
            searchKind: 'song',
            searchResults: [],
            hasMore: true,
            offset: 30,
            requestId: 1,
        });
        let loadMoreSignal: AbortSignal | undefined;
        cloudSearchMock.mockImplementation((...args: unknown[]) => {
            loadMoreSignal = args[5] as AbortSignal;
            return new Promise((_resolve, reject) => {
                loadMoreSignal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
            }) as any;
        });
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            const loading = useSearchNavigationStore.getState().loadMoreSearchResults({ deps });
            expect(useSearchNavigationStore.getState().isLoadingMore).toBe(true);
            expect(loadMoreSignal?.aborted).toBe(false);

            useSearchNavigationStore.getState().restoreSearch({ query: '起风了', sourceTab: 'netease', kind: 'song' });
            expect(loadMoreSignal?.aborted).toBe(true);
            await loading;

            const state = useSearchNavigationStore.getState();
            expect(state.submittedQuery).toBe('起风了');
            expect(state.isLoadingMore).toBe(false);
            expect(state.isSearching).toBe(false);
            expect(state.searchError).toBeNull();
            expect(errorSpy).not.toHaveBeenCalled();
        } finally {
            errorSpy.mockRestore();
        }
    });

    it('passes the abort signal through a playlist search as well as a song search', async () => {
        // 歌单种类走 searchPlaylists，信号要一路传到平台的搜索请求（type 1000），
        // 不能只有歌曲种类能被中止。
        cloudSearchMock.mockResolvedValueOnce({
            result: { playlists: [{ id: 77, name: 'Jay list' }], playlistCount: 1 },
        } as any);

        await useSearchNavigationStore.getState().submitSearch({ query: 'jay', sourceTab: 'netease', kind: 'playlist', deps });

        expect(cloudSearchMock).toHaveBeenLastCalledWith('jay', 30, 0, 1000, undefined, expect.any(AbortSignal));
        const state = useSearchNavigationStore.getState();
        expect(state.searchKind).toBe('playlist');
        expect(state.collectionResults).toEqual([expect.objectContaining({ providerId: 'netease', id: 77, type: 'playlist' })]);
        expect(state.searchError).toBeNull();
    });
});
