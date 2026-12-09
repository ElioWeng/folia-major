import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SongResult } from '@/types';
import { qrcDecrypt } from '@/services/onlineMusic/qq/qrcDecrypt';
import { fetchQQLyrics, searchQQLyrics } from '@/services/onlineMusic/qq/qqLyricProvider';
import { QQ_LYRIC_REQUEST_LIMIT_MS } from '@/services/onlineMusic/qq/qqTransport';

// test/unit/lyrics/qqLyricProvider.test.ts
// Verifies QQ's anonymous lyric request parses the optional romanization track.

vi.mock('@/services/onlineMusic/qq/qrcDecrypt', () => ({
    qrcDecrypt: vi.fn(),
}));

const song: SongResult = {
    id: 42,
    name: 'Test song',
    artists: [{ id: 1, name: 'Artist' }],
    album: { id: 1, name: 'Album' },
    durationMs: 60_000,
    qqMid: 'qq-mid',
};

describe('QQ lyric provider', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.clearAllMocks();
    });

    it('fetches and parses QQ romanization anonymously', async () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
                code: 0,
                request: { code: 0, data: { lyric: 'orig', trans: 'trans', roma: 'roma', roma_t: 1 } },
            })));
        vi.stubGlobal('fetch', fetchMock);
        vi.mocked(qrcDecrypt).mockImplementation(async value => ({
            orig: '[00:01.00]君のことが好き',
            trans: '[00:01.00]我喜欢你',
            roma: '[00:01.00]Kimi no koto ga suki',
        })[String(value)] || '');

        const lyrics = await fetchQQLyrics(song);

        expect(lyrics?.lines[0]).toMatchObject({
            translation: '我喜欢你',
            romanization: 'Kimi no koto ga suki',
        });
        expect(fetchMock).toHaveBeenCalledTimes(1);

        const lyricRequestBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
        expect(lyricRequestBody.comm).toEqual(expect.objectContaining({ uid: '0' }));
        expect(lyricRequestBody.comm).not.toHaveProperty('sid');
        expect(lyricRequestBody.comm).not.toHaveProperty('userip');
        expect(lyricRequestBody.request.param).toMatchObject({ roma: 1, roma_t: 0 });
    });

    it('keeps QQ lyric searches anonymous', async () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
            code: 0,
            request: { code: 0, data: { body: { item_song: [] } } },
        })));
        vi.stubGlobal('fetch', fetchMock);

        await expect(searchQQLyrics('test')).resolves.toEqual([]);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        const searchRequestBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
        expect(searchRequestBody.request.method).toBe('DoSearchForQQMusicLite');
        // search_type 0 is answered 2001 with no items for every query; 7 is the one QQ still answers (#695).
        expect(searchRequestBody.request.param.search_type).toBe(7);
    });

    it('normalizes QQ search covers and duration for metadata matching', async () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
            code: 0,
            request: {
                code: 0,
                data: {
                    body: {
                        item_song: [{
                            id: 42,
                            mid: 'song-mid',
                            title: 'Test song',
                            interval: 60,
                            singer: [{ id: 1, name: 'Artist' }],
                            album: { id: 2, mid: 'album-mid', name: 'Album' },
                        }],
                    },
                },
            },
        })));
        vi.stubGlobal('fetch', fetchMock);

        const [result] = await searchQQLyrics('Test song');

        expect(result).toMatchObject({
            durationMs: 60_000,
            album: {
                coverUrl: 'https://y.gtimg.cn/music/photo_new/T002M000album-mid.jpg?max_age=2592000',
            },
        });
    });

    it('does not cut a slow lyric fetch off at the search limit', async () => {
        // 歌词拉取不走搜索时限：15 秒的搜索时限只管搜歌，歌词慢一点也照样拿回来。
        vi.useFakeTimers();
        const fetchMock = vi.fn().mockImplementation(() => new Promise<Response>(resolve => {
            setTimeout(() => resolve(new Response(JSON.stringify({
                code: 0,
                request: { code: 0, data: { lyric: 'orig', trans: 'trans', roma: 'roma', roma_t: 1 } },
            }))), 20_000);
        }));
        vi.stubGlobal('fetch', fetchMock);
        vi.mocked(qrcDecrypt).mockImplementation(async value => ({
            orig: '[00:01.00]君のことが好き',
            trans: '[00:01.00]我喜欢你',
            roma: '[00:01.00]Kimi no koto ga suki',
        })[String(value)] || '');

        const pending = fetchQQLyrics(song);
        const outcome = pending.then(
            value => ({ ok: true as const, value }),
            (caught: unknown) => ({ ok: false as const, caught }),
        );
        await vi.advanceTimersByTimeAsync(20_000);
        const result = await outcome;
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.value?.lines[0]).toMatchObject({ translation: '我喜欢你' });
        }
        vi.useRealTimers();
    });

    it('gives up on a hanging lyric fetch after the lyric limit and reports no lyrics', async () => {
        // 歌词拉取有 60 秒的时限：卡住的请求在时限内结束为“无歌词”，而不是让播放器一直等下去。
        expect(QQ_LYRIC_REQUEST_LIMIT_MS).toBe(60_000);
        vi.useFakeTimers();
        const fetchMock = vi.fn().mockImplementation(() => new Promise(() => undefined));
        vi.stubGlobal('fetch', fetchMock);

        let settled = false;
        const pending = fetchQQLyrics(song);
        pending.then(() => { settled = true; }, () => { settled = true; });
        await vi.advanceTimersByTimeAsync(QQ_LYRIC_REQUEST_LIMIT_MS - 1);
        expect(settled).toBe(false);
        await vi.advanceTimersByTimeAsync(1);

        await expect(pending).resolves.toBeNull();
        expect(settled).toBe(true);
        vi.useRealTimers();
    });
});
