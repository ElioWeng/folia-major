// src/services/onlineMusic/youtube/youtubeFailure.ts
// What a YouTube request that failed hands to the shared rules
// (services/onlineMusic/failure/). What YouTube's answers mean is said here only.
//
// An oEmbed 401/403 is the video refusing the read — embedding forbidden or
// private, the two are not separated here — never a sign-in: YouTube has no
// sign-in here, and the paste flow already answers that case as "cannot play
// here" without throwing. Where such an answer reaches a detail or play call
// instead, it is `no-audio`: this video has no sound in Folia. A player
// error 101/150 is the same fact reported at runtime (the video's owner
// forbids embedding): also `no-audio`, never a sign-in or a retry.

import { OnlineProviderError } from '../../../types/onlineMusic';
import type { OnlineFailureDetail, OnlineFailureOperation } from '../../../types/onlineMusic';

/** The player errors that mean embedding is forbidden (101/150). */
const EMBEDDING_REFUSED = new Set([101, 150]);

export const describeYoutubeFailure = (_operation: OnlineFailureOperation, error: unknown): OnlineFailureDetail | null => {
    // The browser's fetch never reached YouTube: the network is down or the page is offline.
    if (error instanceof TypeError) return /fetch/i.test(error.message) ? { case: 'unreachable' } : null;
    if (!(error instanceof OnlineProviderError) || error.providerId !== 'youtube') return null;
    // The request timed out with no answer: YouTube or the network did not answer in time.
    if (error.code === 'network' && /timed out/i.test(error.message)) return { case: 'unreachable' };
    // The video refuses the read, at the oEmbed read (401/403) or in the player
    // itself (101/150): this video has no sound in Folia.
    if (error.httpStatus === 401 || error.httpStatus === 403) return { case: 'no-audio' };
    const playerError = /^YouTube player error (\d+)$/.exec(error.message)?.[1];
    if (playerError && EMBEDDING_REFUSED.has(Number(playerError))) return { case: 'no-audio' };
    // A status outside 2xx: the shared rules sort it (429 with a Retry-After wait is
    // "try again later", other 4xx is "the platform refused", 5xx is "unreachable").
    const status = /^YouTube HTTP (\d{3})$/.exec(error.message)?.[1];
    if (status) {
        return {
            httpStatus: Number(status),
            ...(error.retryAfterMs !== undefined ? { retryAfterMs: error.retryAfterMs } : {}),
        };
    }
    return null;
};
