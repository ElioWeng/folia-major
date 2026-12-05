import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';

// test/unit/trackPlay/crossSourceAudioMatchRepository.test.ts
// The cross-source full-track match Dexie table: write, read, expiry, stale cleanup.

import { appDatabase } from '../../../src/services/appDatabase';
import {
    CROSS_SOURCE_AUDIO_MATCH_MAX_AGE_MS,
    crossSourceAudioMatchKey,
    deleteCachedCrossSourceAudioMatch,
    deleteStaleCrossSourceAudioMatches,
    readCachedCrossSourceAudioMatch,
    writeCachedCrossSourceAudioMatch,
} from '../../../src/services/repositories/crossSourceAudioMatchRepository';

const record = (overrides: Record<string, unknown> = {}) => ({
    sourceProviderId: 'source',
    sourceTrackId: 's1',
    sourceDurationMs: 233000,
    matchedProviderId: 'first',
    matchedTrackId: 'm1',
    score: 95,
    ...overrides,
});

describe('crossSourceAudioMatchRepository', () => {
    beforeEach(async () => {
        await appDatabase.crossSourceAudioMatches.clear();
    });

    it('keys rows by source provider, source track id and source duration', () => {
        expect(crossSourceAudioMatchKey('source', 's1', 233000)).toBe('source:s1:233000');
        expect(crossSourceAudioMatchKey('source', 's1', 236000)).toBe('source:s1:236000');
    });

    it('writes and reads a match back', async () => {
        await writeCachedCrossSourceAudioMatch(record());
        expect(await readCachedCrossSourceAudioMatch('source', 's1', 233000)).toMatchObject({
            key: 'source:s1:233000',
            matchedProviderId: 'first',
            matchedTrackId: 'm1',
            score: 95,
        });
    });

    it('returns null for a missing row', async () => {
        expect(await readCachedCrossSourceAudioMatch('source', 'nope', 233000)).toBeNull();
    });

    it('overwrites a row on re-write', async () => {
        await writeCachedCrossSourceAudioMatch(record({ matchedTrackId: 'old' }));
        await writeCachedCrossSourceAudioMatch(record({ matchedTrackId: 'new' }));
        expect((await readCachedCrossSourceAudioMatch('source', 's1', 233000))?.matchedTrackId).toBe('new');
    });

    it('forgets a row older than the match lifetime, and drops it', async () => {
        await writeCachedCrossSourceAudioMatch(record({ fetchedAt: Date.now() - CROSS_SOURCE_AUDIO_MATCH_MAX_AGE_MS - 1000 }));
        expect(await readCachedCrossSourceAudioMatch('source', 's1', 233000)).toBeNull();
        expect(await appDatabase.crossSourceAudioMatches.count()).toBe(0);
    });

    it('keeps a row inside the match lifetime', async () => {
        await writeCachedCrossSourceAudioMatch(record({ fetchedAt: Date.now() - CROSS_SOURCE_AUDIO_MATCH_MAX_AGE_MS + 1000 }));
        expect(await readCachedCrossSourceAudioMatch('source', 's1', 233000)).not.toBeNull();
    });

    it('deletes one row', async () => {
        await writeCachedCrossSourceAudioMatch(record());
        await deleteCachedCrossSourceAudioMatch('source', 's1', 233000);
        expect(await readCachedCrossSourceAudioMatch('source', 's1', 233000)).toBeNull();
    });

    it('drops only rows older than the cutoff', async () => {
        const now = Date.now();
        await writeCachedCrossSourceAudioMatch(record({ sourceTrackId: 'old', fetchedAt: now - 10000 }));
        await writeCachedCrossSourceAudioMatch(record({ sourceTrackId: 'fresh', fetchedAt: now }));
        const dropped = await deleteStaleCrossSourceAudioMatches(5000);
        expect(dropped).toBe(1);
        expect(await readCachedCrossSourceAudioMatch('source', 'old', 233000)).toBeNull();
        expect(await readCachedCrossSourceAudioMatch('source', 'fresh', 233000)).not.toBeNull();
    });
});
