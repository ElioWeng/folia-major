import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { List, useListRef } from 'react-window';
import { useTranslation } from 'react-i18next';
import type { LibraryHiddenScope } from '../../core/directory/directory.contract';
import type { LibraryHomeCard } from '../../core/home/homeModel.contract';
import { homeCardToDirectoryItem } from '../../core/directory/directoryItems';
import { useLibraryDirectorySessionStore } from '../../core/directory/useLibraryDirectorySessionStore';
import { useLibraryDirectoryQuery } from '../../core/directory/useLibraryDirectoryQuery';
import { useLibraryDirectoryVisibility } from '../../core/directory/useLibraryDirectoryVisibility';
import { useLibraryDirectoryScope } from '../../core/directory/useLibraryDirectoryScope';
import { useHiddenCollections } from '../../core/collection/useHiddenCollections';
import { useCommittedQuery } from '../../core/shared/useCommittedQuery';
import { useGridCommandFilter } from '../../../hooks/useGridCommandFilter';
import { colorWithAlpha } from '../../../components/visualizer/colorMix';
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
// - 范围 = 可见（去隐藏）→ 筛选（useLibraryDirectoryScope）；隐藏的条目不显示。
// - v1 不做批量选择、不做隐藏管理、不注册目录 surface（命令面板的目录动作因此不在列表套件里出现），
//   也不展开本地文件夹树：folders section 按分组平铺，子文件夹是各自的一行。
// 这里不引用网格、TUI 的任何实现。

/** 每个目录最后的焦点（条目 id），切 section、打开集合再回来、换 suite 再回来都落在原来那一项上。 */
const focusMemory = new Map<string, string>();

const NO_SELECTION: ReadonlySet<string> = new Set();

type LibraryListDirectoryProps = {
    /** 目录会话 key（core/home/homeSources 的 resolveHomeDirectoryKey）。 */
    directoryKey: string;
    hiddenScope: LibraryHiddenScope;
    /** 当前页签 / section 的全部卡片（隐藏的也在）。 */
    items: LibraryHomeCard[];
    isLoading: boolean;
    emptyMessage: string;
    isInteractive: boolean;
    accentColor: string;
    isDaylight: boolean;
    /** 打开一张卡（Enter / 双击）：交给首页动作控制器（私人 FM 直接播放，其余打开集合）。 */
    onOpen: (card: LibraryHomeCard) => void;
};

const toEntry = (card: LibraryHomeCard): LibraryListDirectoryEntry => ({ ...homeCardToDirectoryItem(card), card });

const LibraryListDirectory: React.FC<LibraryListDirectoryProps> = ({
    directoryKey,
    hiddenScope,
    items,
    isLoading,
    emptyMessage,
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
    const { visibilityMode } = useLibraryDirectoryVisibility(directoryKey);
    const { hiddenIds } = useHiddenCollections(hiddenScope);

    const entries = useMemo(() => items.map(toEntry), [items]);
    const { displayItems } = useLibraryDirectoryScope({
        items: entries,
        hiddenIds,
        visibilityMode,
        query: committedQuery,
        selectedIds: NO_SELECTION,
    });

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

    useLibraryListKeyboard({
        isActive: isInteractive,
        isFiltering,
        rowCount: displayItems.length,
        pageSize: Math.max(1, Math.floor(listHeight / LIBRARY_LIST_HOME_ROW_HEIGHT) - 1),
        moveFocus,
        onPlayFocused: () => openRow(focusedRow),
        // Esc 先撤掉筛选词；列表首页没有「关闭目录」这一层，再按一次什么都不做。
        onEscape: () => {
            if (query) setQuery('');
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
    const rowProps = useMemo<LibraryListHomeRowProps>(() => ({
        items: displayItems,
        focusedRow,
        accentBackground: colorWithAlpha(accentColor, isDaylight ? 0.12 : 0.16),
        accentColor,
        typeLabel,
        onFocusRow: focusRow,
        onActivateRow: openRow,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- openRow 每次渲染都是新函数，但它只读当前的 displayItems 与回调
    }), [accentColor, displayItems, focusRow, focusedRow, isDaylight, t, typeLabel]);

    const emptyText = isLoading ? t('home.loadingLibrary') : query ? t('home.gridSearchNoResults') : emptyMessage;

    return (
        <div className="flex min-h-0 flex-1 flex-col" data-list-directory={directoryKey}>
            <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-current/10 px-4 py-1 text-[12px]">
                <span className="opacity-50" data-list-home-count>
                    {t('libraryTui.homeShown', { shown: displayItems.length, total: entries.length })}
                </span>
                {query ? <span data-list-filter style={{ color: accentColor }}>{t('libraryTui.filter', { query })}</span> : null}
            </div>
            <div className="grid shrink-0 grid-cols-[48px_minmax(0,1fr)_auto_auto] gap-x-3 border-b border-current/10 px-4 py-1 text-[11px] uppercase tracking-wider opacity-45">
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
        </div>
    );
};

export default LibraryListDirectory;
