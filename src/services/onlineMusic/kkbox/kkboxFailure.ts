// src/services/onlineMusic/kkbox/kkboxFailure.ts
// What a KKBOX request for a song or a collection that failed hands to the shared
// rules (services/onlineMusic/failure/). What KKBOX's answers mean is said here only.
// The browser talks to the same-origin backend middle layer (`/api/kkbox`, see
// kkboxTransport.ts), so the HTTP sentences below are the meanings of that layer's
// answers, kept here so the mapping is written once and not invented per call site.

import { OnlineProviderError } from '../../../types/onlineMusic';
import type { OnlineFailureDetail, OnlineFailureOperation } from '../../../types/onlineMusic';
import { KKBOX_API_BASE_MISSING } from './kkboxTransport';

// No backend base is configured: KKBOX cannot be used here at all.
const BASE_MISSING = KKBOX_API_BASE_MISSING;

export const describeKkboxFailure = (_operation: OnlineFailureOperation, error: unknown): OnlineFailureDetail | null => {
    // The browser's fetch never reached the backend: the network is down or the page is offline.
    if (error instanceof TypeError) return /fetch/i.test(error.message) ? { case: 'unreachable' } : null;
    if (!(error instanceof OnlineProviderError) || error.providerId !== 'kkbox') return null;
    // No backend base is configured: KKBOX cannot be used here at all.
    if (error.code === 'unavailable' && error.message === BASE_MISSING) return { case: 'not-configured' };
    // The request timed out with no answer: the backend or the network did not answer in time.
    if (error.code === 'network' && /timed out/i.test(error.message)) return { case: 'unreachable' };
    // A status outside 2xx: the shared rules sort it (429 with a Retry-After wait is
    // "try again later", other 4xx is "the platform refused", 5xx is "unreachable").
    const status = /^KKBOX HTTP (\d{3})$/.exec(error.message)?.[1];
    if (status) {
        return {
            httpStatus: Number(status),
            ...(error.retryAfterMs !== undefined ? { retryAfterMs: error.retryAfterMs } : {}),
        };
    }
    return null;
};
