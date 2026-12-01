import { describe, expect, it } from 'vitest';
import { OnlineProviderError } from '@/types/onlineMusic';
import { describeDeezerFailure } from '@/services/onlineMusic/deezer/deezerFailure';
import { DEEZER_API_BASE_MISSING } from '@/services/onlineMusic/deezer/deezerTransport';

// What a Deezer failure means, in the shared vocabulary. The browser talks to the
// same-origin middle layer, so the HTTP sentences below are that layer's answers.
describe('Deezer failure classification', () => {
    it('treats a dropped fetch as unreachable', () => {
        expect(describeDeezerFailure('audio', new TypeError('Failed to fetch'))).toEqual({ case: 'unreachable' });
        expect(describeDeezerFailure('audio', new TypeError('something else'))).toBeNull();
    });

    it('says not-configured where the backend base is missing', () => {
        expect(describeDeezerFailure(
            'audio',
            new OnlineProviderError('unavailable', DEEZER_API_BASE_MISSING, 'deezer'),
        )).toEqual({ case: 'not-configured' });
    });

    it('treats a timed-out request as unreachable', () => {
        expect(describeDeezerFailure(
            'audio',
            new OnlineProviderError('network', 'Deezer request timed out: search', 'deezer'),
        )).toEqual({ case: 'unreachable' });
    });

    it('says no-audio where the track has no preview, with a region note where it is not readable', () => {
        expect(describeDeezerFailure(
            'audio',
            new OnlineProviderError('not-playable', 'Deezer returned no preview for this track', 'deezer', { readable: false }),
        )).toEqual({ case: 'no-audio', likelyCause: 'region' });
        expect(describeDeezerFailure(
            'audio',
            new OnlineProviderError('not-playable', 'Deezer returned no preview for this track', 'deezer'),
        )).toEqual({ case: 'no-audio' });
    });

    it('hands HTTP statuses to the shared rules, keeping the Retry-After wait on a 429', () => {
        expect(describeDeezerFailure(
            'audio',
            new OnlineProviderError('unavailable', 'Deezer HTTP 429', 'deezer', undefined, 429, 5000),
        )).toEqual({ httpStatus: 429, retryAfterMs: 5000 });
        expect(describeDeezerFailure(
            'collection',
            new OnlineProviderError('network', 'Deezer HTTP 503', 'deezer', undefined, 503),
        )).toEqual({ httpStatus: 503 });
    });

    it('says nothing about other providers or plain errors', () => {
        expect(describeDeezerFailure(
            'audio',
            new OnlineProviderError('network', 'Deezer HTTP 503', 'kkbox', undefined, 503),
        )).toBeNull();
        expect(describeDeezerFailure('audio', new Error('plain'))).toBeNull();
    });
});
