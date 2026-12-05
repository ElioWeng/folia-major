// src/services/repositories/crossSourceAudioMatchRepository.ts
//
// The cross-source full-track match cache: one row per source song, holding the identity of
// the matched copy (provider + track id + score) and when it was found. Only the identity is
// kept, never an audio URL: readers re-resolve the matched song and probe its address on
// every play, so a signed URL cannot go stale in the cache. A miss is never cached: a song
// with no match today may gain one when another provider's catalogue grows, and a miss
// cached as a verdict would hide it until the row expired.

import { appDatabase, type StoredCrossSourceAudioMatch } from '../appDatabase';

// A match names the same recording, and recordings do not move: a month is enough for a
// catalogue to change under it, and short enough that a removed copy is forgotten.
export const CROSS_SOURCE_AUDIO_MATCH_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export const crossSourceAudioMatchKey = (
    sourceProviderId: string,
    sourceTrackId: string,
    sourceDurationMs: number,
): string => `${sourceProviderId}:${sourceTrackId}:${sourceDurationMs}`;

export const readCachedCrossSourceAudioMatch = async (
    sourceProviderId: string,
    sourceTrackId: string,
    sourceDurationMs: number,
): Promise<StoredCrossSourceAudioMatch | null> => {
    const record = await appDatabase.crossSourceAudioMatches.get(
        crossSourceAudioMatchKey(sourceProviderId, sourceTrackId, sourceDurationMs),
    );
    if (!record) return null;
    if (Date.now() - record.fetchedAt > CROSS_SOURCE_AUDIO_MATCH_MAX_AGE_MS) {
        await appDatabase.crossSourceAudioMatches.delete(record.key);
        return null;
    }
    return record;
};

export const writeCachedCrossSourceAudioMatch = async (
    record: Omit<StoredCrossSourceAudioMatch, 'key' | 'fetchedAt'> & { fetchedAt?: number },
): Promise<StoredCrossSourceAudioMatch> => {
    const stored: StoredCrossSourceAudioMatch = {
        ...record,
        key: crossSourceAudioMatchKey(record.sourceProviderId, record.sourceTrackId, record.sourceDurationMs),
        fetchedAt: record.fetchedAt ?? Date.now(),
    };
    await appDatabase.crossSourceAudioMatches.put(stored);
    return stored;
};

export const deleteCachedCrossSourceAudioMatch = async (
    sourceProviderId: string,
    sourceTrackId: string,
    sourceDurationMs: number,
): Promise<void> => {
    await appDatabase.crossSourceAudioMatches.delete(
        crossSourceAudioMatchKey(sourceProviderId, sourceTrackId, sourceDurationMs),
    );
};

/** Drop rows older than `maxAgeMs`; returns how many were dropped. */
export const deleteStaleCrossSourceAudioMatches = async (maxAgeMs: number): Promise<number> => {
    const cutoff = Date.now() - maxAgeMs;
    const staleKeys = await appDatabase.crossSourceAudioMatches
        .where('fetchedAt').below(cutoff)
        .primaryKeys();
    await appDatabase.crossSourceAudioMatches.bulkDelete(staleKeys);
    return staleKeys.length;
};
