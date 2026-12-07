import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OnlineProviderError } from '@/types/onlineMusic';
import { youtubeProvider } from '@/services/onlineMusic/youtube/youtubeProvider';
import { omni } from '@/services/onlineMusic/omni';
import { getPlaybackStatus, getSongTag } from '@/services/onlineMusic/songAvailability';
import { normalizeYoutubeSong } from '@/services/onlineMusic/youtube/youtubeNormalize';

// The YouTube provider: playback-first, no keyword search. Every call is a
// mocked fetch, never a real request and never a real key (oEmbed needs none).
describe('YouTube provider', () => {
    const oembedBody = {
        title: 'Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)',
        author_name: 'Rick Astley',
        author_url: 'https://www.youtube.com/@RickAstleyYT',
        thumbnail_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
    };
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

    it('declares link-paste + external playback, no keyword search, no lyrics, no auth', () => {
        expect(youtubeProvider.id).toBe('youtube');
        expect(youtubeProvider.capabilities).toMatchObject({
            search: false, linkPaste: true, playback: false, externalPlayback: true,
            lyrics: false, wordByWordLyrics: false, auth: false, userLibrary: false,
            playlists: false, albums: false, artists: false, recommendations: false, mutations: false,
        });
        expect(youtubeProvider.playbackStatus).toBe('free-full');
        expect(youtubeProvider.lyrics).toBeUndefined();
        expect(youtubeProvider.auth).toBeUndefined();
        expect(youtubeProvider.externalPlayback).toBeDefined();
        expect(youtubeProvider.shortNameKey).toBe('onlineProviderName.youtube');
    });

    it('is always available, is listed as a link-paste source, and shows up in the provider list', () => {
        expect(youtubeProvider.getAvailability?.()).toEqual({ configured: true });
        expect(omni.isLinkPasteProvider('youtube')).toBe(true);
        const summary = omni.getProviderSummaries().find(item => item.providerId === 'youtube');
        expect(summary?.availability).toEqual({ configured: true });
        expect(summary?.linkPaste).toBe(true);
        expect(summary?.search).toBe(false);
        expect(summary?.requiresAccount).toBe(false);
    });

    it('resolves a pasted link into a video song, labelled VIDEO and free-full', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, oembedBody) as unknown as Response);
        const resolution = await youtubeProvider.search!.resolvePastedLink!('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
        expect(resolution.kind).toBe('track');
        if (resolution.kind !== 'track') return;
        expect(resolution.song.id).toBe('dQw4w9WgXcQ');
        expect(resolution.song.isVideo).toBe(true);
        expect(getPlaybackStatus(resolution.song)).toBe('free-full');
        // The row tag reads "MV" for a video: never a pure-audio track.
        expect(getSongTag(resolution.song, {
            unavailable: 'Unavailable',
            video: 'MV',
            playbackStatus: { 'free-full': 'Full track' },
        })).toBe('MV');
    });

    it('answers a non-embeddable video as not-embeddable, never as a playable song', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(401, {}) as unknown as Response);
        const resolution = await youtubeProvider.search!.resolvePastedLink!('https://youtu.be/dQw4w9WgXcQ');
        expect(resolution).toEqual({ kind: 'unsupported', reason: 'not-embeddable' });
        // 403 answers the same way: whether it means embedding refused or a
        // private video is not settled, so both stay one reason.
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(403, {}) as unknown as Response);
        expect(await youtubeProvider.search!.resolvePastedLink!('https://youtu.be/dQw4w9WgXcQ'))
            .toEqual({ kind: 'unsupported', reason: 'not-embeddable' });
    });

    it('answers a YouTube Music link as a YouTube Music link, not as an empty paste', async () => {
        expect(await youtubeProvider.search!.resolvePastedLink!('https://music.youtube.com/watch?v=dQw4w9WgXcQ'))
            .toEqual({ kind: 'unsupported', reason: 'youtube-music' });
        expect(await youtubeProvider.search!.resolvePastedLink!('https://music.youtube.com/playlist?list=PL12345678901'))
            .toEqual({ kind: 'unsupported', reason: 'youtube-music' });
        expect(vi.mocked(fetch).mock.calls).toHaveLength(0);
    });

    it('answers a missing video as not-found, a playlist as unsupported-kind, and garbage as no link', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(400, {}) as unknown as Response);
        expect(await youtubeProvider.search!.resolvePastedLink!('dQw4w9WgXcQ'))
            .toEqual({ kind: 'unsupported', reason: 'not-found' });
        expect(await youtubeProvider.search!.resolvePastedLink!('https://www.youtube.com/playlist?list=PL12345678901'))
            .toEqual({ kind: 'unsupported', reason: 'unsupported-kind' });
        expect(await youtubeProvider.search!.resolvePastedLink!('hello there'))
            .toEqual({ kind: 'unsupported', reason: 'no-link-or-id' });
        expect(vi.mocked(fetch).mock.calls).toHaveLength(1);
    });

    it('refuses keyword search instead of pretending to search', async () => {
        await expect(youtubeProvider.search!.searchSongs('周杰伦', 20, 0)).rejects.toMatchObject({
            code: 'unsupported',
        });
        // omni never calls it either: the capability gate answers an empty page.
        const page = await omni.searchProviderSongs('youtube', '周杰伦', { limit: 20, offset: 0 });
        expect(page.items).toEqual([]);
        expect(vi.mocked(fetch).mock.calls).toHaveLength(0);
    });

    it('looks a song up by id, and answers a missing id with null', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, oembedBody) as unknown as Response);
        const song = await youtubeProvider.playback!.getSongDetail('dQw4w9WgXcQ');
        expect(song?.name).toContain('Never Gonna Give You Up');
        expect(song?.isVideo).toBe(true);

        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(404, {}) as unknown as Response);
        expect(await youtubeProvider.playback!.getSongDetail('dQw4w9WgXcQ')).toBeNull();
    });

    it('hands out no audio address: the sound stays in YouTube’s own player', async () => {
        const song = normalizeYoutubeSong('dQw4w9WgXcQ', {
            title: oembedBody.title,
            authorName: oembedBody.author_name,
            authorUrl: oembedBody.author_url,
            thumbnailUrl: oembedBody.thumbnail_url,
        });
        await expect(youtubeProvider.playback!.getAudioSource(song, 'standard')).resolves.toBeNull();
    });

    it('never starts a song stamped official-redirect or unavailable', () => {
        const song = normalizeYoutubeSong('dQw4w9WgXcQ', {
            title: oembedBody.title,
            authorName: oembedBody.author_name,
            authorUrl: oembedBody.author_url,
            thumbnailUrl: oembedBody.thumbnail_url,
        });
        expect(youtubeProvider.externalPlayback?.canPlay?.(song)).toBe(true);
        expect(youtubeProvider.externalPlayback?.canPlayFullTrack?.(song)).toBe(true);
        const redirect = {
            ...song,
            sourceRef: { kind: 'online' as const, providerId: 'youtube' as const, mediaId: 'dQw4w9WgXcQ', playbackStatus: 'official-redirect' as const },
        };
        expect(youtubeProvider.externalPlayback?.canPlay?.(redirect)).toBe(false);
        expect(youtubeProvider.externalPlayback?.canPlayFullTrack?.(redirect)).toBe(false);
    });

    it('links a song out to its official watch page', () => {
        const song = normalizeYoutubeSong('dQw4w9WgXcQ', {
            title: oembedBody.title,
            authorName: oembedBody.author_name,
            authorUrl: oembedBody.author_url,
            thumbnailUrl: oembedBody.thumbnail_url,
        });
        expect(youtubeProvider.getSongPageUrl?.(song)).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
        expect(omni.getSongPageUrl(song)).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    });

    it('throws for a non-embeddable detail read instead of inventing the song', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(401, {}) as unknown as Response);
        const thrown = await youtubeProvider.playback!.getSongDetail('dQw4w9WgXcQ').catch(error => error);
        expect(thrown).toBeInstanceOf(OnlineProviderError);
        expect((thrown as OnlineProviderError).httpStatus).toBe(401);
    });
});
