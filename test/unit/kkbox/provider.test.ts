import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { kkboxProvider } from '@/services/onlineMusic/kkbox/kkboxProvider';
import { normalizeKkboxSong } from '@/services/onlineMusic/kkbox/kkboxNormalize';
import { omni } from '@/services/onlineMusic/omni';
import { getPlatformLyricSource } from '@/utils/lyrics/lyricSources';
import { playlist, searchResponse, track } from './fixtures';

// The narrow Phase 1 provider: search and a jump to KKBOX's own page only.
// No playback, no lyrics of its own, no user sign-in. A tap on a searched song first
// tries a full-track copy on another provider, so a song that exists elsewhere plays
// instead of reporting no audio.
describe('KKBOX provider', () => {
    const jsonResponse = (status: number, body: unknown) => ({
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
        headers: { get: () => null },
    });

    beforeEach(() => {
        vi.stubEnv('VITE_KKBOX_API_BASE', '/api/kkbox');
        vi.stubGlobal('fetch', vi.fn());
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('declares search only, matching a full-track copy first: no playback, no external playback, no lyrics, no auth', () => {
        expect(kkboxProvider.id).toBe('kkbox');
        expect(kkboxProvider.capabilities).toMatchObject({
            search: true, playback: false, externalPlayback: false, lyrics: false, auth: false,
            wordByWordLyrics: false, userLibrary: false, playlists: false,
            albums: false, artists: false, recommendations: false, mutations: false,
            crossSourceAudioFirst: true,
        });
        expect(kkboxProvider.playback).toBeUndefined();
        expect(kkboxProvider.externalPlayback).toBeUndefined();
        expect(kkboxProvider.lyrics).toBeUndefined();
        expect(kkboxProvider.auth).toBeUndefined();
    });

    it('reports availability from the backend base, and shows up in the provider list', () => {
        expect(kkboxProvider.getAvailability?.()).toEqual({ configured: true });
        vi.stubEnv('VITE_KKBOX_API_BASE', '');
        expect(kkboxProvider.getAvailability?.()).toEqual({ configured: false, reason: 'not-configured' });
        const summary = omni.getProviderSummaries().find(item => item.providerId === 'kkbox');
        expect(summary?.availability).toEqual({ configured: false, reason: 'not-configured' });
    });

    it('searches songs through the transport and normalizes them', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, { status: 200, body: searchResponse([track()]) }) as unknown as Response);
        const page = await kkboxProvider.search!.searchSongs('YOASOBI', 20, 0);
        expect(page.items).toHaveLength(1);
        expect(page.items[0].id).toBe('4qD8v9Z9Z9Z9Z9Z9');
        expect(page.items[0].sourceRef.kind).toBe('online');
        if (page.items[0].sourceRef.kind === 'online') expect(page.items[0].sourceRef.providerId).toBe('kkbox');
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    });

    it('searches nothing on a blank query, without calling the backend', async () => {
        await expect(kkboxProvider.search!.searchSongs('   ', 20, 0)).resolves.toEqual({ items: [], hasMore: false, nextOffset: 0 });
        expect(fetch).not.toHaveBeenCalled();
    });

    it('hands a song its KKBOX page, and nothing where the song has no page link', () => {
        expect(kkboxProvider.getSongPageUrl?.(normalizeKkboxSong(track())))
            .toBe('https://www.kkbox.com/tw/en/song/4qD8v9Z9Z9Z9Z9Z9');
        const noUrl = normalizeKkboxSong({ ...track(), url: undefined });
        expect(kkboxProvider.getSongPageUrl?.(noUrl)).toBeNull();
    });

    it('offers no account writes through Omni, and is not a lyric source', () => {
        const song = normalizeKkboxSong(track());
        expect(omni.canLikeSong(song)).toBe(false);
        expect(omni.canAddSongToPlaylist(song)).toBe(false);
        expect(omni.canCreatePlaylistForSong(song)).toBe(false);
        expect(omni.canSubscribeCollection({ providerId: 'kkbox', type: 'playlist', id: playlist().id, name: playlist().title, isOwned: false })).toBe(false);
        expect(getPlatformLyricSource('kkbox')).toBeUndefined();
    });
});
