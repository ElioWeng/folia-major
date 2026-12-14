import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// test/unit/onlineMusic/omniSearchFallback.test.ts
// `omni.searchProviderSongsWithFallback`: one provider's search, with the first
// other searchable provider as the fallback. The real providers are swapped
// out for two fakes for the duration of each test (restored after), so no real
// search ever runs here: the primary answers nothing or fails, the fallback
// answers, and the result says who answered and what went wrong.

import { omni } from '@/services/onlineMusic/omni';
import {
    listOnlineMusicProviders, registerOnlineMusicProvider, unregisterOnlineMusicProvider,
} from '@/services/onlineMusic/providerRegistry';
import { OnlineProviderError } from '@/types/onlineMusic';
import type { UnifiedSong } from '@/types';
import type { OnlineMusicProvider, ProviderCapabilities } from '@/types/onlineMusic';

const PRIMARY_ID = 'omni-fallback-primary-test';
const FALLBACK_ID = 'omni-fallback-other-test';
const THIRD_ID = 'omni-fallback-third-test';

const capabilities: ProviderCapabilities = {
    search: true, playback: true, lyrics: false, auth: false, userLibrary: false,
    playlists: false, albums: false, artists: false, recommendations: false,
    mutations: false, wordByWordLyrics: false,
};

const song = (owner: string, mediaId = '1'): UnifiedSong => ({
    id: mediaId,
    name: `${owner}:${mediaId}`,
    artists: [],
    album: { id: '', name: '' },
    durationMs: 1,
    sourceRef: { kind: 'online', providerId: owner, mediaId },
});

const emptySearch = async () => ({ items: [], hasMore: false, nextOffset: 0 });

const provider = (id: string, search: OnlineMusicProvider['search']): OnlineMusicProvider => ({
    id: id as OnlineMusicProvider['id'],
    displayName: id,
    capabilities,
    normalizeSong: raw => song(id, String((raw as { id?: string }).id || '1')),
    search,
    playback: {
        getSongDetail: async mediaId => song(id, String(mediaId)),
        getAudioSource: async target => ({ url: `https://${id}/${target.sourceRef?.mediaId}`, fetchedAt: 1, quality: 'standard' }),
    },
});

let realProviders: OnlineMusicProvider[] = [];

beforeEach(() => {
    realProviders = listOnlineMusicProviders();
    realProviders.forEach(entry => unregisterOnlineMusicProvider(entry.id));
});

afterEach(() => {
    unregisterOnlineMusicProvider(PRIMARY_ID as OnlineMusicProvider['id']);
    unregisterOnlineMusicProvider(FALLBACK_ID as OnlineMusicProvider['id']);
    unregisterOnlineMusicProvider(THIRD_ID as OnlineMusicProvider['id']);
    realProviders.forEach(entry => registerOnlineMusicProvider(entry));
    realProviders = [];
});

const registerPair = (primarySearch: OnlineMusicProvider['search'], fallbackSearch: OnlineMusicProvider['search']) => {
    registerOnlineMusicProvider(provider(PRIMARY_ID, primarySearch));
    registerOnlineMusicProvider(provider(FALLBACK_ID, fallbackSearch));
};

describe('omni.searchProviderSongsWithFallback', () => {
    it('returns the primary answer when the primary finds songs', async () => {
        registerPair(
            { searchSongs: async () => ({ items: [song(PRIMARY_ID)], hasMore: false, nextOffset: 1 }) },
            { searchSongs: async () => ({ items: [song(FALLBACK_ID)], hasMore: false, nextOffset: 1 }) },
        );
        const result = await omni.searchProviderSongsWithFallback(PRIMARY_ID as OnlineMusicProvider['id'], '起风了', { limit: 20, offset: 0 });
        expect(result.providerId).toBe(PRIMARY_ID);
        expect(result.page.items.map(entry => entry.id)).toEqual(['1']);
        expect(result.primaryError).toBeUndefined();
    });

    it('asks the first other searchable provider when the primary finds nothing', async () => {
        registerPair(
            { searchSongs: emptySearch },
            { searchSongs: async () => ({ items: [song(FALLBACK_ID)], hasMore: false, nextOffset: 1 }) },
        );
        const result = await omni.searchProviderSongsWithFallback(PRIMARY_ID as OnlineMusicProvider['id'], '起风了', { limit: 20, offset: 0 });
        expect(result.providerId).toBe(FALLBACK_ID);
        expect(result.page.items[0].sourceRef).toEqual({ kind: 'online', providerId: FALLBACK_ID, mediaId: '1' });
    });

    it('still asks the fallback when the primary fails, and hands the failure back', async () => {
        const expired = new OnlineProviderError('auth-expired', 'expired', PRIMARY_ID as OnlineMusicProvider['id']);
        registerPair(
            { searchSongs: async () => { throw expired; } },
            { searchSongs: async () => ({ items: [song(FALLBACK_ID)], hasMore: false, nextOffset: 1 }) },
        );
        const result = await omni.searchProviderSongsWithFallback(PRIMARY_ID as OnlineMusicProvider['id'], '起风了', { limit: 20, offset: 0 });
        expect(result.providerId).toBe(FALLBACK_ID);
        expect(result.page.items).toHaveLength(1);
        expect(result.primaryError).toBe(expired);
    });

    it('answers an empty page from the primary when both find nothing', async () => {
        registerPair({ searchSongs: emptySearch }, { searchSongs: emptySearch });
        const result = await omni.searchProviderSongsWithFallback(PRIMARY_ID as OnlineMusicProvider['id'], 'no-such-song', { limit: 20, offset: 0 });
        expect(result).toEqual({ page: { items: [], hasMore: false, nextOffset: 0 }, providerId: PRIMARY_ID, primaryError: undefined, fallbackError: undefined });
    });

    it('hands both failures back when neither answers', async () => {
        const primaryFailure = new Error('primary is down');
        const fallbackFailure = new Error('fallback is down');
        registerPair(
            { searchSongs: async () => { throw primaryFailure; } },
            { searchSongs: async () => { throw fallbackFailure; } },
        );
        const result = await omni.searchProviderSongsWithFallback(PRIMARY_ID as OnlineMusicProvider['id'], '起风了', { limit: 20, offset: 0 });
        expect(result.page).toEqual({ items: [], hasMore: false, nextOffset: 0 });
        expect(result.primaryError).toBe(primaryFailure);
        expect(result.fallbackError).toBe(fallbackFailure);
    });

    it('returns the primary page when no other provider can search', async () => {
        registerOnlineMusicProvider(provider(PRIMARY_ID, { searchSongs: async () => ({ items: [song(PRIMARY_ID)], hasMore: false, nextOffset: 1 }) }));
        const result = await omni.searchProviderSongsWithFallback(PRIMARY_ID as OnlineMusicProvider['id'], '起风了', { limit: 20, offset: 0 });
        expect(result.providerId).toBe(PRIMARY_ID);
        expect(result.page.items).toHaveLength(1);
    });

    it('falls back to the first registered searchable provider when several can search', async () => {
        registerOnlineMusicProvider(provider(PRIMARY_ID, { searchSongs: emptySearch }));
        registerOnlineMusicProvider(provider(FALLBACK_ID, { searchSongs: async () => ({ items: [song(FALLBACK_ID)], hasMore: false, nextOffset: 1 }) }));
        registerOnlineMusicProvider(provider(THIRD_ID, { searchSongs: async () => ({ items: [song(THIRD_ID)], hasMore: false, nextOffset: 1 }) }));
        const result = await omni.searchProviderSongsWithFallback(PRIMARY_ID as OnlineMusicProvider['id'], '起风了', { limit: 20, offset: 0 });
        expect(result.providerId).toBe(FALLBACK_ID);
        expect(result.page.items[0].sourceRef).toEqual({ kind: 'online', providerId: FALLBACK_ID, mediaId: '1' });
    });

    it('skips a candidate that claims search but has no search implementation', async () => {
        registerOnlineMusicProvider(provider(PRIMARY_ID, { searchSongs: emptySearch }));
        registerOnlineMusicProvider({ ...provider(FALLBACK_ID, { searchSongs: emptySearch }), search: undefined });
        registerOnlineMusicProvider(provider(THIRD_ID, { searchSongs: async () => ({ items: [song(THIRD_ID)], hasMore: false, nextOffset: 1 }) }));
        const result = await omni.searchProviderSongsWithFallback(PRIMARY_ID as OnlineMusicProvider['id'], '起风了', { limit: 20, offset: 0 });
        expect(result.providerId).toBe(THIRD_ID);
        expect(result.page.items).toHaveLength(1);
    });
});

describe('omni.searchProviderSongsWithFallback with fallbackAfterMs', () => {
    const deferredPage = () => {
        let resolve!: (page: { items: UnifiedSong[]; hasMore: boolean; nextOffset: number }) => void;
        const promise = new Promise<{ items: UnifiedSong[]; hasMore: boolean; nextOffset: number }>(res => { resolve = res; });
        return { promise, resolve };
    };

    afterEach(() => vi.useRealTimers());

    it('asks the fallback after the head start and takes its songs while the primary still waits', async () => {
        vi.useFakeTimers();
        const primary = deferredPage();
        let primarySignal: AbortSignal | undefined;
        const fallbackSearch = vi.fn(async () => ({ items: [song(FALLBACK_ID)], hasMore: false, nextOffset: 1 }));
        registerPair({
            searchSongs: (_query, _limit, _offset, context) => { primarySignal = context?.signal; return primary.promise; },
        }, { searchSongs: fallbackSearch });

        const pending = omni.searchProviderSongsWithFallback(
            PRIMARY_ID as OnlineMusicProvider['id'], '起风了', { limit: 20, offset: 0 }, undefined, { fallbackAfterMs: 3_000 });
        await vi.advanceTimersByTimeAsync(2_999);
        expect(fallbackSearch).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(fallbackSearch).toHaveBeenCalledTimes(1);

        const result = await pending;
        expect(result.providerId).toBe(FALLBACK_ID);
        expect(result.page.items).toHaveLength(1);
        expect(result.primaryError).toBeUndefined();
        // The loser is aborted, so its request and side effects stop in the background.
        expect(primarySignal?.aborted).toBe(true);
        // The primary answering late and empty changes nothing and rejects nothing.
        primary.resolve({ items: [], hasMore: false, nextOffset: 0 });
        await vi.advanceTimersByTimeAsync(0);
    });

    it('still takes a slow primary answer when the fallback found nothing', async () => {
        vi.useFakeTimers();
        const primary = deferredPage();
        registerPair(
            { searchSongs: () => primary.promise },
            { searchSongs: emptySearch },
        );

        const pending = omni.searchProviderSongsWithFallback(
            PRIMARY_ID as OnlineMusicProvider['id'], '起风了', { limit: 20, offset: 0 }, undefined, { fallbackAfterMs: 3_000 });
        await vi.advanceTimersByTimeAsync(3_000);
        primary.resolve({ items: [song(PRIMARY_ID)], hasMore: false, nextOffset: 1 });

        const result = await pending;
        expect(result.providerId).toBe(PRIMARY_ID);
        expect(result.page.items).toHaveLength(1);
    });

    it('aborts the fallback when the slow primary answers with songs first', async () => {
        vi.useFakeTimers();
        const primary = deferredPage();
        const fallback = deferredPage();
        let fallbackSignal: AbortSignal | undefined;
        registerPair(
            { searchSongs: () => primary.promise },
            { searchSongs: (_query, _limit, _offset, context) => { fallbackSignal = context?.signal; return fallback.promise; } },
        );

        const pending = omni.searchProviderSongsWithFallback(
            PRIMARY_ID as OnlineMusicProvider['id'], '起风了', { limit: 20, offset: 0 }, undefined, { fallbackAfterMs: 3_000 });
        await vi.advanceTimersByTimeAsync(3_000);
        expect(fallbackSignal?.aborted).toBe(false);
        primary.resolve({ items: [song(PRIMARY_ID)], hasMore: false, nextOffset: 1 });

        const result = await pending;
        expect(result.providerId).toBe(PRIMARY_ID);
        expect(fallbackSignal?.aborted).toBe(true);
        fallback.resolve({ items: [], hasMore: false, nextOffset: 0 });
        await vi.advanceTimersByTimeAsync(0);
    });

    it('never asks the fallback when the primary answers within the head start', async () => {
        vi.useFakeTimers();
        const fallbackSearch = vi.fn(async () => ({ items: [song(FALLBACK_ID)], hasMore: false, nextOffset: 1 }));
        registerPair(
            { searchSongs: async () => ({ items: [song(PRIMARY_ID)], hasMore: false, nextOffset: 1 }) },
            { searchSongs: fallbackSearch },
        );

        const result = await omni.searchProviderSongsWithFallback(
            PRIMARY_ID as OnlineMusicProvider['id'], '起风了', { limit: 20, offset: 0 }, undefined, { fallbackAfterMs: 3_000 });
        await vi.advanceTimersByTimeAsync(10_000);
        expect(result.providerId).toBe(PRIMARY_ID);
        expect(fallbackSearch).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    });
});
