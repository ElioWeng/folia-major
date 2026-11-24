import React, { useEffect, useMemo, useRef, useState } from 'react';
import { List, useListRef } from 'react-window';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Pencil, RefreshCw } from 'lucide-react';
import type { SongResult } from '../../../types';
import type { LibraryArtistSurfaceProps } from '../../core/suite/suite.contract';
import type { LibraryArtistAlbum } from '../../core/artist/artist.contract';
import { useArtistResourceState } from '../../core/artist/useArtistResourceState';
import { useArtistView } from '../../core/artist/useArtistView';
import { useLibraryArtistSurfaceRegistration } from '../../core/artist/useLibraryArtistSurfaceRegistration';
import { artistAlbumEntryKey, artistSongEntryKey } from '../../core/artist/artistSurface';
import { resolveTrackAlbumLink, resolveTrackArtistLinks, type TrackArtistLink } from '../../core/shared/trackLinks';
import { canResolveSongCatalogRef } from '../../../services/onlineMusic/catalogRefs';
import { useGridCommandFilter } from '../../../hooks/useGridCommandFilter';
import { setStatusMessage } from '../../../stores/useStatusMessageStore';
import { colorWithAlpha } from '../../../components/visualizer/colorMix';
import { PRIMARY_MODIFIER_LABEL } from '../../../utils/platform';
import {
    LIBRARY_LIST_ARTIST_ALBUM_COLUMNS,
    LIBRARY_LIST_ARTIST_ALBUM_ROW_HEIGHT,
    LIBRARY_LIST_ARTIST_SONG_COLUMNS,
    LibraryListArtistAlbumRow,
    LibraryListArtistSongRow,
    type LibraryListArtistAlbumRowProps,
} from './LibraryListArtistRows';
import { useLibraryListArtistKeyboard } from './useLibraryListArtistKeyboard';

// src/library/suites/list/LibraryListArtist.tsx
// 列表套件的歌手页（P8）：状态栏（名字、可展开的简介、数量、状态与重试）、热门歌曲与专辑两栏（Tab 切换）。
// 数据是宿主持有的歌手资源（与网格订阅同一个，换 suite 不重新请求）；筛选词与焦点在浏览会话里（与网格共用），
// 能力与动作来自 core（useArtistView：声明 ∩ 能力），并向命令面板注册同一个 artist surface。
// 编辑本地歌手打开宿主挂载的实体对话框。Enter 一族与集合页同一组键：歌曲栏 Enter 播放、Shift+Enter 入队、
// Ctrl+Enter 播全部热门歌曲、Ctrl+Shift+Enter 入队热门歌曲、Alt+Enter 开专辑、Alt+Shift+Enter 开歌手。
// 这里不引用网格、TUI 的任何实现。

const NO_SONGS: SongResult[] = [];
const NO_ALBUMS: LibraryArtistAlbum[] = [];

/** 每个歌手页最后的焦点（栏 + 条目键），打开专辑再回来、换 suite 再回来都落在原来那一项上。 */
const focusMemory = new Map<string, { pane: 'songs' | 'albums'; key: string }>();

const LibraryListArtist: React.FC<LibraryArtistSurfaceProps> = ({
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
    const albumListRef = useListRef(null);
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

    useLibraryListArtistKeyboard({
        isActive: isInteractive,
        isFiltering,
        rowCount,
        pageSize: Math.max(1, Math.floor((albumsRegionRef.current?.clientHeight ?? 400) / LIBRARY_LIST_ARTIST_ALBUM_ROW_HEIGHT) - 1),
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

    // 等 react-window 量好视口再定位：刚挂载（例如从网格切过来）时列表还没有高度。
    useEffect(() => {
        if (albumRow < 0) return;
        const frame = window.requestAnimationFrame(() => {
            albumListRef.current?.scrollToRow({ index: albumRow, align: 'smart', behavior: 'instant' });
        });
        return () => window.cancelAnimationFrame(frame);
    }, [albumListRef, albumRow, albums.length]);

    const accentColor = theme.accentColor || 'currentColor';
    const accentBackground = colorWithAlpha(accentColor, isDaylight ? 0.12 : 0.16);
    const dimBackground = colorWithAlpha(accentColor, isDaylight ? 0.06 : 0.08);
    const albumRowProps = useMemo<LibraryListArtistAlbumRowProps>(() => ({
        albums,
        entryKeys: albumKeys,
        focusedRow: albumRow,
        accentBackground: pane === 'albums' ? accentBackground : dimBackground,
        accentColor,
        onFocusRow: row => focusRow('albums', row),
        onOpenRow: canOpenAlbum ? openAlbumAt : undefined,
    // openAlbumAt 每次渲染都是新函数，但它只读当前的焦点与视图。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }), [accentBackground, accentColor, albumKeys, albums, canOpenAlbum, dimBackground, albumRow, pane]);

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
            data-list-pane={nextPane}
            aria-current={pane === nextPane || undefined}
        >
            {`${pane === nextPane ? '▸ ' : ''}${label} (${count})`}
        </button>
    );

    // 顶上让出桌面版自绘标题栏的拖拽区（h-8），与列表集合视图、首页的 pt-8 一致。
    return (
        <div
            ref={rootRef}
            data-library-renderer="list"
            data-ponder-page-scope="none"
            data-library-surface="artist"
            className="fixed inset-0 z-[110] flex flex-col overflow-hidden pt-8"
            style={{ backgroundColor: 'var(--bg-color)', color: 'var(--text-primary)' }}
        >
            <header className="shrink-0 border-b border-current/10 px-4 py-2 text-[13px]">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <button type="button" onClick={onDone} className="flex items-center gap-1 opacity-70 hover:opacity-100" data-list-back>
                        <ArrowLeft size={14} />
                        {t('libraryTui.back')}
                    </button>
                    <span className="font-bold" style={{ color: accentColor }} data-list-title>{detail?.name || collection.name}</span>
                    {alias && <span className="opacity-50">{alias}</span>}
                    <span className="opacity-50">{`${t('navidrome.artists') || 'Artists'} · ${sourceLabel}`}</span>
                    {detail && (
                        <span className="tabular-nums opacity-70" data-list-artist-counts>
                            {t('libraryTui.artistCounts', { songs: snapshot?.topSongs.length ?? 0, albums: albumCount })}
                        </span>
                    )}
                    {isLoading && <span className="opacity-50" data-list-status="loading">{t('playlist.loading')}</span>}
                    {status === 'ready' && albumsLoading && (
                        <span className="opacity-70" data-list-status="syncing">{t('libraryTui.artistAlbumsLoading')}</span>
                    )}
                    {status === 'error' && (
                        <button type="button" data-list-retry="reload" onClick={actions.reload} className="underline decoration-dotted">
                            {t('ui.retry')}
                        </button>
                    )}
                    {status === 'ready' && albumsFailed && offers('resume-sync') && (
                        <button
                            type="button"
                            data-list-retry="albums"
                            onClick={actions.retryAlbums}
                            className="underline decoration-dotted"
                        >
                            {`${t('libraryTui.artistAlbumsInterrupted')} · ${t('ui.retry')}`}
                        </button>
                    )}
                    {status !== 'error' && offers('reload') && (
                        <button
                            type="button"
                            data-list-action="reload"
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
                            data-list-action="play-top-songs"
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
                            data-list-action="enqueue-top-songs"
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
                            data-list-action="open-all-songs"
                            onClick={actions.openAllSongs}
                            className="opacity-70 hover:opacity-100"
                        >
                            {t('artistGrid.allSongs')}
                        </button>
                    )}
                    {offers('edit-entity') && (
                        <button
                            type="button"
                            data-list-action="edit-entity"
                            onClick={actions.editEntity}
                            className="flex items-center gap-1 opacity-70 hover:opacity-100"
                        >
                            <Pencil size={13} />
                            {t('libraryTui.artistEdit')}
                        </button>
                    )}
                </div>
                {description && (
                    <div className="mt-1 flex items-start gap-2 opacity-70" data-list-bio={isBioExpanded ? 'expanded' : 'collapsed'}>
                        <p className={isBioExpanded
                            ? 'max-h-40 min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words custom-scrollbar'
                            : 'min-w-0 flex-1 truncate'}
                        >
                            {isBioExpanded ? description : description.replace(/\s+/g, ' ')}
                        </p>
                        <button type="button" onClick={() => setIsBioExpanded(expanded => !expanded)} className="shrink-0 opacity-70 hover:opacity-100" data-list-bio-toggle>
                            {t(isBioExpanded ? 'libraryTui.bioLess' : 'libraryTui.bioMore')}
                        </button>
                    </div>
                )}
                {view.query ? <div className="mt-1 text-[12px]" style={{ color: accentColor }}>{t('libraryTui.filter', { query: view.query })}</div> : null}
            </header>
            {!showPanes ? (
                <div className="px-4 py-6 text-[13px] opacity-50" data-list-empty>{statusText}</div>
            ) : (
                <>
                    {paneTitle('songs', t('libraryTui.artistSongsPane'), songs.length)}
                    <div className={`grid shrink-0 ${LIBRARY_LIST_ARTIST_SONG_COLUMNS} gap-x-3 px-4 py-0.5 text-[11px] uppercase tracking-wider opacity-35`}>
                        <span />
                        <span>{t('libraryTui.columnIndex')}</span>
                        <span>{t('libraryTui.columnTitle')}</span>
                        <span>{t('libraryTui.columnArtist')}</span>
                        <span>{t('libraryTui.columnAlbum')}</span>
                        <span>{t('libraryTui.columnTime')}</span>
                        <span />
                    </div>
                    <div role="listbox" aria-label={t('libraryTui.artistSongsPane')} className="shrink-0" data-list-artist-songs>
                        {songs.length === 0 ? (
                            <div className="px-4 py-2 text-[13px] opacity-50">{t('home.loadingLibrary')}</div>
                        ) : songs.map((song, row) => {
                            const albumLink = canOpenAlbum ? resolveTrackAlbumLink(song, canResolveSongCatalogRef) : null;
                            return (
                                <LibraryListArtistSongRow
                                    key={songKeys[row]}
                                    song={song}
                                    index={row}
                                    entryKey={songKeys[row]}
                                    isFocused={pane === 'songs' && row === songRow}
                                    accentBackground={pane === 'songs' ? accentBackground : dimBackground}
                                    accentColor={accentColor}
                                    enqueueLabel={t('libraryTui.enqueue')}
                                    unavailableLabel={t('status.songUnavailableTag')}
                                    videoLabel={t('status.songVideoTag')}
                                    artistLinks={resolveTrackArtistLinks(song, canResolveSongCatalogRef)}
                                    onOpenArtist={canOpenArtist ? link => openSongArtist(row, link) : undefined}
                                    onOpenAlbum={albumLink ? () => openSongAlbum(row, song) : undefined}
                                    onFocus={() => focusRow('songs', row)}
                                    onPlay={() => playSongAt(row)}
                                    onEnqueue={canEnqueue ? () => enqueueSongAt(row) : undefined}
                                />
                            );
                        })}
                    </div>
                    {paneTitle('albums', t('libraryTui.artistAlbumsPane'), albums.length)}
                    <div className={`grid shrink-0 ${LIBRARY_LIST_ARTIST_ALBUM_COLUMNS} gap-x-3 px-4 py-0.5 text-[11px] uppercase tracking-wider opacity-35`}>
                        <span />
                        <span>{t('libraryTui.columnName')}</span>
                        <span>{t('libraryTui.columnTracks')}</span>
                    </div>
                    <div
                        ref={albumsRegionRef}
                        role="listbox"
                        aria-label={t('libraryTui.artistAlbumsPane')}
                        className="relative min-h-0 flex-1"
                        data-list-artist-albums
                    >
                        {albums.length === 0 ? (
                            <div className="px-4 py-2 text-[13px] opacity-50">
                                {view.isFilterActive ? t('home.gridSearchNoResults') : t('home.loadingLibrary')}
                            </div>
                        ) : (
                            <List
                                listRef={albumListRef}
                                rowCount={albums.length}
                                rowHeight={LIBRARY_LIST_ARTIST_ALBUM_ROW_HEIGHT}
                                rowComponent={LibraryListArtistAlbumRow}
                                rowProps={albumRowProps}
                                overscanCount={6}
                                className="custom-scrollbar"
                                style={{ height: '100%', width: '100%' }}
                            />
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

export default LibraryListArtist;
