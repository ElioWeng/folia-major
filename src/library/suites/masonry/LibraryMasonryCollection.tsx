import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ListPlus, Music, Pencil, Plus, RefreshCw, Star, Trash2 } from 'lucide-react';
import type { UnifiedSong } from '../../../types';
import type { LibraryActionId, LibraryCollectionSurfaceProps } from '../../core/suite/suite.contract';
import type { LibraryMutationResult } from '../../core/collection/mutations/mutations.contract';
import { resolveDeclaredMutationActions } from '../../core/suite/librarySuites';
import { collectionKey } from '../../core/collection/collectionIdentity';
import { buildCoreSurfaceParams, buildGridSurfaceState, runGridSurfaceAction } from '../../core/collection/collectionSurface';
import { useCollectionResourceState } from '../../core/collection/resource/useCollectionResourceState';
import { useCollectionView } from '../../core/collection/useCollectionView';
import { useCollectionActions } from '../../core/collection/mutations/useCollectionActions';
import { useCommittedQuery } from '../../core/shared/useCommittedQuery';
import { useLibrarySessionQuery } from '../../core/shared/useLibrarySessionQuery';
import { useCollectionMutationSnapshot } from '../../core/collection/mutations/useCollectionMutations';
import { resolveCollectionSyncCounts } from '../../core/collection/collectionProgress';
import { resolveTrackAlbumLink, resolveTrackArtistLinks, type TrackArtistLink } from '../../core/shared/trackLinks';
import { canResolveSongCatalogRef } from '../../../services/onlineMusic/catalogRefs';
import { isSongUnavailable } from '../../../services/onlineMusic/songAvailability';
import { getSongArtistLabel } from '../../../services/onlineMusic/songMetadata';
import { formatTime } from '../../../utils/appPlaybackHelpers';
import { useGridCommandFilter } from '../../../hooks/useGridCommandFilter';
import { useGridSurfaceRegistration } from '../../../hooks/useGridSurfaceRegistration';
import { useLocalTrackSortStore } from '../../core/directory/useLocalTrackSortStore';
import { colorWithAlpha } from '../../../components/visualizer/colorMix';
import { PRIMARY_MODIFIER_LABEL } from '../../../utils/platform';
import ConfirmDialog from '../../../components/shared/ConfirmDialog';
import { resolveMasonryCardAspectRatio } from './masonryCardAspect';
import { resolveMasonryPageSize } from './masonryPageSize';
import { useLibraryMasonryCollectionFocus } from './useLibraryMasonryCollectionFocus';
import { useLibraryMasonryKeyboard } from './useLibraryMasonryKeyboard';

// src/library/suites/masonry/LibraryMasonryCollection.tsx
// 瀑布流套件的集合页（P8）：曲目排成高低错落的封面卡片墙（CSS columns，每张卡的形状由曲目键哈希固定，
// 与首页卡片墙同一条规则）。曲目、筛选、排序、播放范围与动作全部来自与网格、列表、TUI 相同的
// Library Core（资源、浏览会话、useCollectionView、useCollectionActions），并向命令面板注册
// 同一个 collection surface；没有信息面板、曲目侧栏与编辑模式。Enter 一族在这里接线：
// Enter 播放焦点卡、Shift+Enter 入队、Ctrl+Enter 播范围、Ctrl+Shift+Enter 入队范围、
// Alt+Enter 开专辑、Alt+Shift+Enter 开歌手（useLibraryMasonryKeyboard，与列表同一组键）。
// 变更动作（删条目、订阅、改名、删除集合）经宿主传来的变更控制器，与网格、TUI 是同一个实例。
// 这里不引用网格、TUI、列表的任何实现。

const LibraryMasonryCollection: React.FC<LibraryCollectionSurfaceProps> = ({
    collection,
    resource,
    playback: port,
    mutations,
    localSongs,
    theme,
    isDaylight,
    isInteractive,
    onBack,
    onDone,
    onOpenAlbum,
    onOpenArtist,
    onStatusMessage,
    declaredActions,
}) => {
    const { t } = useTranslation();
    const scrollRegionRef = useRef<HTMLDivElement>(null);
    const sessionKey = collectionKey(collection);

    const { snapshot } = useCollectionResourceState(resource);
    const tracks = useMemo(() => snapshot?.tracks ?? [], [snapshot?.tracks]);
    const { query, setQuery, port: queryPort } = useLibrarySessionQuery(sessionKey);
    // 筛选框贴在卡片区域上；会话里已有筛选时首次可交互就把它带出来（与网格、TUI 一致）。
    const isFiltering = useGridCommandFilter({
        isInteractive,
        port: queryPort,
        anchorRef: scrollRegionRef,
        reopenIfFiltered: true,
    });
    const mutationSnapshot = useCollectionMutationSnapshot(mutations);
    const committedQuery = useCommittedQuery(query);

    // 与网格、TUI 同一条规则：只有本地文件夹（含「全部歌曲」）按本地排序。
    const supportsLocalTrackSorting = collection.source === 'local' && collection.type === 'folder';
    const sortField = useLocalTrackSortStore(state => state.field);
    const sortDirection = useLocalTrackSortStore(state => state.direction);
    const setSortField = useLocalTrackSortStore(state => state.setField);
    const setSortDirection = useLocalTrackSortStore(state => state.setDirection);
    const localSongsById = useMemo(() => new Map(localSongs?.map(song => [song.id, song])), [localSongs]);
    const localSort = useMemo(() => (
        supportsLocalTrackSorting ? { songsById: localSongsById, field: sortField, direction: sortDirection } : null
    ), [localSongsById, sortDirection, sortField, supportsLocalTrackSorting]);

    const view = useCollectionView({ tracks, committedQuery, localSort });
    const actions = useCollectionActions({ resource, snapshot, view, port, collectionType: collection.type });
    // 焦点按条目键记（useLibraryMasonryCollectionFocus，与列表同一份语义）：筛选 / 排序变了，同一首仍是同一首。
    const focus = useLibraryMasonryCollectionFocus(sessionKey, view, committedQuery);
    const { rowDisplayIndexes, rowKeys } = focus;
    const trackAtRow = (row: number) => {
        const displayIndex = rowDisplayIndexes[row];
        return displayIndex === undefined ? undefined : view.displayTracks[displayIndex];
    };

    // 命令面板能对这个集合做的事：只有核心动作（播放 / 入队范围、重新拉取、本地排序、来源维护、订阅），
    // 与网格、TUI 同一个构建函数、同一份控制器快照，再按 entry.ts 的声明过滤；瀑布流没有 renderer 局部动作。
    const surfaceParams = buildCoreSurfaceParams({
        declaredActions,
        supportsLocalTrackSorting,
        canReloadOnlineCollection: actions.capabilities.reload.enabled,
        filteredTrackCount: view.contextTracks.length,
        isFilterActive: view.isFilterActive,
        sortField,
        sortDirection,
        playFiltered: actions.playScope,
        enqueueFiltered: actions.enqueueScope,
        setSortField,
        setSortDirection,
        reloadOnlineCollection: actions.reload,
        mutationSnapshot,
        mutations,
    });
    useGridSurfaceRegistration({
        isInteractive,
        getState: () => buildGridSurfaceState(surfaceParams),
        run: action => runGridSurfaceAction(action, surfaceParams),
    });

    // 变更动作：suite 声明了、控制器也说这个集合支持（声明 ∩ 能力），才有入口。
    const mutationCapabilities = mutationSnapshot.capabilities;
    const offeredMutations = useMemo(
        () => new Set(mutations ? resolveDeclaredMutationActions(declaredActions, mutationCapabilities) : []),
        [declaredActions, mutationCapabilities, mutations],
    );
    const offers = (action: LibraryActionId) => offeredMutations.has(action);
    const canRemoveEntry = offers('remove-entry');
    const isDailyRecommendations = mutationSnapshot.branches.isDailyRecommendationsCollection;
    const displayTitle = mutationSnapshot.renamedTo ?? collection.name;
    const pendingKeys = useMemo(() => new Set(mutationSnapshot.pendingEntryKeys), [mutationSnapshot.pendingEntryKeys]);
    const [renaming, setRenaming] = useState(false);
    const [renameValue, setRenameValue] = useState('');
    const [confirmingDelete, setConfirmingDelete] = useState(false);
    const promptOpen = renaming || confirmingDelete;

    // 删除的结果可能在瀑布流卸载之后才回来（控制器属于集合会话）：那时什么都不用做。
    const isMountedRef = useRef(false);
    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
        };
    }, []);

    // 删焦点条目（每日推荐是「不喜欢并换一首」）。控制器在上游确认后直接提交给资源；焦点在条目消失时
    // 落到原位置的下一行（删除前先记下焦点，见 useLibraryMasonryCollectionFocus）。进行中再按一次由控制器挡掉（busy，不发第二个请求）。
    const removeFocused = useCallback(async () => {
        if (!mutations || !canRemoveEntry) return;
        const row = focus.focusedRow;
        const entryKey = rowKeys[row];
        const track = trackAtRow(row);
        if (row < 0 || !entryKey || !track) return;
        focus.markRemoval(row);
        let result: LibraryMutationResult;
        try {
            result = await mutations.removeEntry({ entryKey, track });
        } catch (error) {
            console.error('[LibraryMasonry] Failed to remove track', error);
            result = { ok: false, reason: 'failed' };
        }
        if (!isMountedRef.current || result.ok) return;
        // busy：第一次的请求还在路上，它的焦点标记要留着。
        if (result.reason !== 'busy') focus.clearRemoval(entryKey);
        if (result.reason === 'limit-reached') {
            onStatusMessage?.({ type: 'info', text: t('home.noMoreDailyRecommendations'), nonce: Date.now() });
        } else if (result.reason === 'failed' && isDailyRecommendations) {
            onStatusMessage?.({ type: 'error', text: t('home.dislikeRecommendationFailed'), nonce: Date.now() });
        }
    }, [canRemoveEntry, focus, isDailyRecommendations, mutations, onStatusMessage, rowKeys, t, trackAtRow]);

    const canMatchSong = offers('match-song');
    const matchRow = (row: number) => {
        const track = trackAtRow(row);
        if (track && canMatchSong) void mutations?.matchSong(track);
    };

    const isLocalFolder = mutationSnapshot.branches.isLocalFolderCollection;
    const openRename = () => {
        setRenameValue(displayTitle);
        setRenaming(true);
    };
    const submitRename = async () => {
        if (!mutations) return;
        const result = await mutations.rename(renameValue);
        // 改名没改成就留在输入里（与网格留在编辑模式一致）；改成了才收起。
        if (isMountedRef.current && result.ok) setRenaming(false);
    };
    const submitDelete = async () => {
        if (!mutations) return;
        setConfirmingDelete(false);
        const result = await mutations.deleteCollection();
        if (isMountedRef.current && result.ok) onBack();
    };

    // 卡片上的专辑 / 歌手：suite 声明了 open-album / open-artist、且这一张能解析出目录引用
    // （core/shared/trackLinks，与网格卡片上的链接同一条规则）才能打开。
    const canOpenAlbum = declaredActions.actions.includes('open-album');
    const canOpenArtist = declaredActions.actions.includes('open-artist');
    const openAlbumAt = (row: number) => {
        const track = trackAtRow(row);
        const link = track && canOpenAlbum ? resolveTrackAlbumLink(track, canResolveSongCatalogRef) : null;
        if (!track || !link) return;
        focus.focusRow(row);
        onOpenAlbum(link.targetId, { ...link.album }, track);
    };
    const openArtistAt = (row: number, link?: TrackArtistLink) => {
        const track = trackAtRow(row);
        if (!track || !canOpenArtist) return;
        // 键盘没有指定哪一位歌手：打开这一张上第一个能打开的。
        const target = link ?? resolveTrackArtistLinks(track, canResolveSongCatalogRef).find(candidate => candidate.targetId !== undefined);
        if (!target || target.targetId === undefined) return;
        focus.focusRow(row);
        onOpenArtist(target.targetId, { ...target.artist }, track);
    };

    const playRow = (row: number) => {
        const track = trackAtRow(row);
        if (!track) return;
        focus.focusRow(row);
        actions.playTrack(track);
    };
    const enqueueRow = (row: number) => {
        const track = trackAtRow(row);
        if (track) actions.enqueueTrack(track);
    };

    // PgDn 的步长按滚动区域实测高度算。
    const [regionHeight, setRegionHeight] = useState(560);
    useEffect(() => {
        const region = scrollRegionRef.current;
        if (!region || typeof ResizeObserver === 'undefined') return;
        const measure = () => {
            const next = region.clientHeight;
            setRegionHeight(previous => (previous === next ? previous : next));
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(region);
        return () => observer.disconnect();
    }, []);

    useLibraryMasonryKeyboard({
        isActive: isInteractive,
        isFiltering,
        isPromptOpen: promptOpen,
        itemCount: rowDisplayIndexes.length,
        pageSize: resolveMasonryPageSize(regionHeight),
        moveFocus: focus.moveFocus,
        onPlayFocused: () => playRow(focus.focusedRow),
        onEnqueueFocused: () => enqueueRow(focus.focusedRow),
        onPlayScope: actions.playScope,
        onEnqueueScope: actions.enqueueScope,
        onDeleteFocused: () => void removeFocused(),
        onOpenAlbumFocused: () => openAlbumAt(focus.focusedRow),
        onOpenArtistFocused: () => openArtistAt(focus.focusedRow),
        // 先收起行内提示；再撤掉筛选，最后离开。
        onEscape: () => {
            if (confirmingDelete) setConfirmingDelete(false);
            else if (renaming) setRenaming(false);
            else if (query) setQuery('');
            else onBack();
        },
    });

    // 焦点卡滚进视野：刚挂载时等一帧再滚，免得容器还没量好高度。
    useEffect(() => {
        if (focus.focusedRow < 0) return;
        const frame = window.requestAnimationFrame(() => {
            scrollRegionRef.current
                ?.querySelector('[data-masonry-focused="true"]')
                ?.scrollIntoView({ block: 'nearest' });
        });
        return () => window.cancelAnimationFrame(frame);
    }, [focus.focusedRow, rowDisplayIndexes.length]);

    const accentColor = theme.accentColor || 'currentColor';
    const accentBackground = colorWithAlpha(accentColor, isDaylight ? 0.12 : 0.16);
    const isEmpty = rowDisplayIndexes.length === 0;
    const isLoading = !snapshot || snapshot.status === 'idle' || snapshot.status === 'loading';
    const emptyText = snapshot?.error && !view.isFilterActive
        ? (snapshot.error.kind === 'not-public' ? t('playlist.loadNotPublic') : t('playlist.loadFailed', { error: snapshot.error.message }))
        : isLoading
            ? t('playlist.loading')
            : view.isFilterActive ? t('home.gridSearchNoResults') : t('home.loadingLibrary');

    const loaded = snapshot?.tracks.length ?? 0;
    const total = snapshot?.detail?.trackCount ?? collection.trackCount;
    const counts = resolveCollectionSyncCounts(loaded, total);
    const sync = snapshot?.sync ?? { status: 'none' as const };
    const isAlbum = mutationSnapshot.branches.isOnlineAlbum;
    const subscribeTitle = mutationSnapshot.subscribed
        ? t(isAlbum ? 'options.unsubscribeAlbum' : 'options.unsubscribePlaylist')
        : t(isAlbum ? 'options.subscribeAlbum' : 'options.subscribePlaylist');
    const deleteLabel = isLocalFolder ? t('localMusic.delete') : t('localMusic.deletePlaylist');
    const sourceLabel = collection.source === 'online'
        ? t('libraryTui.sourceOnline', { provider: collection.providerId })
        : collection.source === 'local' ? t('libraryTui.sourceLocal') : t('libraryTui.sourceNavidrome');

    // 顶上让出桌面版自绘标题栏的拖拽区（h-8），与瀑布流首页的 pt-8 一致。
    return (
        <div
            data-library-renderer="masonry"
            data-ponder-page-scope="none"
            data-library-surface="collection"
            className="fixed inset-0 z-[110] flex flex-col overflow-hidden pt-8"
            style={{ backgroundColor: 'var(--bg-color)', color: 'var(--text-primary)' }}
        >
            <header className="shrink-0 border-b border-current/10 px-4 py-2 text-[13px]">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <button type="button" onClick={onDone} className="flex items-center gap-1 opacity-70 hover:opacity-100" data-masonry-back>
                        <ArrowLeft size={14} />
                        {t('libraryTui.back')}
                    </button>
                    {renaming ? (
                        <span className="flex items-center gap-x-2" data-masonry-rename>
                            <input
                                autoFocus
                                value={renameValue}
                                onChange={event => setRenameValue(event.target.value)}
                                onKeyDown={event => {
                                    if (event.key === 'Enter') void submitRename();
                                    else if (event.key === 'Escape') setRenaming(false);
                                }}
                                className="rounded border border-current/20 bg-transparent px-2 py-0.5 text-[13px] outline-none"
                                aria-label={t('libraryTui.rename')}
                            />
                            <button type="button" onClick={() => void submitRename()} className="opacity-70 hover:opacity-100">{t('libraryTui.confirm')}</button>
                            <button type="button" onClick={() => setRenaming(false)} className="opacity-70 hover:opacity-100">{t('libraryTui.cancel')}</button>
                        </span>
                    ) : (
                        <span className="font-bold" style={{ color: accentColor }} data-masonry-title>{displayTitle}</span>
                    )}
                    {offers('subscribe') && (
                        <button
                            type="button"
                            data-masonry-subscribe={mutationSnapshot.subscribing ? 'pending' : mutationSnapshot.subscribed ? 'on' : 'off'}
                            onClick={() => void mutations?.toggleSubscribe()}
                            disabled={mutationSnapshot.subscribing}
                            title={subscribeTitle}
                            aria-label={subscribeTitle}
                            aria-pressed={Boolean(mutationSnapshot.subscribed)}
                            className="opacity-70 hover:opacity-100 disabled:opacity-40"
                            style={{ color: mutationSnapshot.subscribed ? accentColor : undefined }}
                        >
                            <Star size={15} fill={mutationSnapshot.subscribed ? 'currentColor' : 'none'} />
                        </button>
                    )}
                    <span className="opacity-50">{sourceLabel}</span>
                    <span className="tabular-nums opacity-70">
                        {counts ? t('libraryTui.loadedOfTotal', counts) : t('libraryTui.loaded', { loaded: loaded.toLocaleString() })}
                    </span>
                    {sync.status === 'syncing' && (
                        <span className="opacity-70" data-masonry-sync="syncing">
                            {counts ? t('playlist.syncProgress', counts) : t('playlist.loading')}
                        </span>
                    )}
                    {sync.status === 'interrupted' && (
                        <button
                            type="button"
                            data-masonry-sync="interrupted"
                            onClick={actions.resumeSync}
                            title={t('playlist.syncFailedHint', { error: sync.message })}
                            className="underline decoration-dotted"
                        >
                            {`${counts ? t('playlist.syncInterruptedProgress', counts) : t('playlist.syncInterrupted')} · ${t('ui.retry')}`}
                        </button>
                    )}
                    {actions.capabilities.reload.supported && (
                        <button
                            type="button"
                            onClick={actions.reload}
                            disabled={!actions.capabilities.reload.enabled}
                            className="flex items-center gap-1 opacity-70 hover:opacity-100 disabled:opacity-30"
                            data-masonry-reload
                        >
                            <RefreshCw size={13} />
                            {t('playlist.reload')}
                        </button>
                    )}
                    {offers('rename') && !renaming && (
                        <button type="button" onClick={openRename} className="flex items-center gap-1 opacity-70 hover:opacity-100" data-masonry-rename-button>
                            <Pencil size={13} />
                            {t('libraryTui.rename')}
                        </button>
                    )}
                    {offers('delete-collection') && (
                        <button type="button" onClick={() => setConfirmingDelete(true)} className="flex items-center gap-1 opacity-70 hover:opacity-100" data-masonry-delete>
                            <Trash2 size={13} />
                            {deleteLabel}
                        </button>
                    )}
                    <span className="ml-auto tabular-nums opacity-70" data-masonry-scope>{t('libraryTui.scope', { count: view.contextTracks.length })}</span>
                    <button
                        type="button"
                        onClick={actions.playScope}
                        disabled={view.contextTracks.length === 0}
                        className="opacity-70 hover:opacity-100 disabled:opacity-30"
                        data-masonry-play-scope
                    >
                        {t('playlist.playAll')}
                    </button>
                    <button
                        type="button"
                        onClick={actions.enqueueScope}
                        disabled={view.contextTracks.length === 0}
                        className="opacity-70 hover:opacity-100 disabled:opacity-30"
                        data-masonry-enqueue-scope
                    >
                        {t('libraryTui.enqueue')}
                    </button>
                </div>
                {query ? <div className="mt-1 text-[12px]" style={{ color: accentColor }}>{t('libraryTui.filter', { query })}</div> : null}
            </header>
            <div ref={scrollRegionRef} role="listbox" aria-label={collection.name} className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-4 py-3">
                {isEmpty ? (
                    <div className="py-6 text-[13px] opacity-50" data-masonry-empty>{emptyText}</div>
                ) : (
                    <div className="columns-2 gap-3 sm:columns-3 lg:columns-4 xl:columns-5">
                        {rowDisplayIndexes.map((displayIndex, row) => {
                            const track = view.displayTracks[displayIndex];
                            if (!track) return null;
                            const isFocused = row === focus.focusedRow;
                            const unavailable = isSongUnavailable(track);
                            const tag = unavailable ? t('status.songUnavailableTag') : track.isVideo ? t('status.songVideoTag') : '';
                            const entryKey = rowKeys[row];
                            const isPending = pendingKeys.has(entryKey);
                            const canMatch = Boolean(canMatchSong && (track as UnifiedSong).localRef?.songId);
                            const artistLinks = canOpenArtist ? resolveTrackArtistLinks(track, canResolveSongCatalogRef) : [];
                            const hasArtistLink = artistLinks.some(link => link.targetId !== undefined);
                            const albumName = track.album?.name || '';
                            const albumLink = canOpenAlbum && albumName ? resolveTrackAlbumLink(track, canResolveSongCatalogRef) : null;
                            const coverUrl = track.album?.coverUrl;
                            return (
                                <div
                                    key={entryKey}
                                    role="option"
                                    aria-selected={isFocused}
                                    data-masonry-card={entryKey}
                                    data-masonry-focused={isFocused ? 'true' : undefined}
                                    data-masonry-pending={isPending || undefined}
                                    className="mb-3 break-inside-avoid cursor-default overflow-hidden rounded-xl"
                                    style={{
                                        backgroundColor: isFocused ? accentBackground : undefined,
                                        boxShadow: isFocused ? `0 0 0 2px ${accentColor}` : undefined,
                                        contentVisibility: 'auto',
                                        containIntrinsicSize: 'auto 320px',
                                        opacity: unavailable || isPending ? 0.45 : undefined,
                                    }}
                                    onMouseEnter={() => focus.focusRow(row)}
                                    onClick={() => playRow(row)}
                                >
                                    <span className="relative block w-full overflow-hidden" style={{ aspectRatio: resolveMasonryCardAspectRatio(entryKey) }}>
                                        {coverUrl ? (
                                            <img src={coverUrl} alt="" className="absolute inset-0 h-full w-full object-cover" loading="lazy" />
                                        ) : (
                                            <span className="absolute inset-0 flex items-center justify-center opacity-40">
                                                <Music size={32} />
                                            </span>
                                        )}
                                    </span>
                                    <span className="block px-2.5 pb-2.5 pt-2">
                                        <span className="block truncate text-[13px] font-medium leading-5" style={isFocused ? { color: accentColor } : undefined}>
                                            {track.name}
                                            {tag ? <span className="opacity-70">{` (${tag})`}</span> : null}
                                        </span>
                                        <span className="block truncate text-[11px] leading-4 opacity-55">
                                            {hasArtistLink ? artistLinks.map((link, linkIndex) => (
                                                <React.Fragment key={`${link.artist.id ?? 'artist'}-${linkIndex}`}>
                                                    {linkIndex > 0 ? ', ' : ''}
                                                    {link.targetId !== undefined ? (
                                                        <button
                                                            type="button"
                                                            data-masonry-link="artist"
                                                            onClick={(event) => {
                                                                event.stopPropagation();
                                                                openArtistAt(row, link);
                                                            }}
                                                            className="hover:underline hover:opacity-100"
                                                        >
                                                            {link.artist.name}
                                                        </button>
                                                    ) : link.artist.name}
                                                </React.Fragment>
                                            )) : getSongArtistLabel(track)}
                                        </span>
                                        <span className="block truncate text-[11px] leading-4 opacity-55">
                                            {albumLink ? (
                                                <button
                                                    type="button"
                                                    data-masonry-link="album"
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        openAlbumAt(row);
                                                    }}
                                                    className="hover:underline hover:opacity-100"
                                                >
                                                    {albumName}
                                                </button>
                                            ) : albumName}
                                        </span>
                                        <span className="mt-0.5 flex items-center gap-x-2 tabular-nums text-[11px] leading-4 opacity-55">
                                            <span>{formatTime((track.durationMs || 0) / 1000)}</span>
                                            {canMatch ? (
                                                <button
                                                    type="button"
                                                    title={t('localMusic.manualMetadataMatch')}
                                                    aria-label={t('localMusic.manualMetadataMatch')}
                                                    data-masonry-match
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        matchRow(row);
                                                    }}
                                                    className="opacity-70 hover:opacity-100"
                                                >
                                                    <ListPlus size={13} />
                                                </button>
                                            ) : null}
                                            <button
                                                type="button"
                                                title={t('libraryTui.enqueue')}
                                                aria-label={t('libraryTui.enqueue')}
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    enqueueRow(row);
                                                }}
                                                className="opacity-70 hover:opacity-100 disabled:opacity-20"
                                                disabled={unavailable}
                                            >
                                                <Plus size={13} />
                                            </button>
                                        </span>
                                    </span>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
            <footer className="shrink-0 border-t border-current/10 px-4 py-1.5 text-[11px] opacity-50">
                {t('libraryTui.hints', { mod: PRIMARY_MODIFIER_LABEL })}
                {canRemoveEntry && ` · ${t(isDailyRecommendations ? 'libraryTui.hintDislike' : 'libraryTui.hintRemove')}`}
                {(canOpenAlbum || canOpenArtist) && ` · ${t('libraryTui.hintOpenLinks')}`}
            </footer>
            <ConfirmDialog
                isOpen={confirmingDelete}
                isDaylight={isDaylight}
                title={t('libraryTui.confirmDelete', { name: displayTitle })}
                description={isLocalFolder ? t(collection.name.replace(/\\/g, '/').includes('/') ? 'localMusic.deleteSubfolderMessage' : 'localMusic.deleteRootFolderMessage', { folderName: collection.name }) : undefined}
                onConfirm={() => void submitDelete()}
                onClose={() => setConfirmingDelete(false)}
            />
        </div>
    );
};

export default LibraryMasonryCollection;
