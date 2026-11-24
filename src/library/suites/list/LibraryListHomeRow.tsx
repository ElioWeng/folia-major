import React from 'react';
import type { RowComponentProps } from 'react-window';
import { Check, Cloud, Disc3, Eye, EyeOff, Folder, ListMusic, Music, Radio, User } from 'lucide-react';
import type { LibraryDirectoryItem } from '../../core/directory/directory.contract';
import type { LibraryHomeCard } from '../../core/home/homeModel.contract';
import { resolveDirectoryFolderLabel } from '../../core/directory/directoryItems';
import { isHideableDirectoryItem } from '../../core/directory/directoryVisibility';
import { formatTime } from '../../../utils/appPlaybackHelpers';

// src/library/suites/list/LibraryListHomeRow.tsx
// 列表套件首页的一行：48px 封面缩图（没有封面时按类型放图标）+ 名称与第二行信息 + 曲目数 / 时长。
// 单击移动焦点，双击打开；焦点行用主题强调色底。文件夹的第二行放路径（虚拟的「全部歌曲」放它的名称，
// 规则见 core/directory/directoryItems）；Navidrome 专辑卡的第二行放歌手与年份。
// P8 起支持批量选择与隐藏管理：有批量配置的目录在行首多一列复选框（点它切换这一行的批选）；
// 管理隐藏视图里隐藏的条目标出「隐藏」，每行有隐藏 / 取消隐藏按钮（只有可隐藏的条目才有）。

/** 列表目录里的一项：目录条目（与 GridMap 同一个映射）带着它背后的首页卡片（打开时用）。 */
export type LibraryListDirectoryEntry = LibraryDirectoryItem & { card: LibraryHomeCard };

export const LIBRARY_LIST_HOME_ROW_HEIGHT = 56;

export type LibraryListHomeRowProps = {
    items: LibraryListDirectoryEntry[];
    focusedRow: number;
    accentBackground: string;
    accentColor: string;
    typeLabel: (type: string | undefined) => string;
    onFocusRow: (row: number) => void;
    onActivateRow: (row: number) => void;
    /** 有批量配置时行首显示复选框。 */
    showSelection?: boolean;
    selectedIds?: ReadonlySet<string>;
    hiddenIds?: ReadonlySet<string>;
    hiddenLabel?: string;
    hideLabel?: string;
    unhideLabel?: string;
    onToggleSelected?: (row: number) => void;
    /** 管理隐藏视图里才给：可隐藏条目的隐藏 / 取消隐藏。 */
    onToggleHidden?: (row: number) => void;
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

const LibraryListHomeRow = (props: RowComponentProps<LibraryListHomeRowProps>): React.ReactElement | null => {
    const { index, style, items, focusedRow, accentBackground, accentColor, typeLabel, onFocusRow, onActivateRow } = props;
    const item = items[index];
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- react-window 只按 rowCount 叫行，正常总有；守住越界不白屏
    if (!item) return null;

    const isFocused = index === focusedRow;
    const card = item.card;
    const meta = item.type === 'folder'
        ? resolveDirectoryFolderLabel(item)
        : card.albumArtist
            ? [card.albumArtist, card.albumYear ? String(card.albumYear) : null].filter(Boolean).join(' · ')
            : card.description ?? card.summary ?? '';
    const TypeIcon = TYPE_ICONS[item.type ?? ''] ?? Music;
    const isSelected = props.showSelection && props.selectedIds?.has(String(item.id));
    const isHidden = props.hiddenIds?.has(String(item.id));
    const isHideable = isHideableDirectoryItem(item);
    const columns = props.showSelection
        ? 'grid-cols-[28px_48px_minmax(0,1fr)_auto_auto]'
        : 'grid-cols-[48px_minmax(0,1fr)_auto_auto]';

    return (
        <div
            style={{ ...style, backgroundColor: isFocused ? accentBackground : undefined }}
            role="option"
            aria-selected={isFocused}
            data-list-row={String(item.id)}
            className={`grid cursor-default ${columns} items-center gap-x-3 px-4`}
            onMouseEnter={() => onFocusRow(index)}
            onClick={() => onFocusRow(index)}
            onDoubleClick={() => onActivateRow(index)}
        >
            {props.showSelection ? (
                <button
                    type="button"
                    role="checkbox"
                    aria-checked={Boolean(isSelected)}
                    aria-label={item.name}
                    data-list-select={String(item.id)}
                    onClick={(event) => {
                        event.stopPropagation();
                        props.onToggleSelected?.(index);
                    }}
                    className="flex h-5 w-5 items-center justify-center rounded border border-current/40 opacity-70 hover:opacity-100"
                    style={isSelected ? { backgroundColor: accentColor, borderColor: accentColor, color: '#fff' } : undefined}
                >
                    {isSelected ? <Check size={13} /> : null}
                </button>
            ) : null}
            <span className="relative h-12 w-12 shrink-0 overflow-hidden rounded-md">
                {card.coverUrl ? (
                    <img src={card.coverUrl} alt="" className="h-full w-full object-cover" loading="lazy" />
                ) : (
                    <span className="flex h-full w-full items-center justify-center opacity-50">
                        <TypeIcon size={20} />
                    </span>
                )}
            </span>
            <span className="min-w-0">
                <span className="block truncate text-[14px] leading-5" style={isFocused ? { color: accentColor } : undefined}>
                    {item.name}
                    {isHidden ? <span className="ml-2 text-[11px] opacity-60">{props.hiddenLabel ?? ''}</span> : null}
                </span>
                <span className="block truncate text-[12px] leading-5 opacity-55">
                    {[typeLabel(item.type), meta].filter(Boolean).join(' · ')}
                </span>
            </span>
            <span className="flex items-center gap-x-2 tabular-nums text-[12px] opacity-55">
                {props.onToggleHidden && isHideable ? (
                    <button
                        type="button"
                        title={isHidden ? props.unhideLabel : props.hideLabel}
                        aria-label={isHidden ? props.unhideLabel : props.hideLabel}
                        data-list-toggle-hidden={String(item.id)}
                        onClick={(event) => {
                            event.stopPropagation();
                            props.onToggleHidden?.(index);
                        }}
                        className="opacity-70 hover:opacity-100"
                    >
                        {isHidden ? <Eye size={14} /> : <EyeOff size={14} />}
                    </button>
                ) : null}
                {item.trackCount !== undefined ? item.trackCount : ''}
            </span>
            <span className="w-12 text-right tabular-nums text-[12px] opacity-55">
                {card.albumDuration ? formatTime(card.albumDuration) : ''}
            </span>
        </div>
    );
};

export default LibraryListHomeRow;
