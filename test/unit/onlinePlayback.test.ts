import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

const cachedAudioMock = vi.hoisted(() => vi.fn());
const songCacheMock = vi.hoisted(() => vi.fn());
const sourceMock = vi.hoisted(() => vi.fn());
const lyricsMock = vi.hoisted(() => vi.fn());
const otherArtistNameMock = vi.hoisted(() => vi.fn());
const autoMatchMock = vi.hoisted(() => vi.fn());
const prefersOwnWordByWordMock = vi.hoisted(() => vi.fn(() => false));
const loadLyricsStateMock = vi.hoisted(() => vi.fn());
const saveLyricsStateMock = vi.hoisted(() => vi.fn());
const isUrlValidMock = vi.hoisted(() => vi.fn(() => true));
const isPreviewAudioSourceMock: Mock<(url: string) => boolean> = vi.hoisted(() => vi.fn(() => false));
const markAudioSourceAsWholeMock = vi.hoisted(() => vi.fn());
const rescueMock = vi.hoisted(() => vi.fn(async (): Promise<CrossSourceAudioMatch | null> => null));
const aggregateMock = vi.hoisted(() => vi.fn(async (_input?: unknown, _signal?: AbortSignal): Promise<unknown> => null));
const updatePrefetchedAudioUrlMock = vi.hoisted(() => vi.fn());
const saveToCacheMock = vi.hoisted(() => vi.fn());
const lyricSettings = vi.hoisted(() => ({
    autoUseBestLyric: true,
    preferredAlternativeLyricSource: 'qq',
    keepProviderWordTiming: true,
}));

vi.mock('@/services/onlineMusic/resourceCache', () => ({
    getCachedSongAudioBlob: cachedAudioMock,
    getCachedSongReplayGain: vi.fn(async () => undefined),
    getSongCacheWithLegacyMigration: songCacheMock,
}));

vi.mock('@/services/onlineMusic/omni', () => ({
    omni: {
        getAudioSource: sourceMock,
        getLyrics: lyricsMock,
        getAlternateArtistName: otherArtistNameMock,
        resolveAudioQuality: (_providerId: string, preference: string) => preference,
        isPreviewAudioSource: isPreviewAudioSourceMock,
        markAudioSourceAsWhole: markAudioSourceAsWholeMock,
        prefersOwnWordByWordLyrics: prefersOwnWordByWordMock,
    },
}));

vi.mock('@/services/onlineMusic/crossSourceAudioMatch', () => ({
    decideTrialToFullRescue: rescueMock,
}));

vi.mock('@/services/onlineMusic/aggregateAudioFallback', () => ({
    findAggregateFullTrack: aggregateMock,
}));

afterEach(() => {
    prefersOwnWordByWordMock.mockReturnValue(false);
    lyricSettings.preferredAlternativeLyricSource = 'qq';
    lyricSettings.keepProviderWordTiming = true;
    lyricSettings.autoUseBestLyric = true;
});

vi.mock('@/stores/useLyricSettingsStore', () => ({
    useLyricSettingsStore: {
        getState: () => lyricSettings,
    },
}));

vi.mock('@/utils/lyrics/autoMatchBestLyric', () => ({
    autoMatchBestLyric: autoMatchMock,
}));

// Spread the real module so markOnlineLyricsPureMusic stays real - the shape it writes is the
// thing under test, and a stubbed one would assert nothing.
vi.mock('@/utils/onlineLyricsState', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/utils/onlineLyricsState')>()),
    loadOnlineLyricsState: loadLyricsStateMock,
    saveOnlineLyricsState: saveLyricsStateMock,
}));

vi.mock('@/services/prefetchService', () => ({
    isUrlValid: isUrlValidMock,
    updatePrefetchedAudioUrl: updatePrefetchedAudioUrlMock,
}));

vi.mock('@/services/db', () => ({
    saveToCache: saveToCacheMock,
}));

vi.mock('@/utils/blobGuards', () => ({
    createSafeObjectUrl: vi.fn(() => 'blob:test'),
}));

import { loadOnlineSongAudioSource, loadOnlineSongLyrics } from '@/services/onlinePlayback';
import type { CrossSourceAudioMatch } from '@/services/onlineMusic/crossSourceAudioMatch';
import { markOnlineLyricsPureMusic } from '@/utils/onlineLyricsState';
import type { SongResult } from '@/types';
import { OnlineProviderError } from '@/types/onlineMusic';
import { useOnlineProviderAccountStore } from '@/stores/useOnlineProviderAccountStore';
import { clearConfirmedPlaybackStatuses, noteConfirmedPlaybackStatus } from '@/services/onlineMusic/confirmedPlaybackStatus';
import { resetOnlineRequestCooldowns } from '@/services/onlineMusic/failure/onlineRequestCooldown';
import { OnlineRequestTimeout } from '@/services/onlineMusic/failure/onlineRequestLimit';
import { clearCachedSongAudioDistrust, distrustCachedSongAudio } from '@/services/playbackRecovery/mediaCacheGuard';

// test/unit/onlinePlayback.test.ts

const song: SongResult = {
    id: 'online-song',
    name: 'Song',
    artists: [],
    album: { id: 'album', name: 'Album' },
    durationMs: 1000,
    sourceRef: { kind: 'online', providerId: 'kugou', mediaId: 'online-song' },
};

describe('online audio ReplayGain plumbing', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        cachedAudioMock.mockResolvedValue(null);
        isUrlValidMock.mockReturnValue(true);
        resetOnlineRequestCooldowns();
        useOnlineProviderAccountStore.setState({ accounts: {} });
    });

    it.each([
        ['preview-only', 'preview-only'],
        ['subscription-required', 'subscription-required'],
        ['region-restricted', 'region-restricted'],
        ['auth-required', 'sign-in-needed'],
    ] as const)('preserves %s for the queue as %s and does not cache audio', async (code, caseId) => {
        sourceMock.mockRejectedValueOnce(new OnlineProviderError(code, 'Playback unavailable', 'bodian'));
        const result = await loadOnlineSongAudioSource(song, 'high', null);
        expect(result).toEqual({ kind: 'unavailable', failure: { case: caseId, operation: 'audio', providerId: 'kugou', facts: { errorCode: code, stage: 'link' } } });
        expect(updatePrefetchedAudioUrlMock).not.toHaveBeenCalled();
    });

    it('sorts a plain thrown error as unknown and logs it once, cleaned', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        sourceMock.mockRejectedValueOnce(new Error('GET https://audio.test/x?token=abcdef0123456789 failed'));
        const result = await loadOnlineSongAudioSource(song, 'high', null);
        expect(result).toMatchObject({ kind: 'unavailable', failure: { case: 'unknown' } });
        expect(warn).toHaveBeenCalledOnce();
        expect(warn.mock.calls[0][0]).toBe('[OnlineFailure] audio kugou unknown');
        expect(JSON.stringify(warn.mock.calls[0][1])).not.toContain('abcdef0123456789');
        warn.mockRestore();
    });

    it('sorts a source that came back without an address as no audio', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        sourceMock.mockResolvedValueOnce(null);
        await expect(loadOnlineSongAudioSource(song, 'high', null)).resolves.toEqual({
            kind: 'unavailable', failure: { case: 'no-audio', operation: 'audio', providerId: 'kugou', facts: { case: 'no-audio', stage: 'link' } },
        });
        expect(warn).toHaveBeenCalledOnce();
        warn.mockRestore();
    });

    it('still plays a cached copy of another level when no address can be had, and logs why', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        cachedAudioMock.mockResolvedValueOnce(null).mockResolvedValueOnce(new Blob(['x']));
        sourceMock.mockRejectedValueOnce(new OnlineProviderError('network', 'offline', 'kugou'));
        await expect(loadOnlineSongAudioSource(song, 'high', null)).resolves.toMatchObject({ kind: 'ok', blobUrl: 'blob:test' });
        expect(warn.mock.calls[0][0]).toBe('[OnlineFailure] audio kugou unreachable');
        warn.mockRestore();
    });

    it('returns provider metadata and stores it with the prefetched URL', async () => {
        sourceMock.mockResolvedValue({
            url: 'https://audio.test/song.flac',
            fetchedAt: 1,
            quality: 'high',
            replayGain: { trackGain: -12.1, trackPeak: 0.95 },
        });

        const result = await loadOnlineSongAudioSource(song, 'high', null);

        expect(result).toMatchObject({
            kind: 'ok',
            audioSrc: 'https://audio.test/song.flac',
            replayGain: { trackGain: -12.1, trackPeak: 0.95 },
        });
        expect(updatePrefetchedAudioUrlMock).toHaveBeenCalledWith(
            song,
            'https://audio.test/song.flac',
            'high',
            { trackGain: -12.1, trackPeak: 0.95 },
        );
    });

    it('reuses prefetched metadata without asking the provider again', async () => {
        const prefetched = {
            audioUrl: 'https://audio.test/prefetched.flac',
            audioUrlFetchedAt: Date.now(),
            replayGain: { trackGain: -3.2 },
        } as any;

        const result = await loadOnlineSongAudioSource(song, 'high', prefetched);

        expect(result).toMatchObject({
            kind: 'ok',
            audioSrc: 'https://audio.test/prefetched.flac',
            replayGain: { trackGain: -3.2 },
        });
        expect(sourceMock).not.toHaveBeenCalled();
    });

    it('leaves ReplayGain absent when the provider has no metadata', async () => {
        sourceMock.mockResolvedValue({
            url: 'https://audio.test/song.mp3',
            fetchedAt: 1,
            quality: 'high',
        });

        const result = await loadOnlineSongAudioSource(song, 'high', null);

        expect(result).toMatchObject({ kind: 'ok', audioSrc: 'https://audio.test/song.mp3' });
        expect(result.kind).toBe('ok');
        if (result.kind === 'ok') {
            expect(result.replayGain).toBeUndefined();
        }
        expect(updatePrefetchedAudioUrlMock).toHaveBeenCalledWith(song, 'https://audio.test/song.mp3', 'high', undefined);
    });
});

describe('trial-to-full rescue', () => {
    const trialUrl = 'https://audio.test/trial.mp3';
    const fullUrl = 'https://audio.test/full-rescued.mp3';
    const trialSource = { url: trialUrl, fetchedAt: 1, quality: 'high' as const, preview: true as const };
    const rescuedMatch: CrossSourceAudioMatch = {
        providerId: 'qq',
        song: {
            id: 'qq-song',
            name: 'Song',
            durationMs: 1000,
            artists: [],
            album: { id: 'album', name: 'Album', coverUrl: '' },
            sourceRef: { kind: 'online', providerId: 'qq', mediaId: 'qq-song' },
        },
        score: 95,
        audioUrl: fullUrl,
        replayGain: { trackGain: -5 },
    };

    beforeEach(() => {
        vi.clearAllMocks();
        cachedAudioMock.mockResolvedValue(null);
        isUrlValidMock.mockReturnValue(true);
        // The registry knows the trial URL as a clip and the rescued URL as a whole track.
        isPreviewAudioSourceMock.mockImplementation((url: string) => url === trialUrl);
        rescueMock.mockResolvedValue(null);
        aggregateMock.mockResolvedValue(null);
        resetOnlineRequestCooldowns();
        useOnlineProviderAccountStore.setState({ accounts: {} });
    });

    it('returns the trial at once and lets the rescue run behind it, caching a whole copy it finds', async () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        sourceMock.mockResolvedValue(trialSource);
        rescueMock.mockResolvedValue(rescuedMatch);

        const result = await loadOnlineSongAudioSource(song, 'high', null);

        // The trial is what plays: the rescue must not hold the song for up to
        // 25 s before a byte plays.
        expect(result).toEqual({ kind: 'ok', audioSrc: trialUrl, preview: true });
        expect(sourceMock).toHaveBeenCalledTimes(1);
        expect(updatePrefetchedAudioUrlMock).toHaveBeenCalledWith(song, trialUrl, 'high', undefined);
        // The rescue runs behind the play: once it lands, the whole copy it
        // found is written to the prefetch cache, for the next play.
        await vi.waitFor(() => {
            expect(rescueMock).toHaveBeenCalledWith(song, 'high');
            expect(updatePrefetchedAudioUrlMock).toHaveBeenCalledWith(song, fullUrl, 'high', { trackGain: -5 }, { lookupStartedAtMs: expect.any(Number) });
        });
        // The rescue is on the record, so a trial that plays is distinguishable afterwards.
        expect(log.mock.calls.some(call => String(call[0]).includes('Trial-to-full rescue found a whole copy') && String(call[0]).includes('qq'))).toBe(true);
        log.mockRestore();
    });

    it('plays the trial when no free whole copy exists', async () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        sourceMock.mockResolvedValue(trialSource);

        const result = await loadOnlineSongAudioSource(song, 'high', null);

        expect(result).toEqual({ kind: 'ok', audioSrc: trialUrl, preview: true });
        expect(updatePrefetchedAudioUrlMock).toHaveBeenCalledWith(song, trialUrl, 'high', undefined);
        // The attempt is on the record: a trial that plays after this line is a rescue
        // that ran and found nothing, not a rescue that never ran. The rescue runs
        // behind the play, so the log lands after the trial is returned.
        await vi.waitFor(() => {
            expect(log.mock.calls.some(call => String(call[0]).includes('Trial-to-full rescue found no free whole copy') && String(call[0]).includes('Song'))).toBe(true);
        });
        log.mockRestore();
    });

    it('does not attempt a rescue for a whole track', async () => {
        sourceMock.mockResolvedValue({ url: fullUrl, fetchedAt: 1, quality: 'high' as const });

        const result = await loadOnlineSongAudioSource(song, 'high', null);

        expect(result).toMatchObject({ kind: 'ok', audioSrc: fullUrl });
        expect(rescueMock).not.toHaveBeenCalled();
    });

    it('does not attempt a rescue when the caller opts out', async () => {
        sourceMock.mockResolvedValue(trialSource);

        const result = await loadOnlineSongAudioSource(song, 'high', null, { allowCrossSourceRescue: false });

        expect(result).toEqual({ kind: 'ok', audioSrc: trialUrl, preview: true });
        expect(rescueMock).not.toHaveBeenCalled();
    });

    it('does not attempt a rescue for a superseded play', async () => {
        sourceMock.mockResolvedValue(trialSource);

        const result = await loadOnlineSongAudioSource(song, 'high', null, { isCurrent: () => false });

        expect(result).toEqual({ kind: 'ok', audioSrc: trialUrl, preview: true });
        // The background rescue is started after the trial returns: give it a
        // turn to prove it never runs for a superseded play.
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(rescueMock).not.toHaveBeenCalled();
    });

    it('plays the trial when the play is superseded while the rescue runs, and writes no rescued URL', async () => {
        sourceMock.mockResolvedValue(trialSource);
        let current = true;
        rescueMock.mockImplementation(async () => {
            current = false;
            return rescuedMatch;
        });

        const result = await loadOnlineSongAudioSource(song, 'high', null, { isCurrent: () => current });

        expect(result).toEqual({ kind: 'ok', audioSrc: trialUrl, preview: true });
        // The rescue runs behind the play and is superseded mid-run: it writes
        // no rescued URL, so only the trial URL reaches the prefetch cache.
        await vi.waitFor(() => {
            expect(rescueMock).toHaveBeenCalledWith(song, 'high');
        });
        expect(updatePrefetchedAudioUrlMock).toHaveBeenCalledTimes(1);
        expect(updatePrefetchedAudioUrlMock).toHaveBeenCalledWith(song, trialUrl, 'high', undefined);
    });

    it('plays the trial when the rescue throws', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        sourceMock.mockResolvedValue(trialSource);
        rescueMock.mockRejectedValue(new Error('network down'));

        const result = await loadOnlineSongAudioSource(song, 'high', null);

        expect(result).toEqual({ kind: 'ok', audioSrc: trialUrl, preview: true });
        // The rescue runs behind the play, so its warning lands after the trial.
        await vi.waitFor(() => {
            expect(warn).toHaveBeenCalledOnce();
        });
        warn.mockRestore();
    });

    it('returns a prefetched trial clip at once and rescues behind it, without asking the provider again', async () => {
        const prefetched = { audioUrl: trialUrl, audioUrlFetchedAt: Date.now() } as any;
        rescueMock.mockResolvedValue(rescuedMatch);

        const result = await loadOnlineSongAudioSource(song, 'high', prefetched);

        expect(result).toEqual({ kind: 'ok', audioSrc: trialUrl, preview: true });
        expect(sourceMock).not.toHaveBeenCalled();
        await vi.waitFor(() => {
            expect(updatePrefetchedAudioUrlMock).toHaveBeenCalledWith(song, fullUrl, 'high', { trackGain: -5 }, { lookupStartedAtMs: expect.any(Number) });
        });
    });

    it('plays the prefetched trial when no free whole copy exists', async () => {
        const prefetched = { audioUrl: trialUrl, audioUrlFetchedAt: Date.now() } as any;

        const result = await loadOnlineSongAudioSource(song, 'high', prefetched);

        expect(result).toEqual({ kind: 'ok', audioSrc: trialUrl, preview: true });
        expect(sourceMock).not.toHaveBeenCalled();
    });

    it('does not attempt a rescue for a prefetched whole track', async () => {
        const prefetched = { audioUrl: fullUrl, audioUrlFetchedAt: Date.now() } as any;

        const result = await loadOnlineSongAudioSource(song, 'high', prefetched);

        expect(result).toMatchObject({ kind: 'ok', audioSrc: fullUrl });
        expect(rescueMock).not.toHaveBeenCalled();
        expect(sourceMock).not.toHaveBeenCalled();
    });
});

describe('online audio source failures', () => {
    const okSource = { url: 'https://audio.test/song.mp3', fetchedAt: 1, quality: 'high' as const };

    beforeEach(() => {
        vi.clearAllMocks();
        sourceMock.mockReset();
        cachedAudioMock.mockReset();
        cachedAudioMock.mockResolvedValue(null);
        isUrlValidMock.mockReturnValue(true);
        resetOnlineRequestCooldowns();
        clearCachedSongAudioDistrust(song);
        useOnlineProviderAccountStore.setState({ accounts: {} });
    });

    it('tells a sign-in that ran out from none, by the account before the request', async () => {
        useOnlineProviderAccountStore.getState().updateAccount('kugou', { status: 'authenticated' });
        sourceMock.mockImplementationOnce(async () => {
            // The transport drops the session where it is refused: what counts is the account before the request.
            useOnlineProviderAccountStore.getState().clearAccount('kugou');
            throw new OnlineProviderError('auth-required', 'Session rejected', 'kugou');
        });
        const ranOut = await loadOnlineSongAudioSource(song, 'high', null);
        expect(ranOut).toMatchObject({ kind: 'unavailable', failure: { case: 'sign-in-needed', providerId: 'kugou' } });
        expect(ranOut.kind === 'unavailable' && ranOut.failure.facts.signedOut).toBeFalsy();

        useOnlineProviderAccountStore.getState().updateAccount('kugou', { status: 'anonymous' });
        sourceMock.mockRejectedValueOnce(new OnlineProviderError('auth-required', 'Sign in first', 'kugou'));
        await expect(loadOnlineSongAudioSource(song, 'high', null)).resolves.toMatchObject({
            kind: 'unavailable',
            failure: { case: 'sign-in-needed', facts: { signedOut: true } },
        });
    });

    it.each([
        ['no source', () => sourceMock.mockResolvedValueOnce(null), 'no-audio'],
        ['an empty URL', () => sourceMock.mockResolvedValueOnce({ ...okSource, url: '' }), 'no-audio'],
        ['a script URL', () => sourceMock.mockResolvedValueOnce({ ...okSource, url: 'javascript:x' }), 'no-audio'],
        ['a plain Error', () => sourceMock.mockRejectedValueOnce(new Error('boom')), 'unknown'],
        ['HTTP 429 with a wait', () => sourceMock.mockRejectedValueOnce(new OnlineProviderError('network', 'Too many', 'kugou', undefined, 429, 25_000)), 'retry-later'],
        ['HTTP 503', () => sourceMock.mockRejectedValueOnce(new OnlineProviderError('network', 'Down', 'kugou', undefined, 503)), 'unreachable'],
    ] as const)('sorts %s into a case and never touches the prefetch entry', async (_label, arrange, caseId) => {
        arrange();

        const result = await loadOnlineSongAudioSource(song, 'high', null);

        expect(result).toMatchObject({ kind: 'unavailable', failure: { case: caseId, operation: 'audio', providerId: 'kugou' } });
        expect(updatePrefetchedAudioUrlMock).not.toHaveBeenCalled();
    });

    describe('quiet retries', () => {
        const networkError = () => new OnlineProviderError('network', 'offline', 'kugou');

        it('retries a network failure and returns the source that follows', async () => {
            sourceMock.mockRejectedValueOnce(networkError()).mockResolvedValueOnce(okSource);
            const sleep = vi.fn(async (_ms: number) => { });
            const onRetrying = vi.fn();

            const result = await loadOnlineSongAudioSource(song, 'high', null, { retry: { isCurrent: () => true, onRetrying, sleep } });

            expect(result).toMatchObject({ kind: 'ok', audioSrc: okSource.url });
            expect(sourceMock).toHaveBeenCalledTimes(2);
            expect(sleep.mock.calls).toEqual([[1000]]);
            expect(onRetrying).toHaveBeenCalledWith(expect.objectContaining({ case: 'unreachable' }), 1);
            expect(updatePrefetchedAudioUrlMock).toHaveBeenCalledTimes(1);
        });

        it('gives up after the policy delays run out', async () => {
            sourceMock.mockRejectedValue(networkError());
            const sleep = vi.fn(async (_ms: number) => { });

            const result = await loadOnlineSongAudioSource(song, 'high', null, { retry: { isCurrent: () => true, sleep } });

            expect(result).toMatchObject({ kind: 'unavailable', failure: { case: 'unreachable' } });
            expect(sourceMock).toHaveBeenCalledTimes(3);
            expect(sleep.mock.calls).toEqual([[1000], [3000]]);
        });

        it('retries a timeout once', async () => {
            sourceMock.mockRejectedValue(new OnlineRequestTimeout(60_000));
            const sleep = vi.fn(async (_ms: number) => { });

            await loadOnlineSongAudioSource(song, 'high', null, { retry: { isCurrent: () => true, sleep } });

            expect(sourceMock).toHaveBeenCalledTimes(2);
            expect(sleep.mock.calls).toEqual([[2000]]);
        });

        it('stops as soon as the request is no longer current', async () => {
            sourceMock.mockRejectedValue(networkError());
            let current = true;
            const sleep = vi.fn(async (_ms: number) => { current = false; });

            const result = await loadOnlineSongAudioSource(song, 'high', null, { retry: { isCurrent: () => current, sleep } });

            expect(result).toMatchObject({ kind: 'unavailable', failure: { case: 'unreachable' } });
            expect(sourceMock).toHaveBeenCalledTimes(1);
            expect(sleep).toHaveBeenCalledTimes(1);
        });

        it('does not retry a stale request at all', async () => {
            sourceMock.mockRejectedValue(networkError());
            const sleep = vi.fn(async (_ms: number) => { });
            const onRetrying = vi.fn();

            await loadOnlineSongAudioSource(song, 'high', null, { retry: { isCurrent: () => false, onRetrying, sleep } });

            expect(sourceMock).toHaveBeenCalledTimes(1);
            expect(sleep).not.toHaveBeenCalled();
            expect(onRetrying).not.toHaveBeenCalled();
        });

        it.each([
            ['unknown', () => sourceMock.mockResolvedValue(null)],
            ['auth', () => sourceMock.mockRejectedValue(new OnlineProviderError('auth-required', 'no', 'kugou'))],
        ] as const)('does not retry %s', async (_label, arrange) => {
            arrange();
            const sleep = vi.fn(async (_ms: number) => { });

            await loadOnlineSongAudioSource(song, 'high', null, { retry: { isCurrent: () => true, sleep } });

            expect(sourceMock).toHaveBeenCalledTimes(1);
            expect(sleep).not.toHaveBeenCalled();
        });

        it('does not retry without retry options', async () => {
            sourceMock.mockRejectedValue(networkError());

            await loadOnlineSongAudioSource(song, 'high', null);

            expect(sourceMock).toHaveBeenCalledTimes(1);
        });
    });

    it('answers from the cooldown without asking the provider again after a stated Retry-After', async () => {
        sourceMock.mockRejectedValueOnce(new OnlineProviderError('network', 'Too many', 'kugou', undefined, 429, 25_000));
        await loadOnlineSongAudioSource(song, 'high', null);

        const second = await loadOnlineSongAudioSource(song, 'high', null);

        expect(sourceMock).toHaveBeenCalledTimes(1);
        expect(second).toMatchObject({ kind: 'unavailable', failure: { case: 'retry-later', providerId: 'kugou' } });
        if (second.kind === 'unavailable') {
            expect(second.failure.facts.retryAfterMs).toBeGreaterThan(0);
            expect(second.failure.facts.retryAfterMs).toBeLessThanOrEqual(25_000);
        }
    });

    describe('media cache', () => {
        it('falls back to the provider when reading the cache throws', async () => {
            cachedAudioMock.mockRejectedValueOnce(new Error('IndexedDB is gone'));
            sourceMock.mockResolvedValueOnce(okSource);

            await expect(loadOnlineSongAudioSource(song, 'high', null)).resolves.toMatchObject({ kind: 'ok', audioSrc: okSource.url });
            expect(sourceMock).toHaveBeenCalledTimes(1);
        });

        it('uses the cached blob by default', async () => {
            cachedAudioMock.mockResolvedValueOnce(new Blob([new Uint8Array([1])]));

            await expect(loadOnlineSongAudioSource(song, 'high', null)).resolves.toMatchObject({ kind: 'ok', audioSrc: 'blob:test', blobUrl: 'blob:test' });
            expect(sourceMock).not.toHaveBeenCalled();
        });

        it('skips the cached blob when asked to bypass it', async () => {
            cachedAudioMock.mockResolvedValue(new Blob([new Uint8Array([1])]));
            sourceMock.mockResolvedValueOnce(okSource);

            await expect(loadOnlineSongAudioSource(song, 'high', null, { bypassMediaCache: true })).resolves.toMatchObject({ kind: 'ok', audioSrc: okSource.url });
            expect(cachedAudioMock).not.toHaveBeenCalled();
        });

        it('skips the cached blob of a song whose cache is distrusted', async () => {
            cachedAudioMock.mockResolvedValue(new Blob([new Uint8Array([1])]));
            sourceMock.mockResolvedValueOnce(okSource);
            distrustCachedSongAudio(song);

            await expect(loadOnlineSongAudioSource(song, 'high', null)).resolves.toMatchObject({ kind: 'ok', audioSrc: okSource.url });
            expect(cachedAudioMock).not.toHaveBeenCalled();
        });
    });
});

describe('online QQ lyric candidate plumbing', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        songCacheMock.mockResolvedValue(null);
        loadLyricsStateMock.mockResolvedValue(null);
    });

    it('passes the already-loaded QQ song and lyrics to auto-match as its provider candidate', async () => {
        const qqSong: SongResult = {
            ...song,
            id: 201,
            qqMid: 'qq-mid',
            sourceRef: { kind: 'online', providerId: 'qq', mediaId: 'qq-mid' },
        };
        const lyrics = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'line', words: [] }],
            isWordByWord: true,
        };
        lyricsMock.mockResolvedValue({
            lyrics,
            mainText: '[00:00.00]line',
            wordByWordText: '[0,1000](0,1000,0)line',
            translationText: null,
            isPureMusic: false,
            chorusRanges: [],
        });
        autoMatchMock.mockResolvedValue({
            lyrics,
            source: 'qq',
            id: 201,
            qqMid: 'qq-mid',
            song: qqSong,
        });

        await loadOnlineSongLyrics(qqSong, null, null, {
            isCurrent: () => true,
            onLyrics: vi.fn(),
            onDone: vi.fn(),
        });

        expect(autoMatchMock).toHaveBeenCalledWith('Song', '', 1000, expect.objectContaining({
            preferredSource: 'qq',
            providerCandidate: expect.objectContaining({
                providerId: 'qq',
                song: qqSong,
                lyricsResult: expect.objectContaining({ lyrics, isPureMusic: false }),
            }),
        }));
        // The pick settled on the song's own lyric: no override is stored,
        // only the negative-cache stamp that stops a re-search every play.
        expect(saveLyricsStateMock).toHaveBeenCalledWith(qqSong, expect.objectContaining({
            autoLyricMatchCheckedAt: expect.any(Number),
        }));
        expect(saveLyricsStateMock.mock.calls[0][1].hasOnlineOverride).toBeUndefined();
    });

    // With the best-lyric search on, the lyrics are fetched for the search anyway: an entry saved before chorus origins
    // (#1333) is not fetched a second time ahead of the audio.
    it('asks the source for the lyrics once when the cached entry predates chorus origins', async () => {
        const stale = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'line', words: [], isChorus: true, chorusEffect: 'bars' as const }],
            isWordByWord: false,
        };
        songCacheMock.mockResolvedValue(stale);
        lyricsMock.mockResolvedValue({ lyrics: null, isPureMusic: false });
        autoMatchMock.mockResolvedValue(null);

        await loadOnlineSongLyrics(song, null, null, { isCurrent: () => true, onLyrics: vi.fn(), onDone: vi.fn() });

        expect(lyricsMock).toHaveBeenCalledOnce();
    });

    it('lets auto-match ask the song\'s provider for the artist\'s other name', async () => {
        const ytmSong: SongResult = { ...song, sourceRef: { kind: 'online', providerId: 'ytm', mediaId: 'online-song' } };
        lyricsMock.mockResolvedValue({ lyrics: null, isPureMusic: false });
        autoMatchMock.mockResolvedValue(null);
        otherArtistNameMock.mockResolvedValue('Oasis');

        await loadOnlineSongLyrics(ytmSong, null, null, { isCurrent: () => true, onLyrics: vi.fn(), onDone: vi.fn() });

        const options = autoMatchMock.mock.calls[0][3];
        // Nothing is asked until the matcher needs it.
        expect(otherArtistNameMock).not.toHaveBeenCalled();
        expect(await options.alternateArtist()).toBe('Oasis');
        expect(otherArtistNameMock).toHaveBeenCalledExactlyOnceWith(ytmSong);
    });

    it('reports done before the auto-match search finishes, so audio never waits on it', async () => {
        // onDone is what releases playback. Auto-match asks every provider for a BETTER lyric file
        // and takes seconds when it finds none - an instrumental interlude matches nothing
        // anywhere. Holding the audio for an optional upgrade turned every such song change into
        // seconds of silence, and with a blended change the outgoing track has already ended by
        // then, so silence is all that is left.
        const lyrics = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'line', words: [] }],
            isWordByWord: false,
        };
        lyricsMock.mockResolvedValue({
            lyrics,
            mainText: '[00:00.00]line',
            wordByWordText: null,
            translationText: null,
            isPureMusic: false,
            chorusRanges: [],
        });

        let finishAutoMatch = () => { };
        autoMatchMock.mockReturnValue(new Promise(resolve => {
            finishAutoMatch = () => resolve(null);
        }));

        const onDone = vi.fn();
        const onLyrics = vi.fn();
        const pending = loadOnlineSongLyrics(song, null, null, {
            isCurrent: () => true,
            onLyrics,
            onDone,
        });

        await vi.waitFor(() => expect(autoMatchMock).toHaveBeenCalled());

        // Still inside the search, and playback has already been let go.
        expect(onDone).toHaveBeenCalled();
        expect(onLyrics).toHaveBeenCalledWith(lyrics);

        finishAutoMatch();
        await pending;
    });

    // A line-only override an earlier automatic pick settled for (the
    // word-by-word source timed out that day) must not lock the song to
    // those lines: the pick runs again and a word-by-word lyric replaces
    // them. This was the reported "lyrics run fast" surviving the timeout
    // widening - the stored lines sat ~0.65 s ahead of the vocal.
    it('re-searches an automatic line-only override and upgrades it to word-by-word', async () => {
        const lineOnly = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'line', words: [] }],
            isWordByWord: false,
        };
        const wordLevel = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'line', words: [{ text: 'line', startTime: 0, endTime: 1 }] }],
            isWordByWord: true,
        };
        loadLyricsStateMock.mockResolvedValue({
            lyricsSource: 'online',
            hasOnlineOverride: true,
            onlineOverrideLyrics: lineOnly,
            matchedLyricsSource: 'kugou',
        });
        lyricsMock.mockResolvedValue({ lyrics: lineOnly, isPureMusic: false, chorusRanges: [] });
        autoMatchMock.mockResolvedValue({ lyrics: wordLevel, source: 'qq', id: 201, song });

        const onLyrics = vi.fn();
        await loadOnlineSongLyrics(song, null, null, { isCurrent: () => true, onLyrics, onDone: vi.fn() });

        expect(autoMatchMock).toHaveBeenCalled();
        expect(onLyrics).toHaveBeenLastCalledWith(wordLevel);
        expect(saveLyricsStateMock).toHaveBeenCalledWith(song, expect.objectContaining({
            hasOnlineOverride: true,
            onlineOverrideLyrics: wordLevel,
            onlineOverrideChosenByHand: false,
        }));
    });

    it('never re-searches a line-only match the listener picked by hand', async () => {
        const lineOnly = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'line', words: [] }],
            isWordByWord: false,
        };
        loadLyricsStateMock.mockResolvedValue({
            lyricsSource: 'online',
            hasOnlineOverride: true,
            onlineOverrideLyrics: lineOnly,
            onlineOverrideChosenByHand: true,
            matchedLyricsSource: 'qq',
        });
        lyricsMock.mockResolvedValue({ lyrics: lineOnly, isPureMusic: false, chorusRanges: [] });
        autoMatchMock.mockResolvedValue(null);

        await loadOnlineSongLyrics(song, null, null, { isCurrent: () => true, onLyrics: vi.fn(), onDone: vi.fn() });

        expect(autoMatchMock).not.toHaveBeenCalled();
    });

    it('never re-searches a legacy line-only state that reads as hand-picked', async () => {
        // Stored before onlineOverrideChosenByHand existed: a hand pick
        // recorded matchedIsPureMusic: false, the automatic pick left it unset.
        const lineOnly = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'hand', words: [] }],
            isWordByWord: false,
        };
        loadLyricsStateMock.mockResolvedValue({
            lyricsSource: 'online',
            hasOnlineOverride: true,
            onlineOverrideLyrics: lineOnly,
            matchedIsPureMusic: false,
            matchedLyricsSource: 'qq',
        });
        lyricsMock.mockResolvedValue({ lyrics: lineOnly, isPureMusic: false, chorusRanges: [] });

        await loadOnlineSongLyrics(song, null, null, { isCurrent: () => true, onLyrics: vi.fn(), onDone: vi.fn() });

        expect(autoMatchMock).not.toHaveBeenCalled();
        expect(saveLyricsStateMock).not.toHaveBeenCalled();
    });

    it('keeps the stored lines where the re-search finds only other lines', async () => {
        const stored = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'stored', words: [] }],
            isWordByWord: false,
        };
        const other = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'other', words: [] }],
            isWordByWord: false,
        };
        loadLyricsStateMock.mockResolvedValue({
            lyricsSource: 'online',
            hasOnlineOverride: true,
            onlineOverrideLyrics: stored,
            onlineOverrideChosenByHand: false,
            matchedLyricsSource: 'qq',
        });
        lyricsMock.mockResolvedValue({ lyrics: stored, isPureMusic: false, chorusRanges: [] });
        autoMatchMock.mockResolvedValue({ lyrics: other, source: 'netease', id: 101, song });

        const onLyrics = vi.fn();
        await loadOnlineSongLyrics(song, null, null, { isCurrent: () => true, onLyrics, onDone: vi.fn() });

        expect(onLyrics).toHaveBeenLastCalledWith(stored);
        expect(saveLyricsStateMock).toHaveBeenCalledWith(song, expect.objectContaining({
            onlineOverrideLyrics: stored,
            autoLyricMatchCheckedAt: expect.any(Number),
        }));
    });

    it('keeps the stored lines where the re-search verdict is pure music', async () => {
        const stored = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'stored', words: [] }],
            isWordByWord: false,
        };
        loadLyricsStateMock.mockResolvedValue({
            lyricsSource: 'online',
            hasOnlineOverride: true,
            onlineOverrideLyrics: stored,
            onlineOverrideChosenByHand: false,
            matchedLyricsSource: 'qq',
        });
        lyricsMock.mockResolvedValue({ lyrics: stored, isPureMusic: false, chorusRanges: [] });
        autoMatchMock.mockResolvedValue({ isPureMusic: true, source: 'netease', id: 101 });

        const onLyrics = vi.fn();
        await loadOnlineSongLyrics(song, null, null, { isCurrent: () => true, onLyrics, onDone: vi.fn() });

        expect(onLyrics).toHaveBeenLastCalledWith(stored);
        expect(saveLyricsStateMock.mock.calls[0][1].matchedIsPureMusic).toBeUndefined();
    });

    it('does not re-search inside the negative-cache interval', async () => {
        const stored = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'stored', words: [] }],
            isWordByWord: false,
        };
        loadLyricsStateMock.mockResolvedValue({
            lyricsSource: 'online',
            hasOnlineOverride: true,
            onlineOverrideLyrics: stored,
            onlineOverrideChosenByHand: false,
            matchedLyricsSource: 'qq',
            autoLyricMatchCheckedAt: Date.now(),
            autoLyricMatchPreferredSource: 'qq',
        });
        lyricsMock.mockResolvedValue({ lyrics: stored, isPureMusic: false, chorusRanges: [] });

        const onLyrics = vi.fn();
        await loadOnlineSongLyrics(song, null, null, { isCurrent: () => true, onLyrics, onDone: vi.fn() });

        expect(autoMatchMock).not.toHaveBeenCalled();
        expect(onLyrics).toHaveBeenLastCalledWith(stored);
    });

    it('upgrades to the own word-by-word lyric over a stored line override', async () => {
        const stored = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'stored', words: [] }],
            isWordByWord: false,
        };
        const ownWord = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'own', words: [{ text: 'own', startTime: 0, endTime: 1 }] }],
            isWordByWord: true,
        };
        lyricSettings.preferredAlternativeLyricSource = 'kugou';
        prefersOwnWordByWordMock.mockReturnValue(true);
        loadLyricsStateMock.mockResolvedValue({
            lyricsSource: 'online',
            hasOnlineOverride: true,
            onlineOverrideLyrics: stored,
            onlineOverrideChosenByHand: false,
            matchedLyricsSource: 'qq',
        });
        lyricsMock.mockResolvedValue({ lyrics: ownWord, isPureMusic: false, chorusRanges: [] });
        autoMatchMock.mockResolvedValue(null);

        const onLyrics = vi.fn();
        await loadOnlineSongLyrics(song, null, null, { isCurrent: () => true, onLyrics, onDone: vi.fn() });

        expect(onLyrics).toHaveBeenLastCalledWith(ownWord);
        expect(saveLyricsStateMock).toHaveBeenCalledWith(song, expect.objectContaining({
            hasOnlineOverride: false,
            onlineOverrideLyrics: null,
        }));
    });

    it('upgrades to the own word-by-word lyric of a platform that is not a lyric source', async () => {
        // The platform cannot be searched as a lyric source, but its own
        // word timing for this song is still the upgrade over a stored
        // automatic line override.
        const bodianSong: SongResult = {
            ...song,
            sourceRef: { kind: 'online', providerId: 'bodian', mediaId: 'online-song' },
        };
        const stored = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'stored', words: [] }],
            isWordByWord: false,
        };
        const ownWord = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'own', words: [{ text: 'own', startTime: 0, endTime: 1 }] }],
            isWordByWord: true,
        };
        loadLyricsStateMock.mockResolvedValue({
            lyricsSource: 'online',
            hasOnlineOverride: true,
            onlineOverrideLyrics: stored,
            onlineOverrideChosenByHand: false,
            matchedLyricsSource: 'qq',
        });
        lyricsMock.mockResolvedValue({ lyrics: ownWord, isPureMusic: false, chorusRanges: [] });
        autoMatchMock.mockResolvedValue(null);

        const onLyrics = vi.fn();
        await loadOnlineSongLyrics(bodianSong, null, null, { isCurrent: () => true, onLyrics, onDone: vi.fn() });

        expect(onLyrics).toHaveBeenLastCalledWith(ownWord);
        expect(saveLyricsStateMock).toHaveBeenCalledWith(bodianSong, expect.objectContaining({
            hasOnlineOverride: false,
            onlineOverrideLyrics: null,
        }));
        expect(saveLyricsStateMock.mock.calls[0][1].matchedLyricsSource).toBeUndefined();
    });

    it('stamps only the short interval where the search failed transiently', async () => {
        const stored = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'stored', words: [] }],
            isWordByWord: false,
        };
        loadLyricsStateMock.mockResolvedValue({
            lyricsSource: 'online',
            hasOnlineOverride: true,
            onlineOverrideLyrics: stored,
            onlineOverrideChosenByHand: false,
            matchedLyricsSource: 'qq',
        });
        lyricsMock.mockResolvedValue({ lyrics: stored, isPureMusic: false, chorusRanges: [] });
        autoMatchMock.mockImplementation(async (
            _title: string, _artist: string, _duration: number,
            options: { onTransientFailure?: () => void },
        ) => {
            options.onTransientFailure?.();
            return null;
        });

        await loadOnlineSongLyrics(song, null, null, { isCurrent: () => true, onLyrics: vi.fn(), onDone: vi.fn() });

        expect(saveLyricsStateMock).toHaveBeenCalledWith(song, expect.objectContaining({
            autoLyricMatchCheckedAt: expect.any(Number),
            autoLyricMatchRetryMs: 10 * 60 * 1000,
            autoLyricMatchPreferredSource: 'qq',
        }));
    });

    it('re-searches inside the interval where the preferred source changed or the stamp is in the future', async () => {
        const stored = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'stored', words: [] }],
            isWordByWord: false,
        };
        lyricsMock.mockResolvedValue({ lyrics: stored, isPureMusic: false, chorusRanges: [] });
        autoMatchMock.mockResolvedValue(null);

        loadLyricsStateMock.mockResolvedValue({
            lyricsSource: 'online',
            hasOnlineOverride: true,
            onlineOverrideLyrics: stored,
            onlineOverrideChosenByHand: false,
            matchedLyricsSource: 'qq',
            autoLyricMatchCheckedAt: Date.now(),
            autoLyricMatchPreferredSource: 'netease',
        });
        await loadOnlineSongLyrics(song, null, null, { isCurrent: () => true, onLyrics: vi.fn(), onDone: vi.fn() });
        expect(autoMatchMock).toHaveBeenCalledTimes(1);

        loadLyricsStateMock.mockResolvedValue({
            lyricsSource: 'online',
            hasOnlineOverride: true,
            onlineOverrideLyrics: stored,
            onlineOverrideChosenByHand: false,
            matchedLyricsSource: 'qq',
            autoLyricMatchCheckedAt: Date.now() + 24 * 60 * 60 * 1000,
            autoLyricMatchPreferredSource: 'qq',
        });
        await loadOnlineSongLyrics(song, null, null, { isCurrent: () => true, onLyrics: vi.fn(), onDone: vi.fn() });
        expect(autoMatchMock).toHaveBeenCalledTimes(2);
    });

    it('shows no lyric for a DJ track whose stored override is line-only', async () => {
        const djSong: SongResult = { ...song, name: 'Song (DJ版)' };
        const stored = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'stored', words: [] }],
            isWordByWord: false,
        };
        loadLyricsStateMock.mockResolvedValue({
            lyricsSource: 'online',
            hasOnlineOverride: true,
            onlineOverrideLyrics: stored,
            onlineOverrideChosenByHand: false,
            matchedLyricsSource: 'qq',
        });
        lyricsMock.mockResolvedValue({ lyrics: stored, isPureMusic: false, chorusRanges: [] });
        autoMatchMock.mockResolvedValue({ lyrics: stored, source: 'netease', id: 101, song: djSong });

        const onLyrics = vi.fn();
        await loadOnlineSongLyrics(djSong, null, null, { isCurrent: () => true, onLyrics, onDone: vi.fn() });

        expect(onLyrics).toHaveBeenLastCalledWith(null);
        expect(onLyrics).not.toHaveBeenCalledWith(stored);
    });

    it('does not overwrite a hand pick made while the search ran', async () => {
        const stored = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'stored', words: [] }],
            isWordByWord: false,
        };
        const hand = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'hand', words: [] }],
            isWordByWord: false,
        };
        const wordLevel = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'word', words: [{ text: 'word', startTime: 0, endTime: 1 }] }],
            isWordByWord: true,
        };
        loadLyricsStateMock
            .mockResolvedValueOnce({
                lyricsSource: 'online',
                hasOnlineOverride: true,
                onlineOverrideLyrics: stored,
                onlineOverrideChosenByHand: false,
                matchedSongId: 'q1',
                matchedLyricsSource: 'qq',
            })
            .mockResolvedValue({
                lyricsSource: 'online',
                hasOnlineOverride: true,
                onlineOverrideLyrics: hand,
                onlineOverrideChosenByHand: true,
                matchedSongId: 'hand-1',
                matchedLyricsSource: 'netease',
            });
        lyricsMock.mockResolvedValue({ lyrics: stored, isPureMusic: false, chorusRanges: [] });
        autoMatchMock.mockResolvedValue({ lyrics: wordLevel, source: 'qq', id: 201, song });

        const onLyrics = vi.fn();
        await loadOnlineSongLyrics(song, null, null, { isCurrent: () => true, onLyrics, onDone: vi.fn() });

        expect(saveLyricsStateMock).not.toHaveBeenCalled();
        expect(onLyrics).toHaveBeenLastCalledWith(hand);
    });

    it('does not write where the setting was turned off while the search ran', async () => {
        const stored = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'stored', words: [] }],
            isWordByWord: false,
        };
        const wordLevel = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'word', words: [{ text: 'word', startTime: 0, endTime: 1 }] }],
            isWordByWord: true,
        };
        loadLyricsStateMock.mockResolvedValue({
            lyricsSource: 'online',
            hasOnlineOverride: true,
            onlineOverrideLyrics: stored,
            onlineOverrideChosenByHand: false,
            matchedLyricsSource: 'qq',
        });
        lyricsMock.mockResolvedValue({ lyrics: stored, isPureMusic: false, chorusRanges: [] });
        autoMatchMock.mockImplementation(async () => {
            lyricSettings.autoUseBestLyric = false;
            return { lyrics: wordLevel, source: 'qq', id: 201, song };
        });

        const onLyrics = vi.fn();
        await loadOnlineSongLyrics(song, null, null, { isCurrent: () => true, onLyrics, onDone: vi.fn() });

        expect(saveLyricsStateMock).not.toHaveBeenCalled();
        expect(onLyrics).toHaveBeenLastCalledWith(stored);
    });
});


describe('line lyrics in hand survive the word-by-word upgrade', () => {
    const stored = {
        lines: [{ startTime: 0, endTime: 1, fullText: 'stored', words: [] }],
        isWordByWord: false,
    };
    const autoLineState = {
        lyricsSource: 'online' as const,
        hasOnlineOverride: true,
        onlineOverrideLyrics: stored,
        onlineOverrideChosenByHand: false,
        matchedLyricsSource: 'qq' as const,
    };

    beforeEach(() => {
        vi.clearAllMocks();
        songCacheMock.mockResolvedValue(stored);
        loadLyricsStateMock.mockResolvedValue(autoLineState);
        autoMatchMock.mockResolvedValue(null);
    });

    // The regression (2026-12-17, unlogged full track playing with no lyrics
    // at all): an automatic line override no longer ends the load from the
    // cache, so the load went on to ask the song's own platform - and where
    // that request failed, the whole load threw and the caller cleared the
    // lyrics, although the stored lines were in hand the whole time.
    it('keeps the stored lines where the own-platform lyric request fails', async () => {
        lyricsMock.mockRejectedValue(new OnlineProviderError('unavailable', 'the provider could not be reached', 'kugou'));

        const onLyrics = vi.fn();
        await loadOnlineSongLyrics(song, null, null, { isCurrent: () => true, onLyrics, onDone: vi.fn() });

        // The upgrade search still ran; it simply found nothing to replace
        // the lines with.
        expect(autoMatchMock).toHaveBeenCalled();
        expect(onLyrics).toHaveBeenCalledWith(stored);
        expect(onLyrics).toHaveBeenLastCalledWith(stored);
        expect(onLyrics).not.toHaveBeenCalledWith(null);
    });

    it('shows the stored lines at once, before the own-platform request settles', async () => {
        let finishFetch: (value: unknown) => void = () => { };
        lyricsMock.mockReturnValue(new Promise(resolve => { finishFetch = resolve; }));

        const onLyrics = vi.fn();
        const pending = loadOnlineSongLyrics(song, null, null, { isCurrent: () => true, onLyrics, onDone: vi.fn() });

        await vi.waitFor(() => expect(lyricsMock).toHaveBeenCalled());
        expect(onLyrics).toHaveBeenCalledWith(stored);

        finishFetch({ lyrics: stored, isPureMusic: false, chorusRanges: [] });
        await pending;
        expect(onLyrics).toHaveBeenLastCalledWith(stored);
    });

    it('keeps the stored lines where the upgrade search itself throws', async () => {
        lyricsMock.mockResolvedValue({ lyrics: null, isPureMusic: false, chorusRanges: [] });
        autoMatchMock.mockRejectedValue(new Error('search exploded'));

        const onLyrics = vi.fn();
        await loadOnlineSongLyrics(song, null, null, { isCurrent: () => true, onLyrics, onDone: vi.fn() });

        expect(onLyrics).toHaveBeenLastCalledWith(stored);
        expect(onLyrics).not.toHaveBeenCalledWith(null);
    });

    it('keeps the stored lines where the upgrade answers empty word lyrics', async () => {
        lyricsMock.mockResolvedValue({ lyrics: stored, isPureMusic: false, chorusRanges: [] });
        autoMatchMock.mockResolvedValue({
            lyrics: { lines: [], isWordByWord: true },
            source: 'qq',
            id: 201,
            song,
            isPureMusic: false,
        });

        const onLyrics = vi.fn();
        await loadOnlineSongLyrics(song, null, null, { isCurrent: () => true, onLyrics, onDone: vi.fn() });

        expect(onLyrics).toHaveBeenLastCalledWith(stored);
        expect(saveLyricsStateMock).toHaveBeenCalledWith(song, expect.objectContaining({
            onlineOverrideLyrics: stored,
        }));
    });

    it('shows cached lines over a stored pure-music verdict', async () => {
        loadLyricsStateMock.mockResolvedValue({
            lyricsSource: 'online',
            hasOnlineOverride: true,
            onlineOverrideLyrics: null,
            matchedIsPureMusic: true,
        });

        const onLyrics = vi.fn();
        const onPureMusicChange = vi.fn();
        await loadOnlineSongLyrics(song, null, null, {
            isCurrent: () => true,
            onLyrics,
            onPureMusicChange,
            onDone: vi.fn(),
        });

        expect(onLyrics).toHaveBeenLastCalledWith(stored);
        expect(onPureMusicChange).toHaveBeenLastCalledWith(false);
    });

    it('still shows no line lyric for a DJ track when the own request fails', async () => {
        const djSong: SongResult = { ...song, name: 'Song (DJ版)' };
        lyricsMock.mockRejectedValue(new OnlineProviderError('unavailable', 'the provider could not be reached', 'kugou'));

        const onLyrics = vi.fn();
        await loadOnlineSongLyrics(djSong, null, null, { isCurrent: () => true, onLyrics, onDone: vi.fn() });

        expect(autoMatchMock).toHaveBeenCalled();
        expect(onLyrics).not.toHaveBeenCalledWith(stored);
        expect(onLyrics).toHaveBeenLastCalledWith(null);
    });

    const lyricCacheWrites = () => saveToCacheMock.mock.calls
        .filter(([key]) => typeof key === 'string' && key.startsWith('lyric_') && !key.endsWith('_meta'))
        .map(([, value]) => value);
    const wordLyrics = {
        lines: [{ startTime: 0, endTime: 1, fullText: 'word', words: [{ text: 'word', startTime: 0, endTime: 1 }] }],
        isWordByWord: true,
    };

    it('keeps a manual pure-music pick empty over cached lines', async () => {
        loadLyricsStateMock.mockResolvedValue({
            lyricsSource: 'online',
            hasOnlineOverride: true,
            onlineOverrideLyrics: null,
            onlineOverrideChosenByHand: true,
            matchedIsPureMusic: true,
            matchedSongId: 'picked-1',
        });
        lyricsMock.mockResolvedValue({ lyrics: stored, isPureMusic: false, chorusRanges: [] });

        const onLyrics = vi.fn();
        const onPureMusicChange = vi.fn();
        await loadOnlineSongLyrics(song, null, null, {
            isCurrent: () => true, onLyrics, onPureMusicChange, onDone: vi.fn(),
        });

        expect(onLyrics).not.toHaveBeenCalledWith(stored);
        expect(onLyrics).toHaveBeenLastCalledWith(null);
        expect(onPureMusicChange).toHaveBeenLastCalledWith(true);
    });

    it('does not leak base lines for a DJ track under an empty import', async () => {
        const djSong: SongResult = { ...song, name: 'Song (DJ版)' };
        const emptyImport = { lines: [], isWordByWord: false };
        loadLyricsStateMock.mockResolvedValue({
            lyricsSource: 'imported',
            importedLyrics: emptyImport,
            importedLyricsName: 'song.lrc',
        });
        lyricsMock.mockResolvedValue({ lyrics: stored, isPureMusic: false, chorusRanges: [] });

        const onLyrics = vi.fn();
        await loadOnlineSongLyrics(djSong, null, null, { isCurrent: () => true, onLyrics, onDone: vi.fn() });

        expect(onLyrics).not.toHaveBeenCalledWith(stored);
        expect(onLyrics).toHaveBeenLastCalledWith(emptyImport);
    });

    it('keeps shown lines where the pick is turned off mid-search', async () => {
        loadLyricsStateMock.mockResolvedValue(null);
        lyricsMock.mockResolvedValue({ lyrics: null, isPureMusic: false, chorusRanges: [] });
        autoMatchMock.mockImplementation(async () => {
            lyricSettings.autoUseBestLyric = false;
            return { lyrics: wordLyrics, source: 'qq', id: 201, song, isPureMusic: false };
        });

        const onLyrics = vi.fn();
        await loadOnlineSongLyrics(song, null, null, { isCurrent: () => true, onLyrics, onDone: vi.fn() });

        expect(onLyrics).toHaveBeenLastCalledWith(stored);
        expect(onLyrics).not.toHaveBeenCalledWith(null);
        expect(saveLyricsStateMock).not.toHaveBeenCalled();
    });

    it('does not store a pure-music verdict over floor lines', async () => {
        loadLyricsStateMock.mockResolvedValue(null);
        lyricsMock.mockResolvedValue({ lyrics: null, isPureMusic: false, chorusRanges: [] });
        autoMatchMock.mockResolvedValue({ isPureMusic: true, source: 'qq', id: 201 });

        const onLyrics = vi.fn();
        const onPureMusicChange = vi.fn();
        await loadOnlineSongLyrics(song, null, null, {
            isCurrent: () => true, onLyrics, onPureMusicChange, onDone: vi.fn(),
        });

        expect(onLyrics).toHaveBeenLastCalledWith(stored);
        expect(onPureMusicChange).toHaveBeenLastCalledWith(false);
        expect(saveLyricsStateMock).toHaveBeenCalledWith(song, expect.objectContaining({
            autoLyricMatchCheckedAt: expect.any(Number),
        }));
        expect(saveLyricsStateMock.mock.calls[0][1].matchedIsPureMusic).toBeUndefined();
    });

    it('does not downgrade a cached word lyric with line lyrics', async () => {
        loadLyricsStateMock.mockResolvedValue(null);
        songCacheMock.mockResolvedValue(wordLyrics);
        lyricsMock.mockResolvedValue({ lyrics: stored, isPureMusic: false, chorusRanges: [] });

        const onLyrics = vi.fn();
        await loadOnlineSongLyrics(song, null, null, { isCurrent: () => true, onLyrics, onDone: vi.fn() });

        expect(onLyrics).toHaveBeenLastCalledWith(stored);
        expect(lyricCacheWrites()).not.toContain(stored);
    });

    it('does not write an accepted override into the base lyric cache', async () => {
        songCacheMock.mockResolvedValue(null);
        lyricsMock.mockResolvedValue({ lyrics: stored, isPureMusic: false, chorusRanges: [] });
        autoMatchMock.mockResolvedValue({
            lyrics: wordLyrics, source: 'qq', id: 201, song, isPureMusic: false,
        });

        const onLyrics = vi.fn();
        await loadOnlineSongLyrics(song, null, null, { isCurrent: () => true, onLyrics, onDone: vi.fn() });

        expect(onLyrics).toHaveBeenLastCalledWith(wordLyrics);
        expect(saveLyricsStateMock).toHaveBeenCalledWith(song, expect.objectContaining({
            onlineOverrideLyrics: wordLyrics,
        }));
        expect(lyricCacheWrites()).not.toContain(wordLyrics);
    });

    it('does not let empty prefetched lyrics overwrite the cache', async () => {
        const empty = { lines: [], isWordByWord: false };
        loadLyricsStateMock.mockResolvedValue({
            ...autoLineState,
            autoLyricMatchCheckedAt: Date.now(),
            autoLyricMatchPreferredSource: 'qq',
        });
        songCacheMock.mockResolvedValue(wordLyrics);

        const onLyrics = vi.fn();
        await loadOnlineSongLyrics(song, { lyrics: empty, lyricRaw: null } as any, null, {
            isCurrent: () => true, onLyrics, onDone: vi.fn(),
        });

        expect(onLyrics).toHaveBeenLastCalledWith(stored);
        expect(lyricCacheWrites()).not.toContain(empty);
        expect(lyricCacheWrites()).not.toContain(stored);
    });

    it('stamps the transient retry marker where a DJ search throws', async () => {
        const djSong: SongResult = { ...song, name: 'Song (DJ版)' };
        lyricsMock.mockResolvedValue({ lyrics: stored, isPureMusic: false, chorusRanges: [] });
        autoMatchMock.mockRejectedValue(new Error('search exploded'));

        const onLyrics = vi.fn();
        await loadOnlineSongLyrics(djSong, null, null, { isCurrent: () => true, onLyrics, onDone: vi.fn() });

        expect(onLyrics).not.toHaveBeenCalledWith(stored);
        expect(onLyrics).toHaveBeenLastCalledWith(null);
        expect(saveLyricsStateMock).toHaveBeenCalledWith(djSong, expect.objectContaining({
            autoLyricMatchCheckedAt: expect.any(Number),
            autoLyricMatchRetryMs: 10 * 60 * 1000,
        }));
    });
});

describe('a song whose provider has no lyrics of its own', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        songCacheMock.mockResolvedValue(null);
        loadLyricsStateMock.mockResolvedValue(null);
    });

    const youtubeSong: SongResult = {
        ...song,
        id: 'dQw4w9WgXcQ',
        name: 'Rick Astley - Never Gonna Give You Up (Official Video)',
        artists: [{ id: 'Rick Astley', name: 'Rick Astley' }],
        album: { id: '', name: '', coverUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg' },
        durationMs: 0,
        isVideo: true,
        sourceRef: { kind: 'online', providerId: 'youtube', mediaId: 'dQw4w9WgXcQ' },
    };

    // "No lyrics of its own" is not a failed load: the automatic match is the only lyric
    // source for such a song, and it still runs. A miss there ends with no lyrics (the
    // "no lyrics" state), not with the failed state.
    it('runs the automatic match instead of failing the load when the provider answers unsupported', async () => {
        lyricsMock.mockRejectedValue(new OnlineProviderError('unsupported', 'lyrics is not supported by youtube', 'youtube'));
        autoMatchMock.mockResolvedValue(null);
        const onLyrics = vi.fn();
        const onDone = vi.fn();

        await loadOnlineSongLyrics(youtubeSong, null, null, { isCurrent: () => true, onLyrics, onDone });

        expect(autoMatchMock).toHaveBeenCalledWith(
            'Rick Astley - Never Gonna Give You Up (Official Video)',
            'Rick Astley',
            0,
            expect.anything(),
        );
        expect(autoMatchMock.mock.calls[0][3].providerCandidate).toBeUndefined();
        expect(onLyrics).toHaveBeenCalledWith(null);
        expect(onDone).toHaveBeenCalled();
    });

    // The distinction the panel shows rests on this: a request that really failed still
    // rejects, so the caller can report it as a failed load with a retry.
    it('still fails the load when the lyric request itself fails', async () => {
        lyricsMock.mockRejectedValue(new OnlineProviderError('unavailable', 'the provider could not be reached', 'kugou'));
        autoMatchMock.mockResolvedValue(null);

        await expect(loadOnlineSongLyrics(song, null, null, {
            isCurrent: () => true,
            onLyrics: vi.fn(),
            onDone: vi.fn(),
        })).rejects.toThrow();
        expect(autoMatchMock).not.toHaveBeenCalled();
    });

    it('falls back to the artist named in a video title when the provider has no other name', async () => {
        lyricsMock.mockRejectedValue(new OnlineProviderError('unsupported', 'lyrics is not supported by youtube', 'youtube'));
        autoMatchMock.mockResolvedValue(null);
        otherArtistNameMock.mockResolvedValue(null);

        await loadOnlineSongLyrics(youtubeSong, null, null, { isCurrent: () => true, onLyrics: vi.fn(), onDone: vi.fn() });

        const options = autoMatchMock.mock.calls[0][3];
        expect(await options.alternateArtist()).toBe('Rick Astley');
        expect(otherArtistNameMock).toHaveBeenCalledExactlyOnceWith(youtubeSong);
    });
});

describe('instrumental tracks, once auto-match has settled them', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        songCacheMock.mockResolvedValue(null);
        loadLyricsStateMock.mockResolvedValue(null);
    });

    it('stores the verdict, so the search is not repeated on every play', async () => {
        // Without a stored answer `hasOnlineOverride` stays false, which is the flag that decides
        // whether to auto-match at all - so every instrumental in the library re-ran the full
        // QQ/NetEase/AMLLDB/Kugou search on every prefetch pass and every play, forever.
        lyricsMock.mockResolvedValue({
            lyrics: null,
            mainText: null,
            wordByWordText: null,
            translationText: null,
            isPureMusic: true,
            chorusRanges: [],
        });
        autoMatchMock.mockResolvedValue({ isPureMusic: true, source: 'netease', id: 1 });

        const onLyrics = vi.fn();
        await loadOnlineSongLyrics(song, null, null, {
            isCurrent: () => true,
            onLyrics,
            onDone: vi.fn(),
        });

        expect(saveLyricsStateMock).toHaveBeenCalledWith(song, expect.objectContaining({
            hasOnlineOverride: true,
            matchedIsPureMusic: true,
        }));
        expect(onLyrics).toHaveBeenCalledWith(null);
    });

    it('does not mistake a match from the track\'s own provider for an instrumental', async () => {
        // A MATCH object also carries `isPureMusic: false`, so the old `'isPureMusic' in bestMatch`
        // test was true for it too. A best match that came from the track's own provider fails the
        // override branch above, fell into this one, and had its perfectly good lyrics discarded.
        const lyrics = {
            lines: [{ startTime: 0, endTime: 1, fullText: 'line', words: [] }],
            isWordByWord: false,
        };
        lyricsMock.mockResolvedValue({
            lyrics,
            mainText: '[00:00.00]line',
            wordByWordText: null,
            translationText: null,
            isPureMusic: false,
            chorusRanges: [],
        });
        // song.sourceRef.providerId is 'kugou', so this is the same-provider case.
        autoMatchMock.mockResolvedValue({ lyrics, source: 'kugou', id: 'online-song', song, isPureMusic: false });

        const onLyrics = vi.fn();
        const onPureMusicChange = vi.fn();
        await loadOnlineSongLyrics(song, null, null, {
            isCurrent: () => true,
            onLyrics,
            onPureMusicChange,
            onDone: vi.fn(),
        });

        expect(onLyrics).toHaveBeenLastCalledWith(lyrics);
        expect(onPureMusicChange).not.toHaveBeenCalledWith(true);
        // No pure-music verdict is stored; only the negative-cache stamp.
        expect(saveLyricsStateMock).toHaveBeenCalledWith(song, expect.objectContaining({
            autoLyricMatchCheckedAt: expect.any(Number),
        }));
        expect(saveLyricsStateMock.mock.calls[0][1].matchedIsPureMusic).toBeUndefined();
    });

    it('never takes an imported selection away from the listener', async () => {
        // A background auto-match can run over a track the listener imported lyrics for. Recording
        // the instrumental verdict must not replace their choice - resolveOnlineLyrics still
        // prefers the import.
        const imported = { lines: [], isWordByWord: false };
        const merged = markOnlineLyricsPureMusic({ lyricsSource: 'imported', importedLyrics: imported });

        expect(merged.lyricsSource).toBe('imported');
        expect(merged.importedLyrics).toBe(imported);
        expect(merged.matchedIsPureMusic).toBe(true);
    });
});

describe('lyrics a provider keeps as its own timing', () => {
    const wordLevel = {
        lines: [{ startTime: 0, endTime: 1, fullText: 'line', words: [{ text: 'line', startTime: 0, endTime: 1 }] }],
        isWordByWord: true,
    };

    const load = async () => {
        prefersOwnWordByWordMock.mockReturnValue(true);
        lyricsMock.mockResolvedValue({ lyrics: wordLevel, isPureMusic: false });
        songCacheMock.mockResolvedValue(null);
        loadLyricsStateMock.mockResolvedValue(null);
        autoMatchMock.mockResolvedValue(null);

        const onLyrics = vi.fn();
        await loadOnlineSongLyrics(song, null, null, {
            isCurrent: () => true,
            onLyrics,
            onDone: vi.fn(),
        });
        return onLyrics;
    };

    it('keeps the provider\'s word-level lyrics without a search when it is the preferred source', async () => {
        lyricSettings.preferredAlternativeLyricSource = 'kugou';

        const onLyrics = await load();

        expect(onLyrics).toHaveBeenCalledWith(wordLevel);
        expect(autoMatchMock).not.toHaveBeenCalled();
    });

    it('still asks another preferred source, passing the setting on (issue #1127)', async () => {
        const onLyrics = await load();

        expect(onLyrics).toHaveBeenCalledWith(wordLevel);
        expect(autoMatchMock).toHaveBeenCalledWith('Song', '', 1000, expect.objectContaining({
            preferredSource: 'qq',
            keepOwnWordTiming: true,
        }));
    });

    it('searches as for any song when keeping the provider\'s timing is off', async () => {
        lyricSettings.preferredAlternativeLyricSource = 'kugou';
        lyricSettings.keepProviderWordTiming = false;

        await load();

        expect(autoMatchMock).toHaveBeenCalledWith('Song', '', 1000, expect.objectContaining({ keepOwnWordTiming: false }));
    });
});


describe('aggregate anonymous fallback', () => {
    const aggregateMatch = {
        audioUrl: 'https://audio.test/aggregate-full.mp3',
        providerId: 'aggregate-netease',
        matchedSongId: 'agg-1',
        score: 100,
        estimatedSeconds: 242,
        bitrateKbps: 320,
    };
    const aggSong: SongResult = {
        ...song,
        artists: [{ id: 'artist', name: 'Artist' }],
        durationMs: 242_000,
    };

    beforeEach(() => {
        vi.clearAllMocks();
        cachedAudioMock.mockResolvedValue(null);
        isUrlValidMock.mockReturnValue(true);
        isPreviewAudioSourceMock.mockImplementation((url: string) => url === 'https://audio.test/trial.mp3');
        rescueMock.mockResolvedValue(null);
        aggregateMock.mockResolvedValue(aggregateMatch);
        clearConfirmedPlaybackStatuses();
        resetOnlineRequestCooldowns();
        useOnlineProviderAccountStore.setState({ accounts: {} });
    });

    it('plays the aggregate whole copy instead of a trial, labelled as rescued', async () => {
        sourceMock.mockResolvedValue({ url: 'https://audio.test/trial.mp3', fetchedAt: 1, quality: 'high', preview: true });
        const result = await loadOnlineSongAudioSource(aggSong, 'high', null);
        expect(result).toEqual({
            kind: 'ok',
            audioSrc: aggregateMatch.audioUrl,
            preview: false,
            rescuedFrom: { providerId: 'aggregate-netease', matchedSongId: 'agg-1', score: 100 },
        });
        // The aggregate address is noted whole, so no preview mark can linger on it.
        expect(markAudioSourceAsWholeMock).toHaveBeenCalledWith(aggregateMatch.audioUrl, 'high');
        // Written at the aggregate copy's own tier, guarded against overwriting
        // a newer or higher-quality cached whole address.
        expect(updatePrefetchedAudioUrlMock).toHaveBeenCalledWith(
            aggSong, aggregateMatch.audioUrl, 'high', undefined,
            { lookupStartedAtMs: expect.any(Number) },
        );
    });

    it('plays the aggregate whole copy when the provider gives no address', async () => {
        sourceMock.mockResolvedValue(null);
        const result = await loadOnlineSongAudioSource(aggSong, 'high', null);
        expect(result).toMatchObject({ kind: 'ok', audioSrc: aggregateMatch.audioUrl, preview: false });
    });

    it('starts the aggregate lookup in parallel with the own provider request', async () => {
        let releaseOwn = () => {};
        sourceMock.mockReturnValue(new Promise(resolve => {
            releaseOwn = () => resolve({ url: 'https://audio.test/trial.mp3', fetchedAt: 1, quality: 'high', preview: true });
        }));
        const pending = loadOnlineSongAudioSource(aggSong, 'high', null);
        // Both are out before either answers: serially the aggregate would only
        // start after the own trial verdict landed.
        await vi.waitFor(() => {
            expect(sourceMock).toHaveBeenCalled();
            expect(aggregateMock).toHaveBeenCalled();
        });
        releaseOwn();
        await expect(pending).resolves.toMatchObject({ kind: 'ok', audioSrc: aggregateMatch.audioUrl, preview: false });
    });

    it('never takes the aggregate copy over a whole track from the own provider', async () => {
        // A signed-in member's whole track, nothing suspecting a trial: no
        // aggregate lookup runs at all, and the own source is what plays and
        // what is prefetched.
        useOnlineProviderAccountStore.getState().updateAccount('kugou', { status: 'authenticated' });
        sourceMock.mockResolvedValue({ url: 'https://audio.test/full.mp3', fetchedAt: 1, quality: 'high' });
        const result = await loadOnlineSongAudioSource(aggSong, 'high', null);
        expect(result).toMatchObject({ kind: 'ok', audioSrc: 'https://audio.test/full.mp3' });
        expect(aggregateMock).not.toHaveBeenCalled();
        expect(updatePrefetchedAudioUrlMock).toHaveBeenCalledTimes(1);
        expect(updatePrefetchedAudioUrlMock).toHaveBeenCalledWith(aggSong, 'https://audio.test/full.mp3', 'high', undefined);
        expect(markAudioSourceAsWholeMock).not.toHaveBeenCalled();
    });

    it('starts the aggregate copy when a likely-trial own provider does not answer within the grace', async () => {
        vi.useFakeTimers();
        try {
            useOnlineProviderAccountStore.getState().updateAccount('kugou', { status: 'anonymous' });
            // Explicitly signed out and a trial actually suspected (a confirmed
            // premium verdict): the only conditions an early take may run under.
            noteConfirmedPlaybackStatus(aggSong, 'premium-required');
            sourceMock.mockReturnValue(new Promise(() => {}));
            const pending = loadOnlineSongAudioSource(aggSong, 'high', null);
            await vi.advanceTimersByTimeAsync(4_000);
            await expect(pending).resolves.toMatchObject({
                kind: 'ok', audioSrc: aggregateMatch.audioUrl, preview: false,
            });
        } finally {
            vi.useRealTimers();
        }
    });

    it('plays the trial past the wait cap and aborts the lookup instead of writing late', async () => {
        vi.useFakeTimers();
        try {
            let releaseAggregate = () => {};
            let aggregateSignal: AbortSignal | undefined;
            aggregateMock.mockImplementation((_input: unknown, signal?: AbortSignal) => {
                aggregateSignal = signal;
                return new Promise(resolve => {
                    releaseAggregate = () => resolve(aggregateMatch);
                });
            });
            sourceMock.mockResolvedValue({ url: 'https://audio.test/trial.mp3', fetchedAt: 1, quality: 'high', preview: true });
            const pending = loadOnlineSongAudioSource(aggSong, 'high', null);
            await vi.advanceTimersByTimeAsync(25_000);
            // The trial stands for this play: it never sounds, then jumps.
            await expect(pending).resolves.toEqual({
                kind: 'ok', audioSrc: 'https://audio.test/trial.mp3', preview: true,
            });
            // Past the cap the lookup is aborted, not left running to write a
            // late copy over whatever the cache gained meanwhile.
            expect(aggregateSignal?.aborted).toBe(true);
            releaseAggregate();
            await vi.advanceTimersByTimeAsync(0);
            expect(updatePrefetchedAudioUrlMock).not.toHaveBeenCalledWith(
                aggSong, aggregateMatch.audioUrl, expect.anything(), expect.anything(), expect.anything(),
            );
            expect(markAudioSourceAsWholeMock).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });

    it('rescues a first-time signed-in non-member trial after the verdict, cap from the verdict', async () => {
        vi.useFakeTimers();
        try {
            // Signed in is not able to play whole: this account is handed a
            // trial ("当前账号仅可试听此歌曲"). Nothing suspects a trial yet,
            // so no lookup runs in parallel; the trial verdict starts it, and
            // the 25 s cap runs from that verdict, not from the play's start:
            // a copy landing 20 s after a verdict 10 s in still rescues.
            useOnlineProviderAccountStore.getState().updateAccount('kugou', {
                status: 'authenticated',
                user: { id: 'non-member', nickname: 'Non Member' },
            });
            let releaseAggregate = () => {};
            aggregateMock.mockReturnValue(new Promise(resolve => {
                releaseAggregate = () => resolve(aggregateMatch);
            }));
            let releaseOwn = () => {};
            sourceMock.mockReturnValue(new Promise(resolve => {
                releaseOwn = () => resolve({ url: 'https://audio.test/trial.mp3', fetchedAt: 1, quality: 'high', preview: true });
            }));
            const pending = loadOnlineSongAudioSource(aggSong, 'high', null);
            await vi.advanceTimersByTimeAsync(10_000);
            expect(sourceMock).toHaveBeenCalled();
            expect(aggregateMock).not.toHaveBeenCalled();
            releaseOwn();
            await vi.advanceTimersByTimeAsync(0);
            expect(aggregateMock).toHaveBeenCalledTimes(1);
            await vi.advanceTimersByTimeAsync(20_000);
            releaseAggregate();
            await expect(pending).resolves.toMatchObject({
                kind: 'ok', audioSrc: aggregateMatch.audioUrl, preview: false,
            });
        } finally {
            vi.useRealTimers();
        }
    });

    it('never early-takes for a signed-in account on an old premium verdict: a late whole track wins', async () => {
        vi.useFakeTimers();
        try {
            useOnlineProviderAccountStore.getState().updateAccount('kugou', {
                status: 'authenticated',
                user: { id: 'non-member', nickname: 'Non Member' },
            });
            // This session handed this account a trial earlier, but the
            // verdict has no expiry: the account may have become a member
            // since. The lookup still runs in parallel (a trial is
            // suspected), yet the ready aggregate copy must not start over
            // the slow own answer, write the prefetch cache, and leave the
            // late whole track discarded — the downgrade sticking.
            noteConfirmedPlaybackStatus(aggSong, 'premium-required');
            let aggregateSignal: AbortSignal | undefined;
            aggregateMock.mockImplementation((_input: unknown, signal?: AbortSignal) => {
                aggregateSignal = signal;
                return Promise.resolve(aggregateMatch);
            });
            let releaseOwn = () => {};
            sourceMock.mockReturnValue(new Promise(resolve => {
                releaseOwn = () => resolve({ url: 'https://audio.test/full.mp3', fetchedAt: 1, quality: 'lossless' });
            }));
            const pending = loadOnlineSongAudioSource(aggSong, 'lossless', null);
            await vi.advanceTimersByTimeAsync(10_000);
            expect(aggregateMock).toHaveBeenCalledTimes(1);
            expect(updatePrefetchedAudioUrlMock).not.toHaveBeenCalled();
            expect(markAudioSourceAsWholeMock).not.toHaveBeenCalled();
            releaseOwn();
            await expect(pending).resolves.toMatchObject({
                kind: 'ok', audioSrc: 'https://audio.test/full.mp3', preview: false,
            });
            expect(aggregateSignal?.aborted).toBe(true);
            expect(updatePrefetchedAudioUrlMock).toHaveBeenCalledTimes(1);
            expect(updatePrefetchedAudioUrlMock).toHaveBeenCalledWith(aggSong, 'https://audio.test/full.mp3', 'lossless', undefined);
        } finally {
            vi.useRealTimers();
        }
    });

    it('never early-takes over a signed-in member on a default premium status alone', async () => {
        vi.useFakeTimers();
        try {
            useOnlineProviderAccountStore.getState().updateAccount('kugou', {
                status: 'authenticated',
                user: { id: 'member', nickname: 'Member' },
            });
            // The song's status suspects a trial, so speculation runs in
            // parallel, but there is no trial evidence for this account and
            // a signed-in account never early-takes: the ready aggregate
            // copy must not start over the member's slow own answer; the
            // whole track wins serially and the lookup is aborted, never
            // written.
            const premiumSong: SongResult = {
                ...aggSong,
                sourceRef: { kind: 'online', providerId: 'kugou', mediaId: 'online-song', playbackStatus: 'premium-required' },
            };
            let aggregateSignal: AbortSignal | undefined;
            aggregateMock.mockImplementation((_input: unknown, signal?: AbortSignal) => {
                aggregateSignal = signal;
                return Promise.resolve(aggregateMatch);
            });
            let releaseOwn = () => {};
            sourceMock.mockReturnValue(new Promise(resolve => {
                releaseOwn = () => resolve({ url: 'https://audio.test/full.mp3', fetchedAt: 1, quality: 'lossless' });
            }));
            const pending = loadOnlineSongAudioSource(premiumSong, 'lossless', null);
            await vi.advanceTimersByTimeAsync(10_000);
            expect(aggregateMock).toHaveBeenCalledTimes(1);
            expect(updatePrefetchedAudioUrlMock).not.toHaveBeenCalled();
            expect(markAudioSourceAsWholeMock).not.toHaveBeenCalled();
            releaseOwn();
            await expect(pending).resolves.toMatchObject({ kind: 'ok', audioSrc: 'https://audio.test/full.mp3' });
            expect(aggregateSignal?.aborted).toBe(true);
            expect(updatePrefetchedAudioUrlMock).toHaveBeenCalledTimes(1);
            expect(updatePrefetchedAudioUrlMock).toHaveBeenCalledWith(premiumSong, 'https://audio.test/full.mp3', 'lossless', undefined);
        } finally {
            vi.useRealTimers();
        }
    });

    it('never early-takes over a confirmed whole track, but still rescues a trial verdict', async () => {
        vi.useFakeTimers();
        try {
            useOnlineProviderAccountStore.getState().updateAccount('kugou', { status: 'anonymous' });
            noteConfirmedPlaybackStatus(aggSong, 'free-full');
            let releaseOwn = () => {};
            sourceMock.mockReturnValue(new Promise(resolve => {
                releaseOwn = () => resolve({ url: 'https://audio.test/trial.mp3', fetchedAt: 1, quality: 'high', preview: true });
            }));
            const pending = loadOnlineSongAudioSource(aggSong, 'high', null);
            await vi.advanceTimersByTimeAsync(10_000);
            // Known whole: no speculation, and the ready aggregate copy does
            // not start over the slow own provider.
            expect(aggregateMock).not.toHaveBeenCalled();
            releaseOwn();
            // The verdict turned out to be a trial after all: the rescue runs
            // then, and the aggregate copy plays.
            await expect(pending).resolves.toMatchObject({ kind: 'ok', audioSrc: aggregateMatch.audioUrl });
            expect(aggregateMock).toHaveBeenCalledTimes(1);
        } finally {
            vi.useRealTimers();
        }
    });

    it('aborts the aggregate lookup the moment the own whole track wins', async () => {
        useOnlineProviderAccountStore.getState().updateAccount('kugou', { status: 'anonymous' });
        noteConfirmedPlaybackStatus(aggSong, 'premium-required');
        let aggregateSignal: AbortSignal | undefined;
        aggregateMock.mockImplementation((_input: unknown, signal?: AbortSignal) => {
            aggregateSignal = signal;
            return new Promise(() => {});
        });
        sourceMock.mockResolvedValue({ url: 'https://audio.test/full.mp3', fetchedAt: 1, quality: 'high' });
        const result = await loadOnlineSongAudioSource(aggSong, 'high', null);
        expect(result).toMatchObject({ kind: 'ok', audioSrc: 'https://audio.test/full.mp3' });
        expect(aggregateSignal?.aborted).toBe(true);
    });

    it('aborts the aggregate lookup when the song changes under it', async () => {
        vi.useFakeTimers();
        try {
            let current = true;
            let aggregateSignal: AbortSignal | undefined;
            aggregateMock.mockImplementation((_input: unknown, signal?: AbortSignal) => {
                aggregateSignal = signal;
                return new Promise(() => {});
            });
            let releaseOwn = () => {};
            sourceMock.mockReturnValue(new Promise(resolve => {
                releaseOwn = () => resolve({ url: 'https://audio.test/full.mp3', fetchedAt: 1, quality: 'high' });
            }));
            const pending = loadOnlineSongAudioSource(aggSong, 'high', null, { isCurrent: () => current });
            await vi.advanceTimersByTimeAsync(0);
            expect(aggregateMock).toHaveBeenCalled();
            current = false;
            await vi.advanceTimersByTimeAsync(500);
            expect(aggregateSignal?.aborted).toBe(true);
            releaseOwn();
            await pending;
        } finally {
            vi.useRealTimers();
        }
    });

    it('does not take the aggregate copy during a retry wait, and the retry gets a fresh grace', async () => {
        vi.useFakeTimers();
        try {
            useOnlineProviderAccountStore.getState().updateAccount('kugou', { status: 'anonymous' });
            noteConfirmedPlaybackStatus(aggSong, 'premium-required');
            let releaseAggregate = () => {};
            aggregateMock.mockReturnValue(new Promise(resolve => {
                releaseAggregate = () => resolve(aggregateMatch);
            }));
            let releaseOwnRetry = () => {};
            sourceMock
                .mockRejectedValueOnce(new OnlineProviderError('network', 'offline', 'kugou'))
                .mockReturnValueOnce(new Promise(resolve => {
                    releaseOwnRetry = () => resolve({ url: 'https://audio.test/full.mp3', fetchedAt: 1, quality: 'high' });
                }));
            let releaseSleep = () => {};
            const sleep = vi.fn(() => new Promise<void>(resolve => { releaseSleep = resolve; }));
            const pending = loadOnlineSongAudioSource(aggSong, 'high', null, {
                retry: { isCurrent: () => true, sleep },
            });
            await vi.advanceTimersByTimeAsync(0);
            expect(sleep).toHaveBeenCalledWith(1000);
            // The aggregate copy lands during the retry wait and the first
            // attempt's grace runs out: still no take, no cache write. The own
            // failure was transient, not a trial verdict.
            releaseAggregate();
            await vi.advanceTimersByTimeAsync(5_000);
            expect(updatePrefetchedAudioUrlMock).not.toHaveBeenCalled();
            expect(markAudioSourceAsWholeMock).not.toHaveBeenCalled();
            // The retry attempt gets its own full grace before any early take.
            releaseSleep();
            await vi.advanceTimersByTimeAsync(3_999);
            expect(updatePrefetchedAudioUrlMock).not.toHaveBeenCalled();
            releaseOwnRetry();
            await expect(pending).resolves.toMatchObject({ kind: 'ok', audioSrc: 'https://audio.test/full.mp3' });
        } finally {
            vi.useRealTimers();
        }
    });

    it('does not speculate for a signed-in account where no trial is suspected', async () => {
        useOnlineProviderAccountStore.getState().updateAccount('kugou', {
            status: 'authenticated',
            user: { id: 'member', nickname: 'Member' },
        });
        let releaseOwn = () => {};
        sourceMock.mockReturnValue(new Promise(resolve => {
            releaseOwn = () => resolve({ url: 'https://audio.test/full.mp3', fetchedAt: 1, quality: 'high' });
        }));
        const pending = loadOnlineSongAudioSource(aggSong, 'high', null);
        await vi.waitFor(() => expect(sourceMock).toHaveBeenCalled());
        // No title/artist goes to the aggregate family for a song nothing
        // suspects will trial.
        expect(aggregateMock).not.toHaveBeenCalled();
        releaseOwn();
        await expect(pending).resolves.toMatchObject({ kind: 'ok', audioSrc: 'https://audio.test/full.mp3' });
        expect(aggregateMock).not.toHaveBeenCalled();
    });

    it('speculates in parallel for a signed-in account where a trial is suspected', async () => {
        useOnlineProviderAccountStore.getState().updateAccount('kugou', {
            status: 'authenticated',
            user: { id: 'non-member', nickname: 'Non Member' },
        });
        const premiumSong: SongResult = {
            ...aggSong,
            sourceRef: { kind: 'online', providerId: 'kugou', mediaId: 'online-song', playbackStatus: 'premium-required' },
        };
        let releaseOwn = () => {};
        sourceMock.mockReturnValue(new Promise(resolve => {
            releaseOwn = () => resolve({ url: 'https://audio.test/trial.mp3', fetchedAt: 1, quality: 'high', preview: true });
        }));
        const pending = loadOnlineSongAudioSource(premiumSong, 'high', null);
        await vi.waitFor(() => {
            expect(sourceMock).toHaveBeenCalled();
            expect(aggregateMock).toHaveBeenCalledTimes(1);
        });
        releaseOwn();
        await expect(pending).resolves.toMatchObject({
            kind: 'ok', audioSrc: aggregateMatch.audioUrl, preview: false,
        });
    });

    it('still speculates in parallel signed out where no trial is suspected', async () => {
        useOnlineProviderAccountStore.getState().updateAccount('kugou', { status: 'anonymous' });
        let releaseOwn = () => {};
        sourceMock.mockReturnValue(new Promise(resolve => {
            releaseOwn = () => resolve({ url: 'https://audio.test/trial.mp3', fetchedAt: 1, quality: 'high', preview: true });
        }));
        const pending = loadOnlineSongAudioSource(aggSong, 'high', null);
        await vi.waitFor(() => {
            expect(sourceMock).toHaveBeenCalled();
            expect(aggregateMock).toHaveBeenCalledTimes(1);
        });
        releaseOwn();
        await expect(pending).resolves.toMatchObject({
            kind: 'ok', audioSrc: aggregateMatch.audioUrl, preview: false,
        });
    });

    it('asks the own provider before rescuing a prefetched preview where a whole track is confirmed', async () => {
        useOnlineProviderAccountStore.getState().updateAccount('kugou', {
            status: 'authenticated',
            user: { id: 'member', nickname: 'Member' },
        });
        noteConfirmedPlaybackStatus(aggSong, 'free-full');
        const prefetched = {
            audioUrl: 'https://audio.test/trial.mp3',
            audioUrlFetchedAt: Date.now(),
        } as any;
        let releaseOwn = () => {};
        sourceMock.mockReturnValue(new Promise(resolve => {
            releaseOwn = () => resolve({ url: 'https://audio.test/full.mp3', fetchedAt: 1, quality: 'lossless' });
        }));
        const pending = loadOnlineSongAudioSource(aggSong, 'lossless', prefetched);
        await vi.waitFor(() => expect(sourceMock).toHaveBeenCalled());
        // The preview in hand does not rescue via the aggregate first: the
        // account may have become a member since it was prefetched.
        expect(aggregateMock).not.toHaveBeenCalled();
        releaseOwn();
        await expect(pending).resolves.toMatchObject({
            kind: 'ok', audioSrc: 'https://audio.test/full.mp3', preview: false,
        });
        expect(aggregateMock).not.toHaveBeenCalled();
        expect(updatePrefetchedAudioUrlMock).toHaveBeenCalledWith(aggSong, 'https://audio.test/full.mp3', 'lossless', undefined);
    });

    it('still rescues via the aggregate where the own provider trials again over a prefetched preview', async () => {
        useOnlineProviderAccountStore.getState().updateAccount('kugou', {
            status: 'authenticated',
            user: { id: 'non-member', nickname: 'Non Member' },
        });
        noteConfirmedPlaybackStatus(aggSong, 'free-full');
        const prefetched = {
            audioUrl: 'https://audio.test/trial.mp3',
            audioUrlFetchedAt: Date.now(),
        } as any;
        sourceMock.mockResolvedValue({ url: 'https://audio.test/trial.mp3', fetchedAt: 1, quality: 'high', preview: true });
        const result = await loadOnlineSongAudioSource(aggSong, 'high', prefetched);
        expect(result).toMatchObject({ kind: 'ok', audioSrc: aggregateMatch.audioUrl, preview: false });
        expect(aggregateMock).toHaveBeenCalledTimes(1);
    });

    it('plays the prefetched preview where the own provider cannot be asked over a confirmed whole track', async () => {
        useOnlineProviderAccountStore.getState().updateAccount('kugou', {
            status: 'authenticated',
            user: { id: 'member', nickname: 'Member' },
        });
        noteConfirmedPlaybackStatus(aggSong, 'free-full');
        const prefetched = {
            audioUrl: 'https://audio.test/trial.mp3',
            audioUrlFetchedAt: Date.now(),
        } as any;
        sourceMock.mockRejectedValue(new OnlineProviderError('network', 'offline', 'kugou'));
        const result = await loadOnlineSongAudioSource(aggSong, 'high', prefetched);
        // Bypassing the preview to ask the own provider must not lose the
        // playable address in hand when that ask fails.
        expect(result).toMatchObject({
            kind: 'ok', audioSrc: 'https://audio.test/trial.mp3', preview: true,
        });
    });
});
