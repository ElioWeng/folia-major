import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { itunesProvider } from '@/services/onlineMusic/itunes/itunesProvider';
import { normalizeItunesSong } from '@/services/onlineMusic/itunes/itunesNormalize';
import { omni } from '@/services/onlineMusic/omni';
import { getPlatformLyricSource } from '@/utils/lyrics/lyricSources';
import { album, artist, lookupResponse, missingIdResponse, searchResponse, track } from './itunesFixtures';

// The iTunes provider: search + metadata + 30-second preview playback only,
// called directly from the browser (no middle layer). No lyrics of its own,
// no user sign-in, no full-track audio.
describe('iTunes provider', () => {
    const jsonResponse = (status: number, body: unknown) => ({
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
        headers: { get: () => null },
    });

    beforeEach(() => {
        vi.stubGlobal('fetch', vi.fn());
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('declares search + preview playback: no external playback, no lyrics, no auth', () => {
        expect(itunesProvider.id).toBe('itunes');
        expect(itunesProvider.capabilities).toMatchObject({
            search: true, playback: true, externalPlayback: false, lyrics: false, auth: false,
            wordByWordLyrics: false, userLibrary: false, playlists: false,
            albums: true, artists: true, recommendations: false, mutations: false,
        });
        expect(itunesProvider.externalPlayback).toBeUndefined();
        expect(itunesProvider.lyrics).toBeUndefined();
        expect(itunesProvider.auth).toBeUndefined();
        expect(itunesProvider.playback?.audioQualityLevels).toEqual(['standard']);
        expect(itunesProvider.playback?.previewNoticeKey).toBe('status.itunesPreviewOnly');
    });

    it('is always available: no backend base to configure', () => {
        expect(itunesProvider.getAvailability?.()).toEqual({ configured: true });
        const summary = omni.getProviderSummaries().find(item => item.providerId === 'itunes');
        expect(summary?.availability).toEqual({ configured: true });
    });

    it('searches songs through the transport and normalizes them', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, searchResponse([track()])) as unknown as Response);
        const page = await itunesProvider.search!.searchSongs('Adele', 20, 0);
        expect(page.items).toHaveLength(1);
        expect(page.items[0].id).toBe('1544491998');
        expect(page.items[0].sourceRef.kind).toBe('online');
        if (page.items[0].sourceRef.kind === 'online') expect(page.items[0].sourceRef.providerId).toBe('itunes');
        expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('https://itunes.apple.com/search?term=Adele&media=music&entity=song&limit=20&country=US');
    });

    it('searches nothing on a blank query, without calling the API', async () => {
        await expect(itunesProvider.search!.searchSongs('   ', 20, 0)).resolves.toEqual({ items: [], hasMore: false, nextOffset: 0 });
        expect(fetch).not.toHaveBeenCalled();
    });

    it('hands a song its store page, and nothing where the song has no page link', () => {
        expect(itunesProvider.getSongPageUrl?.(normalizeItunesSong(track())))
            .toBe('https://music.apple.com/us/album/someone-like-you/1544491232?i=1544491998&uo=4');
        const noUrl = normalizeItunesSong({ ...track(), trackViewUrl: undefined });
        expect(itunesProvider.getSongPageUrl?.(noUrl)).toBeNull();
    });

    it('reads a song by id, and null where iTunes has no such song', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, lookupResponse([track()])) as unknown as Response);
        const found = await itunesProvider.playback!.getSongDetail('1544491998');
        expect(found?.name).toBe('Someone Like You');

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, missingIdResponse) as unknown as Response);
        await expect(itunesProvider.playback!.getSongDetail('0')).resolves.toBeNull();
    });

    it('reads a song by id from the store it is asked for, and from the US store without one', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, lookupResponse([track()])) as unknown as Response);
        const found = await itunesProvider.playback!.getSongDetail('1544491998', { country: 'tw' });
        expect(found?.name).toBe('Someone Like You');
        expect(vi.mocked(fetch).mock.calls[0]?.[0])
            .toBe('https://itunes.apple.com/lookup?id=1544491998&country=TW');

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, lookupResponse([track()])) as unknown as Response);
        await itunesProvider.playback!.getSongDetail('1544491998');
        expect(vi.mocked(fetch).mock.calls[1]?.[0])
            .toBe('https://itunes.apple.com/lookup?id=1544491998&country=US');
    });

    it('reads album tracks from the collection’s storefront, and from the US store without one', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, lookupResponse([album(), track()])) as unknown as Response);
        const tracks = await itunesProvider.catalog!.getAlbumTracks!(
            '1544491232', 20, 0,
            { providerId: 'itunes', id: '1544491232', name: '21', type: 'album', storefront: 'tw' },
        );
        expect(tracks.items).toHaveLength(1);
        expect(vi.mocked(fetch).mock.calls[0]?.[0])
            .toBe('https://itunes.apple.com/lookup?id=1544491232&entity=song&limit=20&country=TW');

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, lookupResponse([album(), track()])) as unknown as Response);
        await itunesProvider.catalog!.getAlbumTracks!('1544491232', 20, 0);
        expect(vi.mocked(fetch).mock.calls[1]?.[0])
            .toBe('https://itunes.apple.com/lookup?id=1544491232&entity=song&limit=20&country=US');
    });

    it('hands out the kept 30-second preview as the only audio, marked preview, without re-reading', async () => {
        const song = normalizeItunesSong(track());
        const source = await itunesProvider.playback!.getAudioSource(song, 'standard');
        expect(source).toMatchObject({
            url: 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview211/v4/08/22/2e/08222e25-43f5-20e6-a442-b8127ac83368/mzaf_1689070223363740216.plus.aac.p.m4a',
            quality: 'standard', preview: true,
        });
        expect(typeof source?.fetchedAt).toBe('number');
        // The preview address is static, so no detail call is made for a song that has one.
        expect(fetch).not.toHaveBeenCalled();
    });

    it('re-reads the detail for a song without a kept preview, and fails where there is none', async () => {
        const song = normalizeItunesSong({ ...track(), previewUrl: undefined });
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, lookupResponse([track()])) as unknown as Response);
        const source = await itunesProvider.playback!.getAudioSource(song, 'standard');
        expect(source?.preview).toBe(true);
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('https://itunes.apple.com/lookup?id=1544491998&country=US');

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, lookupResponse([{ ...track(), previewUrl: undefined }])) as unknown as Response);
        const error = await itunesProvider.playback!.getAudioSource(song, 'standard').catch(caught => caught);
        expect(error).toMatchObject({ code: 'not-playable', providerId: 'itunes' });
        expect(itunesProvider.describeFailure?.('audio', error)).toEqual({ case: 'no-audio' });
    });

    it('returns null from getAudioSource where iTunes has no such song', async () => {
        const song = normalizeItunesSong({ ...track(), previewUrl: undefined });
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, missingIdResponse) as unknown as Response);
        await expect(itunesProvider.playback!.getAudioSource(song, 'standard')).resolves.toBeNull();
    });

    it('reads an album and its tracks, and an artist and their songs, through lookups', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, lookupResponse([album()])) as unknown as Response);
        const detail = await itunesProvider.catalog!.getAlbumDetail!('1544491232');
        expect(detail).toMatchObject({ providerId: 'itunes', id: '1544491232', type: 'album', name: '21' });

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, lookupResponse([album(), track()])) as unknown as Response);
        const tracks = await itunesProvider.catalog!.getAlbumTracks!('1544491232', 20, 0);
        expect(tracks.items).toHaveLength(1);
        expect(tracks.items[0].id).toBe('1544491998');

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, lookupResponse([artist()])) as unknown as Response);
        const artistDetail = await itunesProvider.catalog!.getArtistDetail!('262836961');
        expect(artistDetail).toMatchObject({ providerId: 'itunes', id: '262836961', type: 'artist', name: 'Adele' });

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, lookupResponse([artist(), track()])) as unknown as Response);
        const songs = await itunesProvider.catalog!.getArtistSongs!('262836961', 20, 0);
        expect(songs.items).toHaveLength(1);
    });

    it('offers no account writes through Omni, and is not a lyric source', () => {
        const song = normalizeItunesSong(track());
        expect(omni.canLikeSong(song)).toBe(false);
        expect(omni.canAddSongToPlaylist(song)).toBe(false);
        expect(omni.canCreatePlaylistForSong(song)).toBe(false);
        expect(omni.canSubscribeCollection({ providerId: 'itunes', type: 'playlist', id: '1', name: 'Chill', isOwned: false })).toBe(false);
        expect(getPlatformLyricSource('itunes')).toBeUndefined();
    });
});
