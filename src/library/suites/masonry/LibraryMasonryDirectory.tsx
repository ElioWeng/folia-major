import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Cloud, Disc3, Folder, ListMusic, Music, Radio, User } from 'lucide-react';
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
// - 范围 = 可见（去隐藏）→ 筛选（useLibraryDirectoryScope）；隐藏的条目不显示。
// - v1 不做批量选择、不做隐藏管理、不注册目录 surface（命令面板的目录动作因此不在瀑布流套件里出现），
//   也不展开本地文件夹树：folders section 按分组平铺，子文件夹是各自的一张卡。
// - 不用虚拟列表：首页一个 section 的卡片数有限（歌单 / 专辑 / 文件夹分组），整列一次渲染；
//   每张卡开 content-visibility，滚出视口的不排版。section 特别长时首屏仍会一次建出全部节点，
//   后续要上虚拟化再换（CSS columns 与 react-window 的定高行不好拼）。
// 这里不引用网格、TUI、列表的任何实现。

/** 每个目录最后的焦点（条目 id），切 section、打开集合再回来、换 suite 再回来都落在原来那一项上。 */
const focusMemory = new Map<string, string>();

const NO_SELECTION: ReadonlySet<string> = new Set();

type LibraryMasonryDirectoryProps = {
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

const LibraryMasonryDirectory: React.FC<LibraryMasonryDirectoryProps> = ({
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
    const { visibilityMode } = useLibraryDirectoryVisibility(directoryKey);
    const { hiddenIds } = useHiddenCollections(hiddenScope);

    const entries = useMemo(() => items.map(card => ({ ...homeCardToDirectoryItem(card), card })), [items]);
    const { displayItems } = useLibraryDirectoryScope({
        items: entries,
        hiddenIds,
        visibilityMode,
        query: committedQuery,
        selectedIds: NO_SELECTION,
    });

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

    const pageSize = resolveMasonryPageSize(regionHeight);
    useLibraryMasonryKeyboard({
        isActive: isInteractive,
        isFiltering,
        itemCount: displayItems.length,
        pageSize,
        moveFocus,
        onPlayFocused: () => openCard(focusedIndex),
        // Esc 先撤掉筛选词；瀑布流首页没有「关闭目录」这一层，再按一次什么都不做。
        onEscape: () => {
            if (query) setQuery('');
        },
    });

    const typeLabel = useCallback((type: string | undefined) => (
        type ? t(`libraryTui.itemType.${type}`, { defaultValue: type }) : ''
    ), [t]);
    const accentBackground = colorWithAlpha(accentColor, isDaylight ? 0.12 : 0.16);
    const emptyText = isLoading ? t('home.loadingLibrary') : query ? t('home.gridSearchNoResults') : emptyMessage;

    return (
        <div className="flex min-h-0 flex-1 flex-col" data-masonry-directory={directoryKey}>
            <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-current/10 px-4 py-1 text-[12px]">
                <span className="opacity-50" data-masonry-home-count>
                    {t('libraryTui.homeShown', { shown: displayItems.length, total: entries.length })}
                </span>
                {query ? <span data-masonry-filter style={{ color: accentColor }}>{t('libraryTui.filter', { query })}</span> : null}
            </div>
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
                                    </span>
                                    <span className="block px-2.5 pb-2.5 pt-2">
                                        <span className="block truncate text-[13px] font-medium leading-5" style={isFocused ? { color: accentColor } : undefined}>
                                            {item.name}
                                        </span>
                                        <span className="block truncate text-[11px] leading-4 opacity-55">
                                            {[typeLabel(item.type), meta].filter(Boolean).join(' · ')}
                                        </span>
                                        <span className="mt-0.5 block tabular-nums text-[11px] leading-4 opacity-55">
                                            {[item.trackCount !== undefined ? String(item.trackCount) : '', card.albumDuration ? formatTime(card.albumDuration) : ''].filter(Boolean).join(' · ') || '\u00a0'}
                                        </span>
                                    </span>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
};

export default LibraryMasonryDirectory;
