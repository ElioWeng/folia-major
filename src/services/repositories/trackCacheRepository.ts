// src/services/repositories/trackCacheRepository.ts
//
// The resolved-track cache: one row per provider track, holding what
// `/api/track` returned (metadata + audio URL + raw lyric strings).
// Lyrics are stable and reused as-is; the audio URL may carry a short-lived
// signature, so readers decide its freshness from `fetchedAt` themselves.

import { appDatabase, type StoredTrackPlayRecord } from '../appDatabase';
import type { TrackPlayWirePayload } from '../../types/trackPlay';

export const trackCacheKey = (providerId: string, trackId: string): string =>
    `${providerId}:${trackId}`;

export const readCachedTrack = async (
    providerId: string,
    trackId: string,
): Promise<TrackPlayWirePayload | null> => {
    const record = await appDatabase.cachedTracks.get(trackCacheKey(providerId, trackId));
    return record?.payload ?? null;
};

export const writeCachedTrack = async (payload: TrackPlayWirePayload): Promise<void> => {
    const record: StoredTrackPlayRecord = {
        key: trackCacheKey(payload.providerId, payload.trackId),
        providerId: payload.providerId,
        trackId: payload.trackId,
        payload,
        fetchedAt: payload.fetchedAt,
    };
    await appDatabase.cachedTracks.put(record);
};

export const deleteCachedTrack = async (providerId: string, trackId: string): Promise<void> => {
    await appDatabase.cachedTracks.delete(trackCacheKey(providerId, trackId));
};

/** Drop every cached row of one provider (by the `providerId` index); returns how many were dropped. */
export const deleteCachedTracksByProvider = async (providerId: string): Promise<number> => {
    const keys = await appDatabase.cachedTracks
        .where('providerId').equals(providerId)
        .primaryKeys();
    await appDatabase.cachedTracks.bulkDelete(keys);
    return keys.length;
};

/** Drop rows older than `maxAgeMs`; returns how many were dropped. */
export const deleteStaleCachedTracks = async (maxAgeMs: number): Promise<number> => {
    const cutoff = Date.now() - maxAgeMs;
    const staleKeys = await appDatabase.cachedTracks
        .where('fetchedAt').below(cutoff)
        .primaryKeys();
    await appDatabase.cachedTracks.bulkDelete(staleKeys);
    return staleKeys.length;
};
