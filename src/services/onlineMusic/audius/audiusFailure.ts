// src/services/onlineMusic/audius/audiusFailure.ts
// What an Audius request for a song or a collection that failed hands to the shared
// rules (services/onlineMusic/failure/). What Audius's answers mean is said here only.
// The browser talks to the public API directly (`https://api.audius.co/v1`, see
// audiusTransport.ts), so the HTTP sentences below are the meanings of that API's
// answers, kept here so the mapping is written once and not invented per call site.

import { OnlineProviderError } from '../../../types/onlineMusic';
import type { OnlineFailureDetail, OnlineFailureOperation } from '../../../types/onlineMusic';

export const describeAudiusFailure = (_operation: OnlineFailureOperation, error: unknown): OnlineFailureDetail | null => {
    // The browser's fetch never reached the API: the network is down or the page is offline.
    if (error instanceof TypeError) return /fetch/i.test(error.message) ? { case: 'unreachable' } : null;
    if (!(error instanceof OnlineProviderError) || error.providerId !== 'audius') return null;
    // The request timed out with no answer: the backend or the network did not answer in time.
    if (error.code === 'network' && /timed out/i.test(error.message)) return { case: 'unreachable' };
    // No playable stream address for this track: the song cannot play here
    // (not streamable, stream-gated, or deleted upstream).
    if (error.code === 'not-playable') return { case: 'no-audio' };
    // A status outside 2xx: the shared rules sort it (429 with a Retry-After wait is
    // "try again later", other 4xx is "the platform refused", 5xx is "unreachable").
    const status = /^Audius HTTP (\d{3})$/.exec(error.message)?.[1];
    if (status) {
        return {
            httpStatus: Number(status),
            ...(error.retryAfterMs !== undefined ? { retryAfterMs: error.retryAfterMs } : {}),
        };
    }
    return null;
};
