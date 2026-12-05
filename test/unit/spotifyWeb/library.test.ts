// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OmniCollection } from '@/types/onlineMusic';
import { spotifyWebCatalog, spotifyWebLibrary } from '@/services/onlineMusic/spotifyWeb/spotifyWebLibrary';
import { omni } from '@/services/onlineMusic/omni';
import { playlist, playlistPage, playlistTrack, playlistTracksPage, track } from './fixtures';

// 用户歌单、歌单曲目、喜欢的歌与歌单详情：mock fetch，不发真实请求。
describe('Spotify Web library and catalog', () => {
    const seedSession = () => {
        localStorage.setItem('online_provider:spotifyWeb:session', JSON.stringify({
            accessToken: 'fake-access-token',
            refreshToken: 'fake-refresh-token',
            expiresAtMs: Date.now() + 3_600_000,
            product: 'premium',
        }));
    };

    const jsonResponse = (status: number, body: unknown) => ({
        ok: status >= 200 && status < 300,
        status,
        text: async () => (body === null ? '' : JSON.stringify(body)),
        headers: { get: () => null },
    });

    beforeEach(() => {
        vi.stubEnv('VITE_SPOTIFY_CLIENT_ID', 'fake-client-id');
        vi.stubGlobal('fetch', vi.fn());
        seedSession();
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        localStorage.clear();
        sessionStorage.clear();
    });

    it('reads the user playlists page by page', async () => {
        vi.mocked(fetch)
            .mockResolvedValueOnce(jsonResponse(200, playlistPage(
                [playlist('37i9dQZF1DX4WYpdgoIcn6'), playlist('37i9dQZF1DX4WYpdgoIcn7')],
                'https://api.spotify.com/v1/me/playlists?offset=2', 3,
            )) as unknown as Response)
            .mockResolvedValueOnce(jsonResponse(200, playlistPage(
                [playlist('37i9dQZF1DX4WYpdgoIcn8')], null, 3,
            )) as unknown as Response);
        const first = await spotifyWebLibrary.getUserPlaylists('user-1', 2, 0);
        expect(first.items).toHaveLength(2);
        expect(first.items[0]).toMatchObject({ providerId: 'spotifyWeb', type: 'playlist', name: 'Playlist' });
        expect(first.hasMore).toBe(true);
        expect(first.nextOffset).toBe(2);
        expect(first.total).toBe(3);
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('https://api.spotify.com/v1/me/playlists?limit=2&offset=0');
        const second = await spotifyWebLibrary.getUserPlaylists('user-1', 2, 2);
        expect(second.items).toHaveLength(1);
        expect(second.hasMore).toBe(false);
        expect(second.nextOffset).toBe(3);
        expect(vi.mocked(fetch).mock.calls[1]?.[0]).toBe('https://api.spotify.com/v1/me/playlists?limit=2&offset=2');
    });

    it('skips a playlist row without an id instead of failing the page', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, playlistPage(
            [playlist('37i9dQZF1DX4WYpdgoIcn6'), { name: 'No id' }, playlist('37i9dQZF1DX4WYpdgoIcn7')],
            null, 3,
        )) as unknown as Response);
        const page = await spotifyWebLibrary.getUserPlaylists('user-1', 3, 0);
        expect(page.items).toHaveLength(2);
        expect(page.hasMore).toBe(false);
        expect(page.nextOffset).toBe(3);
        // The total counts the playlists the page actually hands back, not the rows
        // dropped while normalizing them.
        expect(page.total).toBe(2);
    });

    it('reads playlist tracks page by page, skipping missing tracks, local tracks and episodes', async () => {
        vi.mocked(fetch)
            .mockResolvedValueOnce(jsonResponse(200, playlistTracksPage([
                playlistTrack('4uLU6hMCjMI75M1A2tKUQC'),
                { track: null },
                playlistTrack('4uLU6hMCjMI75M1A2tKUQD', { track: { ...track('4uLU6hMCjMI75M1A2tKUQD'), type: 'episode' } }),
                playlistTrack('4uLU6hMCjMI75M1A2tKUQE', { track: { ...track('4uLU6hMCjMI75M1A2tKUQE'), is_local: true } }),
                playlistTrack('4uLU6hMCjMI75M1A2tKUQF'),
            ], 'https://api.spotify.com/v1/playlists/37i9dQZF1DX4WYpdgoIcn6/tracks?offset=5', 6)) as unknown as Response)
            .mockResolvedValueOnce(jsonResponse(200, playlistTracksPage([
                playlistTrack('4uLU6hMCjMI75M1A2tKUQG'),
            ], null, 6)) as unknown as Response);
        const first = await spotifyWebCatalog.getPlaylistTracks!('37i9dQZF1DX4WYpdgoIcn6', 5, 0);
        expect(first.items).toHaveLength(2);
        expect(first.items[0]).toMatchObject({
            durationMs: 200000,
            sourceRef: { kind: 'online', providerId: 'spotifyWeb', mediaId: '4uLU6hMCjMI75M1A2tKUQC' },
        });
        expect(first.hasMore).toBe(true);
        // nextOffset 按上游一页的原始行数走（含跳过的空行、本地曲目与单集），不是按归一化后的歌数。
        expect(first.nextOffset).toBe(5);
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('https://api.spotify.com/v1/playlists/37i9dQZF1DX4WYpdgoIcn6/tracks?limit=5&offset=0');
        const second = await spotifyWebCatalog.getPlaylistTracks!('37i9dQZF1DX4WYpdgoIcn6', 5, 5);
        expect(second.items).toHaveLength(1);
        expect(second.hasMore).toBe(false);
        expect(second.nextOffset).toBe(6);
    });

    it('reads a playlist detail, and answers null for a deleted one', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, playlist()) as unknown as Response);
        const detail = await spotifyWebCatalog.getPlaylistDetail!('37i9dQZF1DX4WYpdgoIcn6');
        expect(detail).toMatchObject({ providerId: 'spotifyWeb', id: '37i9dQZF1DX4WYpdgoIcn6', type: 'playlist', name: 'Playlist' });
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('https://api.spotify.com/v1/playlists/37i9dQZF1DX4WYpdgoIcn6');

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(404, { error: { status: 404, message: 'Not found' } }) as unknown as Response);
        await expect(spotifyWebCatalog.getPlaylistDetail!('37i9dQZF1DX4WYpdgoIcn6')).resolves.toBeNull();

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(503, { error: { status: 503, message: 'Service unavailable' } }) as unknown as Response);
        await expect(spotifyWebCatalog.getPlaylistDetail!('37i9dQZF1DX4WYpdgoIcn6')).rejects.toMatchObject({ code: 'network', providerId: 'spotifyWeb' });
    });

    it('reads the liked ids whole across pages', async () => {
        vi.mocked(fetch)
            .mockResolvedValueOnce(jsonResponse(200, playlistTracksPage([
                playlistTrack('4uLU6hMCjMI75M1A2tKUQC'),
                playlistTrack('4uLU6hMCjMI75M1A2tKUQD'),
            ], 'https://api.spotify.com/v1/me/tracks?offset=2', 3)) as unknown as Response)
            .mockResolvedValueOnce(jsonResponse(200, playlistTracksPage([
                playlistTrack('4uLU6hMCjMI75M1A2tKUQE'),
            ], null, 3)) as unknown as Response);
        const liked = await spotifyWebLibrary.getLikedSongIds!('user-1');
        expect(liked).toEqual({ ids: ['4uLU6hMCjMI75M1A2tKUQC', '4uLU6hMCjMI75M1A2tKUQD', '4uLU6hMCjMI75M1A2tKUQE'], whole: true });
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('https://api.spotify.com/v1/me/tracks?limit=50&offset=0');
        expect(vi.mocked(fetch).mock.calls[1]?.[0]).toBe('https://api.spotify.com/v1/me/tracks?limit=50&offset=2');
    });

    it('stops after 50 requests and reports the liked list as not whole', async () => {
        vi.mocked(fetch).mockImplementation(async (url) => {
            // A tick per page, so a runaway read yields to the test timeout instead of
            // spinning the loop without ever letting it fire.
            await new Promise(resolve => setTimeout(resolve, 1));
            const offset = Number(new URL(String(url)).searchParams.get('offset') ?? '0');
            return jsonResponse(200, playlistTracksPage(
                [playlistTrack(`track${offset}`)],
                `https://api.spotify.com/v1/me/tracks?offset=${offset + 1}`,
                100000,
            )) as unknown as Response;
        });
        const liked = await spotifyWebLibrary.getLikedSongIds!('user-1');
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(50);
        expect(liked.ids).toHaveLength(50);
        expect(liked.whole).toBe(false);
    });

    it('stops when a page brings no rows although it still names a next page', async () => {
        vi.mocked(fetch)
            .mockResolvedValueOnce(jsonResponse(200, playlistTracksPage(
                [playlistTrack()], 'https://api.spotify.com/v1/me/tracks?offset=1', 100,
            )) as unknown as Response)
            .mockResolvedValueOnce(jsonResponse(200, playlistTracksPage(
                [], 'https://api.spotify.com/v1/me/tracks?offset=1', 100,
            )) as unknown as Response);
        const liked = await spotifyWebLibrary.getLikedSongIds!('user-1');
        expect(liked.ids).toHaveLength(1);
        expect(liked.whole).toBe(false);
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
    });

    it('throws instead of handing back half a liked list when a page fails', async () => {
        vi.mocked(fetch)
            .mockResolvedValueOnce(jsonResponse(200, playlistTracksPage(
                [playlistTrack()], 'https://api.spotify.com/v1/me/tracks?offset=1', 2,
            )) as unknown as Response)
            .mockResolvedValueOnce(jsonResponse(503, { error: { status: 503, message: 'Service unavailable' } }) as unknown as Response);
        await expect(spotifyWebLibrary.getLikedSongIds!('user-1')).rejects.toMatchObject({ code: 'network', providerId: 'spotifyWeb' });
    });

    it('reads the liked count from the first page, and null where the answer names none', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, playlistTracksPage(
            [playlistTrack()], 'https://api.spotify.com/v1/me/tracks?offset=1', 42,
        )) as unknown as Response);
        await expect(spotifyWebLibrary.getLikedSongCount!('user-1')).resolves.toBe(42);
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('https://api.spotify.com/v1/me/tracks?limit=1&offset=0');

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, { items: [], next: null }) as unknown as Response);
        await expect(spotifyWebLibrary.getLikedSongCount!('user-1')).resolves.toBeNull();
    });

    it('looks a song up by id through Omni, and answers null for an unknown one', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, track()) as unknown as Response);
        const song = await omni.getSongDetail('spotifyWeb', '4uLU6hMCjMI75M1A2tKUQC');
        expect(song).toMatchObject({
            durationMs: 200000,
            sourceRef: { kind: 'online', providerId: 'spotifyWeb', mediaId: '4uLU6hMCjMI75M1A2tKUQC' },
        });
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('https://api.spotify.com/v1/tracks/4uLU6hMCjMI75M1A2tKUQC');

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(404, { error: { status: 404, message: 'Not found' } }) as unknown as Response);
        await expect(omni.getSongDetail('spotifyWeb', '4uLU6hMCjMI75M1A2tKUQC')).resolves.toBeNull();
    });

    it('opens a playlist through Omni collections', async () => {
        const collection: OmniCollection = { providerId: 'spotifyWeb', id: '37i9dQZF1DX4WYpdgoIcn6', type: 'playlist', name: 'Playlist' };
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, playlist()) as unknown as Response);
        await expect(omni.getCollectionDetail(collection)).resolves.toMatchObject({ id: '37i9dQZF1DX4WYpdgoIcn6', name: 'Playlist' });
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, playlistTracksPage([playlistTrack()], null, 1)) as unknown as Response);
        const tracks = await omni.getCollectionTracks(collection, { limit: 20, offset: 0 });
        expect(tracks.items).toHaveLength(1);
        expect(tracks.items[0]?.durationMs).toBe(200000);
    });

    it('advertises the playlist, library and link-paste capabilities through Omni', () => {
        expect(omni.getProviderCapabilities('spotifyWeb')).toMatchObject({
            search: true, playback: false, userLibrary: true, playlists: true, songDetail: true, searchLinkPaste: true,
        });
        expect(omni.supportsSearchLinkPaste('spotifyWeb')).toBe(true);
        expect(omni.supportsSearchLinkPaste('netease')).toBe(false);
        expect(omni.supportsSearchLinkPaste('local')).toBe(false);
    });
});
