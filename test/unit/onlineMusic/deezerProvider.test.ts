import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deezerProvider } from '@/services/onlineMusic/deezer/deezerProvider';
import { normalizeDeezerSong } from '@/services/onlineMusic/deezer/deezerNormalize';
import { omni } from '@/services/onlineMusic/omni';
import { getPlatformLyricSource } from '@/utils/lyrics/lyricSources';
import { album, listResponse, missingIdResponse, track } from './deezerFixtures';

// The Deezer provider: search + metadata + 30-second preview playback only.
// No lyrics of its own, no user sign-in, no full-track audio.
describe('Deezer provider', () => {
    const jsonResponse = (status: number, body: unknown) => ({
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
        headers: { get: () => null },
    });

    beforeEach(() => {
        vi.stubEnv('VITE_DEEZER_API_BASE', '/api/deezer');
        vi.stubGlobal('fetch', vi.fn());
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('declares search + preview playback: no external playback, no lyrics, no auth', () => {
        expect(deezerProvider.id).toBe('deezer');
        expect(deezerProvider.capabilities).toMatchObject({
            search: true, playback: true, externalPlayback: false, lyrics: false, auth: false,
            wordByWordLyrics: false, userLibrary: false, playlists: false,
            albums: true, artists: true, recommendations: false, mutations: false,
        });
        expect(deezerProvider.externalPlayback).toBeUndefined();
        expect(deezerProvider.lyrics).toBeUndefined();
        expect(deezerProvider.auth).toBeUndefined();
        expect(deezerProvider.playback?.audioQualityLevels).toEqual(['standard']);
        expect(deezerProvider.playback?.previewNoticeKey).toBe('status.deezerPreviewOnly');
    });

    it('reports availability from the backend base, and shows up in the provider list', () => {
        expect(deezerProvider.getAvailability?.()).toEqual({ configured: true });
        vi.stubEnv('VITE_DEEZER_API_BASE', '');
        expect(deezerProvider.getAvailability?.()).toEqual({ configured: false, reason: 'not-configured' });
        const summary = omni.getProviderSummaries().find(item => item.providerId === 'deezer');
        expect(summary?.availability).toEqual({ configured: false, reason: 'not-configured' });
    });

    it('searches songs through the transport and normalizes them', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, { status: 200, body: listResponse([track()], null, 1) }) as unknown as Response);
        const page = await deezerProvider.search!.searchSongs('Adele', 20, 0);
        expect(page.items).toHaveLength(1);
        expect(page.items[0].id).toBe('3135556');
        expect(page.items[0].sourceRef.kind).toBe('online');
        if (page.items[0].sourceRef.kind === 'online') expect(page.items[0].sourceRef.providerId).toBe('deezer');
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    });

    it('searches nothing on a blank query, without calling the backend', async () => {
        await expect(deezerProvider.search!.searchSongs('   ', 20, 0)).resolves.toEqual({ items: [], hasMore: false, nextOffset: 0 });
        expect(fetch).not.toHaveBeenCalled();
    });

    it('hands a song its deezer.com page, and nothing where the song has no page link', () => {
        expect(deezerProvider.getSongPageUrl?.(normalizeDeezerSong(track())))
            .toBe('https://www.deezer.com/track/3135556');
        const noUrl = normalizeDeezerSong({ ...track(), link: undefined });
        expect(deezerProvider.getSongPageUrl?.(noUrl)).toBeNull();
    });

    it('reads a song by id, and null where Deezer has no such song', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, { status: 200, body: track() }) as unknown as Response);
        const found = await deezerProvider.playback!.getSongDetail('3135556');
        expect(found?.name).toBe('Harder, Better, Faster, Stronger');

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, { status: 200, body: missingIdResponse }) as unknown as Response);
        await expect(deezerProvider.playback!.getSongDetail('0')).resolves.toBeNull();
    });

    it('hands out the 30-second preview as the only audio, marked preview', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, { status: 200, body: track() }) as unknown as Response);
        const song = normalizeDeezerSong(track());
        const source = await deezerProvider.playback!.getAudioSource(song, 'standard');
        expect(source).toMatchObject({
            url: 'https://cdnt-preview.dzcdn.net/api/1/1/6/a/2/0/6a2c0a5670afe821e08fc5154909534a.mp3',
            quality: 'standard', preview: true,
        });
        expect(typeof source?.fetchedAt).toBe('number');
        // The preview is re-read, not taken from the song's stored address.
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('/api/deezer/track/3135556');
    });

    it('plays the preview and lists album tracks for the ids that failed on Preview', async () => {
        // 2026-12-02 Preview 实测：点《默 (Live)》报 "Deezer returned no audio"，专辑
        // 283650232 显示 0 tracks。根本原因是详情/列表走了复数路径（/tracks/、/albums/），
        // 上游拒掉（code 600）；单数路径才是真实端点，下面两行断言钉死它。
        const liveTrack = {
            ...track(1605182432),
            title: '默 (Live)',
            preview: 'https://cdnt-preview.dzcdn.net/api/1/1/0/1/1/0/011d1a393a9be706f650fe7cefacca3c.mp3',
        };
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, { status: 200, body: liveTrack }) as unknown as Response);
        const song = normalizeDeezerSong(liveTrack);
        const source = await deezerProvider.playback!.getAudioSource(song, 'standard');
        expect(source?.url).toBe(liveTrack.preview);
        expect(source?.preview).toBe(true);
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('/api/deezer/track/1605182432');

        const albumTracks = listResponse(Array.from({ length: 22 }, (_, i) => track(1605182432 + i)), null, 22);
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, { status: 200, body: albumTracks }) as unknown as Response);
        const tracks = await deezerProvider.catalog!.getAlbumTracks!('283650232', 20, 0);
        expect(tracks.items).toHaveLength(20);
        expect(tracks.total).toBe(22);
        expect(vi.mocked(fetch).mock.calls[1]?.[0]).toBe('/api/deezer/album/283650232/tracks?limit=20&index=0');
    });

    it('has no audio where the track has no preview, and says region where it is not readable', async () => {
        const song = normalizeDeezerSong({ ...track(), preview: undefined, readable: false });
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, { status: 200, body: { ...track(), preview: undefined, readable: false } }) as unknown as Response);
        const error = await deezerProvider.playback!.getAudioSource(song, 'standard').catch(caught => caught);
        expect(error).toMatchObject({ code: 'not-playable', providerId: 'deezer', cause: { readable: false } });
        expect(deezerProvider.describeFailure?.('audio', error))
            .toEqual({ case: 'no-audio', likelyCause: 'region' });
    });

    it('returns null from getAudioSource where Deezer has no such song', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, { status: 200, body: missingIdResponse }) as unknown as Response);
        const song = normalizeDeezerSong(track());
        await expect(deezerProvider.playback!.getAudioSource(song, 'standard')).resolves.toBeNull();
    });

    it('flags a not-readable song as unknown + restricted, never as taken down', () => {
        const unreadable = normalizeDeezerSong({ ...track(), readable: false });
        expect(deezerProvider.playback!.getAvailability?.(unreadable)).toEqual({ state: 'unknown', reason: 'restricted' });
        expect(deezerProvider.playback!.getAvailability?.(normalizeDeezerSong(track()))).toEqual({ state: 'unknown' });
    });

    it('reads an album and its tracks through the catalog', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, { status: 200, body: album() }) as unknown as Response);
        const detail = await deezerProvider.catalog!.getAlbumDetail!('302127');
        expect(detail).toMatchObject({ providerId: 'deezer', id: '302127', type: 'album', name: 'Discovery' });

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, { status: 200, body: listResponse([track()], null, 14) }) as unknown as Response);
        const tracks = await deezerProvider.catalog!.getAlbumTracks!('302127', 20, 0);
        expect(tracks.items).toHaveLength(1);
        expect(tracks.items[0].id).toBe('3135556');
    });

    it('offers no account writes through Omni, and is not a lyric source', () => {
        const song = normalizeDeezerSong(track());
        expect(omni.canLikeSong(song)).toBe(false);
        expect(omni.canAddSongToPlaylist(song)).toBe(false);
        expect(omni.canCreatePlaylistForSong(song)).toBe(false);
        expect(omni.canSubscribeCollection({ providerId: 'deezer', type: 'playlist', id: '1', name: 'Chill', isOwned: false })).toBe(false);
        expect(getPlatformLyricSource('deezer')).toBeUndefined();
    });
});
