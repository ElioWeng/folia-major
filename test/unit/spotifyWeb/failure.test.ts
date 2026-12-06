import { describe, expect, it } from 'vitest';
import { spotifyWebProvider } from '@/services/onlineMusic/spotifyWeb/spotifyWebProvider';
import { describeSpotifyWebFailure } from '@/services/onlineMusic/spotifyWeb/spotifyWebFailure';
import { requestSpotifyWeb } from '@/services/onlineMusic/spotifyWeb/spotifyWebTransport';
import { onlineFailureOf } from '@/services/onlineMusic/failure/onlineFailureCase';
import { OnlineProviderError } from '@/types/onlineMusic';

// What a failed Spotify Web request means to the shared failure rules; without a
// Client ID the transport answers with 'unavailable', and the adapter maps the shared
// codes. The sentences are the adapter's own: only an error carrying one of them gets a
// case here; anything else is left to the shared rules, exactly like the desktop adapter.
describe('Spotify Web failure cases', () => {
    const caseOf = (error: unknown) => onlineFailureOf({ operation: 'audio', providerId: 'spotifyWeb' },
        { error, detail: describeSpotifyWebFailure('audio', error) ?? undefined });
    it('names the missing Client ID as not configured', async () => {
        let error: unknown;
        try { await requestSpotifyWeb('search', { query: 'test', limit: 30, offset: 0 }); } catch (thrown) { error = thrown; }
        expect(error).toBeInstanceOf(OnlineProviderError);
        expect(describeSpotifyWebFailure('audio', error)).toEqual({ case: 'not-configured' });
        expect(caseOf(error).case).toBe('not-configured');
    });
    it('says "sign in to play" when nobody is signed in', () => {
        const error = new OnlineProviderError('auth-required', 'Sign in to Spotify Web first', 'spotifyWeb');
        expect(describeSpotifyWebFailure('audio', error)).toEqual({ signedOut: true });
        expect(caseOf(error)).toMatchObject({ case: 'sign-in-needed', facts: { signedOut: true } });
    });
    it('reads the HTTP status from a suffixed adapter sentence', () => {
        expect(caseOf(new OnlineProviderError('invalid-response', 'Spotify Web HTTP 403: User not registered in the Developer Dashboard', 'spotifyWeb')))
            .toMatchObject({ case: 'refused', facts: { httpStatus: 403 } });
    });

    it('stops a not-registered account instead of retrying it', () => {
        expect(caseOf(new OnlineProviderError('not-registered', 'Spotify Web HTTP 403: User not registered in the Developer Dashboard', 'spotifyWeb')))
            .toMatchObject({ case: 'account-refused' });
    });

    it('reads the HTTP status from the adapter sentences', () => {
        expect(caseOf(new OnlineProviderError('network', 'Spotify Web HTTP 503', 'spotifyWeb')))
            .toMatchObject({ case: 'unreachable', facts: { httpStatus: 503 } });
        expect(caseOf(new OnlineProviderError('unavailable', 'Spotify Web HTTP 429', 'spotifyWeb')))
            .toMatchObject({ case: 'retry-later', facts: { httpStatus: 429 } });
    });
    it('names a free account as a subscription problem, not a sign-in problem', () => {
        const error = new OnlineProviderError('subscription-required', 'Spotify Web playback needs Premium', 'spotifyWeb');
        expect(describeSpotifyWebFailure('audio', error)).toEqual({ case: 'subscription-required', likelyCause: 'subscription' });
        expect(caseOf(error)).toMatchObject({ case: 'subscription-required', facts: { likelyCause: 'subscription' } });
    });
    it('leaves what it does not know to the shared rules, and other providers alone', () => {
        expect(describeSpotifyWebFailure('audio', new OnlineProviderError('invalid-response', 'Spotify Web operation failed', 'spotifyWeb'))).toBeNull();
        expect(describeSpotifyWebFailure('audio', new Error('Spotify Web needs a Client ID'))).toBeNull();
        expect(describeSpotifyWebFailure('audio', new OnlineProviderError('network', 'fetch failed', 'spotify'))).toBeNull();
        expect(caseOf(new OnlineProviderError('network', 'Spotify Web service could not be reached', 'spotifyWeb')).case).toBe('unreachable');
    });
    it("is the provider's describeFailure", () => {
        expect(spotifyWebProvider.describeFailure).toBe(describeSpotifyWebFailure);
    });
});
