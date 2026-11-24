import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CollectionView } from '../../core/collection/useCollectionView';
import { resolveRowAfterRemoval } from '../../core/collection/collectionEntries';

// src/library/suites/masonry/useLibraryMasonryCollectionFocus.ts
// 瀑布流集合页的焦点：按条目键记，而不是按展示下标——与列表的 useLibraryListCollectionFocus 同一份语义，
// 只是不写浏览会话（瀑布流用模块内的 focusMemory 跨 suite 切换记住最后那一张卡）。
// 筛选变了、排序换了，同一首仍是同一首；焦点那首不在当前行里时落到第一行；删掉的焦点落在原位置的下一行。

/** 一次删除发起时的焦点：它从行里消失时据此换算新焦点。 */
export type MasonryFocusRemoval = {
    key: string;
    row: number;
    rowKeys: readonly string[];
    /** 发起时的筛选：筛选变了，消失就不是删除造成的。 */
    query: string;
};

export type MasonryFocusResolution = {
    /** 焦点在当前行里是第几行（没有行是 -1）。 */
    row: number;
    /** 落在那一行的条目键（没有行是 null）。 */
    key: string | null;
    /** 这次换算是不是一次删除的落点（调用方据此把焦点状态提交到那一项）。 */
    settledRemoval: boolean;
};

/** 焦点换算（纯函数）：按条目键找，不按旧下标——筛选 / 排序变了，同一首仍是同一首。 */
export const resolveMasonryFocus = (
    rowKeys: readonly string[],
    focusedKey: string | null,
    removal: MasonryFocusRemoval | null,
    committedQuery = '',
): MasonryFocusResolution => {
    if (rowKeys.length === 0) return { row: -1, key: null, settledRemoval: false };
    const found = focusedKey ? rowKeys.indexOf(focusedKey) : -1;
    const pendingRemoval = removal;
    const settlesRemoval = pendingRemoval !== null
        && pendingRemoval.key === focusedKey
        && pendingRemoval.query === committedQuery
        && found < 0
        && pendingRemoval.rowKeys !== rowKeys;
    let key = focusedKey;
    if (settlesRemoval) {
        const row = resolveRowAfterRemoval(pendingRemoval.rowKeys, pendingRemoval.row, rowKeys);
        key = row >= 0 ? rowKeys[row] : null;
    }
    const resolved = key ? rowKeys.indexOf(key) : -1;
    const row = resolved < 0 ? 0 : resolved;
    return { row, key: rowKeys[row] ?? null, settledRemoval: settlesRemoval };
};

/** 每个集合最后的焦点（条目键），打开嵌套层再回来、换 suite 再回来都落在原来那一张卡上。 */
const focusMemory = new Map<string, string | null>();

export const useLibraryMasonryCollectionFocus = (sessionKey: string, view: CollectionView, committedQuery = '') => {
    /** 每一行对应的展示下标（在 view.displayTracks 里）。 */
    const rowDisplayIndexes = useMemo(
        () => view.matchIndexes ?? view.displayTracks.map((_, index) => index),
        [view.displayTracks, view.matchIndexes],
    );
    const rowKeys = useMemo(
        () => rowDisplayIndexes.map(index => view.entryKeyAt(index) ?? ''),
        [rowDisplayIndexes, view],
    );

    const [focusedKey, setFocusedKey] = useState<string | null>(() => focusMemory.get(sessionKey) ?? null);
    const [removal, setRemoval] = useState<MasonryFocusRemoval | null>(null);
    const [focusKeyOwner, setFocusKeyOwner] = useState(sessionKey);
    if (focusKeyOwner !== sessionKey) {
        setFocusKeyOwner(sessionKey);
        setFocusedKey(focusMemory.get(sessionKey) ?? null);
        setRemoval(null);
    }

    const { row: focusedRow, key: effectiveKey, settledRemoval } = resolveMasonryFocus(rowKeys, focusedKey, removal, committedQuery);
    useLayoutEffect(() => {
        if (!settledRemoval) return;
        setFocusedKey(effectiveKey);
        setRemoval(null);
    }, [effectiveKey, settledRemoval]);

    // 此刻真正落在哪一项：焦点那首不在行里时是第一行；写回 focusMemory 的是它。
    const currentKeyRef = useRef<string | null>(null);
    currentKeyRef.current = focusedRow >= 0 ? rowKeys[focusedRow] || null : null;
    useEffect(() => {
        if (focusedRow >= 0) focusMemory.set(sessionKey, currentKeyRef.current);
    }, [focusedRow, sessionKey]);

    const moveFocus = useCallback((resolve: (current: number) => number) => {
        if (rowKeys.length === 0) return;
        const next = resolve(Math.max(focusedRow, 0));
        setRemoval(null);
        setFocusedKey(rowKeys[Math.max(0, Math.min(next, rowKeys.length - 1))] ?? null);
    }, [focusedRow, rowKeys]);

    const focusRow = useCallback((row: number) => moveFocus(() => row), [moveFocus]);

    /** 删除焦点行之前调用：它消失时焦点落到原位置的下一行。 */
    const markRemoval = useCallback((row: number) => {
        const key = rowKeys[row];
        if (!key) return;
        setFocusedKey(key);
        setRemoval({ key, row, rowKeys, query: committedQuery });
    }, [committedQuery, rowKeys]);

    /** 删除没做成时撤掉标记（做成了不撤：行可能还没换成新的，等它消失时换算）。 */
    const clearRemoval = useCallback((key: string) => {
        setRemoval(current => (current?.key === key ? null : current));
    }, []);

    return { rowDisplayIndexes, rowKeys, focusedRow, moveFocus, focusRow, markRemoval, clearRemoval };
};
