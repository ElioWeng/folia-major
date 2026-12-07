// src/services/onlineMusic/youtube/youtubeTransport.ts
// YouTube's raw requests: one public endpoint, the oEmbed read, called straight from
// the browser. No key, no sign-in, no backend: oEmbed is YouTube's own public,
// keyless endpoint, and its answers echo the page's Origin
// (`Access-Control-Allow-Origin`, verified live 2026-12-07), so the browser reads
// them cross-origin. Only this file touches youtube.com; everything else goes
// through omni. No audio is fetched here and no stream address is ever derived:
// the video sounds inside YouTube's own embed player (`youtubeEmbedPlayer.ts`).
//
// What the endpoint says about a video:
// - 200: the video exists and embedding it is allowed; the answer carries its
//   title, channel and cover, which is all a song needs.
// - 401/403: the oEmbed read refused this video. What the refusal means is
//   not settled: one public source reads 401 as embedding forbidden and 403
//   as private, another reads 401 as private, and a third does not separate
//   them at all — so no code is claimed to mean either one. That is a fact
//   about this video, not a failure of the request: the caller reports it as
//   "cannot play here" and never shows the video as playable.
// - 400/404: no such video (a wrong id, a removed or private video).
// The live 401 case has not been observed with a known public video id (every
// well-known id tried on 2026-12-07 answers 200; the 400s were wrong ids from
// memory), so the 401 path is covered by mocked tests, and the player itself
// reports embedding-disabled videos at runtime (error 101/150, see
// `youtubeEmbedPlayer.ts`) as a second gate.

import { OnlineProviderError } from '../../../types/onlineMusic';
import type { ProviderAvailability } from '../../../types/onlineMusic';
import { youtubeWatchUrl } from './youtubeLink';

/** YouTube's public oEmbed endpoint: keyless, no sign-in. */
export const YOUTUBE_OEMBED_ENDPOINT = 'https://www.youtube.com/oembed';

/** One oEmbed request may take 15 seconds. */
const REQUEST_TIMEOUT_MS = 15_000;

/** The fields of an oEmbed answer a song is built from. */
export interface YoutubeOembedResponse {
    title: string;
    authorName: string;
    authorUrl: string;
    thumbnailUrl: string;
}

const textField = (value: unknown): string => (typeof value === 'string' ? value : '');

// Turns a non-2xx answer into an OnlineProviderError. 429 carries the wait the
// endpoint asks for; 401/403 is the video refusing the read — embedding
// forbidden or private, the two are not separated here — never a sign-in
// (YouTube has no sign-in here); other 4xx is a wrong id; 5xx is unreachable.
const toYoutubeHttpError = (response: Response): OnlineProviderError => {
    const message = `YouTube HTTP ${response.status}`;
    if (response.status === 429) {
        const raw = response.headers.get('Retry-After')?.trim() ?? '';
        const ms = /^\d+$/.test(raw) ? Number(raw) * 1000 : undefined;
        return new OnlineProviderError('unavailable', message, 'youtube', undefined, 429, ms);
    }
    if (response.status === 401 || response.status === 403) {
        return new OnlineProviderError('unavailable', message, 'youtube', undefined, response.status);
    }
    if (response.status >= 500) {
        return new OnlineProviderError('network', message, 'youtube', undefined, response.status);
    }
    return new OnlineProviderError('invalid-response', message, 'youtube', undefined, response.status);
};

// Reads one video's oEmbed answer: its title, channel and cover. Throws on a
// non-2xx answer (the caller sorts 400/404 "no such video" from 401/403 "cannot
// play here"); throws 'invalid-response' where the answer has no usable title.
export const requestYoutubeOembed = async (videoId: string): Promise<YoutubeOembedResponse> => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
        const url = `${YOUTUBE_OEMBED_ENDPOINT}?url=${encodeURIComponent(youtubeWatchUrl(videoId))}&format=json`;
        response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    } catch (error) {
        if (controller.signal.aborted) {
            throw new OnlineProviderError('network', 'YouTube oEmbed request timed out', 'youtube');
        }
        throw new OnlineProviderError('network', 'YouTube oEmbed request failed', 'youtube', error);
    } finally {
        clearTimeout(timeout);
    }
    if (!response.ok) throw toYoutubeHttpError(response);
    let payload: unknown;
    try {
        payload = await response.json();
    } catch (error) {
        throw new OnlineProviderError('invalid-response', 'YouTube oEmbed returned an unreadable body', 'youtube', error);
    }
    if (typeof payload !== 'object' || payload === null) {
        throw new OnlineProviderError('invalid-response', 'YouTube oEmbed returned no video', 'youtube');
    }
    const record = payload as Record<string, unknown>;
    const title = textField(record.title).trim();
    if (!title) {
        throw new OnlineProviderError('invalid-response', 'YouTube oEmbed returned a video without a title', 'youtube');
    }
    return {
        title,
        authorName: textField(record.author_name).trim(),
        authorUrl: textField(record.author_url).trim(),
        thumbnailUrl: textField(record.thumbnail_url).trim(),
    };
};

// No key, no sign-in, no backend to configure: the browser talks to the public
// oEmbed endpoint directly, so YouTube is always available here.
export const getYoutubeTransportAvailability = (): ProviderAvailability => ({ configured: true });
