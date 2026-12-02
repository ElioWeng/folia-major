import { describe, expect, it } from 'vitest';
import { OnlineProviderError } from '@/types/onlineMusic';
import { describeItunesFailure } from '@/services/onlineMusic/itunes/itunesFailure';

// What an iTunes failure means, in the shared cases.
describe('iTunes failure classification', () => {
    it('calls a failed fetch unreachable, and a timed-out request unreachable', () => {
        expect(describeItunesFailure('collection', new TypeError('fetch failed'))).toEqual({ case: 'unreachable' });
        expect(describeItunesFailure('collection', new TypeError('something else'))).toBeNull();
        expect(describeItunesFailure(
            'audio',
            new OnlineProviderError('network', 'iTunes request timed out', 'itunes'),
        )).toEqual({ case: 'unreachable' });
    });

    it('calls a track without a preview no-audio', () => {
        expect(describeItunesFailure(
            'audio',
            new OnlineProviderError('not-playable', 'iTunes returned no preview for this track', 'itunes'),
        )).toEqual({ case: 'no-audio' });
    });

    it('hands an HTTP status to the shared rules, with the Retry-After wait where given', () => {
        const limited = new OnlineProviderError('unavailable', 'iTunes HTTP 429', 'itunes', undefined, 429, 5000);
        expect(describeItunesFailure('collection', limited)).toEqual({ httpStatus: 429, retryAfterMs: 5000 });
        expect(describeItunesFailure(
            'collection',
            new OnlineProviderError('network', 'iTunes HTTP 503', 'itunes', undefined, 503),
        )).toEqual({ httpStatus: 503 });
    });

    it('ignores errors from other providers, and unknown iTunes errors', () => {
        expect(describeItunesFailure(
            'collection',
            new OnlineProviderError('network', 'Deezer HTTP 503', 'deezer', undefined, 503),
        )).toBeNull();
        expect(describeItunesFailure('collection', new Error('boom'))).toBeNull();
        expect(describeItunesFailure('collection', undefined)).toBeNull();
    });
});
