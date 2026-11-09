import type { LoginState, OnlineMusicProvider, ProviderPage } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';
import { createProviderSongMetadata } from '../../../utils/songMetadata';
import { getSodaWebTransportAvailability, requestSodaWeb } from './sodaWebTransport';
import { describeSodaWebFailure } from './sodaWebFailure';
import { normalizeSodaWebCollection, normalizeSodaWebSong, normalizeSodaWebUser, sodaWebSongId } from './sodaWebNormalize';
import { sodaWebPlayback } from './sodaWebPlayback';
import { parseSodaWebLyrics } from './sodaWebLyrics';

// Soda Web provider: the Web implementation of Qishui Music. The transport is wired
// to the guowenye backend, but no backend is deployed yet, so every call still throws
// until one is configured (see sodaWebTransport.ts). Nothing here talks to the service
// directly, and no account, session or credential is kept.
export const sodaWebProvider: OnlineMusicProvider = {
    id: 'soda-web', displayName: '汽水音乐', shortName: '汽水', shortNameKey: 'onlineProviderName.soda-web', mark: { letter: '汽', color: '#19a58c' },
    getAvailability: getSodaWebTransportAvailability,
    capabilities: { search: true, playback: true, lyrics: true, wordByWordLyrics: false, auth: true,
        userLibrary: false, playlists: false, albums: false, artists: false, recommendations: false,
        mutations: false },
    normalizeSong: normalizeSodaWebSong, normalizeUser: normalizeSodaWebUser, normalizeCollection: normalizeSodaWebCollection,
    songMetadata: { getSongMetadata: createProviderSongMetadata },
    describeFailure: describeSodaWebFailure,
    search: {
        async searchSongs(query, limit, offset) {
            if (!query.trim()) return { items: [], hasMore: false, nextOffset: offset };
            const page = await requestSodaWeb<ProviderPage<unknown>>('search', { query, limit, offset });
            return { ...page, items: page.items.map(normalizeSodaWebSong) };
        },
        // The service's search finds playlists but has no album search; entries without an id
        // are skipped instead of failing the whole page.
        async searchPlaylists(query, limit, offset) {
            if (!query.trim()) return { items: [], hasMore: false, nextOffset: offset };
            const page = await requestSodaWeb<ProviderPage<unknown>>('search_playlists', { query, limit, offset });
            const items = page.items.flatMap(item => {
                try { return [normalizeSodaWebCollection(item)]; } catch (error) {
                    console.warn('[SodaWebProvider] Skipped a searched playlist without an id', error);
                    return [];
                }
            });
            return { ...page, items };
        },
    },
    playback: sodaWebPlayback,
    lyrics: { getLyrics: async song => parseSodaWebLyrics(await requestSodaWeb('lyrics', { id: sodaWebSongId(song) })) },
    auth: {
        describeLoginFailure(_step, error) {
            if (error instanceof OnlineProviderError && error.code === 'network') return { case: 'unreachable' };
            return null;
        },
        getLoginTexts: () => ({ title: 'home.loginTitleSodaWeb', note: 'home.loginNoteSodaWeb' }),
        async getLoginStatus() { const user = await requestSodaWeb('login_status'); return user ? normalizeSodaWebUser(user) : null; },
        async startLogin() { return (await requestSodaWeb<{ key: string }>('login_qr_key')).key; },
        async createQr(key) { return (await requestSodaWeb<{ imageUrl: string }>('login_qr_create', { key })).imageUrl; },
        async checkLogin(key) { return requestSodaWeb<LoginState>('login_qr_check', { key }); },
        async cancelLogin(key) { await requestSodaWeb('login_qr_cancel', { key }); },
        // The QR key lasts five minutes, as the desktop adapter declares; the backend confirms it when it exists.
        getLoginTtlMs: () => 300000,
        async logout() { await requestSodaWeb('logout'); },
    },
};
