import { describe, expect, it } from 'vitest';
import { OnlineProviderError } from '@/types/onlineMusic';
import { describeKkboxFailure } from '@/services/onlineMusic/kkbox/kkboxFailure';
import { KKBOX_API_BASE_MISSING } from '@/services/onlineMusic/kkbox/kkboxTransport';

// What a failed KKBOX request means, before the shared rules sort it: only the
// facts the transport actually carries are read here.
describe('KKBOX failure classification', () => {
    it('names a missing backend base as not-configured', () => {
        expect(describeKkboxFailure('collection', new OnlineProviderError('unavailable', KKBOX_API_BASE_MISSING, 'kkbox')))
            .toEqual({ case: 'not-configured' });
    });

    it('names a dropped connection and a timed-out request as unreachable', () => {
        expect(describeKkboxFailure('audio', new TypeError('Failed to fetch'))).toEqual({ case: 'unreachable' });
        expect(describeKkboxFailure('audio', new OnlineProviderError('network', 'KKBOX request timed out: search', 'kkbox')))
            .toEqual({ case: 'unreachable' });
        expect(describeKkboxFailure('audio', new TypeError('something else'))).toBeNull();
    });

    it('hands an HTTP status through for the shared rules to sort, keeping the Retry-After wait', () => {
        expect(describeKkboxFailure('collection', new OnlineProviderError('unavailable', 'KKBOX HTTP 429', 'kkbox', undefined, 429, 5000)))
            .toEqual({ httpStatus: 429, retryAfterMs: 5000 });
        expect(describeKkboxFailure('collection', new OnlineProviderError('unavailable', 'KKBOX HTTP 401', 'kkbox', undefined, 401)))
            .toEqual({ httpStatus: 401 });
        expect(describeKkboxFailure('audio', new OnlineProviderError('network', 'KKBOX HTTP 503', 'kkbox', undefined, 503)))
            .toEqual({ httpStatus: 503 });
    });

    it('says nothing about errors that are not KKBOX errors', () => {
        expect(describeKkboxFailure('audio', new OnlineProviderError('network', 'KKBOX request failed: search', 'qq'))).toBeNull();
        expect(describeKkboxFailure('audio', new Error('plain error'))).toBeNull();
        expect(describeKkboxFailure('audio', new OnlineProviderError('network', 'KKBOX request failed: search', 'kkbox'))).toBeNull();
    });
});
