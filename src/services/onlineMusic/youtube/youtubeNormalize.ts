// src/services/onlineMusic/youtube/youtubeNormalize.ts
// An oEmbed answer turned into a song. The video id is the song's id and its
// mediaId (the two never differ here). The song is a VIDEO, never a pure-audio
// track: `isVideo` is set, so the row tag reads "MV" and nothing presents it as
// an audio track. The title is kept whole as the song's name: oEmbed gives one
// title string ("Artist - Title (Official Video)"), and splitting an artist off
// it would guess. The channel is the artist. The cover is the thumbnail oEmbed
// gives (hqdefault, 480x360): the only cover the endpoint publishes, not a
// larger one guessed from the id's address. The length is unknown until the
// player itself reports it, so `durationMs` is 0: the external player's status
// fills the duration in once it has the video, and 0 never pretends a length.
// `playbackStatus` is stamped on the song itself: an oEmbed answer only comes
// back for a video embedding allows, so a song built here plays in full, free,
// in Folia's official embed player. A video embedding forbids never becomes a
// song (see `youtubeProvider.ts`).

import type { UnifiedSong } from '../../../types';
import { OnlineProviderError } from '../../../types/onlineMusic';
import type { SongResult } from '../../../types';
import { getPlaybackSourceRef } from '../../../utils/appPlaybackGuards';
import { isYoutubeVideoId, youtubeWatchUrl } from './youtubeLink';
import type { YoutubeOembedResponse } from './youtubeTransport';

/** The video id of a YouTube song, or null where the song is not one. Only the
 * song's own sourceRef says so: a bare id proves nothing, since YouTube
 * Music's ids are video ids too. */
export const youtubeVideoIdOf = (song: SongResult): string | null => {
    const sourceRef = getPlaybackSourceRef(song);
    if (sourceRef.kind === 'online' && sourceRef.providerId === 'youtube') {
        return isYoutubeVideoId(sourceRef.mediaId) ? sourceRef.mediaId : null;
    }
    return null;
};

export const normalizeYoutubeSong = (videoId: string, oembed: YoutubeOembedResponse): UnifiedSong => {
    if (!isYoutubeVideoId(videoId)) {
        throw new OnlineProviderError('invalid-response', 'YouTube video ID is missing', 'youtube');
    }
    const title = oembed.title.trim();
    if (!title) {
        throw new OnlineProviderError('invalid-response', 'YouTube video has no title', 'youtube');
    }
    const artistName = oembed.authorName.trim();
    const artistId = oembed.authorUrl.trim();
    return {
        id: videoId,
        name: title,
        // The length is unknown until the player reports it (see the file comment).
        durationMs: 0,
        artists: artistName ? [{ id: artistId || artistName, name: artistName }] : [],
        // A video has no album: only its cover rides here, and no album id is
        // invented, so the interface never treats it as an openable album.
        album: { id: '', name: '', coverUrl: oembed.thumbnailUrl },
        isVideo: true,
        sourceRef: {
            kind: 'online',
            providerId: 'youtube',
            mediaId: videoId,
            playbackStatus: 'free-full',
            providerData: { pageUrl: youtubeWatchUrl(videoId) },
        },
    };
};
