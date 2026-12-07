import { describe, expect, it } from 'vitest';
import { isYoutubeMusicLink, isYoutubePlaylistLink, isYoutubeVideoId, parseYoutubeLink, youtubeWatchUrl } from '@/services/onlineMusic/youtube/youtubeLink';

// The pasted-link parser: only the video id comes out, no request is sent.
describe('YouTube link parsing', () => {
    it('reads a bare video id', () => {
        expect(parseYoutubeLink('dQw4w9WgXcQ')).toEqual({ videoId: 'dQw4w9WgXcQ' });
        expect(isYoutubeVideoId('dQw4w9WgXcQ')).toBe(true);
        expect(isYoutubeVideoId('dQw4w9WgXc')).toBe(false);
        expect(isYoutubeVideoId('dQw4w9WgXcQ ')).toBe(false);
    });

    it('reads watch links, with extra parameters and the id not first', () => {
        expect(parseYoutubeLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toEqual({ videoId: 'dQw4w9WgXcQ' });
        expect(parseYoutubeLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL12345678901&index=2')).toEqual({ videoId: 'dQw4w9WgXcQ' });
        expect(parseYoutubeLink('https://www.youtube.com/watch?list=PL12345678901&v=dQw4w9WgXcQ')).toEqual({ videoId: 'dQw4w9WgXcQ' });
        expect(parseYoutubeLink('https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=42s')).toEqual({ videoId: 'dQw4w9WgXcQ' });
    });

    it('reads short, embed, shorts and live links', () => {
        expect(parseYoutubeLink('https://youtu.be/dQw4w9WgXcQ')).toEqual({ videoId: 'dQw4w9WgXcQ' });
        expect(parseYoutubeLink('https://youtu.be/dQw4w9WgXcQ?t=42')).toEqual({ videoId: 'dQw4w9WgXcQ' });
        expect(parseYoutubeLink('https://www.youtube.com/embed/dQw4w9WgXcQ')).toEqual({ videoId: 'dQw4w9WgXcQ' });
        expect(parseYoutubeLink('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toEqual({ videoId: 'dQw4w9WgXcQ' });
        expect(parseYoutubeLink('https://www.youtube.com/live/dQw4w9WgXcQ?feature=share')).toEqual({ videoId: 'dQw4w9WgXcQ' });
    });

    it('reads a link pasted among other words', () => {
        expect(parseYoutubeLink('listen to this https://youtu.be/dQw4w9WgXcQ it is great')).toEqual({ videoId: 'dQw4w9WgXcQ' });
    });

    it('does not read YouTube Music links: they belong to the ytm provider', () => {
        expect(parseYoutubeLink('https://music.youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
        expect(parseYoutubeLink('https://music.youtube.com/playlist?list=PL12345678901')).toBeNull();
    });

    it('does not read playlist links, other sites, or empty text', () => {
        expect(parseYoutubeLink('https://www.youtube.com/playlist?list=PL12345678901')).toBeNull();
        expect(parseYoutubeLink('https://www.youtube.com/watch?list=PL12345678901')).toBeNull();
        expect(parseYoutubeLink('https://example.com/watch?v=dQw4w9WgXcQ')).toBeNull();
        expect(parseYoutubeLink('hello')).toBeNull();
        expect(parseYoutubeLink('')).toBeNull();
        expect(parseYoutubeLink('   ')).toBeNull();
    });

    it('recognises YouTube Music links apart, for the "use the YouTube Music entry" answer', () => {
        expect(isYoutubeMusicLink('https://music.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(true);
        expect(isYoutubeMusicLink('https://music.youtube.com/playlist?list=PL12345678901')).toBe(true);
        expect(isYoutubeMusicLink('listen to this https://music.youtube.com/watch?v=dQw4w9WgXcQ please')).toBe(true);
        expect(isYoutubeMusicLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(false);
        expect(isYoutubeMusicLink('https://youtu.be/dQw4w9WgXcQ')).toBe(false);
        expect(isYoutubeMusicLink('hello')).toBe(false);
    });

    it('recognises playlist links apart, for the "unsupported kind" answer', () => {
        expect(isYoutubePlaylistLink('https://www.youtube.com/playlist?list=PL12345678901')).toBe(true);
        expect(isYoutubePlaylistLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL12345678901')).toBe(true);
        expect(isYoutubePlaylistLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(false);
        expect(isYoutubePlaylistLink('dQw4w9WgXcQ')).toBe(false);
    });

    it('does not call a list= on another site a YouTube playlist link', () => {
        expect(isYoutubePlaylistLink('https://example.com/watch?list=PL12345678901')).toBe(false);
        expect(isYoutubePlaylistLink('have a look list=PL12345678901')).toBe(false);
        expect(isYoutubePlaylistLink('https://example.com/?list=PL12345678901&v=dQw4w9WgXcQ')).toBe(false);
        // A YouTube Music playlist is a music link, not a YouTube playlist link.
        expect(isYoutubePlaylistLink('https://music.youtube.com/playlist?list=PL12345678901')).toBe(false);
    });

    it('builds the official watch page for a video', () => {
        expect(youtubeWatchUrl('dQw4w9WgXcQ')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    });
});
