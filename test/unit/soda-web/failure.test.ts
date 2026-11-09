import { describe, expect, it } from 'vitest';
import { sodaWebProvider } from '@/services/onlineMusic/soda-web/sodaWebProvider';
import { describeSodaWebFailure } from '@/services/onlineMusic/soda-web/sodaWebFailure';
import { requestSodaWeb } from '@/services/onlineMusic/soda-web/sodaWebTransport';
import { onlineFailureOf } from '@/services/onlineMusic/failure/onlineFailureCase';
import { OnlineProviderError } from '@/types/onlineMusic';

// What a failed Soda Web request means to the shared failure rules; the transport answers
// with 'unavailable' until a backend is deployed, and the adapter maps the shared codes.
// The sentences are the adapter's own: only an error carrying one of them gets a case here;
// anything else is left to the shared rules, exactly like the desktop Qishui adapter.
describe('Soda Web failure cases', () => {
    const caseOf = (error: unknown) => onlineFailureOf({ operation: 'audio', providerId: 'soda-web' },
        { error, detail: describeSodaWebFailure('audio', error) ?? undefined });
    it('names the not-yet-connected backend as not configured', async () => {
        let error: unknown;
        try { await requestSodaWeb('audio', { id: '1', quality: 'standard' }); } catch (thrown) { error = thrown; }
        expect(error).toBeInstanceOf(OnlineProviderError);
        expect(describeSodaWebFailure('audio', error)).toEqual({ case: 'not-configured' });
        expect(caseOf(error).case).toBe('not-configured');
    });
    it('says "sign in to play" when nobody is signed in', () => {
        const error = new OnlineProviderError('auth-required', 'Sign in to Soda Web first', 'soda-web');
        expect(describeSodaWebFailure('audio', error)).toEqual({ signedOut: true });
        expect(caseOf(error)).toMatchObject({ case: 'sign-in-needed', facts: { signedOut: true } });
    });
    it('names protected audio only as no playable audio, without a pointless retry', () => {
        const error = new OnlineProviderError('unsupported', 'Soda Web returned protected audio only; decryption is disabled', 'soda-web');
        expect(describeSodaWebFailure('audio', error)).toEqual({ case: 'no-audio' });
        const shown = caseOf(error);
        expect(shown.case).toBe('no-audio');
        expect(shown.facts.message).toBeUndefined();
    });
    it('reads the HTTP status from the adapter sentences', () => {
        expect(caseOf(new OnlineProviderError('network', 'Soda Web HTTP 503', 'soda-web')))
            .toMatchObject({ case: 'unreachable', facts: { httpStatus: 503 } });
        expect(caseOf(new OnlineProviderError('unavailable', 'Soda Web HTTP 429', 'soda-web')))
            .toMatchObject({ case: 'retry-later', facts: { httpStatus: 429 } });
    });
    it('leaves what it does not know to the shared rules, and other providers alone', () => {
        expect(describeSodaWebFailure('audio', new OnlineProviderError('invalid-response', 'Soda Web operation failed', 'soda-web'))).toBeNull();
        expect(describeSodaWebFailure('audio', new Error('Soda Web requires a backend'))).toBeNull();
        expect(describeSodaWebFailure('audio', new OnlineProviderError('network', 'fetch failed', 'qishui'))).toBeNull();
        expect(caseOf(new OnlineProviderError('network', 'Soda Web service could not be reached', 'soda-web')).case).toBe('unreachable');
    });
    it("is the provider's describeFailure", () => {
        expect(sodaWebProvider.describeFailure).toBe(describeSodaWebFailure);
    });
});
