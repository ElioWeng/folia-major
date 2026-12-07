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
});
