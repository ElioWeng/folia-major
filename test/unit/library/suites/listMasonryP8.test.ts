import { describe, expect, it } from 'vitest';
import { resolveLibraryListEnterAction } from '@/library/suites/list/useLibraryListKeyboard';
import { resolveLibraryMasonryEnterAction } from '@/library/suites/masonry/useLibraryMasonryKeyboard';
import { resolveMasonryFocus } from '@/library/suites/masonry/useLibraryMasonryCollectionFocus';
import { filterDeclaredDirectorySurfaceActions, resolveDirectorySurfaceActions } from '@/library/core/directory/directorySurface';
import { resolveDirectoryBatchCapabilities } from '@/library/core/directory/directoryBatch';
import type { LibraryDeclaredActions } from '@/library/core/suite/suite.contract';
import { getLibrarySuite, resolveLibrarySurface } from '@/library/registry';

// test/unit/library/suites/listMasonryP8.test.ts
// P8 列表 / 瀑布流 v1 补完：
// - Enter 一族的分发表（两套键盘同一组键，纯函数直接覆盖）；
// - 目录 surface 的动作 = core 判定 ∩ 套件声明（批量选择与隐藏管理在命令面板里出现）；
// - 集合页 / 歌手页 / 账户 surface 不再回退网格（声明见 entry.ts，解析见 registry.test.ts 的 P8 断言）。

const enterCases = [
    { event: { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }, action: 'play' },
    { event: { altKey: false, ctrlKey: false, metaKey: false, shiftKey: true }, action: 'enqueue' },
    { event: { altKey: false, ctrlKey: true, metaKey: false, shiftKey: false }, action: 'play-scope' },
    { event: { altKey: false, ctrlKey: false, metaKey: true, shiftKey: false }, action: 'play-scope' },
    { event: { altKey: false, ctrlKey: true, metaKey: false, shiftKey: true }, action: 'enqueue-scope' },
    { event: { altKey: true, ctrlKey: false, metaKey: false, shiftKey: false }, action: 'open-album' },
    { event: { altKey: true, ctrlKey: false, metaKey: false, shiftKey: true }, action: 'open-artist' },
    { event: { altKey: true, ctrlKey: true, metaKey: false, shiftKey: false }, action: null },
] as const;

describe('library list/masonry Enter family (P8)', () => {
    it.each(enterCases)('list: $action', ({ event, action }) => {
        expect(resolveLibraryListEnterAction(event)).toBe(action);
    });

    it.each(enterCases)('masonry: $action', ({ event, action }) => {
        expect(resolveLibraryMasonryEnterAction(event)).toBe(action);
    });
});

describe('library list/masonry directory surface (P8)', () => {
    /** 列表 / 瀑布流首页声明的目录动作（entry.ts 的 home 声明，目录 surface 只取其中的目录动作）。 */
    const declared: LibraryDeclaredActions = {
        actions: [
            'directory-filter', 'directory-select', 'directory-play-selection', 'directory-enqueue-selection',
            'directory-create-playlist', 'directory-remove-selection', 'directory-rescan-root',
            'directory-remove-root', 'directory-clear-ignore', 'directory-manage-hidden', 'directory-toggle-hidden',
            'home-import-folder', 'home-refresh-folders', 'home-import-playlist', 'home-refresh-navidrome',
        ],
        extraActions: [],
    };

    it('publishes batch actions for a local folders section with a selection', () => {
        const capabilities = resolveDirectoryBatchCapabilities(
            { selectionType: 'folders' },
            { trackIds: ['song-1', 'song-2'] },
            null,
        );
        const available = filterDeclaredDirectorySurfaceActions(resolveDirectorySurfaceActions({
            capabilities,
            context: { items: [{ id: 'folder-a', name: 'A', trackIds: ['song-1'] }] },
            displayItemCount: 2,
            selectedItemCount: 1,
            hasHideableItems: true,
            focused: { hideable: true, rootPath: '/music', ignoredPath: undefined },
        }), declared);
        expect(available).toContain('play-selection');
        expect(available).toContain('enqueue-selection');
        expect(available).toContain('create-playlist');
        expect(available).toContain('remove-selection');
        expect(available).toContain('select-all');
        expect(available).toContain('clear-selection');
        expect(available).toContain('rescan-root');
        expect(available).toContain('remove-root');
        expect(available).not.toContain('clear-ignore');
    });

    it('publishes manage-hidden and toggle-hidden for a directory without batch', () => {
        const available = filterDeclaredDirectorySurfaceActions(resolveDirectorySurfaceActions({
            capabilities: null,
            context: { items: [] },
            displayItemCount: 2,
            selectedItemCount: 0,
            hasHideableItems: true,
            focused: { hideable: true },
        }), declared);
        expect(available).toEqual(['manage-hidden', 'toggle-hidden']);
    });

    it('publishes nothing for a directory without batch or hideable items', () => {
        const available = filterDeclaredDirectorySurfaceActions(resolveDirectorySurfaceActions({
            capabilities: null,
            context: { items: [] },
            displayItemCount: 2,
            selectedItemCount: 0,
            hasHideableItems: false,
            focused: null,
        }), declared);
        expect(available).toEqual([]);
    });
});

describe('library list/masonry surfaces resolve to themselves (P8)', () => {
    it.each(['list', 'masonry'] as const)('%s renders its own collection, artist and account surfaces', (suiteId) => {
        for (const surface of ['collection', 'artist', 'account'] as const) {
            const resolved = resolveLibrarySurface(surface, suiteId);
            expect(resolved.isFallback).toBe(false);
            expect(resolved.suiteId).toBe(suiteId);
            expect(resolved.component).toBe(getLibrarySuite(suiteId)?.surfaces[surface]?.component);
        }
        // 集合页的 Enter 一族动作在声明里：入队、播范围、开专辑 / 开歌手。
        const collection = resolveLibrarySurface('collection', suiteId);
        for (const action of ['play-scope', 'enqueue-scope', 'open-album', 'open-artist'] as const) {
            expect(collection.declaredActions.actions).toContain(action);
        }
        // 歌手页含「全部歌曲」，账户含三个基础动作。
        expect(resolveLibrarySurface('artist', suiteId).declaredActions.actions).toContain('open-all-songs');
        for (const action of ['account-login', 'account-login-method', 'account-switch-confirm'] as const) {
            expect(resolveLibrarySurface('account', suiteId).declaredActions.actions).toContain(action);
        }
    });
});

describe('masonry collection focus follows the track, not the row (P8)', () => {
    it('stays on the same track after a sort reorders the rows', () => {
        expect(resolveMasonryFocus(['a', 'b', 'c'], 'c', null)).toEqual({ row: 2, key: 'c', settledRemoval: false });
        // Sorted the other way round, 'c' is now the first card, not the third.
        expect(resolveMasonryFocus(['c', 'a', 'b'], 'c', null)).toEqual({ row: 0, key: 'c', settledRemoval: false });
    });

    it('falls to the first row when the focused track is filtered out', () => {
        expect(resolveMasonryFocus(['a', 'c'], 'b', null)).toEqual({ row: 0, key: 'a', settledRemoval: false });
    });

    it('lands on the next row when the focused track is removed', () => {
        const before = ['a', 'b', 'c'];
        expect(resolveMasonryFocus(
            ['a', 'c'], 'b', { key: 'b', row: 1, rowKeys: before, query: '' },
        )).toEqual({ row: 1, key: 'c', settledRemoval: true });
    });

    it('lands on the previous row when the last track is removed', () => {
        const before = ['a', 'b', 'c'];
        expect(resolveMasonryFocus(
            ['a', 'b'], 'c', { key: 'c', row: 2, rowKeys: before, query: '' },
        )).toEqual({ row: 1, key: 'b', settledRemoval: true });
    });

    it('does not treat a filter change as a removal', () => {
        const before = ['a', 'b', 'c'];
        expect(resolveMasonryFocus(
            ['a', 'c'], 'b', { key: 'b', row: 1, rowKeys: before, query: 'b' }, '',
        )).toEqual({ row: 0, key: 'a', settledRemoval: false });
    });

    it('has nowhere to land on empty rows, and starts on the first row with no focus yet', () => {
        expect(resolveMasonryFocus([], 'b', null)).toEqual({ row: -1, key: null, settledRemoval: false });
        expect(resolveMasonryFocus(['a', 'b'], null, null)).toEqual({ row: 0, key: 'a', settledRemoval: false });
    });
});
