import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { audiusProvider, AUDIUS_SEARCH_EMPTY_PAGE_REFETCHES } from '@/services/onlineMusic/audius/audiusProvider';
import { normalizeAudiusSong } from '@/services/onlineMusic/audius/audiusNormalize';
import { omni } from '@/services/onlineMusic/omni';
import { getPlatformLyricSource } from '@/utils/lyrics/lyricSources';
import { albumPlaylist, detailResponse, listResponse, missingIdResponse, missingPlaylistResponse, playlist, playlistDetailResponse, track, user } from './audiusFixtures';

// The Audius provider: search + metadata + full-track playback.
// No lyrics of its own, no user sign-in, no preview-only playback.
describe('Audius provider', () => {
    const jsonResponse = (status: number, body: unknown) => ({
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
        headers: { get: () => null },
    });

    // What the stream probe reads: only the status and the content type.
    const probeResponse = (status: number, contentType: string | null) => ({
        status,
        headers: { get: (name: string) => (name === 'Content-Type' ? contentType : null) },
    });

    beforeEach(() => {
        vi.stubGlobal('fetch', vi.fn());
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('declares search + full-track playback: no external playback, no lyrics, no auth', () => {
        expect(audiusProvider.id).toBe('audius');
        expect(audiusProvider.capabilities).toMatchObject({
            search: true, playback: true, externalPlayback: false, lyrics: false, auth: false,
            wordByWordLyrics: false, userLibrary: false, playlists: false,
            albums: true, artists: true, recommendations: false, mutations: false,
        });
        expect(audiusProvider.externalPlayback).toBeUndefined();
        expect(audiusProvider.lyrics).toBeUndefined();
        expect(audiusProvider.auth).toBeUndefined();
        expect(audiusProvider.playback?.audioQualityLevels).toEqual(['standard']);
        expect(audiusProvider.playback?.previewNoticeKey).toBeUndefined();
    });

    it('is always available, and shows up in the provider list', () => {
        expect(audiusProvider.getAvailability?.()).toEqual({ configured: true });
        const summary = omni.getProviderSummaries().find(item => item.providerId === 'audius');
        expect(summary?.availability).toEqual({ configured: true });
    });

    it('searches songs through the transport and normalizes them', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, listResponse([track()])) as unknown as Response);
        const page = await audiusProvider.search!.searchSongs('Adele', 20, 0);
        expect(page.items).toHaveLength(1);
        expect(page.items[0].id).toBe('2GpX6');
        expect(page.items[0].sourceRef.kind).toBe('online');
        if (page.items[0].sourceRef.kind === 'online') expect(page.items[0].sourceRef.providerId).toBe('audius');
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    });

    it('keeps unplayable tracks out of song search: not streamable, gated, deleted', async () => {
        const unplayable = [
            { ...track('no-stream'), is_streamable: false },
            { ...track('gated'), is_stream_gated: true },
            { ...track('gone'), is_delete: true },
        ];
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, listResponse([track(), ...unplayable])) as unknown as Response);
        const page = await audiusProvider.search!.searchSongs('Adele', 20, 0);
        expect(page.items.map(item => item.id)).toEqual(['2GpX6']);
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    });

    it('keeps a searched track the search answers without any playability flag', async () => {
        const unflagged = { ...track('no-flags') };
        delete (unflagged as Record<string, unknown>).is_streamable;
        delete (unflagged as Record<string, unknown>).is_stream_gated;
        delete (unflagged as Record<string, unknown>).is_delete;
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, listResponse([track(), unflagged])) as unknown as Response);
        const page = await audiusProvider.search!.searchSongs('Adele', 20, 0);
        expect(page.items.map(item => item.id)).toEqual(['2GpX6', 'no-flags']);
    });

    it('reads past a song-search page the filter emptied, until a playable track shows up', async () => {
        const unplayable = Array.from({ length: 20 }, (_, i) => ({ ...track(`no-stream-${i}`), is_streamable: false }));
        vi.mocked(fetch)
            .mockResolvedValueOnce(jsonResponse(200, listResponse(unplayable)) as unknown as Response)
            .mockResolvedValueOnce(jsonResponse(200, listResponse([track()])) as unknown as Response);
        const page = await audiusProvider.search!.searchSongs('Adele', 20, 0);
        expect(page.items.map(item => item.id)).toEqual(['2GpX6']);
        expect(page.hasMore).toBe(false);
        expect(page.nextOffset).toBe(21);
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
        expect(vi.mocked(fetch).mock.calls[1]?.[0])
            .toBe('https://api.audius.co/v1/tracks/search?query=Adele&limit=20&offset=20&app_name=Folia');
    });

    it('stops after two extra pages when every song-search page filters empty', async () => {
        expect(AUDIUS_SEARCH_EMPTY_PAGE_REFETCHES).toBe(2);
        const unplayablePage = () => Array.from({ length: 20 }, (_, i) => ({ ...track(`dead-${i}`), is_streamable: false }));
        vi.mocked(fetch)
            .mockResolvedValueOnce(jsonResponse(200, listResponse(unplayablePage())) as unknown as Response)
            .mockResolvedValueOnce(jsonResponse(200, listResponse(unplayablePage())) as unknown as Response)
            .mockResolvedValueOnce(jsonResponse(200, listResponse(unplayablePage())) as unknown as Response);
        const page = await audiusProvider.search!.searchSongs('Adele', 20, 0);
        expect(page.items).toEqual([]);
        // The last page read was full, so paging on from its end is still possible.
        expect(page.hasMore).toBe(true);
        expect(page.nextOffset).toBe(60);
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(3);
    });

    it('searches nothing on a blank query, without calling the backend', async () => {
        await expect(audiusProvider.search!.searchSongs('   ', 20, 0)).resolves.toEqual({ items: [], hasMore: false, nextOffset: 0 });
        expect(fetch).not.toHaveBeenCalled();
    });

    it('hands a song its audius.co page, and nothing where the song has no page link', () => {
        expect(audiusProvider.getSongPageUrl?.(normalizeAudiusSong(track())))
            .toBe('https://audius.co/vivaxswan/hello-adele-viváswan-cover');
        const noUrl = normalizeAudiusSong({ ...track(), permalink: undefined });
        expect(audiusProvider.getSongPageUrl?.(noUrl)).toBeNull();
    });

    it('reads a song by id, and null where Audius has no such song', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, detailResponse(track())) as unknown as Response);
        const found = await audiusProvider.playback!.getSongDetail('2GpX6');
        expect(found?.name).toBe('Hello- Adele (Viváswan Cover)');

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(400, missingIdResponse) as unknown as Response);
        await expect(audiusProvider.playback!.getSongDetail('ZZZZZZZ')).resolves.toBeNull();
    });

    it('hands out the full track as the audio, marked not a preview', async () => {
        vi.mocked(fetch)
            .mockResolvedValueOnce(jsonResponse(200, detailResponse(track())) as unknown as Response)
            .mockResolvedValueOnce(probeResponse(206, 'audio/mpeg') as unknown as Response);
        const song = normalizeAudiusSong(track());
        const source = await audiusProvider.playback!.getAudioSource(song, 'standard');
        expect(source).toMatchObject({
            url: 'https://val010.open-audio-validator.com/tracks/cidstream/QmP6V6bn27genUKJ7DYFkjpqYa2ZJBJv9hP48dJdAje1XY?signature=shortened',
            quality: 'standard', preview: false,
        });
        expect(typeof source?.fetchedAt).toBe('number');
        // The stream address is re-read, not taken from the song's stored address.
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('https://api.audius.co/v1/tracks/2GpX6?app_name=Folia');
        // ... and probed with a one-byte range read before it is handed to the player.
        expect(vi.mocked(fetch).mock.calls[1]?.[0]).toBe('https://val010.open-audio-validator.com/tracks/cidstream/QmP6V6bn27genUKJ7DYFkjpqYa2ZJBJv9hP48dJdAje1XY?signature=shortened');
        expect(vi.mocked(fetch).mock.calls[1]?.[1]).toMatchObject({ headers: { Range: 'bytes=0-0' } });
    });

    it('re-asks the detail for a fresh address where the first node does not answer the probe', async () => {
        const firstUrl = 'https://cn2.mainnet.audiusindex.org/tracks/cidstream/dead?signature=one';
        const secondUrl = 'https://val010.open-audio-validator.com/tracks/cidstream/QmP6V6bn27genUKJ7DYFkjpqYa2ZJBJv9hP48dJdAje1XY?signature=shortened';
        const song = normalizeAudiusSong(track());
        vi.mocked(fetch)
            .mockResolvedValueOnce(jsonResponse(200, detailResponse({ ...track(), stream: { url: firstUrl } })) as unknown as Response)
            .mockResolvedValueOnce(probeResponse(503, 'application/json') as unknown as Response)
            .mockResolvedValueOnce(jsonResponse(200, detailResponse({ ...track(), stream: { url: secondUrl } })) as unknown as Response)
            .mockResolvedValueOnce(probeResponse(206, 'audio/mpeg') as unknown as Response);
        const source = await audiusProvider.playback!.getAudioSource(song, 'standard');
        expect(source?.url).toBe(secondUrl);
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(4);
        expect(vi.mocked(fetch).mock.calls[1]?.[0]).toBe(firstUrl);
        expect(vi.mocked(fetch).mock.calls[3]?.[0]).toBe(secondUrl);
    });

    it('reports not-playable after three probes fail, and the failure reads as no-audio', async () => {
        const song = normalizeAudiusSong(track());
        for (let attempt = 0; attempt < 3; attempt += 1) {
            vi.mocked(fetch)
                .mockResolvedValueOnce(jsonResponse(200, detailResponse(track())) as unknown as Response)
                .mockResolvedValueOnce(probeResponse(503, 'application/json') as unknown as Response);
        }
        const error = await audiusProvider.playback!.getAudioSource(song, 'standard').catch(caught => caught);
        expect(error).toMatchObject({ code: 'not-playable', providerId: 'audius', cause: { streamUnreachable: true } });
        expect(audiusProvider.describeFailure?.('audio', error)).toEqual({ case: 'no-audio' });
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(6);
    });

    it('has no audio where the track has no stream address, and says why', async () => {
        const song = normalizeAudiusSong({ ...track(), stream: undefined, is_streamable: false });
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, detailResponse({ ...track(), stream: undefined, is_streamable: false })) as unknown as Response);
        const error = await audiusProvider.playback!.getAudioSource(song, 'standard').catch(caught => caught);
        expect(error).toMatchObject({ code: 'not-playable', providerId: 'audius', cause: { streamable: false } });
        expect(audiusProvider.describeFailure?.('audio', error)).toEqual({ case: 'no-audio' });
    });

    it('returns null from getAudioSource where Audius has no such song', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(400, missingIdResponse) as unknown as Response);
        const song = normalizeAudiusSong(track());
        await expect(audiusProvider.playback!.getAudioSource(song, 'standard')).resolves.toBeNull();
    });

    it('flags a deleted song as unavailable, and a gated one as unknown + restricted', () => {
        const deleted = normalizeAudiusSong({ ...track(), is_delete: true });
        expect(audiusProvider.playback!.getAvailability?.(deleted)).toEqual({ state: 'unavailable' });
        const gated = normalizeAudiusSong({ ...track(), is_stream_gated: true });
        expect(audiusProvider.playback!.getAvailability?.(gated)).toEqual({ state: 'unknown', reason: 'restricted' });
        expect(audiusProvider.playback!.getAvailability?.(normalizeAudiusSong(track()))).toEqual({ state: 'unknown' });
    });

    it('reads a playlist and its tracks, and an album through the same playlist endpoints', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, playlistDetailResponse(playlist())) as unknown as Response);
        const detail = await audiusProvider.catalog!.getPlaylistDetail!('63514');
        expect(detail).toMatchObject({ providerId: 'audius', id: '63514', type: 'playlist', name: 'MONKEYS CHILL' });

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, listResponse([track()])) as unknown as Response);
        const tracks = await audiusProvider.catalog!.getPlaylistTracks!('63514', 20, 0);
        expect(tracks.items).toHaveLength(1);
        expect(tracks.items[0].id).toBe('2GpX6');

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, playlistDetailResponse(albumPlaylist())) as unknown as Response);
        const album = await audiusProvider.catalog!.getAlbumDetail!('63515');
        expect(album).toMatchObject({ providerId: 'audius', id: '63515', type: 'album', name: 'Chill Album' });
        expect(vi.mocked(fetch).mock.calls[2]?.[0]).toBe('https://api.audius.co/v1/playlists/63515?app_name=Folia');
    });

    it('returns null for an unknown album id (HTTP 404 upstream) instead of failing', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(404, missingPlaylistResponse) as unknown as Response);
        await expect(audiusProvider.catalog!.getAlbumDetail!('999999999')).resolves.toBeNull();
    });

    it('reads an artist and their songs, and collects their albums across raw pages', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, detailResponse(user())) as unknown as Response);
        const artist = await audiusProvider.catalog!.getArtistDetail!('E7NM7');
        expect(artist).toMatchObject({ providerId: 'audius', id: 'E7NM7', type: 'artist', name: 'Vivaswan' });

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, listResponse([track()])) as unknown as Response);
        const songs = await audiusProvider.catalog!.getArtistSongs!('E7NM7', 20, 0);
        expect(songs.items).toHaveLength(1);

        // Two raw pages: the first is full (one album among nineteen plain playlists),
        // the second holds one more album; only the albums come back, in order.
        const firstPage = [albumPlaylist(1), ...Array.from({ length: 19 }, (_, i) => playlist(100 + i))];
        vi.mocked(fetch)
            .mockResolvedValueOnce(jsonResponse(200, listResponse(firstPage)) as unknown as Response)
            .mockResolvedValueOnce(jsonResponse(200, listResponse([albumPlaylist(3)])) as unknown as Response);
        const albums = await audiusProvider.catalog!.getArtistAlbums!('E7NM7', 2, 0);
        expect(albums.items.map(item => item.id)).toEqual(['1', '3']);
        expect(albums.hasMore).toBe(false);
        expect(vi.mocked(fetch).mock.calls[2]?.[0]).toBe('https://api.audius.co/v1/users/E7NM7/playlists?limit=20&offset=0&app_name=Folia');
        expect(vi.mocked(fetch).mock.calls[3]?.[0]).toBe('https://api.audius.co/v1/users/E7NM7/playlists?limit=20&offset=20&app_name=Folia');
    });

    it('resumes artist albums mid-page when the limit is reached inside a raw page', async () => {
        // One raw page: album A, album B, then eighteen plain playlists. With limit 1 only
        // A comes back, but the next offset must be 1 (B), not the page end (20).
        const firstPage = [albumPlaylist(1), albumPlaylist(2), ...Array.from({ length: 18 }, (_, i) => playlist(100 + i))];
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, listResponse(firstPage)) as unknown as Response);
        const first = await audiusProvider.catalog!.getArtistAlbums!('E7NM7', 1, 0);
        expect(first.items.map(item => item.id)).toEqual(['1']);
        expect(first.nextOffset).toBe(1);
        expect(first.hasMore).toBe(true);
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('https://api.audius.co/v1/users/E7NM7/playlists?limit=20&offset=0&app_name=Folia');

        // Resuming at raw offset 1 reaches B: it was never skipped.
        const secondPage = [albumPlaylist(2), ...Array.from({ length: 18 }, (_, i) => playlist(200 + i))];
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, listResponse(secondPage)) as unknown as Response);
        const second = await audiusProvider.catalog!.getArtistAlbums!('E7NM7', 1, 1);
        expect(second.items.map(item => item.id)).toEqual(['2']);
        expect(second.nextOffset).toBe(2);
        expect(vi.mocked(fetch).mock.calls[1]?.[0]).toBe('https://api.audius.co/v1/users/E7NM7/playlists?limit=20&offset=1&app_name=Folia');
    });

    it('offers no account writes through Omni, and is not a lyric source', () => {
        const song = normalizeAudiusSong(track());
        expect(omni.canLikeSong(song)).toBe(false);
        expect(omni.canAddSongToPlaylist(song)).toBe(false);
        expect(omni.canCreatePlaylistForSong(song)).toBe(false);
        expect(omni.canSubscribeCollection({ providerId: 'audius', type: 'playlist', id: '1', name: 'Chill', isOwned: false })).toBe(false);
        expect(getPlatformLyricSource('audius')).toBeUndefined();
    });
});
