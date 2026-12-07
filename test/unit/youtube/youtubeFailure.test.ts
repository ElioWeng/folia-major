import { describe, expect, it } from 'vitest';
import { OnlineProviderError } from '@/types/onlineMusic';
import { describeYoutubeFailure } from '@/services/onlineMusic/youtube/youtubeFailure';

// What YouTube's answers mean: a refusal to embed is "no audio here", never a sign-in.
describe('YouTube failure classification', () => {
    it('says a fetch that never arrived is unreachable', () => {
        expect(describeYoutubeFailure('audio', new TypeError('fetch failed'))).toEqual({ case: 'unreachable' });
        expect(describeYoutubeFailure('audio', new TypeError('something else'))).toBeNull();
    });

    it('says a timed-out request is unreachable', () => {
        expect(describeYoutubeFailure('audio', new OnlineProviderError('network', 'YouTube oEmbed request timed out', 'youtube')))
            .toEqual({ case: 'unreachable' });
    });

    it('says embedding refused (oEmbed 401/403) is no audio here, not a sign-in', () => {
        expect(describeYoutubeFailure('audio', new OnlineProviderError('unavailable', 'YouTube HTTP 401', 'youtube', undefined, 401)))
            .toEqual({ case: 'no-audio' });
        expect(describeYoutubeFailure('audio', new OnlineProviderError('unavailable', 'YouTube HTTP 403', 'youtube', undefined, 403)))
            .toEqual({ case: 'no-audio' });
    });

    it('says a player embedding error (101/150) is no audio here', () => {
        expect(describeYoutubeFailure('audio', new OnlineProviderError('unavailable', 'YouTube player error 101', 'youtube')))
            .toEqual({ case: 'no-audio' });
        expect(describeYoutubeFailure('audio', new OnlineProviderError('unavailable', 'YouTube player error 150', 'youtube')))
            .toEqual({ case: 'no-audio' });
        expect(describeYoutubeFailure('audio', new OnlineProviderError('unavailable', 'YouTube player error 100', 'youtube')))
            .toBeNull();
    });

    it('hands other HTTP statuses to the shared rules, and ignores other providers', () => {
        expect(describeYoutubeFailure('audio', new OnlineProviderError('unavailable', 'YouTube HTTP 429', 'youtube', undefined, 429, 30_000)))
            .toEqual({ httpStatus: 429, retryAfterMs: 30_000 });
        expect(describeYoutubeFailure('audio', new OnlineProviderError('network', 'YouTube HTTP 503', 'youtube', undefined, 503)))
            .toEqual({ httpStatus: 503 });
        expect(describeYoutubeFailure('audio', new OnlineProviderError('unavailable', 'YouTube HTTP 401', 'ytm', undefined, 401)))
            .toBeNull();
    });
});
