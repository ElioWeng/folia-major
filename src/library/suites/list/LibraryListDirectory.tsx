import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { List, useListRef } from 'react-window';
import { useTranslation } from 'react-i18next';
import type {
    LibraryDirectoryBatchActionId,
    LibraryDirectoryBatchConfig,
    LibraryDirectoryFocusedTarget,
    LibraryDirectoryNode,
    LibraryHiddenScope,
} from '../../core/directory/directory.contract';
import type { LibraryHomeCard } from '../../core/home/homeModel.contract';
import type { LibraryDeclaredActions } from '../../core/suite/suite.contract';
import { homeCardToDirectoryItem } from '../../core/directory/directoryItems';
import { resolveDirectoryBatchContext, runDirectoryBatchAction } from '../../core/directory/directoryBatch';
import { filterDeclaredDirectorySurfaceActions, resolveDirectorySurfaceActions } from '../../core/directory/directorySurface';
import { isHideableDirectoryItem } from '../../core/directory/directoryVisibility';
import { useLibraryDirectorySessionStore } from '../../core/directory/useLibraryDirectorySessionStore';
import { useLibraryDirectoryQuery } from '../../core/directory/useLibraryDirectoryQuery';
import { useLibraryDirectorySelection } from '../../core/directory/useLibraryDirectorySelection';
import { useLibraryDirectoryVisibility } from '../../core/directory/useLibraryDirectoryVisibility';
import { useLibraryDirectoryScope } from '../../core/directory/useLibraryDirectoryScope';
import { useLibraryDirectoryActions } from '../../core/directory/useLibraryDirectoryActions';
import { useLibraryDirectorySurfaceRegistration } from '../../core/directory/useLibraryDirectorySurfaceRegistration';
import { useHiddenCollections } from '../../core/collection/useHiddenCollections';
import { useCommittedQuery } from '../../core/shared/useCommittedQuery';
import { useGridCommandFilter } from '../../../hooks/useGridCommandFilter';
import { colorWithAlpha } from '../../../components/visualizer/colorMix';
import ConfirmDialog from '../../../components/shared/ConfirmDialog';
import LibraryListHomeRow, {
    LIBRARY_LIST_HOME_ROW_HEIGHT,
    type LibraryListDirectoryEntry,
    type LibraryListHomeRowProps,
} from './LibraryListHomeRow';
import { useLibraryListKeyboard } from './useLibraryListKeyboard';

// src/library/suites/list/LibraryListDirectory.tsx
// 列表套件首页的目录列表：当前页签 / section 的条目排成紧凑的行（封面缩图 + 名称 + 信息 + 曲目数 / 时长）。
// 数据与行为全部来自 Library Core，与网格的 GridMap、TUI 的目录列表同一份：
// - 筛选词是目录会话（core/directory/useLibraryDirectorySessionStore，按目录 key），与 GridMap 读写同一份——
//   网格里筛选后切到列表，看到的是同一个范围；筛选经命令面板（与 GridMap 同一个 useGridCommandFilter）。
// - 范围 = 可见（去隐藏）→ 筛选 → 选中（useLibraryDirectoryScope）；隐藏的条目不显示。
// - P8 起做批量选择与隐藏管理：本地文件夹 / 专辑 / 歌手 section 有批量配置（行首复选框、Insert 切换、
//   Ctrl+A 全选、Ctrl+Enter 播范围、Ctrl+Shift+Enter 入队范围、顶栏的播放 / 入队 / 新建歌单 / 删除）；
//   每个目录都注册目录 surface（命令面板的目录动作 = core 判定 ∩ 本套件的声明），管理隐藏视图里
//   可隐藏的条目能隐藏 / 取消隐藏（行上的眼睛按钮与命令面板的 toggle-hidden）。
// - 也不展开本地文件夹树：folders section 按分组平铺，子文件夹是各自的一行。
// 这里不引用网格、TUI 的任何实现。

/** 每个目录最后的焦点（条目 id），切 section、打开集合再回来、换 suite 再回来都落在原来那一项上。 */
const focusMemory = new Map<string, string>();

type LibraryListDirectoryProps = {
    /** 目录会话 key（core/home/homeSources 的 resolveHomeDirectoryKey）。 */
    directoryKey: string;
    hiddenScope: LibraryHiddenScope;
    /** 当前页签 / section 的全部卡片（隐藏的也在）。 */
    items: LibraryHomeCard[];
    isLoading: boolean;
    emptyMessage: string;
    /** 本地 folders / albums / artists 的批量配置（其余目录没有批量）。 */
    batchConfig?: LibraryDirectoryBatchConfig;
    /** 本地文件夹的目录树（folders section 才给：焦点根 / 被忽略文件夹的动作按它找）。 */
    directoryTrees?: LibraryDirectoryNode[];
    declaredActions: LibraryDeclaredActions;
    isInteractive: boolean;
    accentColor: string;
    isDaylight: boolean;
    /** 打开一张卡（Enter / 双击）：交给首页动作控制器（私人 FM 直接播放，其余打开集合）。 */
    onOpen: (card: LibraryHomeCard) => void;
};

const toEntry = (card: LibraryHomeCard): LibraryListDirectoryEntry => ({ ...homeCardToDirectoryItem(card), card });

/** 目录树展平（只找节点用，不画树）。 */
const flattenDirectoryNodes = (roots: LibraryDirectoryNode[]): LibraryDirectoryNode[] => {
    const out: LibraryDirectoryNode[] = [];
    const visit = (node: LibraryDirectoryNode) => {
        out.push(node);
        node.children.forEach(visit);
    };
    roots.forEach(visit);
    return out;
};

const LibraryListDirectory: React.FC<LibraryListDirectoryProps> = ({
    directoryKey,
    hiddenScope,
    items,
    isLoading,
    emptyMessage,
    batchConfig,
    directoryTrees,
    declaredActions,
    isInteractive,
    accentColor,
    isDaylight,
    onOpen,
}) => {
    const { t } = useTranslation();
    const listRegionRef = useRef<HTMLDivElement>(null);
    const listRef = useListRef(null);

    // PgDn 的步长按列表区域实测高度算：渲染期读 ref 首渲是空（560 兜底），量好高度后按真实高度；
    // 尺寸变化才更新 state（见 frontend-runtime-guardrails）。
    const [listHeight, setListHeight] = useState(560);
    useEffect(() => {
        const region = listRegionRef.current;
        if (!region || typeof ResizeObserver === 'undefined') return;
        const measure = () => {
            const next = region.clientHeight;
            setListHeight(previous => (previous === next ? previous : next));
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(region);
        return () => observer.disconnect();
    }, []);

    // 显示的就是打开着的目录：挂载、切 section 时打开它（已经打开着——例如刚从网格的 GridMap 切过来——就接着用）。
    useEffect(() => {
        useLibraryDirectorySessionStore.getState().openDirectory(directoryKey);
    }, [directoryKey]);

    const { query, setQuery, port: queryPort } = useLibraryDirectoryQuery(directoryKey);
    // 筛选框贴在列表区域上；会话里已有筛选时首次可交互就把它带出来（例如从 GridMap 切过来）。
    const isFiltering = useGridCommandFilter({
        isInteractive,
        port: queryPort,
        anchorRef: listRegionRef,
        reopenIfFiltered: true,
    });
    const committedQuery = useCommittedQuery(query);
    const { selectedIds, toggleSelected, replaceSelection } = useLibraryDirectorySelection(directoryKey);
    const { visibilityMode, setVisibilityMode, toggleManageHidden } = useLibraryDirectoryVisibility(directoryKey);
    const { hiddenIds, toggleHidden } = useHiddenCollections(hiddenScope);

    const entries = useMemo(() => items.map(toEntry), [items]);
    const hasHideableItems = useMemo(() => entries.some(isHideableDirectoryItem), [entries]);
    const { displayItems, context } = useLibraryDirectoryScope({
        items: entries,
        hiddenIds,
        visibilityMode,
        query: committedQuery,
        selectedIds,
    });
    const { capabilities, run } = useLibraryDirectoryActions(batchConfig, context);

    // 焦点按条目 id 记；找不到时落在第一行。
    const [focusedId, setFocusedId] = useState<string | null>(() => focusMemory.get(directoryKey) ?? null);
    const [focusKeyOwner, setFocusKeyOwner] = useState(directoryKey);
    if (focusKeyOwner !== directoryKey) {
        setFocusKeyOwner(directoryKey);
        setFocusedId(focusMemory.get(directoryKey) ?? null);
    }
    const foundRow = focusedId ? displayItems.findIndex(item => String(item.id) === focusedId) : -1;
    const focusedRow = displayItems.length === 0 ? -1 : Math.max(foundRow, 0);
    // 空列表时 focusedRow 是 -1：先拦掉，别让下标 -1 取到最后一行。
    const focused = focusedRow >= 0 ? displayItems[focusedRow] : undefined;
    useEffect(() => {
        if (focused) focusMemory.set(directoryKey, String(focused.id));
    }, [directoryKey, focused]);

    const moveFocus = useCallback((resolve: (current: number) => number) => {
        if (displayItems.length === 0) return;
        const next = Math.max(0, Math.min(resolve(Math.max(focusedRow, 0)), displayItems.length - 1));
        setFocusedId(String(displayItems[next]?.id ?? ''));
    }, [displayItems, focusedRow]);
    const focusRow = useCallback((row: number) => moveFocus(() => row), [moveFocus]);

    const openRow = useCallback((row: number) => {
        const item = displayItems[row];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- 行号来自键盘与点击，正常在范围内；越界时守住不打开
        if (!item) return;
        focusRow(row);
        onOpen(item.card);
    }, [displayItems, focusRow, onOpen]);

    // 新建歌单的名字（顶栏的行内输入）与删除确认（ConfirmDialog）。
    const [creatingPlaylist, setCreatingPlaylist] = useState(false);
    const [playlistName, setPlaylistName] = useState('');
    const [confirmingRemove, setConfirmingRemove] = useState<'selection' | string | null>(null);
    const promptOpen = creatingPlaylist || confirmingRemove !== null;

    const runBatch = useCallback((action: LibraryDirectoryBatchActionId, arg?: string) => {
        void run(action, arg);
    }, [run]);

    // Ctrl+Enter：有选中时播放 / 入队选中的范围，没有时是焦点那一行的全部歌。
    const playScope = useCallback((enqueue: boolean) => {
        if (!batchConfig || !focused) return;
        const action = enqueue ? 'enqueue' : 'play';
        if (context.items.length > 0) {
            runBatch(action);
            return;
        }
        const scope = resolveDirectoryBatchContext(displayItems, new Set([String(focused.id)]));
        void runDirectoryBatchAction(batchConfig, action, scope);
    }, [batchConfig, context.items.length, displayItems, focused, runBatch]);

    const toggleFocusedSelection = useCallback(() => {
        if (!batchConfig || !focused) return;
        toggleSelected(String(focused.id));
        moveFocus(index => index + 1);
    }, [batchConfig, focused, moveFocus, toggleSelected]);

    // 焦点那一项的根 / 忽略信息（命令面板的 rescan-root / remove-root / clear-ignore 用）：
    // 平铺的 folders 行没有树节点，按路径在目录树里找——根节点是 depth 0 的那一个。
    const focusedTarget: LibraryDirectoryFocusedTarget | null = useMemo(() => {
        if (!focused) return null;
        const node = directoryTrees
            ? flattenDirectoryNodes(directoryTrees).find(candidate => candidate.path === focused.path)
            : undefined;
        return {
            hideable: isHideableDirectoryItem(focused),
            rootPath: node && node.depth === 0 && !node.ignored ? node.rootPath : undefined,
            ignoredPath: node?.ignored ? node.path : undefined,
        };
    }, [directoryTrees, focused]);

    // 命令面板的目录 surface：动作 = core 判定（与键盘、行内入口同源）∩ 这套 suite 声明的首页动作。
    const availableActions = filterDeclaredDirectorySurfaceActions(resolveDirectorySurfaceActions({
        capabilities,
        context,
        displayItemCount: displayItems.length,
        selectedItemCount: selectedIds.size,
        hasHideableItems,
        focused: focusedTarget,
    }), declaredActions);
    useLibraryDirectorySurfaceRegistration({
        isInteractive,
        getState: () => ({
            directoryKey,
            availableActions,
            displayItemCount: displayItems.length,
            selectedItemCount: selectedIds.size,
            selectedTrackCount: context.trackIds.length,
            visibilityMode,
        }),
        run: (action, input) => {
            if (!availableActions.includes(action)) return false;
            switch (action) {
                case 'play-selection':
                    runBatch('play');
                    return true;
                case 'enqueue-selection':
                    runBatch('enqueue');
                    return true;
                case 'create-playlist': {
                    const name = input?.trim();
                    if (!name) return false;
                    runBatch('create-playlist', name);
                    return true;
                }
                case 'remove-selection':
                    setConfirmingRemove('selection');
                    return true;
                case 'select-all':
                    replaceSelection(displayItems.map(item => String(item.id)));
                    return true;
                case 'clear-selection':
                    replaceSelection([]);
                    return true;
                case 'manage-hidden':
                    toggleManageHidden();
                    return true;
                case 'toggle-hidden':
                    if (!focused) return false;
                    toggleHidden(focused);
                    return true;
                case 'rescan-root':
                    if (!focusedTarget?.rootPath) return false;
                    runBatch('rescan-root', focusedTarget.rootPath);
                    return true;
                case 'remove-root':
                    if (!focusedTarget?.rootPath) return false;
                    setConfirmingRemove(focusedTarget.rootPath);
                    return true;
                case 'clear-ignore':
                    if (!focusedTarget?.ignoredPath) return false;
                    runBatch('clear-ignore', focusedTarget.ignoredPath);
                    return true;
            }
            return false;
        },
    });

    useLibraryListKeyboard({
        isActive: isInteractive,
        isFiltering,
        isPromptOpen: promptOpen,
        rowCount: displayItems.length,
        pageSize: Math.max(1, Math.floor(listHeight / LIBRARY_LIST_HOME_ROW_HEIGHT) - 1),
        moveFocus,
        onPlayFocused: () => openRow(focusedRow),
        onPlayScope: () => playScope(false),
        onEnqueueScope: () => playScope(true),
        onToggleSelect: batchConfig ? toggleFocusedSelection : undefined,
        onSelectAll: batchConfig ? () => replaceSelection(displayItems.map(item => String(item.id))) : undefined,
        // Esc 先收起行内提示 / 新建歌单输入，再撤掉筛选词；列表首页没有「关闭目录」这一层，再按一次什么都不做。
        onEscape: () => {
            if (confirmingRemove !== null) setConfirmingRemove(null);
            else if (creatingPlaylist) setCreatingPlaylist(false);
            else if (query) setQuery('');
        },
    });

    // 等 react-window 量好视口再定位：刚挂载（例如从网格切过来）时列表还没有高度。
    useEffect(() => {
        if (focusedRow < 0) return;
        const frame = window.requestAnimationFrame(() => {
            listRef.current?.scrollToRow({ index: focusedRow, align: 'smart', behavior: 'instant' });
        });
        return () => window.cancelAnimationFrame(frame);
    }, [focusedRow, displayItems.length, listRef]);

    const typeLabel = useCallback((type: string | undefined) => (
        type ? t(`libraryTui.itemType.${type}`, { defaultValue: type }) : ''
    ), [t]);
    const isManaging = visibilityMode !== 'browse';
    const rowProps = useMemo<LibraryListHomeRowProps>(() => ({
        items: displayItems,
        focusedRow,
        accentBackground: colorWithAlpha(accentColor, isDaylight ? 0.12 : 0.16),
        accentColor,
        typeLabel,
        onFocusRow: focusRow,
        onActivateRow: openRow,
        showSelection: Boolean(batchConfig),
        selectedIds,
        hiddenIds,
        hiddenLabel: t('libraryTui.hiddenMark'),
        hideLabel: t('libraryTui.hide'),
        unhideLabel: t('libraryTui.unhide'),
        onToggleSelected: batchConfig ? (row: number) => {
            const item = displayItems[row];
            if (item) toggleSelected(String(item.id));
        } : undefined,
        // 管理隐藏视图里每行都能隐藏 / 取消隐藏（只有可隐藏的条目才有按钮，行里自己判断）。
        onToggleHidden: isManaging ? (row: number) => {
            const item = displayItems[row];
            if (item) toggleHidden(item);
        } : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- openRow 每次渲染都是新函数，但它只读当前的 displayItems 与回调
    }), [accentColor, batchConfig, displayItems, focusRow, focusedRow, hiddenIds, isDaylight, isManaging, selectedIds, t, toggleHidden, toggleSelected, typeLabel]);

    const emptyText = isLoading ? t('home.loadingLibrary') : query ? t('home.gridSearchNoResults') : emptyMessage;
    const pending = capabilities?.pending ?? null;
    const headerColumns = batchConfig
        ? 'grid-cols-[28px_48px_minmax(0,1fr)_auto_auto]'
        : 'grid-cols-[48px_minmax(0,1fr)_auto_auto]';

    return (
        <div className="flex min-h-0 flex-1 flex-col" data-list-directory={directoryKey}>
            <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-current/10 px-4 py-1 text-[12px]">
                <span className="opacity-50" data-list-home-count>
                    {t('libraryTui.homeShown', { shown: displayItems.length, total: entries.length })}
                </span>
                {query ? <span data-list-filter style={{ color: accentColor }}>{t('libraryTui.filter', { query })}</span> : null}
                {batchConfig && selectedIds.size > 0 ? (
                    <span data-list-selection style={{ color: accentColor }}>
                        {t('libraryTui.homeSelection', { count: context.items.length, tracks: context.trackIds.length })}
                    </span>
                ) : null}
                {batchConfig && context.items.length > 0 ? (
                    <span className="flex items-center gap-x-3" data-list-batch-actions>
                        <button type="button" disabled={!capabilities?.canUseTracks} onClick={() => runBatch('play')} className="opacity-70 hover:opacity-100 disabled:opacity-30">
                            {t('playlist.playAll')}
                        </button>
                        <button type="button" disabled={!capabilities?.canUseTracks} onClick={() => runBatch('enqueue')} className="opacity-70 hover:opacity-100 disabled:opacity-30">
                            {t('libraryTui.enqueue')}
                        </button>
                        <button type="button" disabled={!capabilities?.canUseTracks} onClick={() => { setPlaylistName(''); setCreatingPlaylist(true); }} className="opacity-70 hover:opacity-100 disabled:opacity-30">
                            {t('localMusic.createPlaylist')}
                        </button>
                        <button type="button" disabled={!capabilities?.canUseTracks} onClick={() => setConfirmingRemove('selection')} className="opacity-70 hover:opacity-100 disabled:opacity-30">
                            {t('localMusic.delete')}
                        </button>
                    </span>
                ) : null}
                {batchConfig && selectedIds.size > 0 ? (
                    <button type="button" onClick={() => replaceSelection([])} className="opacity-60 hover:opacity-100" data-list-clear-selection>
                        {t('libraryTui.clearSelection')}
                    </button>
                ) : null}
                {pending ? <span className="opacity-60" data-list-busy>{t('libraryTui.homeBusy')}</span> : null}
                {hasHideableItems && !isManaging ? (
                    <button type="button" onClick={toggleManageHidden} className="opacity-60 hover:opacity-100" data-list-manage-hidden>
                        {t('libraryTui.manageHidden')}
                    </button>
                ) : null}
                {isManaging ? (
                    <span className="flex items-center gap-x-2" data-list-manage-hidden={visibilityMode}>
                        <span style={{ color: accentColor }}>{t('libraryTui.manageHidden')}:</span>
                        <button type="button" aria-pressed={visibilityMode === 'manage'} onClick={() => setVisibilityMode('manage')} className={visibilityMode === 'manage' ? 'font-bold' : 'opacity-60 hover:opacity-100'}>
                            {t('libraryTui.manageShowAll')}
                        </button>
                        <button type="button" aria-pressed={visibilityMode === 'manage-hidden-only'} onClick={() => setVisibilityMode('manage-hidden-only')} className={visibilityMode === 'manage-hidden-only' ? 'font-bold' : 'opacity-60 hover:opacity-100'}>
                            {t('libraryTui.manageHiddenOnly')}
                        </button>
                        <button type="button" onClick={() => setVisibilityMode('browse')} className="opacity-60 hover:opacity-100">
                            {t('libraryTui.manageDone')}
                        </button>
                    </span>
                ) : null}
            </div>
            {creatingPlaylist ? (
                <div className="flex shrink-0 flex-wrap items-center gap-x-2 border-b border-current/10 px-4 py-1 text-[12px]" data-list-create-playlist>
                    <input
                        autoFocus
                        value={playlistName}
                        placeholder={t('libraryTui.createPlaylistPrompt')}
                        onChange={event => setPlaylistName(event.target.value)}
                        onKeyDown={event => {
                            if (event.key === 'Enter' && playlistName.trim()) {
                                void run('create-playlist', playlistName.trim()).then(result => {
                                    if (result.ok) setCreatingPlaylist(false);
                                });
                            } else if (event.key === 'Escape') {
                                setCreatingPlaylist(false);
                            }
                        }}
                        className="rounded border border-current/20 bg-transparent px-2 py-0.5 outline-none"
                        aria-label={t('libraryTui.createPlaylistPrompt')}
                    />
                    <button
                        type="button"
                        disabled={!playlistName.trim()}
                        onClick={() => {
                            void run('create-playlist', playlistName.trim()).then(result => {
                                if (result.ok) setCreatingPlaylist(false);
                            });
                        }}
                        className="opacity-70 hover:opacity-100 disabled:opacity-30"
                    >
                        {t('libraryTui.confirm')}
                    </button>
                    <button type="button" onClick={() => setCreatingPlaylist(false)} className="opacity-70 hover:opacity-100">
                        {t('libraryTui.cancel')}
                    </button>
                </div>
            ) : null}
            <div className={`grid shrink-0 ${headerColumns} gap-x-3 border-b border-current/10 px-4 py-1 text-[11px] uppercase tracking-wider opacity-45`}>
                {batchConfig ? <span /> : null}
                <span />
                <span>{t('libraryTui.columnName')}</span>
                <span>{t('libraryTui.columnTracks')}</span>
                <span className="w-12 text-right">{t('libraryTui.columnTime')}</span>
            </div>
            <div ref={listRegionRef} role="listbox" aria-label={directoryKey} className="relative min-h-0 flex-1">
                {displayItems.length === 0 ? (
                    <div className="px-4 py-6 text-[13px] opacity-50" data-list-empty>{emptyText}</div>
                ) : (
                    <List
                        listRef={listRef}
                        rowCount={displayItems.length}
                        rowHeight={LIBRARY_LIST_HOME_ROW_HEIGHT}
                        rowComponent={LibraryListHomeRow}
                        rowProps={rowProps}
                        overscanCount={6}
                        className="custom-scrollbar"
                        style={{ height: '100%', width: '100%' }}
                    />
                )}
            </div>
            <ConfirmDialog
                isOpen={confirmingRemove !== null}
                isDaylight={isDaylight}
                title={confirmingRemove === 'selection'
                    ? t('libraryTui.confirmRemoveSelection', { count: context.trackIds.length })
                    : t('libraryTui.confirmRemoveRoot', { path: confirmingRemove ?? '' })}
                onConfirm={() => {
                    const target = confirmingRemove;
                    setConfirmingRemove(null);
                    if (target === 'selection') runBatch('remove');
                    else if (target) runBatch('remove-root', target);
                }}
                onClose={() => setConfirmingRemove(null)}
            />
        </div>
    );
};

export default LibraryListDirectory;
