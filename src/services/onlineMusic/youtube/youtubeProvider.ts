// src/services/onlineMusic/youtube/youtubeProvider.ts
// YouTube (youtube.com videos) provider: playback-first, no keyword search.
// Keyword search needs the YouTube Data API v3, which needs an API key: a key
// in the client would be exposed, and a server-side key needs a Serverless
// Function this project's Hobby plan has no room for (12 functions, all taken),
// and creating the key is a step for Ma himself in the Google Cloud console.
// So there is no `searchSongs` here: the capability is off, and calling it
// throws instead of pretending to search. What this provider does is play a
// video the listener pastes: `resolvePastedLink` reads the id out of a
// youtube.com / youtu.be link (or a bare id), asks YouTube's public oEmbed
// endpoint for its title, channel and cover — which only answers for videos
// embedding allows — and hands back a song. A video the oEmbed read refuses
// (401/403) is answered `not-embeddable`, never as a playable song: whether
// the refusal means embedding forbidden or a private video is not settled
// (public sources disagree), so the message says only that it cannot play
// here, never that it plays on YouTube. A video that does not exist is
// `not-found`. The song sounds in YouTube's official embed player
// (`youtubeEmbedPlayer.ts`): the `playback` member is detail-only (look a
// song up by id; `getAudioSource` returns null, the audio is never Folia's),
// and `externalPlayback` steers that player. No lyrics member: YouTube has no
// lyrics endpoint, so lyrics come from Folia's automatic matching against
// other sources, as for any provider without lyrics. No auth member: there is
// no sign-in, and no key or token ever enters the browser.

import type { UnifiedSong } from '../../../types';
import type { OnlineMusicProvider, SearchLinkPasteResolution } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';
import { createProviderSongMetadata } from '../../../utils/songMetadata';
import { getYoutubeTransportAvailability, requestYoutubeOembed } from './youtubeTransport';
import { describeYoutubeFailure } from './youtubeFailure';
import { normalizeYoutubeSong, youtubeVideoIdOf } from './youtubeNormalize';
import { isYoutubeMusicLink, isYoutubePlaylistLink, parseYoutubeLink, youtubeWatchUrl } from './youtubeLink';
import { youtubeExternalPlayback } from './youtubeEmbedPlayer';

// 按 id 查一首歌：查不到（400/404）回 null，不把“没有这首歌”报成请求失败；
// 被 oEmbed 拒绝（401/403）照常抛：这个视频在这里没有声音，失败分类会把它说成“这里没有声音”。
// `search.resolvePastedLink` 与 `playback.getSongDetail` 共用它。
const fetchYoutubeSongDetail = async (id: string): Promise<UnifiedSong | null> => {
    const videoId = parseYoutubeLink(id)?.videoId ?? null;
    if (!videoId) return null;
    try {
        return normalizeYoutubeSong(videoId, await requestYoutubeOembed(videoId));
    } catch (error) {
        if (error instanceof OnlineProviderError && (error.httpStatus === 400 || error.httpStatus === 404)) return null;
        throw error;
    }
};

export const youtubeProvider: OnlineMusicProvider = {
    id: 'youtube', displayName: 'YouTube', shortName: 'YouTube', shortNameKey: 'onlineProviderName.youtube',
    mark: { letter: 'Y', color: '#ff0000' },
    getAvailability: getYoutubeTransportAvailability,
    describeFailure: describeYoutubeFailure,
    capabilities: {
        search: false, linkPaste: true, playback: false, externalPlayback: true, lyrics: false,
        wordByWordLyrics: false, auth: false, userLibrary: false, playlists: false, albums: false,
        artists: false, recommendations: false, mutations: false,
    },
    // An embeddable video plays in full, free, in YouTube's official embed
    // player. A video embedding forbids never becomes a song, so no song of
    // this provider is ever stamped anything else.
    playbackStatus: 'free-full',
    normalizeSong: (raw) => {
        const record = (typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw as Record<string, unknown> : {});
        if (record.sourceRef && typeof record.sourceRef === 'object') {
            const song = raw as UnifiedSong;
            if (youtubeVideoIdOf(song)) return song;
        }
        const videoId = typeof record.videoId === 'string' ? record.videoId : '';
        return normalizeYoutubeSong(videoId, {
            title: typeof record.title === 'string' ? record.title : '',
            authorName: typeof record.author_name === 'string' ? record.author_name : '',
            authorUrl: typeof record.author_url === 'string' ? record.author_url : '',
            thumbnailUrl: typeof record.thumbnail_url === 'string' ? record.thumbnail_url : '',
        });
    },
    songMetadata: { getSongMetadata: createProviderSongMetadata },
    // The video's own page on YouTube: where a listener who cannot play it
    // here (or wants the video itself) goes. A page link, never an audio address.
    getSongPageUrl: (song) => {
        const videoId = youtubeVideoIdOf(song);
        return videoId ? youtubeWatchUrl(videoId) : null;
    },
    search: {
        // No keyword search in Folia: it needs the YouTube Data API v3 and an
        // API key Ma must create in the Google Cloud console (see the file
        // comment). omni never calls this — `capabilities.search` is false —
        // and a direct call is refused instead of returning an empty page that
        // would look like "nothing found".
        searchSongs() {
            return Promise.reject(new OnlineProviderError(
                'unsupported',
                'YouTube keyword search needs a Data API key: paste a video link instead',
                'youtube',
            ));
        },
        // 粘贴链接解析：视频链接或裸 id 取元数据后直接播（见粘贴框）；歌单链接只认出来、
        // 不打开；音乐服务的链接属于那个服务，不在这里认；不是链接也不是 id 的按“没有粘贴链接”回答。
        async resolvePastedLink(text): Promise<SearchLinkPasteResolution> {
            const parsed = parseYoutubeLink(text);
            if (!parsed) {
                // A link to the music service is checked first: its playlist
                // form also carries a `list=`, and it belongs to that service.
                if (isYoutubeMusicLink(text)) return { kind: 'unsupported', reason: 'youtube-music' };
                if (isYoutubePlaylistLink(text)) return { kind: 'unsupported', reason: 'unsupported-kind' };
                return { kind: 'unsupported', reason: 'no-link-or-id' };
            }
            try {
                const song = await fetchYoutubeSongDetail(parsed.videoId);
                if (!song) return { kind: 'unsupported', reason: 'not-found' };
                return { kind: 'track', song };
            } catch (error) {
                // The oEmbed read refused this video (401/403): it cannot play
                // here. What the refusal means — embedding forbidden, or a
                // private video — is not settled (public sources disagree),
                // so the answer says only that, never that it plays on YouTube.
                if (error instanceof OnlineProviderError && (error.httpStatus === 401 || error.httpStatus === 403)) {
                    return { kind: 'unsupported', reason: 'not-embeddable' };
                }
                throw error;
            }
        },
    },
    playback: {
        async getSongDetail(id) {
            return fetchYoutubeSongDetail(String(id));
        },
        // The audio sounds inside YouTube's own embed player: no address is
        // ever handed out, so there is none to return here.
        getAudioSource() {
            return Promise.resolve(null);
        },
    },
    externalPlayback: youtubeExternalPlayback,
};
