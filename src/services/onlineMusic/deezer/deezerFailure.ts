// src/services/onlineMusic/deezer/deezerFailure.ts
// What a Deezer request for a song or a collection that failed hands to the shared
// rules (services/onlineMusic/failure/). What Deezer's answers mean is said here only.
// The browser talks to the same-origin backend middle layer (`/api/deezer`, see
// deezerTransport.ts), so the HTTP sentences below are the meanings of that layer's
// answers, kept here so the mapping is written once and not invented per call site.
//
// Region: the shared `region-restricted` case shows "Plays on mainland China networks only"
// (`status.songRegionRestricted`) — the opposite of Deezer, which does not serve mainland
// China at all. A Deezer track with no preview therefore never names that case: it is
// `no-audio`, with `likelyCause: 'region'` when the track itself says `readable: false`,
// so the interface adds the "may be region-restricted" note instead of a wrong title.

import { OnlineProviderError } from '../../../types/onlineMusic';
import type { OnlineFailureDetail, OnlineFailureOperation } from '../../../types/onlineMusic';
import { DEEZER_API_BASE_MISSING } from './deezerTransport';

// No backend base is configured: Deezer cannot be used here at all.
const BASE_MISSING = DEEZER_API_BASE_MISSING;

const notReadable = (error: OnlineProviderError): boolean => {
    const cause = error.cause;
    return typeof cause === 'object' && cause !== null
        && (cause as { readable?: unknown }).readable === false;
};

export const describeDeezerFailure = (_operation: OnlineFailureOperation, error: unknown): OnlineFailureDetail | null => {
    // The browser's fetch never reached the backend: the network is down or the page is offline.
    if (error instanceof TypeError) return /fetch/i.test(error.message) ? { case: 'unreachable' } : null;
    if (!(error instanceof OnlineProviderError) || error.providerId !== 'deezer') return null;
    // No backend base is configured: Deezer cannot be used here at all.
    if (error.code === 'unavailable' && error.message === BASE_MISSING) return { case: 'not-configured' };
    // The request timed out with no answer: the backend or the network did not answer in time.
    if (error.code === 'network' && /timed out/i.test(error.message)) return { case: 'unreachable' };
    // No preview address for this track: the song cannot play here. When the track itself
    // says it is not readable, the interface may add that it may be region-restricted.
    if (error.code === 'not-playable') {
        return notReadable(error) ? { case: 'no-audio', likelyCause: 'region' } : { case: 'no-audio' };
    }
    // A status outside 2xx: the shared rules sort it (429 with a Retry-After wait is
    // "try again later", other 4xx is "the platform refused", 5xx is "unreachable").
    const status = /^Deezer HTTP (\d{3})$/.exec(error.message)?.[1];
    if (status) {
        return {
            httpStatus: Number(status),
            ...(error.retryAfterMs !== undefined ? { retryAfterMs: error.retryAfterMs } : {}),
        };
    }
    return null;
};
