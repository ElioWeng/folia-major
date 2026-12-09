import { afterEach, describe, expect, it, vi } from 'vitest';

// test/unit/onlineMusic/qqLyricSearch.test.ts
// The anonymous QQ search (`music.search.SearchCgiService` via qqLyricProvider): what it
// hands to the normalizer, including the membership flag the row label reads.

import { searchQQSongs } from '@/services/onlineMusic/qq/qqLyricProvider';

describe('searchQQSongs', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('carries the upstream pay flag through to the normalized song', async () => {
        const itemSong = {
            id: 5105918,
            mid: '003rJSwm3TechU',
            title: '海阔天空',
            singer: [{ id: 4558, name: 'Beyond' }],
            album: { id: 8112, name: '乐与怒' },
            file: { media_mid: '001MediaMidFixture' },
            interval: 326,
            pay: { pay_play: 1 },
        };
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ code: 0, request: { code: 0, data: { body: { item_song: [itemSong] } } } }),
        }));

        const songs = await searchQQSongs('海阔天空', 1, 20);

        expect(songs).toHaveLength(1);
        expect(songs[0]).toMatchObject({ qqMid: '003rJSwm3TechU' });
        expect((songs[0] as unknown as { pay?: { pay_play?: number } }).pay).toEqual({ pay_play: 1 });
    });

    it('leaves a song without a pay field unmarked', async () => {
        const itemSong = {
            id: 5105918,
            mid: '003rJSwm3TechU',
            title: '海阔天空',
            singer: [{ id: 4558, name: 'Beyond' }],
            album: { id: 8112, name: '乐与怒' },
            file: { media_mid: '001MediaMidFixture' },
            interval: 326,
        };
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ code: 0, request: { code: 0, data: { body: { item_song: [itemSong] } } } }),
        }));

        const songs = await searchQQSongs('海阔天空', 1, 20);

        expect(songs).toHaveLength(1);
        expect(songs[0]).not.toHaveProperty('pay');
    });

    it('gives up on a hanging search after the search limit and aborts it', async () => {
        vi.useFakeTimers();
        let signal: AbortSignal | undefined;
        vi.stubGlobal('fetch', vi.fn((_url: unknown, init?: RequestInit) => {
            signal = init?.signal ?? undefined;
            return new Promise<Response>(() => undefined);
        }));
        const { QQ_SEARCH_REQUEST_LIMIT_MS } = await import('@/services/onlineMusic/qq/qqTransport');
        const { OnlineRequestTimeout } = await import('@/services/onlineMusic/failure/onlineRequestLimit');
        expect(QQ_SEARCH_REQUEST_LIMIT_MS).toBe(15_000);

        const pending = searchQQSongs('海阔天空', 1, 20);
        const outcome = pending.then(
            () => { throw new Error('expected searchQQSongs to reject'); },
            (caught: unknown) => caught,
        );
        await vi.advanceTimersByTimeAsync(QQ_SEARCH_REQUEST_LIMIT_MS - 1);
        expect(signal?.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);

        const error = await outcome;
        expect(error).toBeInstanceOf(OnlineRequestTimeout);
        expect(error).toMatchObject({ code: 'network' });
        expect(signal?.aborted).toBe(true);
        vi.useRealTimers();
    });
});
