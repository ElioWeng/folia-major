import { describe, expect, it } from 'vitest';
import { OnlineProviderError } from '@/types/onlineMusic';
import { describeAudiusFailure } from '@/services/onlineMusic/audius/audiusFailure';

// What an Audius failure means, in the shared cases.
describe('Audius failure classification', () => {
    it('calls a failed fetch unreachable', () => {
        expect(describeAudiusFailure('collection', new TypeError('fetch failed'))).toEqual({ case: 'unreachable' });
        expect(describeAudiusFailure('collection', new TypeError('something else'))).toBeNull();
    });

    it('calls a timed-out request unreachable, and a track without audio no-audio', () => {
        expect(describeAudiusFailure(
            'audio',
            new OnlineProviderError('network', 'Audius request timed out: track_detail', 'audius'),
        )).toEqual({ case: 'unreachable' });
        expect(describeAudiusFailure(
            'audio',
            new OnlineProviderError('not-playable', 'Audius returned no stream address for this track', 'audius'),
        )).toEqual({ case: 'no-audio' });
    });

    it('hands an HTTP status to the shared rules, with the Retry-After wait where given', () => {
        const limited = new OnlineProviderError('unavailable', 'Audius HTTP 429', 'audius', undefined, 429, 5000);
        expect(describeAudiusFailure('collection', limited)).toEqual({ httpStatus: 429, retryAfterMs: 5000 });
        expect(describeAudiusFailure(
            'collection',
            new OnlineProviderError('network', 'Audius HTTP 503', 'audius', undefined, 503),
        )).toEqual({ httpStatus: 503 });
    });

    it('ignores errors from other providers, and unknown Audius errors', () => {
        expect(describeAudiusFailure(
            'collection',
            new OnlineProviderError('network', 'Deezer HTTP 503', 'deezer', undefined, 503),
        )).toBeNull();
        expect(describeAudiusFailure('collection', new Error('boom'))).toBeNull();
        expect(describeAudiusFailure('collection', undefined)).toBeNull();
    });
});
