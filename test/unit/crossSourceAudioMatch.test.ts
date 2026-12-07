import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnifiedSong } from '@/types';

// test/unit/crossSourceAudioMatch.test.ts
// The cross-source full-track match: search, deterministic scoring, and the audio probe —
// with the cache and the play decision. Omni and the match cache are mocked; the scoring
// itself runs for real, so the floor and the duration boundary are the real ones. Nothing
// here touches the network or a real account. Provider ids are fake on purpose: the
// orchestrator must not depend on any one provider.

const omniMock = vi.hoisted(() => ({
    getCrossSourceAudioProviders: vi.fn(),
    getProviderCapabilities: vi.fn(),
    canPlayExternally: vi.fn(),
    canPlayFullTrackExternally: vi.fn(),
    searchProviderSongs: vi.fn(),
    getAudioSource: vi.fn(),
    getSongDetail: vi.fn(),
    isPreviewAudioSource: vi.fn(),
}));

vi.mock('@/services/onlineMusic/omni', () => ({ omni: omniMock }));

const repoMock = vi.hoisted(() => ({
    readCachedCrossSourceAudioMatch: vi.fn(),
    writeCachedCrossSourceAudioMatch: vi.fn(),
    deleteCachedCrossSourceAudioMatch: vi.fn(),
}));

vi.mock('@/services/repositories/crossSourceAudioMatchRepository', () => repoMock);

import { CROSS_SOURCE_AUDIO_TOTAL_BUDGET_MS, findCrossSourceFullTrack, decideCrossSourceAudioPlay, decideTrialToFullRescue } from '@/services/onlineMusic/crossSourceAudioMatch';
import { calculateMatchScoreDetails } from '@/utils/lyrics/matchScore';

const song = (overrides: Partial<UnifiedSong> = {}): UnifiedSong => ({
    id: 'm1',
    name: 'Shape of You',
    durationMs: 233000,
    artists: [{ id: 'a1', name: 'Ed Sheeran' }],
    album: { id: 'al1', name: 'Divide', coverUrl: '' },
    sourceRef: { kind: 'online', providerId: 'first', mediaId: 'm1' },
    ...overrides,
});

const sourceSong = (overrides: Partial<UnifiedSong> = {}): UnifiedSong => ({
    id: 's1',
    name: 'Shape of You',
    durationMs: 233000,
    artists: [{ id: 'a1', name: 'Ed Sheeran' }],
    album: { id: 'al1', name: 'Divide', coverUrl: '' },
    sourceRef: { kind: 'online', providerId: 'source', mediaId: 's1' },
    ...overrides,
});

const pageOf = (items: UnifiedSong[]) => ({ items, hasMore: false, nextOffset: 0 });
const fullAudio = (url = 'https://audio.example/full.mp3') => ({
    url, fetchedAt: Date.now(), quality: 'standard' as const,
});
const previewAudio = (url = 'https://audio.example/clip.mp3') => ({
    ...fullAudio(url), preview: true as const,
});

const wanted = {
    title: 'Shape of You',
    artist: 'Ed Sheeran',
    durationMs: 233000,
    album: 'Divide',
    sourceProviderId: 'source',
    sourceMediaId: 's1',
};

describe('findCrossSourceFullTrack', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        repoMock.readCachedCrossSourceAudioMatch.mockResolvedValue(null);
        repoMock.writeCachedCrossSourceAudioMatch.mockResolvedValue(undefined);
        repoMock.deleteCachedCrossSourceAudioMatch.mockResolvedValue(undefined);
        omniMock.getCrossSourceAudioProviders.mockReturnValue(['first', 'second']);
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([]));
        omniMock.getAudioSource.mockResolvedValue(null);
        omniMock.getSongDetail.mockResolvedValue(null);
        omniMock.isPreviewAudioSource.mockReturnValue(false);
    });

    it('takes the first provider with a full track and never asks the next one', async () => {
        omniMock.searchProviderSongs.mockImplementation(async (providerId: string) => (
            providerId === 'first' ? pageOf([song()]) : pageOf([song({ id: 'm2', sourceRef: { kind: 'online', providerId: 'second', mediaId: 'm2' } })])
        ));
        omniMock.getAudioSource.mockResolvedValue(fullAudio());
        const match = await findCrossSourceFullTrack(wanted);
        expect(match).toMatchObject({ providerId: 'first', score: 100, audioUrl: 'https://audio.example/full.mp3' });
        expect(match?.song.id).toBe('m1');
        expect(omniMock.searchProviderSongs).toHaveBeenCalledTimes(1);
        expect(omniMock.searchProviderSongs.mock.calls[0][0]).toBe('first');
    });

    it('falls to the next provider when the first has no reliable candidate', async () => {
        omniMock.searchProviderSongs.mockImplementation(async (providerId: string) => (
            providerId === 'first'
                ? pageOf([song({ name: 'Shape of You (Live)', artists: [{ id: 'a9', name: 'Someone Else' }], album: { id: 'al9', name: 'Other Album', coverUrl: '' } })])
                : pageOf([song({ id: 'm2', sourceRef: { kind: 'online', providerId: 'second', mediaId: 'm2' } })])
        ));
        omniMock.getAudioSource.mockResolvedValue(fullAudio());
        const match = await findCrossSourceFullTrack(wanted);
        expect(match?.providerId).toBe('second');
        expect(omniMock.searchProviderSongs).toHaveBeenCalledTimes(2);
    });

    it('searches with the core title, without a trailing film-theme note', async () => {
        await findCrossSourceFullTrack({
            ...wanted,
            title: 'Shape of You - From "Somewhere" / Main Theme Song',
        });
        expect(omniMock.searchProviderSongs).toHaveBeenCalledWith('first', 'Shape of You - Ed Sheeran - Divide', { limit: 5, offset: 0 });
    });

    it('returns null when no provider has a reliable candidate, and caches nothing', async () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        const match = await findCrossSourceFullTrack(wanted);
        expect(match).toBeNull();
        expect(repoMock.writeCachedCrossSourceAudioMatch).not.toHaveBeenCalled();
        // The attempt is on the record: which providers were tried, so a miss is
        // distinguishable from a search that never ran.
        expect(log.mock.calls.some(call => String(call[0]).includes('No free whole copy found for "Shape of You" by Ed Sheeran') && String(call[0]).includes('first, second'))).toBe(true);
        log.mockRestore();
    });

    it('never asks the source provider for its own copy', async () => {
        omniMock.getCrossSourceAudioProviders.mockReturnValue(['source', 'first']);
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([song()]));
        omniMock.getAudioSource.mockResolvedValue(fullAudio());
        await findCrossSourceFullTrack(wanted);
        expect(omniMock.searchProviderSongs.mock.calls.map(call => call[0])).toEqual(['first']);
    });

    it('accepts a candidate 3 seconds off the target length, and refuses one 3001 ms off', async () => {
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([song({ durationMs: 236000 })]));
        omniMock.getAudioSource.mockResolvedValue(fullAudio());
        expect((await findCrossSourceFullTrack(wanted))?.score).toBe(95);
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([song({ durationMs: 236001 })]));
        expect(await findCrossSourceFullTrack(wanted)).toBeNull();
    });

    it('refuses a candidate whose length is unknown, even with a perfect title and artist', async () => {
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([song({ durationMs: 0 })]));
        omniMock.getAudioSource.mockResolvedValue(fullAudio());
        expect(await findCrossSourceFullTrack(wanted)).toBeNull();
    });

    it('refuses a candidate below the 80 floor', async () => {
        // Title and artist agree, but the length is 4 seconds off: 100 x 0.75 = 75.
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([song({ durationMs: 237000 })]));
        omniMock.getAudioSource.mockResolvedValue(fullAudio());
        expect(await findCrossSourceFullTrack(wanted)).toBeNull();
        expect(omniMock.getAudioSource).not.toHaveBeenCalled();
    });

    it('tries the next candidate on the same provider when the best one is only a trial clip', async () => {
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([
            song({ id: 'm1' }),
            song({ id: 'm2', sourceRef: { kind: 'online', providerId: 'first', mediaId: 'm2' } }),
        ]));
        omniMock.getAudioSource.mockImplementation(async (candidate: UnifiedSong) => (
            candidate.id === 'm1' ? previewAudio() : fullAudio('https://audio.example/full-second.mp3')
        ));
        const match = await findCrossSourceFullTrack(wanted);
        expect(match).toMatchObject({ providerId: 'first', audioUrl: 'https://audio.example/full-second.mp3' });
        expect(match?.song.id).toBe('m2');
        expect(omniMock.searchProviderSongs).toHaveBeenCalledTimes(1);
    });

    it('drops a candidate the probe marks as a trial clip, and tries the next provider', async () => {
        omniMock.searchProviderSongs.mockImplementation(async (providerId: string) => (
            pageOf([song({ id: providerId === 'first' ? 'm1' : 'm2', sourceRef: { kind: 'online', providerId, mediaId: providerId === 'first' ? 'm1' : 'm2' } })])
        ));
        omniMock.getAudioSource
            .mockResolvedValueOnce(previewAudio())
            .mockResolvedValueOnce(fullAudio('https://audio.example/full-second.mp3'));
        const match = await findCrossSourceFullTrack(wanted);
        expect(match).toMatchObject({ providerId: 'second', audioUrl: 'https://audio.example/full-second.mp3' });
    });

    it('drops a candidate the URL registry knows as a clip, even when the probe leaves the flag out', async () => {
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([song()]));
        omniMock.getAudioSource.mockResolvedValue(fullAudio('https://audio.example/clip.mp3'));
        omniMock.isPreviewAudioSource.mockImplementation((url: string) => url === 'https://audio.example/clip.mp3');
        expect(await findCrossSourceFullTrack(wanted)).toBeNull();
    });

    it('drops a candidate with no address, and a candidate whose probe throws', async () => {
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([song()]));
        omniMock.getAudioSource.mockResolvedValue(null);
        expect(await findCrossSourceFullTrack(wanted)).toBeNull();
        omniMock.getAudioSource.mockRejectedValue(new Error('network down'));
        expect(await findCrossSourceFullTrack(wanted)).toBeNull();
    });

    it('accepts a full track whose probe leaves the preview flag out', async () => {
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([song()]));
        const source = fullAudio();
        expect('preview' in source).toBe(false);
        omniMock.getAudioSource.mockResolvedValue(source);
        expect((await findCrossSourceFullTrack(wanted))?.audioUrl).toBe('https://audio.example/full.mp3');
    });

    it('keeps searching when one provider fails to answer', async () => {
        omniMock.searchProviderSongs.mockImplementation(async (providerId: string) => {
            if (providerId === 'first') throw new Error('network down');
            return pageOf([song({ id: 'm2', sourceRef: { kind: 'online', providerId: 'second', mediaId: 'm2' } })]);
        });
        omniMock.getAudioSource.mockResolvedValue(fullAudio());
        expect((await findCrossSourceFullTrack(wanted))?.providerId).toBe('second');
    });

    it('uses an explicit provider list when the caller hands one in', async () => {
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([song()]));
        omniMock.getAudioSource.mockResolvedValue(fullAudio());
        await findCrossSourceFullTrack(wanted, { providers: ['second'] });
        expect(omniMock.searchProviderSongs.mock.calls.map(call => call[0])).toEqual(['second']);
        expect(omniMock.getCrossSourceAudioProviders).not.toHaveBeenCalled();
    });

    it('serves a cached match without searching, after re-resolving, re-scoring and re-probing it', async () => {
        repoMock.readCachedCrossSourceAudioMatch.mockResolvedValue({
            key: 'source:s1:233000',
            sourceProviderId: 'source',
            sourceTrackId: 's1',
            sourceDurationMs: 233000,
            matchedProviderId: 'first',
            matchedTrackId: 'm1',
            score: 95,
            fetchedAt: Date.now(),
        });
        omniMock.getSongDetail.mockResolvedValue(song());
        omniMock.getAudioSource.mockResolvedValue(fullAudio());
        const match = await findCrossSourceFullTrack(wanted);
        // The score is the one re-computed from the re-resolved song, not the stored one.
        expect(match).toMatchObject({ providerId: 'first', score: 100, audioUrl: 'https://audio.example/full.mp3' });
        expect(omniMock.searchProviderSongs).not.toHaveBeenCalled();
    });

    it('forgets a cached match whose re-resolved song no longer clears the floor, and matches live instead', async () => {
        repoMock.readCachedCrossSourceAudioMatch.mockResolvedValue({
            key: 'source:s1:233000',
            sourceProviderId: 'source',
            sourceTrackId: 's1',
            sourceDurationMs: 233000,
            matchedProviderId: 'first',
            matchedTrackId: 'm1',
            score: 95,
            fetchedAt: Date.now(),
        });
        omniMock.getSongDetail.mockResolvedValue(song({
            name: 'Castle on the Hill',
            artists: [{ id: 'a9', name: 'Someone Else' }],
            album: { id: 'al9', name: 'Other Album', coverUrl: '' },
        }));
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([]));
        expect(await findCrossSourceFullTrack(wanted)).toBeNull();
        expect(repoMock.deleteCachedCrossSourceAudioMatch).toHaveBeenCalledWith('source', 's1', 233000);
        expect(omniMock.searchProviderSongs).toHaveBeenCalled();
        expect(omniMock.getAudioSource).not.toHaveBeenCalled();
    });

    it('stops after the total budget instead of waiting out every provider', async () => {
        vi.useFakeTimers();
        try {
            omniMock.searchProviderSongs.mockReturnValue(new Promise(() => {}));
            const pending = findCrossSourceFullTrack(wanted);
            await vi.advanceTimersByTimeAsync(CROSS_SOURCE_AUDIO_TOTAL_BUDGET_MS + 1000);
            await expect(pending).resolves.toBeNull();
            expect(omniMock.searchProviderSongs).toHaveBeenCalledTimes(1);
        } finally {
            vi.useRealTimers();
        }
    });

    it('forgets a cached match the probe now reports as a clip, and matches live instead', async () => {
        repoMock.readCachedCrossSourceAudioMatch.mockResolvedValue({
            key: 'source:s1:233000',
            sourceProviderId: 'source',
            sourceTrackId: 's1',
            sourceDurationMs: 233000,
            matchedProviderId: 'first',
            matchedTrackId: 'm1',
            score: 95,
            fetchedAt: Date.now(),
        });
        omniMock.getSongDetail.mockResolvedValue(song());
        omniMock.getAudioSource
            .mockResolvedValueOnce(previewAudio())
            .mockResolvedValueOnce(fullAudio('https://audio.example/full-live.mp3'));
        omniMock.searchProviderSongs.mockImplementation(async (providerId) =>
            providerId === 'second'
                ? pageOf([song({ id: 'm2', sourceRef: { kind: 'online', providerId: 'second', mediaId: 'm2' } })])
                : pageOf([]));
        const match = await findCrossSourceFullTrack(wanted);
        expect(match).toMatchObject({ providerId: 'second', audioUrl: 'https://audio.example/full-live.mp3' });
        expect(repoMock.deleteCachedCrossSourceAudioMatch).toHaveBeenCalledWith('source', 's1', 233000);
    });

    it('refuses a same-duration DJ cut that clears the 80 floor, because the version kind differs', async () => {
        // The guard is what refuses it, not the score: the DJ cut scores above the floor
        // (same name, artist, album and length), and would be played as the original without it.
        const djCut = song({ name: 'Shape of You (DJ版)' });
        const details = calculateMatchScoreDetails(
            { title: wanted.title, artist: wanted.artist, durationMs: wanted.durationMs, album: wanted.album },
            djCut,
        );
        expect(details.score).toBeGreaterThanOrEqual(80);
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([djCut]));
        omniMock.getAudioSource.mockResolvedValue(fullAudio());
        expect(await findCrossSourceFullTrack(wanted)).toBeNull();
        expect(omniMock.getAudioSource).not.toHaveBeenCalled();
    });

    it('accepts a DJ cut when the wanted song is itself that DJ cut', async () => {
        const djWanted = { ...wanted, title: 'Shape of You (DJ版)' };
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([song({ name: 'Shape of You (DJ版)' })]));
        omniMock.getAudioSource.mockResolvedValue(fullAudio());
        const match = await findCrossSourceFullTrack(djWanted);
        expect(match).toMatchObject({ providerId: 'first', score: 100, audioUrl: 'https://audio.example/full.mp3' });
    });

    it.each([
        ['a word in the song name masks the DJ marker', 'Cover Me (DJ版)', 'Cover Me'],
        ['a live take masks the DJ marker', 'Shape of You (Live) (DJ Mix)', 'Shape of You (Live)'],
        ['a multi-marker cut is not its DJ cut alone', 'Shape of You (DJ版)', 'Shape of You (DJ版) (Live)'],
    ])('refuses a same-duration original %s, because the version kinds differ', async (_label, wantedTitle, candidateName) => {
        // The guard is what refuses it, not the score: the candidate scores above the
        // floor (same artist, album and length), and the first marker alone would pass it.
        const candidate = song({ name: candidateName });
        const details = calculateMatchScoreDetails(
            { title: wantedTitle, artist: wanted.artist, durationMs: wanted.durationMs, album: wanted.album },
            candidate,
        );
        expect(details.score).toBeGreaterThanOrEqual(80);
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([candidate]));
        omniMock.getAudioSource.mockResolvedValue(fullAudio());
        expect(await findCrossSourceFullTrack({ ...wanted, title: wantedTitle })).toBeNull();
        expect(omniMock.getAudioSource).not.toHaveBeenCalled();
    });

    it('accepts the same version under an alias spelling', async () => {
        const versionWanted = { ...wanted, title: 'Song (Version 2)' };
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([song({ name: 'Song (Ver. 2)' })]));
        omniMock.getAudioSource.mockResolvedValue(fullAudio());
        const match = await findCrossSourceFullTrack(versionWanted);
        expect(match).toMatchObject({ providerId: 'first', audioUrl: 'https://audio.example/full.mp3' });
    });

    it('forgets a cached match whose re-resolved song is a different version kind, and matches live instead', async () => {
        repoMock.readCachedCrossSourceAudioMatch.mockResolvedValue({
            key: 'source:s1:233000',
            sourceProviderId: 'source',
            sourceTrackId: 's1',
            sourceDurationMs: 233000,
            matchedProviderId: 'first',
            matchedTrackId: 'm1',
            score: 95,
            fetchedAt: Date.now(),
        });
        omniMock.getSongDetail.mockResolvedValue(song({ name: 'Shape of You (DJ版)' }));
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([]));
        expect(await findCrossSourceFullTrack(wanted)).toBeNull();
        expect(repoMock.deleteCachedCrossSourceAudioMatch).toHaveBeenCalledWith('source', 's1', 233000);
        expect(omniMock.searchProviderSongs).toHaveBeenCalled();
        expect(omniMock.getAudioSource).not.toHaveBeenCalled();
    });

    it('writes a live match to the cache, with the source song and the score', async () => {
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([song()]));
        omniMock.getAudioSource.mockResolvedValue(fullAudio());
        await findCrossSourceFullTrack(wanted);
        expect(repoMock.writeCachedCrossSourceAudioMatch).toHaveBeenCalledWith({
            sourceProviderId: 'source',
            sourceTrackId: 's1',
            sourceDurationMs: 233000,
            matchedProviderId: 'first',
            matchedTrackId: 'm1',
            score: 100,
        });
    });
});

describe('decideCrossSourceAudioPlay', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        repoMock.readCachedCrossSourceAudioMatch.mockResolvedValue(null);
        repoMock.writeCachedCrossSourceAudioMatch.mockResolvedValue(undefined);
        repoMock.deleteCachedCrossSourceAudioMatch.mockResolvedValue(undefined);
        omniMock.getCrossSourceAudioProviders.mockReturnValue(['first', 'second']);
        omniMock.getProviderCapabilities.mockReturnValue({ crossSourceAudioFirst: true, playback: false });
        omniMock.canPlayExternally.mockReturnValue(true);
        omniMock.canPlayFullTrackExternally.mockReturnValue(true);
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([]));
        omniMock.getAudioSource.mockResolvedValue(null);
        omniMock.getSongDetail.mockResolvedValue(null);
        omniMock.isPreviewAudioSource.mockReturnValue(false);
    });

    it('does not consider a song whose provider never opted into matching first', async () => {
        omniMock.getProviderCapabilities.mockReturnValue({ crossSourceAudioFirst: false, playback: false });
        expect(await decideCrossSourceAudioPlay(sourceSong(), 'standard')).toEqual({ kind: 'not-eligible' });
        expect(omniMock.searchProviderSongs).not.toHaveBeenCalled();
    });

    it('does not consider a song its own provider can hand audio for', async () => {
        omniMock.getProviderCapabilities.mockReturnValue({ crossSourceAudioFirst: true, playback: true });
        expect(await decideCrossSourceAudioPlay(sourceSong(), 'standard')).toEqual({ kind: 'not-eligible' });
        expect(omniMock.searchProviderSongs).not.toHaveBeenCalled();
    });

    it('considers a song with no external route when its provider opted into matching first', async () => {
        omniMock.canPlayExternally.mockReturnValue(false);
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([song()]));
        omniMock.getAudioSource.mockResolvedValue(fullAudio());
        const decision = await decideCrossSourceAudioPlay(sourceSong(), 'standard');
        expect(decision.kind).toBe('matched');
        expect(omniMock.searchProviderSongs).toHaveBeenCalled();
    });

    it('does not consider a local song', async () => {
        const local = { id: 'local-1', name: 'Shape of You', isLocal: true, localRef: { songId: 'local-1' } };
        expect(await decideCrossSourceAudioPlay(local as unknown as UnifiedSong, 'standard')).toEqual({ kind: 'not-eligible' });
        expect(omniMock.searchProviderSongs).not.toHaveBeenCalled();
    });

    it('plays the matched copy when one is found', async () => {
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([song()]));
        omniMock.getAudioSource.mockResolvedValue(fullAudio());
        const decision = await decideCrossSourceAudioPlay(sourceSong(), 'standard');
        expect(decision.kind).toBe('matched');
        if (decision.kind === 'matched') {
            expect(decision.match.providerId).toBe('first');
            expect(decision.match.song.id).toBe('m1');
        }
    });

    it('reports no full track when nothing matches and the external player is known blocked', async () => {
        omniMock.canPlayFullTrackExternally.mockReturnValue(false);
        expect(await decideCrossSourceAudioPlay(sourceSong(), 'standard')).toEqual({ kind: 'no-full-track' });
        expect(omniMock.searchProviderSongs).toHaveBeenCalled();
    });

    it('keeps the external route when nothing matches but the player may still sound the song', async () => {
        omniMock.canPlayFullTrackExternally.mockReturnValue(true);
        expect(await decideCrossSourceAudioPlay(sourceSong(), 'standard')).toEqual({ kind: 'external' });
    });
});

describe('decideTrialToFullRescue', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        repoMock.readCachedCrossSourceAudioMatch.mockResolvedValue(null);
        repoMock.writeCachedCrossSourceAudioMatch.mockResolvedValue(undefined);
        repoMock.deleteCachedCrossSourceAudioMatch.mockResolvedValue(undefined);
        omniMock.getCrossSourceAudioProviders.mockReturnValue(['first', 'second']);
        omniMock.getProviderCapabilities.mockReturnValue({ playback: true });
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([]));
        omniMock.getAudioSource.mockResolvedValue(null);
        omniMock.getSongDetail.mockResolvedValue(null);
        omniMock.isPreviewAudioSource.mockReturnValue(false);
    });

    it('does not consider a song whose provider cannot hand audio for it', async () => {
        // KKBOX (`playback: false`) can never double-run through the loader: it has no
        // `playback` member for `omni.getAudioSource` to ask, so it never produces a trial.
        omniMock.getProviderCapabilities.mockReturnValue({ crossSourceAudioFirst: true, playback: false });
        expect(await decideTrialToFullRescue(sourceSong(), 'standard')).toBeNull();
        expect(omniMock.searchProviderSongs).not.toHaveBeenCalled();
    });

    it('does not consider a song with no length', async () => {
        expect(await decideTrialToFullRescue(sourceSong({ durationMs: 0 }), 'standard')).toBeNull();
        expect(omniMock.searchProviderSongs).not.toHaveBeenCalled();
    });

    it('does not consider a local song', async () => {
        // With no online source, `getOnlineProviderIdForSong` answers null: there is no
        // provider whose trial could be rescued.
        const local = { id: 'local-1', name: 'Shape of You', isLocal: true, localRef: { songId: 'local-1' } };
        expect(await decideTrialToFullRescue(local as unknown as UnifiedSong, 'standard')).toBeNull();
        expect(omniMock.searchProviderSongs).not.toHaveBeenCalled();
    });

    it('returns the free whole copy when one is found', async () => {
        omniMock.searchProviderSongs.mockResolvedValue(pageOf([song()]));
        omniMock.getAudioSource.mockResolvedValue(fullAudio());
        const match = await decideTrialToFullRescue(sourceSong(), 'standard');
        expect(match).toMatchObject({ providerId: 'first', score: 100, audioUrl: 'https://audio.example/full.mp3' });
        expect(match?.song.id).toBe('m1');
    });

    it('returns null when no provider has a free whole copy', async () => {
        expect(await decideTrialToFullRescue(sourceSong(), 'standard')).toBeNull();
        expect(repoMock.writeCachedCrossSourceAudioMatch).not.toHaveBeenCalled();
    });
});
