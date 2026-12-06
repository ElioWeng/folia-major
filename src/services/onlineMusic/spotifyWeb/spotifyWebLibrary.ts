import type { MediaId, OnlineCatalogProvider, OnlineLibraryProvider, ProviderPage } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';
import { requestSpotifyWeb } from './spotifyWebTransport';
import { normalizeSpotifyWebCollection, normalizeSpotifyWebPlaylistTrack } from './spotifyWebNormalize';

// spotifyWeb 的歌单与喜欢列表：读当前账号的歌单、歌单曲目、喜欢的歌 id，以及歌单详情。
// 歌单曲目与喜欢列表的分页都按 Web API 的 `next` 游标走（transport 的 toLibraryPage 模式）；
// 喜欢列表要整份读完才算读全，中途任何一页失败都抛错，不交半份列表。整份读有上限：
// 账号最多喜欢 10000 首歌，一页 50 首，最多 50 次请求；到上限还没读完就停下并标
// `whole: false`，不让一个异常游标把读取拖成无尽的请求。`nextOffset` 不前进也停下。

// The liked list is read at most this many requests: 50 pages of 50 songs covers the
// account's 10000-song cap.
const LIKED_MAX_REQUESTS = 50;

const isMissing = (error: unknown): boolean =>
    error instanceof OnlineProviderError && error.httpStatus === 404;

export const spotifyWebLibrary: OnlineLibraryProvider = {
    // 只读当前登录账号的歌单：`/v1/me/playlists` 不按传入的账号区分。
    async getUserPlaylists(_userId, limit, offset) {
        const page = await requestSpotifyWeb<ProviderPage<unknown>>('user_playlists', { limit, offset });
        const rawCount = page.items.length;
        const items = page.items.flatMap(item => {
            try {
                return [normalizeSpotifyWebCollection(item)];
            } catch (error) {
                console.warn('[spotifyWebLibrary] Skipped a playlist without an id', error);
                return [];
            }
        });
        // The total counts the playlists the page hands back: a row dropped while
        // normalizing it is not a playlist the caller can open.
        const total = typeof page.total === 'number'
            ? Math.max(0, page.total - (rawCount - items.length))
            : undefined;
        return { ...page, ...(total === undefined ? {} : { total }), items };
    },
    async getLikedSongIds() {
        const ids = new Set<MediaId>();
        let offset = 0;
        for (let requests = 1; requests <= LIKED_MAX_REQUESTS; requests += 1) {
            const page = await requestSpotifyWeb<ProviderPage<unknown>>('liked_tracks', { limit: 50, offset });
            for (const item of page.items) {
                const song = normalizeSpotifyWebPlaylistTrack(item);
                if (song) ids.add(song.id);
            }
            if (!page.hasMore || page.nextOffset <= offset) {
                return { ids: [...ids], whole: !page.hasMore };
            }
            offset = page.nextOffset;
        }
        console.warn(`[spotifyWebLibrary] The liked list goes on after ${LIKED_MAX_REQUESTS} requests: ${ids.size} songs were read, the hearts of the others stay as they were`);
        return { ids: [...ids], whole: false };
    },
    // 喜欢列表的总数在第一页的回答里：账号回到窗口时先对数目，变了才整份重读。
    async getLikedSongCount() {
        const page = await requestSpotifyWeb<ProviderPage<unknown>>('liked_tracks', { limit: 1, offset: 0 });
        return typeof page.total === 'number' ? page.total : null;
    },
};

export const spotifyWebCatalog: OnlineCatalogProvider = {
    async getPlaylistTracks(id, limit, offset) {
        const page = await requestSpotifyWeb<ProviderPage<unknown>>('playlist_tracks', { id, limit, offset });
        const items = page.items.flatMap(item => {
            const song = normalizeSpotifyWebPlaylistTrack(item);
            return song ? [song] : [];
        });
        return { ...page, items };
    },
    async getPlaylistDetail(id) {
        try {
            return normalizeSpotifyWebCollection(await requestSpotifyWeb('playlist_detail', { id }));
        } catch (error) {
            if (isMissing(error)) return null;
            throw error;
        }
    },
};
