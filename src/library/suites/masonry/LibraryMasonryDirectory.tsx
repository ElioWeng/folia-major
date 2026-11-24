import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Cloud, Disc3, Eye, EyeOff, Folder, ListMusic, Music, Radio, User } from 'lucide-react';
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
import { resolveDirectoryFolderLabel } from '../../core/directory/directoryItems';
import { formatTime } from '../../../utils/appPlaybackHelpers';
import { resolveMasonryCardAspectRatio } from './masonryCardAspect';
import { resolveMasonryPageSize } from './masonryPageSize';
import { useLibraryMasonryKeyboard } from './useLibraryMasonryKeyboard';

// src/library/suites/masonry/LibraryMasonryDirectory.tsx
// 瀑布流套件首页的目录：当前页签 / section 的卡片按封面高宽比高低错落排成多列瀑布（CSS columns，
// 每张卡的形状由卡片 id 哈希固定，见 masonryCardAspect）。数据与行为全部来自 Library Core，与列表的
// LibraryListDirectory、网格的 GridMap、TUI 的目录列表同一份：
// - 筛选词是目录会话（core/directory/useLibraryDirectorySessionStore，按目录 key），与 GridMap 读写同一份——
//   网格里筛选后切到瀑布流，看到的是同一个范围；筛选经命令面板（与 GridMap 同一个 useGridCommandFilter）。
// - 范围 = 可见（去隐藏）→ 筛选 → 选中（useLibraryDirectoryScope）；隐藏的条目不显示。
// - P8 起做批量选择与隐藏管理：本地文件夹 / 专辑 / 歌手 section 有批量配置（卡片封面上的复选框、Insert 切换、
//   Ctrl+A 全选、Ctrl+Enter 播范围、Ctrl+Shift+Enter 入队范围、顶栏的播放 / 入队 / 新建歌单 / 删除）；
//   每个目录都注册目录 surface（命令面板的目录动作 = core 判定 ∩ 本套件的声明），管理隐藏视图里
//   可隐藏的条目能隐藏 / 取消隐藏（卡片上的眼睛按钮与命令面板的 toggle-hidden）。
// - 不用虚拟列表：首页一个 section 的卡片数有限（歌单 / 专辑 / 文件夹分组），整列一次渲染；
//   每张卡开 content-visibility，滚出视口的不排版。section 特别长时首屏仍会一次建出全部节点，
//   后续要上虚拟化再换（CSS columns 与 react-window 的定高行不好拼）。
// 这里不引用网格、TUI、列表的任何实现。

/** 每个目录最后的焦点（条目 id），切 section、打开集合再回来、换 suite 再回来都落在原来那一项上。 */
const focusMemory = new Map<string, string>();

type LibraryMasonryDirectoryProps = {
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
    /** 打开一张卡（Enter / 单击）：交给首页动作控制器（私人 FM 直接播放，其余打开集合）。 */
    onOpen: (card: LibraryHomeCard) => void;
};

const TYPE_ICONS: Record<string, React.FC<{ size?: number | string; className?: string }>> = {
    folder: Folder,
    album: Disc3,
    artist: User,
    playlist: ListMusic,
    radio: Radio,
    personal_fm: Radio,
    daily_recommendations: Radio,
    cloud: Cloud,
};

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

const LibraryMasonryDirectory: React.FC<LibraryMasonryDirectoryProps> = ({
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
    const scrollRegionRef = useRef<HTMLDivElement>(null);

    // PgDn 的步长按滚动区域实测高度算：渲染期读 ref 首渲是空（560 兜底），量好高度后按真实高度；
    // 尺寸变化才更新 state（见 frontend-runtime-guardrails）。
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

    // 显示的就是打开着的目录：挂载、切 section 时打开它（已经打开着——例如刚从网格的 GridMap 切过来——就接着用）。
    useEffect(() => {
        useLibraryDirectorySessionStore.getState().openDirectory(directoryKey);
    }, [directoryKey]);

    const { query, setQuery, port: queryPort } = useLibraryDirectoryQuery(directoryKey);
    // 筛选框贴在列表区域上；会话里已有筛选时首次可交互就把它带出来（例如从 GridMap 切过来）。
    const isFiltering = useGridCommandFilter({
        isInteractive,
        port: queryPort,
        anchorRef: scrollRegionRef,
        reopenIfFiltered: true,
    });
    const committedQuery = useCommittedQuery(query);
    const { selectedIds, toggleSelected, replaceSelection } = useLibraryDirectorySelection(directoryKey);
    const { visibilityMode, setVisibilityMode, toggleManageHidden } = useLibraryDirectoryVisibility(directoryKey);
    const { hiddenIds, toggleHidden } = useHiddenCollections(hiddenScope);

    const entries = useMemo(() => items.map(card => ({ ...homeCardToDirectoryItem(card), card })), [items]);
    const hasHideableItems = useMemo(() => entries.some(isHideableDirectoryItem), [entries]);
    const { displayItems, context } = useLibraryDirectoryScope({
        items: entries,
        hiddenIds,
        visibilityMode,
        query: committedQuery,
        selectedIds,
    });
    const { capabilities, run } = useLibraryDirectoryActions(batchConfig, context);

    // 焦点按条目 id 记；找不到时落在第一张卡。
    const [focusedId, setFocusedId] = useState<string | null>(() => focusMemory.get(directoryKey) ?? null);
    const [focusKeyOwner, setFocusKeyOwner] = useState(directoryKey);
    if (focusKeyOwner !== directoryKey) {
        setFocusKeyOwner(directoryKey);
        setFocusedId(focusMemory.get(directoryKey) ?? null);
    }
    const foundIndex = focusedId ? displayItems.findIndex(item => String(item.id) === focusedId) : -1;
    const focusedIndex = displayItems.length === 0 ? -1 : Math.max(foundIndex, 0);
    // 空列表时 focusedIndex 是 -1：先拦掉，别让下标 -1 取到最后一张卡。
    const focused = focusedIndex >= 0 ? displayItems[focusedIndex] : undefined;
    useEffect(() => {
        if (focused) focusMemory.set(directoryKey, String(focused.id));
    }, [directoryKey, focused]);

    const moveFocus = useCallback((resolve: (current: number) => number) => {
        if (displayItems.length === 0) return;
        const next = Math.max(0, Math.min(resolve(Math.max(focusedIndex, 0)), displayItems.length - 1));
        setFocusedId(String(displayItems[next]?.id ?? ''));
    }, [displayItems, focusedIndex]);
    const focusCard = useCallback((index: number) => moveFocus(() => index), [moveFocus]);

    const openCard = useCallback((index: number) => {
        const item = displayItems[index];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- 序号来自键盘与点击，正常在范围内；越界时守住不打开
        if (!item) return;
        focusCard(index);
        onOpen(item.card);
    }, [displayItems, focusCard, onOpen]);

    // 新建歌单的名字（顶栏的行内输入）与删除确认（ConfirmDialog）。
    const [creatingPlaylist, setCreatingPlaylist] = useState(false);
    const [playlistName, setPlaylistName] = useState('');
    const [confirmingRemove, setConfirmingRemove] = useState<'selection' | string | null>(null);
    const promptOpen = creatingPlaylist || confirmingRemove !== null;

    const runBatch = useCallback((action: LibraryDirectoryBatchActionId, arg?: string) => {
        void run(action, arg);
    }, [run]);

    // Ctrl+Enter：有选中时播放 / 入队选中的范围，没有时是焦点那一张卡的全部歌。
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
    // 平铺的 folders 卡片没有树节点，按路径在目录树里找——根节点是 depth 0 的那一个。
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

    // 命令面板的目录 surface：动作 = core 判定（与键盘、卡片入口同源）∩ 这套 suite 声明的首页动作。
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

    const pageSize = resolveMasonryPageSize(regionHeight);
    useLibraryMasonryKeyboard({
        isActive: isInteractive,
        isFiltering,
        isPromptOpen: promptOpen,
        itemCount: displayItems.length,
        pageSize,
        moveFocus,
        onPlayFocused: () => openCard(focusedIndex),
        onPlayScope: () => playScope(false),
        onEnqueueScope: () => playScope(true),
        onToggleSelect: batchConfig ? toggleFocusedSelection : undefined,
        onSelectAll: batchConfig ? () => replaceSelection(displayItems.map(item => String(item.id))) : undefined,
        // Esc 先收起行内提示 / 新建歌单输入，再撤掉筛选词；瀑布流首页没有「关闭目录」这一层，再按一次什么都不做。
        onEscape: () => {
            if (confirmingRemove !== null) setConfirmingRemove(null);
            else if (creatingPlaylist) setCreatingPlaylist(false);
            else if (query) setQuery('');
        },
    });

    // 焦点卡滚进视野：刚挂载（例如从网格切过来）时等一帧再滚，免得容器还没量好高度。
    useEffect(() => {
        if (focusedIndex < 0) return;
        const frame = window.requestAnimationFrame(() => {
            scrollRegionRef.current
                ?.querySelector('[data-masonry-focused="true"]')
                ?.scrollIntoView({ block: 'nearest' });
        });
        return () => window.cancelAnimationFrame(frame);
    }, [focusedIndex, displayItems.length]);

    const typeLabel = useCallback((type: string | undefined) => (
        type ? t(`libraryTui.itemType.${type}`, { defaultValue: type }) : ''
    ), [t]);
    const accentBackground = colorWithAlpha(accentColor, isDaylight ? 0.12 : 0.16);
    const isManaging = visibilityMode !== 'browse';
    const pending = capabilities?.pending ?? null;
    const emptyText = isLoading ? t('home.loadingLibrary') : query ? t('home.gridSearchNoResults') : emptyMessage;

    return (
        <div className="flex min-h-0 flex-1 flex-col" data-masonry-directory={directoryKey}>
            <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-current/10 px-4 py-1 text-[12px]">
                <span className="opacity-50" data-masonry-home-count>
                    {t('libraryTui.homeShown', { shown: displayItems.length, total: entries.length })}
                </span>
                {query ? <span data-masonry-filter style={{ color: accentColor }}>{t('libraryTui.filter', { query })}</span> : null}
                {batchConfig && selectedIds.size > 0 ? (
                    <span data-masonry-selection style={{ color: accentColor }}>
                        {t('libraryTui.homeSelection', { count: context.items.length, tracks: context.trackIds.length })}
                    </span>
                ) : null}
                {batchConfig && context.items.length > 0 ? (
                    <span className="flex items-center gap-x-3" data-masonry-batch-actions>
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
                    <button type="button" onClick={() => replaceSelection([])} className="opacity-60 hover:opacity-100" data-masonry-clear-selection>
                        {t('libraryTui.clearSelection')}
                    </button>
                ) : null}
                {pending ? <span className="opacity-60" data-masonry-busy>{t('libraryTui.homeBusy')}</span> : null}
                {hasHideableItems && !isManaging ? (
                    <button type="button" onClick={toggleManageHidden} className="opacity-60 hover:opacity-100" data-masonry-manage-hidden>
                        {t('libraryTui.manageHidden')}
                    </button>
                ) : null}
                {isManaging ? (
                    <span className="flex items-center gap-x-2" data-masonry-manage-hidden={visibilityMode}>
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
                <div className="flex shrink-0 flex-wrap items-center gap-x-2 border-b border-current/10 px-4 py-1 text-[12px]" data-masonry-create-playlist>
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
            <div ref={scrollRegionRef} role="listbox" aria-label={directoryKey} className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-4 py-3">
                {displayItems.length === 0 ? (
                    <div className="py-6 text-[13px] opacity-50" data-masonry-empty>{emptyText}</div>
                ) : (
                    <div className="columns-2 gap-3 sm:columns-3 lg:columns-4 xl:columns-5">
                        {displayItems.map((item, index) => {
                            const card = item.card;
                            const isFocused = index === focusedIndex;
                            const TypeIcon = TYPE_ICONS[item.type ?? ''] ?? Music;
                            const meta = item.type === 'folder'
                                ? resolveDirectoryFolderLabel(item)
                                : card.albumArtist
                                    ? [card.albumArtist, card.albumYear ? String(card.albumYear) : null].filter(Boolean).join(' · ')
                                    : card.description ?? card.summary ?? '';
                            const isSelected = batchConfig ? selectedIds.has(String(item.id)) : false;
                            const isHidden = hiddenIds.has(String(item.id));
                            const isHideable = isHideableDirectoryItem(item);
                            return (
                                <div
                                    key={String(item.id)}
                                    role="option"
                                    aria-selected={isFocused}
                                    data-masonry-card={String(item.id)}
                                    data-masonry-focused={isFocused ? 'true' : undefined}
                                    className="mb-3 break-inside-avoid cursor-default overflow-hidden rounded-xl"
                                    style={{
                                        backgroundColor: isFocused ? accentBackground : undefined,
                                        boxShadow: isFocused ? `0 0 0 2px ${accentColor}` : undefined,
                                        contentVisibility: 'auto',
                                        containIntrinsicSize: 'auto 320px',
                                    }}
                                    onMouseEnter={() => focusCard(index)}
                                    onClick={() => openCard(index)}
                                >
                                    <span className="relative block w-full overflow-hidden" style={{ aspectRatio: resolveMasonryCardAspectRatio(item.id) }}>
                                        {card.coverUrl ? (
                                            <img src={card.coverUrl} alt="" className="absolute inset-0 h-full w-full object-cover" loading="lazy" />
                                        ) : (
                                            <span className="absolute inset-0 flex items-center justify-center opacity-40">
                                                <TypeIcon size={32} />
                                            </span>
                                        )}
                                        {batchConfig ? (
                                            <button
                                                type="button"
                                                role="checkbox"
                                                aria-checked={isSelected}
                                                aria-label={item.name}
                                                data-masonry-select={String(item.id)}
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    toggleSelected(String(item.id));
                                                }}
                                                className="absolute left-2 top-2 flex h-5 w-5 items-center justify-center rounded border border-white/70 bg-black/40 text-white opacity-90 hover:opacity-100"
                                                style={isSelected ? { backgroundColor: accentColor, borderColor: accentColor } : undefined}
                                            >
                                                {isSelected ? <Check size={13} /> : null}
                                            </button>
                                        ) : null}
                                    </span>
                                    <span className="block px-2.5 pb-2.5 pt-2">
                                        <span className="block truncate text-[13px] font-medium leading-5" style={isFocused ? { color: accentColor } : undefined}>
                                            {item.name}
                                            {isHidden ? <span className="ml-2 text-[11px] font-normal opacity-60">{t('libraryTui.hiddenMark')}</span> : null}
                                        </span>
                                        <span className="block truncate text-[11px] leading-4 opacity-55">
                                            {[typeLabel(item.type), meta].filter(Boolean).join(' · ')}
                                        </span>
                                        <span className="mt-0.5 flex items-center gap-x-2 tabular-nums text-[11px] leading-4 opacity-55">
                                            <span>{[item.trackCount !== undefined ? String(item.trackCount) : '', card.albumDuration ? formatTime(card.albumDuration) : ''].filter(Boolean).join(' · ') || ' '}</span>
                                            {isManaging && isHideable ? (
                                                <button
                                                    type="button"
                                                    title={isHidden ? t('libraryTui.unhide') : t('libraryTui.hide')}
                                                    aria-label={isHidden ? t('libraryTui.unhide') : t('libraryTui.hide')}
                                                    data-masonry-toggle-hidden={String(item.id)}
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        toggleHidden(item);
                                                    }}
                                                    className="opacity-70 hover:opacity-100"
                                                >
                                                    {isHidden ? <Eye size={13} /> : <EyeOff size={13} />}
                                                </button>
                                            ) : null}
                                        </span>
                                    </span>
                                </div>
                            );
                        })}
                    </div>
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

export default LibraryMasonryDirectory;
