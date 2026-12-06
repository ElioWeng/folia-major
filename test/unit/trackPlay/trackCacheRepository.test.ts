import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';

// test/unit/trackPlay/trackCacheRepository.test.ts
// The resolved-track Dexie table: write, read, stale cleanup.

import { appDatabase } from '../../../src/services/appDatabase';
import {
    deleteCachedTrack,
    deleteCachedTracksByProvider,
    deleteStaleCachedTracks,
    readCachedTrack,
    trackCacheKey,
    writeCachedTrack,
} from '../../../src/services/repositories/trackCacheRepository';
import type { TrackPlayWirePayload } from '../../../src/types/trackPlay';

const wirePayload = (overrides: Partial<TrackPlayWirePayload> = {}): TrackPlayWirePayload => ({
    trackId: '6817324313184569345',
    providerId: 'qishui',
    title: '起风了',
    artist: '买辣椒也用券',
    durationMs: 0,
    audioUrl: 'https://audio.example/x.mp4',
    preview: false,
    lyrics: { lrc: '[25810,2810]<0,370,0>这', lyricFormat: 'luna', isPureMusic: false },
    fetchedAt: Date.now(),
    ...overrides,
});

describe('trackCacheRepository', () => {
    beforeEach(async () => {
        await appDatabase.cachedTracks.clear();
    });

    it('keys rows by provider and track id', () => {
        expect(trackCacheKey('qishui', '123')).toBe('qishui:123');
        expect(trackCacheKey('netease', '123')).toBe('netease:123');
    });

    it('writes and reads a payload back', async () => {
        const payload = wirePayload();
        await writeCachedTrack(payload);
        expect(await readCachedTrack('qishui', '6817324313184569345')).toEqual(payload);
    });

    it('returns null for a missing row', async () => {
        expect(await readCachedTrack('qishui', 'nope')).toBeNull();
    });

    it('overwrites a row on re-write', async () => {
        await writeCachedTrack(wirePayload({ title: 'old' }));
        await writeCachedTrack(wirePayload({ title: 'new' }));
        expect((await readCachedTrack('qishui', '6817324313184569345'))?.title).toBe('new');
    });

    it('deletes one row', async () => {
        await writeCachedTrack(wirePayload());
        await deleteCachedTrack('qishui', '6817324313184569345');
        expect(await readCachedTrack('qishui', '6817324313184569345')).toBeNull();
    });

    it('drops only rows older than the cutoff', async () => {
        const now = Date.now();
        await writeCachedTrack(wirePayload({ trackId: 'old', fetchedAt: now - 10000 }));
        await writeCachedTrack(wirePayload({ trackId: 'fresh', fetchedAt: now }));
        const dropped = await deleteStaleCachedTracks(5000);
        expect(dropped).toBe(1);
        expect(await readCachedTrack('qishui', 'old')).toBeNull();
        expect(await readCachedTrack('qishui', 'fresh')).not.toBeNull();
    });

    it('drops only one provider\'s rows when signing that provider out', async () => {
        await writeCachedTrack(wirePayload({ trackId: 'one' }));
        await writeCachedTrack(wirePayload({ trackId: 'two' }));
        await writeCachedTrack(wirePayload({ providerId: 'netease', trackId: 'three' }));
        const dropped = await deleteCachedTracksByProvider('qishui');
        expect(dropped).toBe(2);
        expect(await readCachedTrack('qishui', 'one')).toBeNull();
        expect(await readCachedTrack('qishui', 'two')).toBeNull();
        expect(await readCachedTrack('netease', 'three')).not.toBeNull();
    });

    it('drops nothing when the provider has no cached rows', async () => {
        await writeCachedTrack(wirePayload({ providerId: 'netease', trackId: 'three' }));
        expect(await deleteCachedTracksByProvider('qishui')).toBe(0);
        expect(await readCachedTrack('netease', 'three')).not.toBeNull();
    });
});
