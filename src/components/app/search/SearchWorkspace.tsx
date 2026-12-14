import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { AnimatePresence, motion, useTransform } from 'framer-motion';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import type { Theme, UnifiedSong } from '../../../types';
import type { MediaId, OmniCollection } from '../../../types/onlineMusic';
import { omni } from '../../../services/onlineMusic/omni';
import { playerBottomBarLiveOffset } from '../../../stores/motionSignals';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';
import { PLAYER_BOTTOM_BAR_SUBTITLE_CLEARANCE_PX } from '../../../utils/playerBottomBarLayout';
import {
    getSearchKinds,
    type SearchKind,
    type SearchSource,
    useSearchNavigationStore,
} from '../../../stores/useSearchNavigationStore';
import SearchResultsList from './SearchResultsList';
import { SHORT_VIEWPORT_QUERY } from './searchRowHeights';
import { getSearchHeaderCollapse } from './searchHeaderCollapse';
import { LIQUID_GLASS_SAFE_BOTTOM_PAD_CLASS, LIQUID_GLASS_SAFE_TOP_PAD_CLASS } from '../liquidGlass/liquidGlass';
import SearchComposition from './SearchComposition';
import SearchTabs, { useSearchSourceLabel } from './SearchTabs';
import { useAppleMusicEmbed } from '../appleMusic/useAppleMusicEmbed';
import AppleMusicEmbedPlayer from '../appleMusic/AppleMusicEmbedPlayer';
import { QishuiSearchForm, QishuiTabBody } from '../qishui/QishuiLinkPaste';
import { useQishuiSearch } from '../qishui/useQishuiSearch';
import { YouTubeLinkPasteBody } from '../youtube/YouTubeLinkPasteBody';
import { useCollectionNavigationStore } from '../../../stores/useCollectionNavigationStore';
import { useElapsedSeconds } from '../../../hooks/useElapsedSeconds';
import { useSearchSources } from './searchSources';
import SearchLinkPasteForm from './SearchLinkPasteForm';
import { collectToScratchpad } from '../../../stores/useScratchpadStore';
import { canOpenPlaylistPickerFor, openAddSongsToPlaylist } from '../../../stores/useAddToPlaylistStore';
import './search.css';

// src/components/app/search/SearchWorkspace.tsx
// 搜索页：搜索框、来源（当前在线平台、已登录与无需登录的在线平台、有歌时的本地、配好了的 Navidrome，见 searchSources）、
// 种类（单曲 / 专辑 / 歌单，在线平台搜得到几种就有几种），结果是一张列表；底下压着一幅随种类换站位、换来源时整幅
// 转一下的至上主义构图（SearchComposition）。选着的来源不再可用时回落到当前平台。
// 单曲行尾悬停出现的「加入速记簿」「收藏到歌单」直接交给速记簿与应用的歌单选择器（与资料库卡片上的同一对），
// 速记簿里这一组的出处是「搜索「词」」。

type SearchWorkspaceProps = {
    theme: Theme;
    isDaylight: boolean;
    onClose: () => void;
    onSubmitSearch: (source?: SearchSource, kind?: SearchKind) => void;
    onLoadMore: () => void;
    onPlayTrack: (track: UnifiedSong) => void;
    /** The app's own seek, handed to the Apple Music lyrics panel for a line tap once the NetEase copy is playing. */
    onSeekTrack?: (seconds: number) => void;
    /** The app's own pause, handed to the trial-clip mode: entering it pauses the app's player through the real transport pause. */
    onPauseAppPlayback?: () => void;
    onAddTrackToQueue: (track: UnifiedSong) => void;
    onOpenArtist: (track: UnifiedSong, artistName: string, artistId?: MediaId, entityId?: string) => void;
    onOpenAlbum: (track: UnifiedSong, albumName: string, albumId?: MediaId, entityId?: string) => void;
    /** 打开搜到的一张专辑或一个歌单。 */
    onOpenCollection: (collection: OmniCollection) => void;
    /**
     * 渲染前把结果重新套上当前的展示数据（本地曲目的歌手 / 专辑实体）。store 里的结果是提交那一刻的快照，
     * 本地曲库的实体目录在导入后要晚一拍才加载完，那之前搜到的行没有专辑、歌手链接是灰的；
     * 不在这里按当前目录重算，它们会一直停在那个状态，直到重新搜索。
     */
    resolveTrackDisplay?: (track: UnifiedSong) => UnifiedSong;
    /** 本地曲库里有没有歌：没有就不列「本地」这个来源。 */
    hasLocalSongs: boolean;
};

const PLACEHOLDER_KEYS: Record<SearchKind, string> = {
    song: 'search.placeholder',
    album: 'search.placeholderAlbum',
    playlist: 'search.placeholderPlaylist',
};

const SearchWorkspace: React.FC<SearchWorkspaceProps> = ({
    theme,
    isDaylight,
    onClose,
    onSubmitSearch,
    onLoadMore,
    onPlayTrack,
    onSeekTrack,
    onPauseAppPlayback,
    onAddTrackToQueue,
    onOpenArtist,
    onOpenAlbum,
    onOpenCollection,
    resolveTrackDisplay,
    hasLocalSongs,
}) => {
    const { t } = useTranslation();
    const {
        searchQuery,
        submittedQuery,
        searchSourceTab,
        searchKind,
        searchResults,
        collectionResults,
        resultTotal,
        isSearchOpen,
        isSearching,
        searchRequestId,
        isLoadingMore,
        searchError,
        hasMore,
        scrollTop,
        setSearchQuery,
        setSearchScrollTop,
    } = useSearchNavigationStore(useShallow(state => ({
        searchQuery: state.searchQuery,
        submittedQuery: state.submittedQuery,
        searchSourceTab: state.searchSourceTab,
        searchKind: state.searchKind,
        searchResults: state.searchResults,
        collectionResults: state.collectionResults,
        resultTotal: state.resultTotal,
        isSearchOpen: state.isSearchOpen,
        isSearching: state.isSearching,
        searchRequestId: state.requestId,
        isLoadingMore: state.isLoadingMore,
        searchError: state.searchError,
        hasMore: state.hasMore,
        scrollTop: state.scrollTop,
        setSearchQuery: state.setSearchQuery,
        setSearchScrollTop: state.setSearchScrollTop,
    })));
    const results = useMemo(() => {
        const raw = searchResults || [];
        return resolveTrackDisplay ? raw.map(resolveTrackDisplay) : raw;
    }, [resolveTrackDisplay, searchResults]);

    const collections = collectionResults || [];
    const isCollectionKind = searchKind !== 'song';
    const resultCount = isCollectionKind ? collections.length : results.length;
    const { sources, activeProviderId, linkPasteSources } = useSearchSources(hasLocalSongs);
    // 粘贴链接的来源：顶栏不再是关键词搜索框，只剩关闭；结果区也不再是搜索结果。
    // 汽水例外：顶栏是歌名搜索与粘贴分享共用的统一输入框，标签页体里只剩
    // 搜到的歌（没搜时是推荐歌单）。
    const isLinkPasteSource = linkPasteSources.includes(searchSourceTab);
    // 汽水在网页上没有桥：标签页里是自己的搜索框、粘贴表单与推荐歌单。
    const isQishuiPaste = searchSourceTab === 'qishui';
    // 汽水顶栏统一输入框的状态：歌名搜索与粘贴分享解析共用，输入框画在
    // 平台标签上面、结果区画在下面，两边共用这一份。
    const qishuiSearch = useQishuiSearch(onPlayTrack);
    const resetQishuiSearch = qishuiSearch.reset;
    // 关键词搜索之外也吃粘贴链接的来源：粘贴框挂在种类切换下面，不顶掉关键词搜索框。
    const showSearchLinkPaste = omni.supportsSearchLinkPaste(searchSourceTab);
    const embed = useAppleMusicEmbed();
    const kinds = useMemo(() => getSearchKinds(searchSourceTab), [searchSourceTab]);
    const hasCollection = useCollectionNavigationStore(state => Boolean(state.snapshot?.stack.length));
    // 播放条浮在搜索页之上（z-60 盖过搜索页的 z-50）：有歌在播时，底部留出胶囊的净空，
    // 否则滚到底的“加载更多”会被进度条盖住。净空跟字幕同一组数（基线 32 + 净空 80，
    // 见 PLAYER_SUBTITLE_BOTTOM_PX = 112），抬升量跟全局偏移走；没歌时不留，底部不留白。
    // 展开态胶囊高 132px、顶边在视口底上方约 164px，仍会短暂盖住页脚，已接受（展开是暂态，鼠标移开即收）。
    const hasCurrentSong = usePlaybackStore(state => state.currentSong !== null);
    const sectionRef = useRef<HTMLElement | null>(null);
    const headerRef = useRef<HTMLElement | null>(null);
    // 页眉收起的封顶值（页眉顶边到 section 顶边的距离 + 页眉高）：页眉尺寸
    // 只在来源/种类切换或窗口尺寸变时才变，缓存起来，滚动每帧不再读
    // offsetTop/offsetHeight（读布局会强制一次样式与布局计算）；尺寸变化
    // 时由 ResizeObserver 与窗口 resize 重测。
    const headerCapRef = useRef({ top: 0, height: 0 });
    // 矮视口下列表一滚，页眉就跟着往上收：收起量写进 section 上的 CSS 变量，
    // CSS 里 transform 把页眉往上顶、负 margin-bottom 把列表平面往上拉同一段，
    // 页眉底边和平面顶边始终对齐。直接改 DOM 变量，不经过 React state：
    // 滚动每帧都跑，setState 会让整个搜索页跟着重渲染。竖屏（高 > 500px）
    // 下也写这个变量，但 CSS 规则只在矮视口媒体查询里，竖屏写了也不生效。
    const applyHeaderCollapse = useCallback((listScrollTop: number) => {
        const section = sectionRef.current;
        if (!section) return;
        // 没有 matchMedia 的环境（如 jsdom 单测）算作非矮视口：页眉不收起。
        if (typeof window.matchMedia !== 'function' || !window.matchMedia(SHORT_VIEWPORT_QUERY).matches) {
            section.style.setProperty('--search-header-collapse', '0px');
            return;
        }
        const { top, height } = headerCapRef.current;
        const collapse = getSearchHeaderCollapse(listScrollTop, top, height);
        section.style.setProperty('--search-header-collapse', `${collapse}px`);
    }, []);

    // 页眉尺寸一变就重测收起封顶：打开搜索页时量一次，之后靠 ResizeObserver
    //（来源/种类切换改了页眉高）与窗口 resize（断点改了 section 的 padding、
    // 也就是页眉的 offsetTop）跟上。只读布局、只写 ref，不碰 React state。
    useEffect(() => {
        if (!isSearchOpen) return;
        const header = headerRef.current;
        if (!header) return;
        const measure = () => {
            headerCapRef.current = { top: header.offsetTop, height: header.offsetHeight };
        };
        measure();
        window.addEventListener('resize', measure);
        if (typeof ResizeObserver === 'undefined') {
            return () => window.removeEventListener('resize', measure);
        }
        const observer = new ResizeObserver(measure);
        observer.observe(header);
        return () => {
            window.removeEventListener('resize', measure);
            observer.disconnect();
        };
    }, [isSearchOpen]);

    // 新搜索一提交，页眉就回来：新结果从顶部开始渲染，不会产生滚动事件，
    // 光靠滚动驱动收不回上一次收起的页眉；新结果少到滚不动、或走到无滚动
    // 容器的失败分支时，触屏上再没有任何操作能把页眉滑回来（桌面有 Esc，
    // 手机横屏没有）。来源/种类切换与来源回落也是新搜索，同样复位。
    useEffect(() => {
        applyHeaderCollapse(0);
    }, [applyHeaderCollapse, isSearching, qishuiSearch.isSearching, qishuiSearch.submitted, searchKind, searchSourceTab, submittedQuery]);
    const playerBarClearancePx = useTransform(
        playerBottomBarLiveOffset,
        value => value + PLAYER_BOTTOM_BAR_SUBTITLE_CLEARANCE_PX,
    );
    const getSourceLabel = useSearchSourceLabel();
    // 搜歌进度：转圈之外说已等秒数，慢网络下知道它还在走。
    const searchWaitSeconds = useElapsedSeconds(isSearching && !isLinkPasteSource, undefined, searchRequestId);
    const collectTrack = useCallback((track: UnifiedSong) => {
        collectToScratchpad([track], submittedQuery.trim() ? { label: t('scratchpad.originSearch', { query: submittedQuery.trim() }) } : undefined);
    }, [submittedQuery, t]);
    const saveTrackToPlaylist = useCallback((track: UnifiedSong) => {
        if (canOpenPlaylistPickerFor(track)) openAddSongsToPlaylist([track]);
    }, []);
    const paperColor = isDaylight ? 'rgba(250,250,250,0.96)' : 'rgba(8,8,10,0.94)';
    const countLabel = resultTotal !== null && resultTotal >= resultCount
        ? String(resultTotal)
        : `${resultCount}${hasMore ? '+' : ''}`;

    // 选着的来源不再可用（退出了它的登录、mod 源关掉、本地曲库清空）：回落到当前平台，搜过词的话在那里再搜一遍。
    // 只在页面开着时看：启动时本地曲库还没读完，那时的「没有歌」不作数。
    useEffect(() => {
        if (!isSearchOpen) return;
        const fellBack = useSearchNavigationStore.getState().keepSearchSourceWithin(sources, activeProviderId);
        if (fellBack && submittedQuery.trim()) onSubmitSearch(activeProviderId);
    }, [activeProviderId, isSearchOpen, onSubmitSearch, sources, submittedQuery]);

    // 汽水搜索的状态抬到了搜索页：切走汽水标签页或关掉搜索页时清掉，和
    // 以前标签页体卸载时清空一次是同一回事。
    useEffect(() => {
        if (!isSearchOpen || searchSourceTab !== 'qishui') resetQishuiSearch();
    }, [isSearchOpen, searchSourceTab, resetQishuiSearch]);

    useEffect(() => {
        if (!isSearchOpen || hasCollection) return;
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                onClose();
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [hasCollection, isSearchOpen, onClose]);

    return (
        <AnimatePresence>
            {isSearchOpen && (
                <motion.section
                    ref={sectionRef}
                    initial={{ opacity: 0, y: 28 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 28 }}
                    className={`search-workspace ${LIQUID_GLASS_SAFE_TOP_PAD_CLASS} ${LIQUID_GLASS_SAFE_BOTTOM_PAD_CLASS} fixed inset-0 flex flex-col overflow-hidden px-4 py-5 sm:px-8 sm:py-7 ${
                        hasCollection ? 'z-[5]' : 'z-50'
                    }`}
                    style={{
                        color: theme.primaryColor,
                        backgroundColor: paperColor,
                        backdropFilter: 'blur(24px)',
                        '--search-ink': theme.primaryColor,
                        '--search-accent': theme.accentColor,
                        '--search-paper': isDaylight ? '#fafafa' : '#08080a',
                    } as React.CSSProperties}
                >
                    <SearchComposition
                        kind={searchKind}
                        query={submittedQuery}
                        source={searchSourceTab}
                        sourceIndex={sources.indexOf(searchSourceTab)}
                    />

                    <header ref={headerRef} className="mx-auto flex w-full max-w-5xl shrink-0 flex-col gap-5">
                        <div className="flex items-center gap-4">
                            {isQishuiPaste ? (
                                <QishuiSearchForm
                                    value={qishuiSearch.query}
                                    onChange={qishuiSearch.setQuery}
                                    isBusy={qishuiSearch.isBusy}
                                    onSubmit={qishuiSearch.submit}
                                    className="flex-1"
                                />
                            ) : isLinkPasteSource ? (
                                <div className="min-w-0 flex-1" aria-hidden="true" />
                            ) : (
                                <form
                                    className="search-field flex-1"
                                    onSubmit={(event) => {
                                        event.preventDefault();
                                        onSubmitSearch();
                                    }}
                                >
                                    <span className={`search-field-mark ${isSearching ? 'is-busy' : ''}`} aria-hidden="true" />
                                    <input
                                        value={searchQuery}
                                        onChange={event => setSearchQuery(event.target.value)}
                                        placeholder={t(PLACEHOLDER_KEYS[searchKind])}
                                        autoFocus
                                    />
                                </form>
                            )}
                            <button
                                type="button"
                                onClick={onClose}
                                className="search-close"
                                aria-label={t('ui.backToHome')}
                            >
                                <X size={20} />
                            </button>
                        </div>

                        <SearchTabs
                            sources={sources}
                            source={searchSourceTab}
                            kinds={kinds}
                            kind={searchKind}
                            onSelectSource={source => onSubmitSearch(source)}
                            onSelectKind={kind => onSubmitSearch(searchSourceTab, kind)}
                        />

                        {showSearchLinkPaste && (
                            <SearchLinkPasteForm
                                providerId={searchSourceTab}
                                providerLabel={getSourceLabel(searchSourceTab)}
                                onOpenCollection={onOpenCollection}
                                onAddTrackToQueue={onAddTrackToQueue}
                            />
                        )}

                        <div className="search-meta">
                            <span>{getSourceLabel(searchSourceTab)}</span>
                            {!isSearching && resultCount > 0 && (
                                <span>{t('search.resultCount', { n: countLabel })}</span>
                            )}
                        </div>
                    </header>

                    <div className="search-plane mx-auto mt-3 min-h-0 w-full max-w-5xl flex-1">
                        {isLinkPasteSource ? (
                            <div className="flex h-full flex-col">
                                <div className="min-h-0 flex-1 overflow-y-auto" onScroll={event => {
                                    // 只认外层容器自己滚：汽水的歌单与推荐歌单各有自己的滚动容器，
                                    // 它们的滚动事件也会冒到这里，currentTarget 的 scrollTop 恒为 0，
                                    // 不挡会把页眉的收起量清掉；那两处改走 onListScroll 传进来。
                                    if (event.target !== event.currentTarget) return;
                                    applyHeaderCollapse(event.currentTarget.scrollTop);
                                }}>
                                    {isQishuiPaste ? (
                                        <QishuiTabBody
                                            search={qishuiSearch}
                                            onListScroll={applyHeaderCollapse}
                                            onPlayTrack={onPlayTrack}
                                            onAddTrackToQueue={onAddTrackToQueue}
                                            onCollectTrack={collectTrack}
                                            canSaveTrackToPlaylist={canOpenPlaylistPickerFor}
                                            onSaveTrackToPlaylist={saveTrackToPlaylist}
                                            onOpenArtist={onOpenArtist}
                                            onOpenAlbum={onOpenAlbum}
                                            onOpenCollection={onOpenCollection}
                                        />
                                    ) : searchSourceTab === 'youtube' ? (
                                        <YouTubeLinkPasteBody onPlayTrack={onPlayTrack} />
                                    ) : embed.target ? (
                                        <AppleMusicEmbedPlayer controls={embed} onPlayTrack={onPlayTrack} onSeekTrack={onSeekTrack} onPauseAppPlayback={onPauseAppPlayback} />
                                    ) : (
                                        <div className="flex h-full flex-col items-center justify-center gap-6 text-center">
                                            <div className="search-void" aria-hidden="true" />
                                        </div>
                                    )}
                                </div>
                            </div>
                        ) : isSearching ? (
                            <div className="flex h-full flex-col items-center justify-center gap-4">
                                <div className="search-loader" role="status" aria-label={t('localMusic.searching')}>
                                    <i />
                                    <i />
                                    <i />
                                </div>
                                <p className="text-sm font-semibold tabular-nums opacity-60">{t('search.waiting', { seconds: searchWaitSeconds })}</p>
                            </div>
                        ) : searchError && resultCount === 0 ? (
                            <div className="flex h-full flex-col items-center justify-center gap-6 text-center">
                                <div className="search-void" aria-hidden="true" />
                                <p className="text-sm font-semibold opacity-70">{t('search.error')}</p>
                                <button
                                    type="button"
                                    onClick={() => onSubmitSearch()}
                                    className="search-flat-button"
                                >
                                    {t('search.retry')}
                                </button>
                            </div>
                        ) : resultCount === 0 ? (
                            <div className="flex h-full flex-col items-center justify-center gap-6 text-center">
                                <div className="search-void" aria-hidden="true" />
                                <p className="text-sm font-semibold opacity-60">{t('home.noResults')}</p>
                            </div>
                        ) : (
                            <div className="flex h-full flex-col">
                                <div className="min-h-0 flex-1">
                                    <SearchResultsList
                                        tracks={isCollectionKind ? undefined : results}
                                        collections={isCollectionKind ? collections : undefined}
                                        revealKey={`${searchSourceTab}:${searchKind}:${submittedQuery}`}
                                        scrollTop={scrollTop}
                                        onScrollTopChange={setSearchScrollTop}
                                        onListScroll={applyHeaderCollapse}
                                        onPlayTrack={onPlayTrack}
                                        onAddTrackToQueue={onAddTrackToQueue}
                                        onCollectTrack={collectTrack}
                                        canSaveTrackToPlaylist={canOpenPlaylistPickerFor}
                                        onSaveTrackToPlaylist={saveTrackToPlaylist}
                                        onOpenArtist={onOpenArtist}
                                        onOpenAlbum={onOpenAlbum}
                                        onOpenCollection={onOpenCollection}
                                    />
                                </div>
                                {searchError ? (
                                    <div className="flex shrink-0 items-center justify-center gap-4 py-3 text-sm">
                                        <span className="opacity-60">{t('search.error')}</span>
                                        <button
                                            type="button"
                                            disabled={isLoadingMore}
                                            onClick={onLoadMore}
                                            className="search-flat-button"
                                        >
                                            {t('search.retry')}
                                        </button>
                                    </div>
                                ) : hasMore && (
                                    <div className="search-load-more flex shrink-0 justify-center py-3">
                                        <button
                                            type="button"
                                            disabled={isLoadingMore}
                                            onClick={onLoadMore}
                                            className="search-flat-button"
                                        >
                                            {isLoadingMore ? t('localMusic.searching') : t('home.loadMore')}
                                        </button>
                                    </div>
                                )}
                                {hasCurrentSong && (
                                    <motion.div aria-hidden="true" data-testid="search-bottom-clearance" className="search-bottom-clearance shrink-0" style={{ height: playerBarClearancePx }} />
                                )}
                            </div>
                        )}
                    </div>
                </motion.section>
            )}
        </AnimatePresence>
    );
};

export default SearchWorkspace;
