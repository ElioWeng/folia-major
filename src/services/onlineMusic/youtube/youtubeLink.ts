// src/services/onlineMusic/youtube/youtubeLink.ts
// A pasted YouTube video link (or a bare video id) recognised, nothing else: only the
// video id is taken out, no request is sent here. The music service's links
// (music.youtube.com) are deliberately not recognised: they belong to that
// service's own provider, not to this one.
// A playlist link has no single video in it, so it is recognised apart as a playlist,
// for the caller to answer "unsupported kind" instead of "no link".

/** A YouTube video id: 11 characters of letters, digits, `_` or `-`. */
export const YOUTUBE_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

/** Whether `value` is a bare YouTube video id. */
export const isYoutubeVideoId = (value: string): boolean => YOUTUBE_VIDEO_ID_PATTERN.test(value);

/** The watch page of a video: the official page a song links out to. */
export const youtubeWatchUrl = (videoId: string): string => `https://www.youtube.com/watch?v=${videoId}`;

export interface YoutubeLinkRef {
    videoId: string;
}

// `v=` may carry more than the id (an id with junk after it is not an id); the same
// for the path of a short link. The hosts are the video site's own: youtube.com,
// www.youtube.com, m.youtube.com, youtu.be. A `/shorts/` or `/live/` path is the
// same video in another player, so it is read too.
const WATCH_URL_PATTERN = /^(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/(?:watch|embed|v|shorts|live)\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/i;
const WATCH_QUERY_PATTERN = /^(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/watch\?(?:[^#]*?&)?v=([A-Za-z0-9_-]{11})(?:[&#]|$)/i;
const SHORT_URL_PATTERN = /^(?:https?:\/\/)?youtu\.be\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/i;

/** From pasted text, the video it names, or null where it names none. */
export const parseYoutubeLink = (text: string): YoutubeLinkRef | null => {
    const trimmed = text.trim();
    if (!trimmed) return null;
    if (isYoutubeVideoId(trimmed)) return { videoId: trimmed };
    // A whole paste may hold a link among other words: only the first link-shaped
    // token is read, and only when it is a YouTube video link.
    for (const token of trimmed.split(/\s+/)) {
        const match = WATCH_URL_PATTERN.exec(token)
            ?? WATCH_QUERY_PATTERN.exec(token)
            ?? SHORT_URL_PATTERN.exec(token);
        if (match?.[1]) return { videoId: match[1] };
    }
    return null;
};

/** Whether the text is a YouTube playlist link: a link of a kind Folia does not open. */
export const isYoutubePlaylistLink = (text: string): boolean => {
    // Each token is read on its own, anchored to the video site's own hosts:
    // an unanchored host match would also catch music.youtube.com, and a
    // `list=` on any other site is not a YouTube playlist.
    const YOUTUBE_PLAYLIST_PATTERN = /^(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/playlist(?:[/?#]|$)/i;
    const YOUTUBE_LIST_PATTERN = /^(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/\S*[?&]list=[A-Za-z0-9_-]+/i;
    const SHORT_LIST_PATTERN = /^(?:https?:\/\/)?youtu\.be\/\S*[?&]list=[A-Za-z0-9_-]+/i;
    return text.trim().split(/\s+/).some(token => (
        YOUTUBE_PLAYLIST_PATTERN.test(token) || YOUTUBE_LIST_PATTERN.test(token) || SHORT_LIST_PATTERN.test(token)
    ));
};

/** Whether the text holds a link to the music service: it belongs to that service's own provider, not to this one. */
export const isYoutubeMusicLink = (text: string): boolean => (
    text.trim().split(/\s+/).some(token => /^(?:https?:\/\/)?music\.youtube\.com(?:[/?#]|$)/i.test(token))
);
