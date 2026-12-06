import type { UnifiedSong } from '../../../types';
import type { LoginState, OnlineMusicProvider, ProviderPage, SearchLinkPasteResolution } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';
import { createProviderSongMetadata } from '../../../utils/songMetadata';
import {
    cancelSpotifyWebLogin,
    checkSpotifyWebLogin,
    clearSpotifyWebLoginDenied,
    clearSpotifyWebPkce,
    clearSpotifyWebSession,
    createSpotifyWebLogin,
    drainSpotifyWebRedirect,
    noteSpotifyWebAccountProduct,
    noteSpotifyWebAccountUser,
    openSpotifyWebLoginPage,
    readSpotifyWebSession,
} from './spotifyWebAuth';
import { getSpotifyWebTransportAvailability, requestSpotifyWeb } from './spotifyWebTransport';
import { describeSpotifyWebFailure } from './spotifyWebFailure';
import { spotifyWebCatalog, spotifyWebLibrary } from './spotifyWebLibrary';
import { parseSpotifyWebLink } from './spotifyWebLinkPaste';
import {
    normalizeSpotifyWebCollection,
    normalizeSpotifyWebSong,
    normalizeSpotifyWebUser,
    spotifyWebAccountProduct,
} from './spotifyWebNormalize';
import { disconnectSpotifyWebPlayer, spotifyWebExternalPlayback } from './spotifyWebExternalPlayback';

// Spotify Web provider: the Web implementation of Spotify, built on the Spotify Web API and
// the Web Playback SDK. Route B is a browser-direct PKCE login (no backend): the browser
// exchanges the authorization code for tokens itself and keeps them in localStorage
// (see spotifyWebAuth.ts). This does not reuse the desktop `spotify` provider: that one
// runs librespot (a Node native module) and Spotify's own undocumented partner APIs,
// neither of which can run in a browser.
// One thing this provider deliberately does not have is a `lyrics` member (the Web API has
// no lyrics endpoint; lyrics for its songs come from Folia's automatic matching against other
// sources, as for any provider without lyrics). Its `playback` member is detail-only: it
// looks a song up by id (`getSongDetail`) for matching and pasted links, but hands out no
// audio address — the audio is DRM-protected and sounds inside the Web Playback SDK's own
// player, which `externalPlayback` steers, and only for a Premium subscriber.
// 按 id 查一首歌：查不到（404）回 null，不把“没有这首歌”报成请求失败；
// 其余失败照常抛。`search.resolvePastedLink` 与 `playback.getSongDetail` 共用它。
const fetchSpotifyWebSongDetail = async (id: string): Promise<UnifiedSong | null> => {
    try {
        return normalizeSpotifyWebSong(await requestSpotifyWeb('song_detail', { id }));
    } catch (error) {
        if (error instanceof OnlineProviderError && error.httpStatus === 404) return null;
        throw error;
    }
};

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

/** `/v1/me` 读账号：网络层瞬时失败（取不到 api.spotify.com、5xx、429）重试两次——
 * 授权刚换完、网络抖一下不该把登录丢了。body 不是 JSON 也重试：那句回答不是
 * Spotify 给的（拦截页、代理报错页之类），多半是网络中途的一下，未必每次都来。
 * token 真死了（401）不重试，交给调用方回未登录。 */
const ME_ATTEMPTS = 3;
const ME_RETRY_GAP_MS = 500;
const isRetryableMeError = (error: unknown): boolean =>
    error instanceof OnlineProviderError && (error.code === 'network' || error.code === 'unavailable' || error.code === 'invalid-response');
const requestSpotifyWebMe = async (): Promise<Record<string, unknown>> => {
    let lastError: unknown = null;
    for (let attempt = 0; attempt < ME_ATTEMPTS; attempt += 1) {
        try {
            return await requestSpotifyWeb<Record<string, unknown>>('me');
        } catch (error) {
            lastError = error;
            if (!isRetryableMeError(error) || attempt === ME_ATTEMPTS - 1) throw error;
            await sleep(ME_RETRY_GAP_MS);
        }
    }
    throw lastError;
};

export const spotifyWebProvider: OnlineMusicProvider = {
    id: 'spotifyWeb', displayName: 'Spotify', shortName: 'Spotify', shortNameKey: 'onlineProviderName.spotifyWeb', mark: { letter: 'S', color: '#22c55e' },
    getAvailability: getSpotifyWebTransportAvailability,
    capabilities: { search: true, playback: false, externalPlayback: true, lyrics: false, wordByWordLyrics: false, auth: true,
        userLibrary: true, playlists: true, albums: false, artists: false, recommendations: false,
        mutations: false, songDetail: true, searchLinkPaste: true, crossSourceAudioFirst: true },
    // Full tracks only for a Premium subscriber, through the platform's own Web Playback
    // SDK player: the Web API hands out no audio address (a track object carries only a
    // 30-second preview URL, and `getAudioSource` returns null). A free account cannot
    // play full tracks here. A later phase that matches a song of this provider to audio
    // on another source stamps that source's status on the song instead.
    playbackStatus: 'premium-required',
    normalizeSong: normalizeSpotifyWebSong, normalizeUser: normalizeSpotifyWebUser, normalizeCollection: normalizeSpotifyWebCollection,
    songMetadata: { getSongMetadata: createProviderSongMetadata },
    describeFailure: describeSpotifyWebFailure,
    search: {
        async searchSongs(query, limit, offset) {
            if (!query.trim()) return { items: [], hasMore: false, nextOffset: offset };
            const page = await requestSpotifyWeb<ProviderPage<unknown>>('search', { query, limit, offset });
            return { ...page, items: page.items.map(normalizeSpotifyWebSong) };
        },
        async searchPlaylists(query, limit, offset) {
            if (!query.trim()) return { items: [], hasMore: false, nextOffset: offset };
            const page = await requestSpotifyWeb<ProviderPage<unknown>>('search_playlists', { query, limit, offset });
            const rawCount = page.items.length;
            const items = page.items.flatMap(item => {
                try { return [normalizeSpotifyWebCollection(item)]; } catch (error) {
                    console.warn('[SpotifyWebProvider] Skipped a searched playlist without an id', error);
                    return [];
                }
            });
            // The total counts the playlists the page hands back, as in `library.getUserPlaylists`.
            const total = typeof page.total === 'number'
                ? Math.max(0, page.total - (rawCount - items.length))
                : undefined;
            return { ...page, ...(total === undefined ? {} : { total }), items };
        },
        // 粘贴链接解析：单曲取元数据后进队列准备（不直接播，实际播放由跨源匹配接管），
        // 歌单进歌单页；专辑与歌手链接本次只解析、不打开。
        async resolvePastedLink(text): Promise<SearchLinkPasteResolution> {
            const parsed = parseSpotifyWebLink(text);
            if (!parsed) return { kind: 'unsupported', reason: 'no-link-or-id' };
            if (parsed.kind === 'track') {
                const song = await fetchSpotifyWebSongDetail(parsed.id);
                return song ? { kind: 'track', song } : { kind: 'unsupported', reason: 'not-found' };
            }
            if (parsed.kind === 'playlist') {
                const collection = await spotifyWebCatalog.getPlaylistDetail?.(parsed.id);
                return collection ? { kind: 'playlist', collection } : { kind: 'unsupported', reason: 'not-found' };
            }
            if (parsed.kind === 'episode' || parsed.kind === 'show') {
                return { kind: 'unsupported', reason: 'unsupported-podcast' };
            }
            return { kind: 'unsupported', reason: 'unsupported-kind' };
        },
    },
    // 只有按 id 查歌：`getAudioSource` 没有地址可给，回 null（和没有这个成员时
    // `omni.getAudioSource` 的回答一样）；全曲仍走 `externalPlayback` 的 SDK 播放器。
    playback: {
        async getSongDetail(id) {
            return fetchSpotifyWebSongDetail(String(id));
        },
        getAudioSource() {
            return Promise.resolve(null);
        },
    },
    library: spotifyWebLibrary,
    catalog: spotifyWebCatalog,
    externalPlayback: spotifyWebExternalPlayback,
    auth: {
        describeLoginFailure(_step, error) {
            if (error instanceof OnlineProviderError && error.code === 'network') return { case: 'unreachable' };
            // 开发模式用户名单外的账号：授权能过，`/v1/me` 一律 403——登录窗口直接说去
            // 后台加名单，而不是笼统地说“读取账号失败”。
            if (error instanceof OnlineProviderError && error.code === 'not-registered') return { case: 'account-not-registered' };
            return null;
        },
        getLoginTexts: () => ({ title: 'home.loginTitleSpotifyWeb', note: 'home.loginNoteSpotifyWeb' }),
        // The account layer reads every provider's account at app startup, so this is the
        // hook point for the Spotify authorize redirect: drain it first, then read the
        // account. `/v1/me` also refreshes the stored account type (Premium or free),
        // which the playback steering uses to refuse full tracks for free accounts.
        //
        // 登录不能只系在 `/v1/me` 一次调用上：回跳回来换 token 成功了、`/v1/me`
        // 却因为网络抖一下没读到，登录就不该丢——token 还在，账号就是登录着。
        // 所以 `/v1/me` 瞬时失败时重试两次，仍失败就拿上次读到的账号顶一下；
        // 第一次登录还没有上次的账号，才把错抛出去（账号层记下失败，登录窗口
        // 说得出卡在哪）。token 真死了（401 且续期失败）才回未登录。
        async getLoginStatus() {
            try {
                await drainSpotifyWebRedirect();
            } catch (error) {
                // 回跳本身坏了（对不上这次登录、换 token 失败）：没有会话可以顶的
                // 时候让它抛出去；已经登录着的时候不让它盖掉已有的登录，接着按会话走。
                if (!readSpotifyWebSession()) throw error;
                console.warn('[SpotifyWebProvider] The sign-in callback could not be used; the signed-in account stays', error);
            }
            const session = readSpotifyWebSession();
            if (!session) return null;
            try {
                const me = await requestSpotifyWebMe();
                noteSpotifyWebAccountProduct(spotifyWebAccountProduct(me));
                const user = normalizeSpotifyWebUser(me);
                noteSpotifyWebAccountUser({ id: String(user.id), nickname: user.nickname, ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}) });
                return user;
            } catch (error) {
                if (error instanceof OnlineProviderError && error.code === 'auth-required') return null;
                if (session.user) return { id: session.user.id, nickname: session.user.nickname, ...(session.user.avatarUrl ? { avatarUrl: session.user.avatarUrl } : {}) };
                throw error;
            }
        },
        // Browser-direct PKCE: startLogin generates the verifier / challenge and returns
        // its key (the state); openLoginPage opens Spotify's authorize page; the redirect
        // hands the code back to the app, where getLoginStatus drains and exchanges it;
        // checkLogin polls until the session exists.
        async startLogin() { return (await createSpotifyWebLogin()).key; },
        async openLoginPage(key) { await openSpotifyWebLoginPage(key); },
        async checkLogin(key): Promise<LoginState> { return checkSpotifyWebLogin(key); },
        async cancelLogin(key) { cancelSpotifyWebLogin(key); },
        // 登录轮询的兜底时限：10 分钟，到点停止等待并提示重试。浏览器回跳是
        // 用户自己走的流程（切标签页、可能还要在授权页那边先登录），5 分钟不够；
        // 授权码本身 10 分钟过期，超过 10 分钟的回跳换 token 也会失败，所以
        // 兜底时限与授权码寿命对齐，不再往上加。
        getLoginTtlMs: () => 600000,
        async logout() {
            disconnectSpotifyWebPlayer();
            clearSpotifyWebSession();
            clearSpotifyWebPkce();
            clearSpotifyWebLoginDenied();
        },
    },
};
