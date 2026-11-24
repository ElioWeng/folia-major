import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    LOCAL_PLAYLISTS_CHANNEL,
    resetLocalPlaylistsBroadcast,
    type LocalPlaylistsChannelLike,
} from '@/services/localPlaylistBroadcast';
import {
    addSongsToLocalPlaylist,
    createLocalPlaylist,
    deleteLocalPlaylist,
    getLocalPlaylists,
    saveLocalPlaylists,
    subscribeLocalPlaylists,
    type LocalPlaylistsChange,
} from '@/services/localPlaylistService';
import { getFromCache, getLocalSongs, saveToCache } from '@/services/db';
import type { LocalPlaylist, LocalSong } from '@/types';

// test/unit/services/localPlaylistBroadcast.test.ts
// 本地歌单的改动在窗口之间怎么传：写完往频道上说一声（只有 id）、别的窗口的话传到本窗口的订阅者、自己的话不处理、
// 连发合并、看不懂的话当成「都变了」、听到话只读不写（两个窗口不会互相触发）、频道坏了写照常成功。
// 「另一个窗口」= 假频道上的另一个端点 + 直接改共享的缓存（它写的东西不经这个窗口的服务层，所以没人替它叫一声）。

vi.mock('@/services/db', () => ({
    getFromCache: vi.fn(),
    getLocalSongs: vi.fn(),
    saveToCache: vi.fn(),
}));

/** 内存里的 BroadcastChannel：同名的端点互相收得到，发话的那个自己收不到，投递是异步的。 */
class FakeChannel implements LocalPlaylistsChannelLike {
    static endpoints = new Set<FakeChannel>();
    onmessage: ((event: { data: unknown }) => void) | null = null;
    posted: unknown[] = [];
    constructor(readonly name: string) {
        FakeChannel.endpoints.add(this);
    }
    postMessage(message: unknown): void {
        const data = structuredClone(message);
        this.posted.push(data);
        for (const other of FakeChannel.endpoints) {
            if (other === this || other.name !== this.name) continue;
            queueMicrotask(() => other.onmessage?.({ data: structuredClone(data) }));
        }
    }
    close(): void {
        FakeChannel.endpoints.delete(this);
    }
}

const song = (id: string, title = `song ${id}`): LocalSong => ({
    id,
    fileName: `${title}.mp3`,
    filePath: `Root/${title}.mp3`,
    title,
    titleOrigin: 'import',
    importedMetadata: { title, titleSource: 'filename', artistNames: [] },
    duration: 0,
    fileSize: 1234,
    fileLastModified: 1000,
    mimeType: 'audio/mpeg',
    addedAt: 100,
    folderName: 'Root',
});

/** 另一个窗口直接改共享的缓存（不经这个窗口的服务层），返回它该说的那句话。 */
const writeFromOtherWindow = (playlistId: string, songId: string) => {
    const cached = cache.get('local_playlists') as LocalPlaylist[];
    cache.set('local_playlists', cached.map(playlist => (
        playlist.id === playlistId
            ? { ...playlist, songIds: [...playlist.songIds, songId], updatedAt: playlist.updatedAt + 1 }
            : playlist
    )));
    return { v: 1, from: 'other-window', playlistIds: [playlistId], list: false };
};

const cache = new Map<string, unknown>();
let songs: LocalSong[] = [];

/** 另一个窗口：频道上的另一个端点。 */
let otherWindow: FakeChannel;
/** 这个窗口的端点（服务层开的那个）。 */
const ownEndpoint = (): FakeChannel => [...FakeChannel.endpoints].find(endpoint => endpoint !== otherWindow) as FakeChannel;
const say = (message: unknown) => otherWindow.postMessage(message);

describe('localPlaylistBroadcast', () => {
    let changes: LocalPlaylistsChange[];
    let unsubscribe: () => void = () => {};

    beforeEach(async () => {
        unsubscribe();
        FakeChannel.endpoints.clear();
        cache.clear();
        songs = [song('s1'), song('s2'), song('s3'), song('s7', 'song 7')];
        vi.mocked(getFromCache).mockReset();
        vi.mocked(getLocalSongs).mockReset();
        vi.mocked(saveToCache).mockReset();
        vi.mocked(getFromCache).mockImplementation(async (key: string) => cache.get(key) ?? null);
        vi.mocked(getLocalSongs).mockImplementation(async () => songs);
        vi.mocked(saveToCache).mockImplementation(async (key: string, data: unknown) => {
            cache.set(key, data);
        });
        resetLocalPlaylistsBroadcast(name => new FakeChannel(name));
        otherWindow = new FakeChannel(LOCAL_PLAYLISTS_CHANNEL);
        changes = [];
        unsubscribe = subscribeLocalPlaylists(change => changes.push(change));
        await getLocalPlaylists();
        changes.length = 0;
        ownEndpoint().posted.length = 0;
    });

    afterAll(() => {
        unsubscribe();
        resetLocalPlaylistsBroadcast(null);
    });

    it('says which playlists changed after a write, and nothing about their contents', async () => {
        const heard: unknown[] = [];
        otherWindow.onmessage = event => heard.push(event.data);
        const playlist = await createLocalPlaylist('Mix', [song('s1', 'A secret title')]);
        await vi.waitFor(() => expect(heard).toHaveLength(1));
        const message = heard[0] as Record<string, unknown>;
        expect(Object.keys(message).sort()).toEqual(['from', 'list', 'playlistIds', 'v']);
        expect(message).toMatchObject({ v: 1, playlistIds: [playlist.id], list: true });
        expect(JSON.stringify(message)).not.toContain('secret');

        await addSongsToLocalPlaylist(playlist.id, [song('s2')]);
        await vi.waitFor(() => expect(heard).toHaveLength(2));
        expect(heard[1]).toMatchObject({ playlistIds: [playlist.id], list: false });
        // 一点没变的写不发话。
        await saveLocalPlaylists(await getLocalPlaylists());
        await new Promise(resolve => setTimeout(resolve, 80));
        expect(heard).toHaveLength(2);
    });

    it('says the list changed when a playlist is deleted', async () => {
        const heard: unknown[] = [];
        otherWindow.onmessage = event => heard.push(event.data);
        const playlist = await createLocalPlaylist('Mix');
        await vi.waitFor(() => expect(heard).toHaveLength(1));
        await deleteLocalPlaylist(playlist.id);
        await vi.waitFor(() => expect(heard).toHaveLength(2));
        expect(heard[1]).toMatchObject({ playlistIds: [playlist.id], list: true });
    });

    it('passes a write from another window to this window, which then reads the new rows', async () => {
        const playlist = await createLocalPlaylist('Mix', [song('s1')]);
        await vi.waitFor(() => expect(changes).toHaveLength(1));
        expect(changes[0]).toEqual({ playlistIds: [playlist.id], list: true });
        changes.length = 0;

        say(writeFromOtherWindow(playlist.id, 's2'));
        await vi.waitFor(() => expect(changes).toHaveLength(1));
        expect(changes[0]).toEqual({ playlistIds: [playlist.id], list: false, remote: true });
        expect((await getLocalPlaylists()).find(item => item.id === playlist.id)?.songIds).toEqual(['s1', 's2']);
    });

    it('rereads the favorites when another window changed them', async () => {
        const favorite = (await getLocalPlaylists()).find(item => item.isFavorite);
        if (!favorite) throw new Error('no favorites playlist');
        say(writeFromOtherWindow(favorite.id, 's7'));
        await vi.waitFor(() => expect(changes).toHaveLength(1));
        expect(changes[0]).toEqual({ playlistIds: [favorite.id], list: false, remote: true });
        expect((await getLocalPlaylists()).find(item => item.id === favorite.id)?.songIds).toEqual(['s7']);
    });

    it('ignores what it said itself', async () => {
        const heard: Array<{ from: string }> = [];
        otherWindow.onmessage = event => heard.push(event.data as { from: string });
        const playlist = await createLocalPlaylist('Mix');
        await vi.waitFor(() => expect(heard).toHaveLength(1));
        await new Promise(resolve => setTimeout(resolve, 80));
        changes.length = 0;
        // 带着这个窗口自己的记号的话（模块被装了两份时会这样收到）。
        say({ v: 1, from: heard[0].from, playlistIds: [playlist.id], list: false });
        await new Promise(resolve => setTimeout(resolve, 120));
        expect(changes).toEqual([]);
    });

    it('merges a burst into one change', async () => {
        for (const id of ['a', 'b', 'a', 'c']) say({ v: 1, from: 'other-window', playlistIds: [id], list: id === 'b' });
        await vi.waitFor(() => expect(changes).toHaveLength(1));
        await new Promise(resolve => setTimeout(resolve, 120));
        expect(changes).toEqual([{ playlistIds: ['a', 'b', 'c'], list: true, remote: true }]);
    });

    it('treats what it cannot read as "anything may have changed"', async () => {
        const unreadable: unknown[] = [
            null,
            'changed',
            { v: 2, from: 'other-window', playlistIds: ['a'] },
            { v: 1, from: 'other-window', playlistIds: 'a' },
            { v: 1, from: 'other-window', playlistIds: [1] },
            { v: 1, from: 'other-window', playlistIds: ['x'.repeat(200)] },
            { v: 1, from: 'other-window', playlistIds: Array.from({ length: 300 }, (_, index) => `p${index}`) },
            { v: 1, from: 'other-window', all: true },
        ];
        for (const message of unreadable) {
            changes.length = 0;
            say(message);
            await vi.waitFor(() => expect(changes).toHaveLength(1));
            expect(changes[0]).toEqual({ playlistIds: [], list: true, remote: true, all: true });
        }
    });

    it('only reads when it hears a change: nothing goes back onto the channel', async () => {
        const playlist = await createLocalPlaylist('Mix', [song('s1')]);
        await vi.waitFor(() => expect(changes).toHaveLength(1));
        const own = ownEndpoint();
        own.posted.length = 0;
        const heard: unknown[] = [];
        otherWindow.onmessage = event => heard.push(event.data);
        changes.length = 0;

        say(writeFromOtherWindow(playlist.id, 's2'));
        say({ v: 1, from: 'other-window', all: true });
        await vi.waitFor(() => expect(changes).toHaveLength(1));
        await new Promise(resolve => setTimeout(resolve, 200));
        expect(own.posted).toEqual([]);
        expect(heard).toEqual([]);
    });

    it('keeps writing when the channel cannot be opened or throws', async () => {
        resetLocalPlaylistsBroadcast(() => {
            throw new Error('no channels here');
        });
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await expect(createLocalPlaylist('Still works')).resolves.toMatchObject({ name: 'Still works' });
        resetLocalPlaylistsBroadcast(() => ({
            onmessage: null,
            close: () => {},
            postMessage: () => {
                throw new Error('closed');
            },
        }));
        await expect(createLocalPlaylist('Still works too')).resolves.toMatchObject({ name: 'Still works too' });
        warn.mockRestore();
    });
});
