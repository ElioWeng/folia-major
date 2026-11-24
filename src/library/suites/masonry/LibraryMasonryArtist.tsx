import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Disc3, Pencil, Plus, RefreshCw } from 'lucide-react';
import type { SongResult } from '../../../types';
import type { LibraryArtistSurfaceProps } from '../../core/suite/suite.contract';
import type { LibraryArtistAlbum } from '../../core/artist/artist.contract';
import { useArtistResourceState } from '../../core/artist/useArtistResourceState';
import { useArtistView } from '../../core/artist/useArtistView';
import { useLibraryArtistSurfaceRegistration } from '../../core/artist/useLibraryArtistSurfaceRegistration';
import { artistAlbumEntryKey, artistSongEntryKey } from '../../core/artist/artistSurface';
import { resolveTrackAlbumLink, resolveTrackArtistLinks, type TrackArtistLink } from '../../core/shared/trackLinks';
import { canResolveSongCatalogRef } from '../../../services/onlineMusic/catalogRefs';
import { isSongUnavailable } from '../../../services/onlineMusic/songAvailability';
import { getSongArtistLabel } from '../../../services/onlineMusic/songMetadata';
import { formatTime } from '../../../utils/appPlaybackHelpers';
import { useGridCommandFilter } from '../../../hooks/useGridCommandFilter';
import { setStatusMessage } from '../../../stores/useStatusMessageStore';
import { colorWithAlpha } from '../../../components/visualizer/colorMix';
import { PRIMARY_MODIFIER_LABEL } from '../../../utils/platform';
import { resolveMasonryCardAspectRatio } from './masonryCardAspect';
import { useLibraryMasonryArtistKeyboard } from './useLibraryMasonryArtistKeyboard';

// src/library/suites/masonry/LibraryMasonryArtist.tsx
// 瀑布流套件的歌手页（P8）：状态栏（名字、可展开的简介、数量、状态与重试）、热门歌曲行列表与专辑瀑布流卡片墙
// （Tab 切换两栏）。数据是宿主持有的歌手资源（与网格订阅同一个，换 suite 不重新请求）；筛选词与焦点在浏览会话里
// （与网格共用），能力与动作来自 core（useArtistView：声明 ∩ 能力），并向命令面板注册同一个 artist surface。
// 编辑本地歌手打开宿主挂载的实体对话框。Enter 一族与集合页同一组键：歌曲栏 Enter 播放、Shift+Enter 入队、
// Ctrl+Enter 播全部热门歌曲、Ctrl+Shift+Enter 入队热门歌曲、Alt+Enter 开专辑、Alt+Shift+Enter 开歌手。
// 这里不引用网格、TUI、列表的任何实现。

const NO_SONGS: SongResult[] = [];
const NO_ALBUMS: LibraryArtistAlbum[] = [];

/** 每个歌手页最后的焦点（栏 + 条目键），打开专辑再回来、换 suite 再回来都落在原来那一项上。 */
const focusMemory = new Map<string, { pane: 'songs' | 'albums'; key: string }>();

const SONG_COLUMNS = 'grid-cols-[2ch_5ch_minmax(0,3fr)_minmax(0,2fr)_minmax(0,2fr)_6ch_4ch]';

const LibraryMasonryArtist: React.FC<LibraryArtistSurfaceProps> = ({
    collection,
    resource,
    playback,
    theme,
    isDaylight,
    isInteractive,
    declaredActions,
    onEditEntity,
    onBack,
    onDone,
    onOpenAlbum,
    onOpenArtist,
    onOpenCollection,
}) => {
    const { t } = useTranslation();
    const rootRef = useRef<HTMLDivElement>(null);
    const albumsRegionRef = useRef<HTMLDivElement>(null);
    const [isBioExpanded, setIsBioExpanded] = useState(false);

    const { snapshot } = useArtistResourceState(resource);
    const view = useArtistView({
        collection,
        resource,
        snapshot,
        playback,
        declaredActions,
        onEditEntity,
        onOpenAlbum,
        onOpenCollection,
        setStatus: setStatusMessage,
    });
    const { actions, offers } = view;

    // 状态到文案：idle / loading → 加载中；ready 但没有详情 → 空态；error → 集合页同一句「加载失败」。
    const statusText = (() => {
        const status = snapshot?.status ?? 'idle';
        if (status === 'idle' || status === 'loading') return t('playlist.loading');
        if (status === 'error') {
            return t('playlist.loadFailed', {
                error: snapshot?.error === 'source-unavailable' ? t('search.sourceNavidrome') : (collection.name || ''),
            });
        }
        if (!snapshot?.detail) return t('home.loadingLibrary');
        return null;
    })();
    const showPanes = statusText === null;

    // 筛选框贴在页面根上；会话里已有筛选时首次可交互就把它带出来（与网格一致）。
    const isFiltering = useGridCommandFilter({
        isInteractive,
        port: view.queryPort,
        anchorRef: rootRef,
        reopenIfFiltered: true,
    });
    useLibraryArtistSurfaceRegistration({ isInteractive, getState: view.surfaceState, run: view.runSurface });

    const songs = showPanes ? view.topSongs : NO_SONGS;
    const albums = showPanes ? view.shownAlbums : NO_ALBUMS;
    const songKeys = useMemo(() => songs.map(artistSongEntryKey), [songs]);
    const albumKeys = useMemo(() => albums.map(artistAlbumEntryKey), [albums]);

    // 焦点：栏 + 该栏的行号，行号按条目键记（筛选变了同一首仍是同一首）。
    const remembered = focusMemory.get(view.sessionKey);
    const [pane, setPane] = useState<'songs' | 'albums'>(remembered?.pane ?? 'songs');
    const [songKey, setSongKey] = useState<string | null>(remembered?.pane === 'songs' ? remembered.key : null);
    const [albumKey, setAlbumKey] = useState<string | null>(remembered?.pane === 'albums' ? remembered.key : null);
    const songRow = songs.length === 0 ? -1 : Math.max(songKeys.indexOf(songKey ?? ''), 0);
    const albumRow = albums.length === 0 ? -1 : Math.max(albumKeys.indexOf(albumKey ?? ''), 0);
    const rowCount = pane === 'songs' ? songs.length : albums.length;
    const focusedRow = pane === 'songs' ? songRow : albumRow;
    useEffect(() => {
        const key = pane === 'songs' ? songKeys[songRow] : albumKeys[albumRow];
        if (key) focusMemory.set(view.sessionKey, { pane, key });
    }, [albumKeys, albumRow, pane, songKeys, songRow, view.sessionKey]);

    const moveFocus = (resolve: (current: number) => number) => {
        if (rowCount === 0) return;
        const next = Math.max(0, Math.min(resolve(Math.max(focusedRow, 0)), rowCount - 1));
        if (pane === 'songs') setSongKey(songKeys[next] ?? null);
        else setAlbumKey(albumKeys[next] ?? null);
    };
    const focusRow = (nextPane: 'songs' | 'albums', row: number) => {
        setPane(nextPane);
        if (nextPane === 'songs') setSongKey(songKeys[row] ?? null);
        else setAlbumKey(albumKeys[row] ?? null);
    };
    const togglePane = () => setPane(current => (current === 'songs' ? 'albums' : 'songs'));
    const persistFocus = (nextPane: 'songs' | 'albums', row: number) => {
        const key = nextPane === 'songs' ? songKeys[row] : albumKeys[row];
        if (key) focusMemory.set(view.sessionKey, { pane: nextPane, key });
    };

    const canPlay = offers('play');
    const canEnqueue = offers('enqueue');
    const canOpenAlbum = offers('open-album');
    const canOpenArtist = offers('open-artist');

    const playSongAt = (row: number) => {
        const song = songs[row];
        if (!song || !canPlay) return;
        focusRow('songs', row);
        persistFocus('songs', row);
        actions.playSong(song);
    };
    const enqueueSongAt = (row: number) => {
        const song = songs[row];
        if (song && canEnqueue) actions.enqueueSong(song);
    };
    const openAlbumAt = (row: number) => {
        const album = albums[row];
        if (!album || !canOpenAlbum) return;
        focusRow('albums', row);
        // 压入下一层之前把焦点写回：返回时回到这张专辑。
        persistFocus('albums', row);
        actions.openAlbum(album);
    };
    // 歌曲行上的歌手 / 专辑链接：打开嵌套的歌手页 / 专辑（与网格卡片上的链接同一条规则，core/shared/trackLinks）。
    const openSongArtist = (row: number, link: TrackArtistLink) => {
        const song = songs[row];
        if (!song || link.targetId === undefined) return;
        persistFocus('songs', row);
        onOpenArtist(link.targetId, { ...link.artist }, song);
    };
    const openSongAlbum = (row: number, song: SongResult) => {
        const link = resolveTrackAlbumLink(song, canResolveSongCatalogRef);
        if (!link) return;
        persistFocus('songs', row);
        onOpenAlbum(link.targetId, { ...link.album }, song);
    };

    useLibraryMasonryArtistKeyboard({
        isActive: isInteractive,
        isFiltering,
        rowCount,
        pageSize: Math.max(1, Math.floor((albumsRegionRef.current?.clientHeight ?? 400) / 120) - 1),
        moveFocus,
        onTogglePane: togglePane,
        onActivateFocused: () => (pane === 'songs' ? playSongAt(songRow) : openAlbumAt(albumRow)),
        onEnqueueFocused: () => {
            if (pane === 'songs') enqueueSongAt(songRow);
        },
        onPlayScope: () => {
            if (offers('play-scope')) actions.playScope();
        },
        onEnqueueScope: () => {
            if (offers('enqueue-scope')) actions.enqueueScope();
        },
        // 歌曲栏里的 Alt+Enter / Alt+Shift+Enter：打开焦点歌曲的专辑 / 第一个能打开的歌手（与集合视图同一组键）。
        onOpenAlbumFocused: () => {
            const song = pane === 'songs' ? songs[songRow] : undefined;
            if (song && canOpenAlbum) openSongAlbum(songRow, song);
        },
        onOpenArtistFocused: () => {
            const song = pane === 'songs' ? songs[songRow] : undefined;
            const link = song && canOpenArtist
                ? resolveTrackArtistLinks(song, canResolveSongCatalogRef).find(candidate => candidate.targetId !== undefined)
                : undefined;
            if (link) openSongArtist(songRow, link);
        },
        // 与集合视图一致的阶梯：先收起展开的简介，再撤掉筛选，最后离开。
        onEscape: () => (isBioExpanded ? setIsBioExpanded(false) : view.query ? view.setQuery('') : onBack()),
    });

    // 焦点专辑卡滚进视野：刚挂载时等一帧再滚，免得容器还没量好高度。
    useEffect(() => {
        if (albumRow < 0) return;
        const frame = window.requestAnimationFrame(() => {
            albumsRegionRef.current
                ?.querySelector('[data-masonry-focused="true"]')
                ?.scrollIntoView({ block: 'nearest' });
        });
        return () => window.cancelAnimationFrame(frame);
    }, [albumRow, albums.length]);

    const accentColor = theme.accentColor || 'currentColor';
    const accentBackground = colorWithAlpha(accentColor, isDaylight ? 0.12 : 0.16);
    const dimBackground = colorWithAlpha(accentColor, isDaylight ? 0.06 : 0.08);

    const detail = snapshot?.detail ?? null;
    const status = snapshot?.status ?? 'idle';
    const isLoading = status === 'idle' || status === 'loading';
    const albumSync = snapshot?.albumSync ?? { state: 'none' as const };
    const albumsLoading = albumSync.state === 'syncing' || (albumSync.state === 'interrupted' && albumSync.reason === 'paused');
    const albumsFailed = albumSync.state === 'interrupted' && albumSync.reason === 'failed';
    const albumCount = snapshot?.albums.length ?? 0;
    const description = detail?.description?.trim() ?? '';
    const alias = detail?.aliases?.[0];
    const sourceLabel = collection.source === 'online'
        ? t('libraryTui.sourceOnline', { provider: collection.providerId })
        : collection.source === 'local' ? t('libraryTui.sourceLocal') : t('libraryTui.sourceNavidrome');

    const paneTitle = (nextPane: 'songs' | 'albums', label: string, count: number) => (
        <button
            type="button"
            onClick={() => setPane(nextPane)}
            className="shrink-0 border-b border-current/10 px-4 py-1 text-left text-[11px] uppercase tracking-wider"
            style={{ opacity: pane === nextPane ? 0.9 : 0.45, color: pane === nextPane ? accentColor : undefined }}
            data-masonry-pane={nextPane}
            aria-current={pane === nextPane || undefined}
        >
            {`${pane === nextPane ? '▸ ' : ''}${label} (${count})`}
        </button>
    );

    // 顶上让出桌面版自绘标题栏的拖拽区（h-8），与瀑布流集合视图、首页的 pt-8 一致。
    return (
        <div
            ref={rootRef}
            data-library-renderer="masonry"
            data-ponder-page-scope="none"
            data-library-surface="artist"
            className="fixed inset-0 z-[110] flex flex-col overflow-hidden pt-8"
            style={{ backgroundColor: 'var(--bg-color)', color: 'var(--text-primary)' }}
        >
            <header className="shrink-0 border-b border-current/10 px-4 py-2 text-[13px]">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <button type="button" onClick={onDone} className="flex items-center gap-1 opacity-70 hover:opacity-100" data-masonry-back>
                        <ArrowLeft size={14} />
                        {t('libraryTui.back')}
                    </button>
                    <span className="font-bold" style={{ color: accentColor }} data-masonry-title>{detail?.name || collection.name}</span>
                    {alias && <span className="opacity-50">{alias}</span>}
                    <span className="opacity-50">{`${t('navidrome.artists') || 'Artists'} · ${sourceLabel}`}</span>
                    {detail && (
                        <span className="tabular-nums opacity-70" data-masonry-artist-counts>
                            {t('libraryTui.artistCounts', { songs: snapshot?.topSongs.length ?? 0, albums: albumCount })}
                        </span>
                    )}
                    {isLoading && <span className="opacity-50" data-masonry-status="loading">{t('playlist.loading')}</span>}
                    {status === 'ready' && albumsLoading && (
                        <span className="opacity-70" data-masonry-status="syncing">{t('libraryTui.artistAlbumsLoading')}</span>
                    )}
                    {status === 'error' && (
                        <button type="button" data-masonry-retry="reload" onClick={actions.reload} className="underline decoration-dotted">
                            {t('ui.retry')}
                        </button>
                    )}
                    {status === 'ready' && albumsFailed && offers('resume-sync') && (
                        <button
                            type="button"
                            data-masonry-retry="albums"
                            onClick={actions.retryAlbums}
                            className="underline decoration-dotted"
                        >
                            {`${t('libraryTui.artistAlbumsInterrupted')} · ${t('ui.retry')}`}
                        </button>
                    )}
                    {status !== 'error' && offers('reload') && (
                        <button
                            type="button"
                            data-masonry-action="reload"
                            onClick={actions.reload}
                            disabled={!view.capabilities.reload.enabled}
                            className="flex items-center gap-1 opacity-70 hover:opacity-100 disabled:opacity-30"
                        >
                            <RefreshCw size={13} />
                            {t('playlist.reload')}
                        </button>
                    )}
                    {offers('play-scope') && (
                        <button
                            type="button"
                            data-masonry-action="play-top-songs"
                            onClick={actions.playScope}
                            disabled={!view.capabilities['play-scope'].enabled}
                            className="opacity-70 hover:opacity-100 disabled:opacity-30"
                        >
                            {t('playlist.playAll')}
                        </button>
                    )}
                    {offers('enqueue-scope') && (
                        <button
                            type="button"
                            data-masonry-action="enqueue-top-songs"
                            onClick={() => void actions.enqueueScope()}
                            disabled={!view.capabilities['enqueue-scope'].enabled}
                            className="opacity-70 hover:opacity-100 disabled:opacity-30"
                        >
                            {t('artistGrid.addTopSongsToQueue')}
                        </button>
                    )}
                    {offers('open-all-songs') && (
                        <button
                            type="button"
                            data-masonry-action="open-all-songs"
                            onClick={actions.openAllSongs}
                            className="opacity-70 hover:opacity-100"
                        >
                            {t('artistGrid.allSongs')}
                        </button>
                    )}
                    {offers('edit-entity') && (
                        <button
                            type="button"
                            data-masonry-action="edit-entity"
                            onClick={actions.editEntity}
                            className="flex items-center gap-1 opacity-70 hover:opacity-100"
                        >
                            <Pencil size={13} />
                            {t('libraryTui.artistEdit')}
                        </button>
                    )}
                </div>
                {description && (
                    <div className="mt-1 flex items-start gap-2 opacity-70" data-masonry-bio={isBioExpanded ? 'expanded' : 'collapsed'}>
                        <p className={isBioExpanded
                            ? 'max-h-40 min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words custom-scrollbar'
                            : 'min-w-0 flex-1 truncate'}
                        >
                            {isBioExpanded ? description : description.replace(/\s+/g, ' ')}
                        </p>
                        <button type="button" onClick={() => setIsBioExpanded(expanded => !expanded)} className="shrink-0 opacity-70 hover:opacity-100" data-masonry-bio-toggle>
                            {t(isBioExpanded ? 'libraryTui.bioLess' : 'libraryTui.bioMore')}
                        </button>
                    </div>
                )}
                {view.query ? <div className="mt-1 text-[12px]" style={{ color: accentColor }}>{t('libraryTui.filter', { query: view.query })}</div> : null}
            </header>
            {!showPanes ? (
                <div className="px-4 py-6 text-[13px] opacity-50" data-masonry-empty>{statusText}</div>
            ) : (
                <>
                    {paneTitle('songs', t('libraryTui.artistSongsPane'), songs.length)}
                    <div className={`grid shrink-0 ${SONG_COLUMNS} gap-x-3 px-4 py-0.5 text-[11px] uppercase tracking-wider opacity-35`}>
                        <span />
                        <span>{t('libraryTui.columnIndex')}</span>
                        <span>{t('libraryTui.columnTitle')}</span>
                        <span>{t('libraryTui.columnArtist')}</span>
                        <span>{t('libraryTui.columnAlbum')}</span>
                        <span>{t('libraryTui.columnTime')}</span>
                        <span />
                    </div>
                    <div role="listbox" aria-label={t('libraryTui.artistSongsPane')} className="shrink-0" data-masonry-artist-songs>
                        {songs.length === 0 ? (
                            <div className="px-4 py-2 text-[13px] opacity-50">{t('home.loadingLibrary')}</div>
                        ) : songs.map((song, row) => {
                            const albumLink = canOpenAlbum ? resolveTrackAlbumLink(song, canResolveSongCatalogRef) : null;
                            const artistLinks = resolveTrackArtistLinks(song, canResolveSongCatalogRef);
                            const hasArtistLink = artistLinks.some(link => link.targetId !== undefined);
                            const albumName = song.album?.name || '';
                            const canOpenSongAlbum = Boolean(albumLink && albumName);
                            const unavailable = isSongUnavailable(song);
                            const tag = unavailable ? t('status.songUnavailableTag') : song.isVideo ? t('status.songVideoTag') : '';
                            const isFocused = pane === 'songs' && row === songRow;
                            return (
                                <div
                                    key={songKeys[row]}
                                    role="option"
                                    aria-selected={isFocused}
                                    data-masonry-row={row}
                                    data-library-entry={songKeys[row]}
                                    className={`grid cursor-default select-none ${SONG_COLUMNS} items-center gap-x-3 px-4 py-1 text-[13px]`}
                                    style={{ backgroundColor: isFocused ? (pane === 'songs' ? accentBackground : dimBackground) : undefined, opacity: unavailable ? 0.45 : undefined }}
                                    onClick={() => focusRow('songs', row)}
                                    onDoubleClick={() => playSongAt(row)}
                                >
                                    <span style={{ color: isFocused ? accentColor : undefined }}>{isFocused ? '▸' : ''}</span>
                                    <span className="tabular-nums opacity-50">{row + 1}</span>
                                    <span className="truncate">
                                        {song.name}
                                        {tag ? <span className="opacity-70">{` (${tag})`}</span> : null}
                                    </span>
                                    <span className="truncate opacity-70">
                                        {hasArtistLink ? artistLinks.map((link, linkIndex) => (
                                            <React.Fragment key={`${link.artist.id ?? 'artist'}-${linkIndex}`}>
                                                {linkIndex > 0 ? ', ' : ''}
                                                {link.targetId !== undefined ? (
                                                    <button
                                                        type="button"
                                                        data-masonry-link="artist"
                                                        onClick={(event) => {
                                                            event.stopPropagation();
                                                            if (canOpenArtist) openSongArtist(row, link);
                                                        }}
                                                        className="hover:underline hover:opacity-100"
                                                    >
                                                        {link.artist.name}
                                                    </button>
                                                ) : link.artist.name}
                                            </React.Fragment>
                                        )) : getSongArtistLabel(song)}
                                    </span>
                                    <span className="truncate opacity-55">
                                        {canOpenSongAlbum ? (
                                            <button
                                                type="button"
                                                data-masonry-link="album"
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    openSongAlbum(row, song);
                                                }}
                                                className="hover:underline hover:opacity-100"
                                            >
                                                {albumName}
                                            </button>
                                        ) : albumName}
                                    </span>
                                    <span className="tabular-nums opacity-55">{formatTime((song.durationMs || 0) / 1000)}</span>
                                    <span>
                                        <button
                                            type="button"
                                            title={t('libraryTui.enqueue')}
                                            aria-label={t('libraryTui.enqueue')}
                                            onClick={(event) => {
                                                event.stopPropagation();
                                                enqueueSongAt(row);
                                            }}
                                            className="opacity-50 hover:opacity-100 disabled:opacity-20"
                                            disabled={unavailable || !canEnqueue}
                                        >
                                            <Plus size={15} />
                                        </button>
                                    </span>
                                </div>
                            );
                        })}
                    </div>
                    {paneTitle('albums', t('libraryTui.artistAlbumsPane'), albums.length)}
                    <div
                        ref={albumsRegionRef}
                        role="listbox"
                        aria-label={t('libraryTui.artistAlbumsPane')}
                        className="custom-scrollbar relative min-h-0 flex-1 overflow-y-auto px-4 py-3"
                        data-masonry-artist-albums
                    >
                        {albums.length === 0 ? (
                            <div className="py-2 text-[13px] opacity-50">
                                {view.isFilterActive ? t('home.gridSearchNoResults') : t('home.loadingLibrary')}
                            </div>
                        ) : (
                            <div className="columns-2 gap-3 sm:columns-3 lg:columns-4 xl:columns-5">
                                {albums.map((album, row) => {
                                    const isFocused = pane === 'albums' && row === albumRow;
                                    const year = album.publishedAt ? new Date(album.publishedAt).getFullYear() : undefined;
                                    return (
                                        <div
                                            key={albumKeys[row]}
                                            role="option"
                                            aria-selected={isFocused}
                                            data-masonry-card={albumKeys[row]}
                                            data-masonry-focused={isFocused ? 'true' : undefined}
                                            className="mb-3 break-inside-avoid cursor-default overflow-hidden rounded-xl"
                                            style={{
                                                backgroundColor: isFocused ? (pane === 'albums' ? accentBackground : dimBackground) : undefined,
                                                boxShadow: isFocused ? `0 0 0 2px ${accentColor}` : undefined,
                                                contentVisibility: 'auto',
                                                containIntrinsicSize: 'auto 320px',
                                            }}
                                            onMouseEnter={() => focusRow('albums', row)}
                                            onClick={() => openAlbumAt(row)}
                                        >
                                            <span className="relative block w-full overflow-hidden" style={{ aspectRatio: resolveMasonryCardAspectRatio(albumKeys[row]) }}>
                                                {album.coverUrl ? (
                                                    <img src={album.coverUrl} alt="" className="absolute inset-0 h-full w-full object-cover" loading="lazy" />
                                                ) : (
                                                    <span className="absolute inset-0 flex items-center justify-center opacity-40">
                                                        <Disc3 size={32} />
                                                    </span>
                                                )}
                                            </span>
                                            <span className="block px-2.5 pb-2.5 pt-2">
                                                <span className="block truncate text-[13px] font-medium leading-5" style={isFocused ? { color: accentColor } : undefined}>
                                                    {album.name}
                                                </span>
                                                <span className="block truncate text-[11px] leading-4 opacity-55">
                                                    {[year ? String(year) : null, album.trackCount !== undefined ? String(album.trackCount) : null].filter(Boolean).join(' · ') || ' '}
                                                </span>
                                            </span>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </>
            )}
            <footer className="shrink-0 border-t border-current/10 px-4 py-1.5 text-[11px] opacity-50">
                {t('libraryTui.artistHints', { mod: PRIMARY_MODIFIER_LABEL })}
                {(canOpenAlbum || canOpenArtist) && ` · ${t('libraryTui.hintOpenLinks')}`}
            </footer>
        </div>
    );
};

export default LibraryMasonryArtist;
