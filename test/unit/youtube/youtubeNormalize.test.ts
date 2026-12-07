import { describe, expect, it } from 'vitest';
import { normalizeYoutubeSong, youtubeVideoIdOf } from '@/services/onlineMusic/youtube/youtubeNormalize';
import type { YoutubeOembedResponse } from '@/services/onlineMusic/youtube/youtubeTransport';

// The oEmbed answer turned into a song: the shape is the Rick Astley video's
// real oEmbed answer (read live 2026-12-07).
const oembed = (): YoutubeOembedResponse => ({
    title: 'Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)',
    authorName: 'Rick Astley',
    authorUrl: 'https://www.youtube.com/@RickAstleyYT',
    thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
});

describe('YouTube song normalisation', () => {
    it('keeps the title whole and names the channel as the artist', () => {
        const song = normalizeYoutubeSong('dQw4w9WgXcQ', oembed());
        expect(song.id).toBe('dQw4w9WgXcQ');
        expect(song.name).toBe('Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)');
        expect(song.artists).toEqual([{ id: 'https://www.youtube.com/@RickAstleyYT', name: 'Rick Astley' }]);
        expect(song.album.coverUrl).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
        expect(song.album.id).toBe('');
        expect(song.album.name).toBe('');
    });

    it('marks the song as a video, never a pure-audio track, with a free-full stamp', () => {
        const song = normalizeYoutubeSong('dQw4w9WgXcQ', oembed());
        expect(song.isVideo).toBe(true);
        expect(song.sourceRef).toEqual({
            kind: 'online',
            providerId: 'youtube',
            mediaId: 'dQw4w9WgXcQ',
            playbackStatus: 'free-full',
            providerData: { pageUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
        });
    });

    it('leaves the length unknown (0) until the player reports it', () => {
        expect(normalizeYoutubeSong('dQw4w9WgXcQ', oembed()).durationMs).toBe(0);
    });

    it('copes with a channel without a name or a cover', () => {
        const song = normalizeYoutubeSong('dQw4w9WgXcQ', { title: 'Untitled', authorName: '', authorUrl: '', thumbnailUrl: '' });
        expect(song.artists).toEqual([]);
        expect(song.album.coverUrl).toBe('');
    });

    it('refuses a bad video id or an empty title instead of inventing a song', () => {
        expect(() => normalizeYoutubeSong('short', oembed())).toThrow('YouTube video ID is missing');
        expect(() => normalizeYoutubeSong('dQw4w9WgXcQ', { ...oembed(), title: '   ' })).toThrow('YouTube video has no title');
    });

    it('reads the video id back off a YouTube song, and nothing off another song', () => {
        const song = normalizeYoutubeSong('dQw4w9WgXcQ', oembed());
        expect(youtubeVideoIdOf(song)).toBe('dQw4w9WgXcQ');
        expect(youtubeVideoIdOf({ ...song, sourceRef: { kind: 'online', providerId: 'ytm', mediaId: 'dQw4w9WgXcQ' } })).toBeNull();
    });
});
