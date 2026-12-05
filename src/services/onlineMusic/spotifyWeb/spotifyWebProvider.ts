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
export const spotifyWebProvider: OnlineMusicProvider = {
    id: 'spotifyWeb', displayName: 'Spotify', shortName: 'Spotify', shortNameKey: 'onlineProviderName.spotifyWeb', mark: { letter: 'S', color: '#22c55e' },
    getAvailability: getSpotifyWebTransportAvailability,
    capabilities: { search: true, playback: false, externalPlayback: true, lyrics: false, wordByWordLyrics: false, auth: true,
        userLibrary: true, playlists: true, albums: false, artists: false, recommendations: false,
        mutations: false, songDetail: true, searchLinkPaste: true, crossSourceAudioFirst: true },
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
            return null;
        },
        getLoginTexts: () => ({ title: 'home.loginTitleSpotifyWeb', note: 'home.loginNoteSpotifyWeb' }),
        // The account layer reads every provider's account at app startup, so this is the
        // hook point for the Spotify authorize redirect: drain it first, then read the
        // account. `/v1/me` also refreshes the stored account type (Premium or free),
        // which the playback steering uses to refuse full tracks for free accounts.
        async getLoginStatus() {
            await drainSpotifyWebRedirect();
            if (!readSpotifyWebSession()) return null;
            const me = await requestSpotifyWeb<Record<string, unknown>>('me');
            noteSpotifyWebAccountProduct(spotifyWebAccountProduct(me));
            return normalizeSpotifyWebUser(me);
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
