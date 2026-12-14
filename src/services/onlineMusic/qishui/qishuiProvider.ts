import type { OnlineMusicProvider, ProviderPage, LoginState } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';
import { createProviderSongMetadata } from '../../../utils/songMetadata';
import { requestQishui, getQishuiAvailability, getQishuiLastFailure, QishuiRequestError } from './qishuiTransport';
import { normalizeQishuiSong, normalizeQishuiUser, normalizeQishuiCollection, normalizeQishuiServerTrack } from './qishuiNormalize';
import { qishuiCatalog, qishuiLibrary } from './qishuiCatalog';
import { parseQishuiLyrics } from './qishuiLyrics';
import { diagnosticLine } from '../login/loginDiagnosticReport';
import { fetchQishuiSearchSongs } from './qishuiServerCatalog';
import { qishuiExplore, clearQishuiExplore } from './qishuiExplore';
import { qishuiRecommendations, clearQishuiRecommendations } from './qishuiRecommendations';
import { qishuiMutations, qishuiSongId as songId } from './qishuiMutations';
import { qishuiPlayback, clearQishuiPlayback, readQishuiSongs } from './qishuiPlayback';
import { isQishuiWebRuntime, resolveQishuiWebLyrics } from './qishuiWebPlayback';
import { describeQishuiFailure } from './qishuiFailure';
import { getQishuiCookie, maskQishuiCookie } from '../../../stores/useQishuiCookieStore';

// Car platform adapter; account and catalogue operations share the existing Omni entry points.
// What belongs to one sign-in: the explore stream's memory, the scene catalogue and the playability checks.
// Dropped together whenever the account changes: confirmed, signed out, or the sign-in ran out.
function clearAccountState() { clearQishuiExplore(); clearQishuiRecommendations(); clearQishuiPlayback(); }
export const qishuiProvider: OnlineMusicProvider = {
    id: 'qishui', displayName: '汽水音乐', shortName: '汽水', shortNameKey: 'onlineProviderName.qishui', mark: { letter: '汽', color: '#19a58c' },
    getAvailability: getQishuiAvailability,
    capabilities: { search: true, playback: true, lyrics: true, wordByWordLyrics: true, auth: true,
        userLibrary: true, playlists: true, albums: false, artists: true, recommendations: true,
        mutations: true, likes: true, playlistTrackMutations: true, explore: true, personalFmModes: true,
        crossSourceAudioPriority: 4,
        // No bridge on this page (the web build): keyword search has no interface to send to, so
        // the search page offers the pasted-link entry instead, which plays through `/api/track`.
        linkPaste: true },
    normalizeSong: normalizeQishuiSong, normalizeUser: normalizeQishuiUser, normalizeCollection: normalizeQishuiCollection,
    songMetadata: { getSongMetadata: createProviderSongMetadata },
    describeFailure: describeQishuiFailure,
    getSongPageUrl: song => `https://music.douyin.com/qishui/share/track?track_id=${encodeURIComponent(songId(song))}`,
    search: {
        async searchSongs(query, limit, offset, context) {
            if (!query.trim()) return { items: [], hasMore: false, nextOffset: offset };
            // No bridge on this page (the web build): keyword search goes through the
            // same-origin `/api/qishuiSearch` entry, with the bound Cookie on the
            // request. An empty page is not an error — the search page decides the
            // fallback. The desktop bridge path below is untouched.
            if (isQishuiWebRuntime()) {
                const { tracks, hasMore } = await fetchQishuiSearchSongs(query, limit, offset, { signal: context?.signal });
                return { items: tracks.map(normalizeQishuiServerTrack), hasMore, nextOffset: offset + tracks.length };
            }
            const page = await requestQishui<ProviderPage<unknown>>('search', { query, limit, offset });
            return { ...page, items: await readQishuiSongs(page.items) };
        },
        // 车机接口搜得到歌单（search_playlists，条目是 search 结果里的 playlist 实体，与 user_playlists 同一种），
        // 没有专辑。读不出 id 的条目跳过，不让一条坏数据拖垮整页。
        async searchPlaylists(query, limit, offset) {
            if (!query.trim()) return { items: [], hasMore: false, nextOffset: offset };
            const page = await requestQishui<ProviderPage<unknown>>('search_playlists', { query, limit, offset });
            const items = page.items.flatMap(item => {
                try { return [normalizeQishuiCollection(item)]; } catch (error) {
                    console.warn('[QishuiProvider] Skipped a searched playlist without an id', error);
                    return [];
                }
            });
            return { ...page, items };
        },
    },
    playback: qishuiPlayback,
    // Lyrics on the web come from the same `/api/track` payload as the audio (Luna word-by-word
    // timings kept); the desktop bridge path is untouched.
    lyrics: {
        getLyrics: async song => (isQishuiWebRuntime()
            ? resolveQishuiWebLyrics(song)
            : parseQishuiLyrics(await requestQishui('lyrics', { id: songId(song) }))),
        // Its own lyrics are word-by-word (Luna timings / KRC): keep them instead of
        // letting auto-match swap in another version's word-by-word timing.
        prefersOwnWordByWord: true,
    },
    auth: {
        describeLoginFailure(_step, error) {
            if (error instanceof OnlineProviderError && error.code === 'network') return { case: 'unreachable' };
            if (!(error instanceof QishuiRequestError)) return null;
            return { ...(error.stage === 'account' ? { case: 'account-not-read' as const } : {}),
                ...(error.upstreamCode ? { code: error.upstreamCode } : {}), mainCode: error.stage || undefined };
        },
        async getLoginDiagnostics() {
            const failure = getQishuiLastFailure();
            return failure ? [diagnosticLine`stage=${failure.stage} code=${failure.code} upstreamCode=${failure.upstreamCode}`] : [];
        },
        getLoginTexts: () => {
            // 绑定状态现读：登录窗口每次打开都重新问声明，绑完打开就是已绑定，退出清除后打开就回到引导。
            const cookie = getQishuiCookie();
            return { title: 'home.loginTitleQishui', note: 'home.loginNoteQishui',
                // 网页上没有桥接、走 Cookie 绑定：登录窗口里那一幅说 Cookie 绑定，按钮跳到设置里的绑定卡片。
                linkPaste: { noteKey: 'login.linkPasteNoteQishui', actionKey: 'login.linkPasteOpenQishui', settingsAnchor: 'qishuiCookie',
                    ...(cookie ? { bound: { noteKey: 'login.linkPasteBoundQishui', actionKey: 'login.linkPasteManageQishui', mask: maskQishuiCookie(cookie) } } : {}) } };
        },
        signInRanOut: clearAccountState,
        async getLoginStatus() { const user = await requestQishui('login_status'); return user ? normalizeQishuiUser(user) : null; },
        async startLogin() { return (await requestQishui<{ key: string }>('login_qr_key')).key; },
        async createQr(key) { return (await requestQishui<{ imageUrl: string }>('login_qr_create', { key })).imageUrl; },
        async checkLogin(key) {
            try {
                const result = await requestQishui<LoginState>('login_qr_check', { key });
                if (result.state === 'confirmed') clearAccountState();
                return result;
            } catch (error) {
                if (error instanceof OnlineProviderError && error.code === 'network') return { state: 'error', transient: true, failure: { case: 'unreachable' } };
                throw error;
            }
        },
        async cancelLogin(key) { await requestQishui('login_qr_cancel', { key }); },
        getLoginTtlMs: () => 300000,
        async logout() { clearAccountState(); await requestQishui('logout'); },
    },
    catalog: qishuiCatalog, library: qishuiLibrary, explore: qishuiExplore,
    recommendations: qishuiRecommendations,
    mutations: qishuiMutations,
};
