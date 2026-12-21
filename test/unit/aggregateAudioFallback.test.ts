import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// test/unit/aggregateAudioFallback.test.ts
// 匿名聚合全曲兜底：匹配（歌名+歌手+版本标记）、整曲判定（大小/码率估时长）、
// 同源代理请求形状。上游一律替身，不发真实请求。

import {
    estimateAggregateSeconds,
    findAggregateFullTrack,
    isAggregateWholeSong,
    parseMp3BitrateKbps,
    resetAggregateDirectRoute,
    scoreAggregateCandidate,
} from '@/services/onlineMusic/aggregateAudioFallback';

const wanted = { title: '半句再见', artist: '孙燕姿', durationMs: 242_000, album: '半句再见' };

beforeEach(() => {
    resetAggregateDirectRoute();
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('aggregate candidate scoring', () => {
    it('scores an exact simplified match highest', () => {
        expect(scoreAggregateCandidate(wanted, { name: '半句再见', artist: ['孙燕姿'], album: '半句再见' })).toBe(100);
    });

    it('tolerates traditional Chinese names from JOOX', () => {
        expect(scoreAggregateCandidate(wanted, { name: '半句再見', artist: ['孫燕姿'] })).toBeGreaterThan(0);
    });

    it('rejects a different artist and a cover version', () => {
        expect(scoreAggregateCandidate(wanted, { name: '半句再见', artist: ['马嘉'] })).toBe(0);
        expect(scoreAggregateCandidate(wanted, { name: '半句再见 (翻唱)', artist: ['孙燕姿'] })).toBe(0);
        expect(scoreAggregateCandidate(wanted, { name: '半句再见伴奏', artist: ['孙燕姿'] })).toBe(0);
    });
});

describe('aggregate whole-song estimate', () => {
    it('estimates seconds from size over bitrate', () => {
        expect(estimateAggregateSeconds(9_701_921, 320)).toBeCloseTo(242.5, 0);
        expect(estimateAggregateSeconds(0, 320)).toBe(0);
    });

    it('accepts a whole song and rejects trials and wrong cuts', () => {
        expect(isAggregateWholeSong(242, 242_000)).toBe(true);
        expect(isAggregateWholeSong(30, 242_000)).toBe(false);
        expect(isAggregateWholeSong(120, 242_000)).toBe(false);
        expect(isAggregateWholeSong(242, 0)).toBe(true);
    });

    it('reads the bitrate from the first MP3 frame after an ID3 tag', () => {
        const head = new Uint8Array(64);
        head.set([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x21]);
        head.set([0xff, 0xfb, 0x90, 0x00], 43);
        expect(parseMp3BitrateKbps(head)).toBe(128);
        expect(parseMp3BitrateKbps(new Uint8Array(64))).toBe(0);
    });
});

describe('findAggregateFullTrack', () => {
    it('searches and probes browser-direct first (proxy egress is Cloudflare-challenged)', async () => {
        const fetchMock = vi.fn(async (url: string) => {
            if (url.includes('types=search')) {
                return new Response(JSON.stringify([
                    { id: '548556869', name: '半句再见', artist: ['孙燕姿'], album: '半句再见', source: 'netease' },
                ]), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            return new Response(JSON.stringify({
                url: 'https://m701.music.126.net/x.mp3', br: 320, size: 9_701_921,
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        });
        vi.stubGlobal('fetch', fetchMock);

        const match = await findAggregateFullTrack(wanted);

        expect(match).toMatchObject({
            audioUrl: 'https://m701.music.126.net/x.mp3',
            providerId: 'aggregate-netease',
            matchedSongId: '548556869',
            bitrateKbps: 320,
        });
        // GD searches go browser-direct; the independent Meting pipelines may
        // also search, but no same-origin proxy request goes out on success.
        for (const call of fetchMock.mock.calls) {
            expect(String(call[0])).not.toMatch(/^\/api\//);
        }
    });

    it('takes the kuwo whole copy when netease and joox answer nothing usable', async () => {
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            if (url.includes('types=search') && url.includes('source=kuwo')) {
                return new Response(JSON.stringify([
                    { id: 'k1', name: '半句再见', artist: ['孙燕姿'], album: '半句再见', source: 'kuwo' },
                ]), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            if (url.includes('types=search')) {
                return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            return new Response(JSON.stringify({
                url: 'https://example.test/kuwo.mp3', br: 320, size: 9_701_921,
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }));

        const match = await findAggregateFullTrack(wanted);

        expect(match?.providerId).toBe('aggregate-kuwo');
        expect(match?.matchedSongId).toBe('k1');
    });

    it('falls back to the same-origin proxy when the direct route is refused', async () => {
        const fetchMock = vi.fn(async (url: string) => {
            if (url.startsWith('https://music-api.gdstudio.xyz')) {
                return new Response('Just a moment...', { status: 403 });
            }
            return new Response(JSON.stringify(
                url.includes('types=search')
                    ? [{ id: '548556869', name: '半句再见', artist: ['孙燕姿'], album: '半句再见', source: 'netease' }]
                    : { url: 'https://m701.music.126.net/x.mp3', br: 320, size: 9_701_921 },
            ), { status: 200, headers: { 'content-type': 'application/json' } });
        });
        vi.stubGlobal('fetch', fetchMock);

        const match = await findAggregateFullTrack(wanted);

        expect(match?.providerId).toBe('aggregate-netease');
        expect(fetchMock.mock.calls.some(call => String(call[0]).startsWith('/api/music-data/gd?'))).toBe(true);
    });

    it('takes the first qualified copy instead of waiting for the slowest source', async () => {
        const calls: string[] = [];
        let releaseNeteaseSearch = () => {};
        const neteaseSearch = new Promise<void>(resolve => { releaseNeteaseSearch = resolve; });
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            calls.push(url);
            if (url.includes('types=search') && url.includes('source=netease')) {
                await neteaseSearch;
                return new Response(JSON.stringify([
                    { id: 'n1', name: '半句再见', artist: ['孙燕姿'], album: '半句再见', source: 'netease' },
                ]), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            if (url.includes('types=search') && url.includes('source=joox')) {
                return new Response(JSON.stringify([
                    { id: 'j1', name: '半句再見', artist: ['孫燕姿'], source: 'joox' },
                ]), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            if (url.includes('types=search')) {
                return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            return new Response(JSON.stringify({
                url: 'https://m701.music.126.net/x.mp3', br: 320, size: 9_701_921,
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }));

        const pending = findAggregateFullTrack(wanted);
        // The JOOX search is already out while the NetEase search is still held:
        // serially it would only start after NetEase answered and probed.
        await vi.waitFor(() => {
            expect(calls.some(call => call.includes('types=search') && call.includes('source=joox'))).toBe(true);
        });
        // The JOOX copy is qualified (strict match, whole length) while the
        // NetEase search is still held: it wins now, not after the slowest
        // source answers to compare scores among qualified copies.
        const match = await pending;
        expect(match?.providerId).toBe('aggregate-joox');
        releaseNeteaseSearch();
    });

    it('returns null when the probed address is only a trial', async () => {
        vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
            url.includes('types=search')
                ? [{ id: '1', name: '半句再见', artist: ['孙燕姿'], source: 'netease' }]
                : { url: 'https://m701.music.126.net/trial.mp3', br: 320, size: 1_200_000 },
        ), { status: 200, headers: { 'content-type': 'application/json' } })));

        await expect(findAggregateFullTrack(wanted)).resolves.toBeNull();
    });

    it('probes at most three candidates per source', async () => {
        const probeIds: string[] = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            if (url.includes('types=search') && url.includes('source=netease')) {
                return new Response(JSON.stringify([1, 2, 3, 4].map(n => ({
                    id: `n${n}`, name: '半句再见', artist: ['孙燕姿'], album: '半句再见', source: 'netease',
                }))), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            if (url.includes('types=search') || url.includes('type=search')) {
                return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            probeIds.push(new URLSearchParams(url.split('?')[1]).get('id') ?? '');
            // Only the fourth candidate would measure whole; it is never probed.
            const whole = url.includes('id=n4');
            return new Response(JSON.stringify({
                url: 'https://m701.music.126.net/x.mp3', br: 320,
                size: whole ? 9_701_921 : 1_200_000,
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }));

        await expect(findAggregateFullTrack(wanted)).resolves.toBeNull();
        // Each candidate is probed on both routes (a trial measure on one
        // does not settle it), but the fourth is never probed at all.
        expect([...new Set(probeIds)]).toEqual(['n1', 'n2', 'n3']);
    });

    it('does not poison the direct route with an empty result', async () => {
        let directSearches = 0;
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            const direct = url.startsWith('https://music-api.gdstudio.xyz');
            if (url.includes('types=search')) {
                if (direct) directSearches += 1;
                // First lookup: the direct route answers empty (a valid answer),
                // the proxy too. Second lookup: the direct route has the song.
                const found = direct && directSearches > 2 && url.includes('source=netease');
                return new Response(JSON.stringify(found
                    ? [{ id: 'n1', name: '半句再见', artist: ['孙燕姿'], album: '半句再见', source: 'netease' }]
                    : []), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            return new Response(JSON.stringify({
                url: 'https://m701.music.126.net/x.mp3', br: 320, size: 9_701_921,
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }));

        await expect(findAggregateFullTrack(wanted)).resolves.toBeNull();
        const match = await findAggregateFullTrack(wanted);
        // The empty answer did not mark the route down: the second lookup went
        // direct again and found the copy there.
        expect(match?.providerId).toBe('aggregate-netease');
        expect(directSearches).toBeGreaterThan(2);
    });

    it('retries the lookup once when every route fails outright', async () => {
        // The aggregate front answers 403/521 transiently: one refused round
        // used to settle the play on the trial.
        let round = 0;
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            if (url.includes('types=search') && url.includes('source=netease')
                && url.startsWith('https://music-api.gdstudio.xyz')) {
                round += 1;
            }
            if (round <= 1) return new Response('Just a moment...', { status: 403 });
            return new Response(JSON.stringify(
                url.includes('types=search')
                    ? (url.includes('source=netease')
                        ? [{ id: 'n1', name: '半句再见', artist: ['孙燕姿'], album: '半句再见', source: 'netease' }]
                        : [])
                    : { url: 'https://m701.music.126.net/x.mp3', br: 320, size: 9_701_921 },
            ), { status: 200, headers: { 'content-type': 'application/json' } });
        }));

        const match = await findAggregateFullTrack(wanted);
        expect(match?.providerId).toBe('aggregate-netease');
        expect(round).toBe(2);
    });

    it('does not retry a plain no-match answer', async () => {
        let searches = 0;
        vi.stubGlobal('fetch', vi.fn(async () => {
            searches += 1;
            return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
        }));

        await expect(findAggregateFullTrack(wanted)).resolves.toBeNull();
        // Three GD sources on both routes plus two Meting searches: a plain
        // empty answer from the direct route does not settle it (the proxy
        // leaves from elsewhere), but plain everywhere is not retried.
        expect(searches).toBe(8);
    });

    it('retries only the source whose search failed, reusing the other answer', async () => {
        // NetEase answers empty on both routes; JOOX's direct route is
        // refused and its proxy answers empty - empty alongside a failure is
        // not conclusive, so JOOX alone is retried and finds the copy.
        // NetEase is not searched again.
        const searches: string[] = [];
        let jooxDirectSearches = 0;
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            const direct = url.startsWith('https://music-api.gdstudio.xyz');
            if (url.includes('types=search')) {
                searches.push(url);
                if (url.includes('source=joox') && direct) {
                    jooxDirectSearches += 1;
                    if (jooxDirectSearches === 1) return new Response('Just a moment...', { status: 403 });
                    return new Response(JSON.stringify([
                        { id: 'j1', name: '半句再見', artist: ['孫燕姿'], source: 'joox' },
                    ]), { status: 200, headers: { 'content-type': 'application/json' } });
                }
                return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            return new Response(JSON.stringify({
                url: 'https://m701.music.126.net/x.mp3', br: 320, size: 9_701_921,
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }));

        const match = await findAggregateFullTrack(wanted);
        expect(match?.providerId).toBe('aggregate-joox');
        expect(searches.filter(url => url.includes('source=netease'))).toHaveLength(2);
        expect(jooxDirectSearches).toBe(2);
    });

    it('does not let non-empty garbage win over the other route', async () => {
        const calls: string[] = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            calls.push(url);
            const direct = url.startsWith('https://music-api.gdstudio.xyz');
            if (url.includes('types=search')) {
                if (direct) {
                    return new Response(JSON.stringify({ error: 'busy' }), { status: 200, headers: { 'content-type': 'application/json' } });
                }
                return new Response(JSON.stringify(url.includes('source=netease')
                    ? [{ id: 'n1', name: '半句再见', artist: ['孙燕姿'], album: '半句再见', source: 'netease' }]
                    : []), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            return new Response(JSON.stringify({
                url: 'https://m701.music.126.net/x.mp3', br: 320, size: 9_701_921,
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }));

        const match = await findAggregateFullTrack(wanted);
        expect(match?.providerId).toBe('aggregate-netease');
        expect(calls.some(url => url.startsWith('/api/music-data/gd?') && url.includes('types=search'))).toBe(true);
    });

    it('retries only the failed probe, without searching again', async () => {
        // The probe's direct route is refused and its proxy answers empty:
        // empty alongside a failure retries that candidate's probe only.
        let searches = 0;
        let directProbes = 0;
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            const direct = url.startsWith('https://music-api.gdstudio.xyz');
            if (url.includes('types=search')) {
                searches += 1;
                return new Response(JSON.stringify(url.includes('source=netease')
                    ? [{ id: 'n1', name: '半句再见', artist: ['孙燕姿'], album: '半句再见', source: 'netease' }]
                    : []), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            if (direct) {
                directProbes += 1;
                if (directProbes === 1) return new Response('Just a moment...', { status: 403 });
                return new Response(JSON.stringify({
                    url: 'https://m701.music.126.net/x.mp3', br: 320, size: 9_701_921,
                }), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });
        }));

        const match = await findAggregateFullTrack(wanted);
        expect(match?.providerId).toBe('aggregate-netease');
        // One NetEase search (usable direct), two each for Kuwo and JOOX
        // (empty on both routes): the probe retry searches nothing again.
        expect(searches).toBe(5);
        expect(directProbes).toBe(2);
    });

    it('asks the proxy where the direct route answers empty, and takes its copy', async () => {
        // The routes leave from different places: what one region's
        // catalogue answers empty the other may answer whole, so a direct
        // empty answer does not settle the search.
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            const direct = url.startsWith('https://music-api.gdstudio.xyz');
            if (url.includes('types=search')) {
                return new Response(JSON.stringify(!direct && url.includes('source=netease')
                    ? [{ id: 'n1', name: '半句再见', artist: ['孙燕姿'], album: '半句再见', source: 'netease' }]
                    : []), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            return new Response(JSON.stringify({
                url: 'https://m701.music.126.net/x.mp3', br: 320, size: 9_701_921,
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }));

        const match = await findAggregateFullTrack(wanted);
        expect(match?.providerId).toBe('aggregate-netease');
        expect(match?.matchedSongId).toBe('n1');
    });

    it('does not let a search with no scoring candidate win over the other route', async () => {
        // A well-formed list of other songs is a plain no-match, not a usable
        // answer: the proxy's scoring candidate still gets its chance.
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            const direct = url.startsWith('https://music-api.gdstudio.xyz');
            if (url.includes('types=search')) {
                if (direct) {
                    return new Response(JSON.stringify([
                        { id: 'x1', name: '别的歌', artist: ['别人'], source: 'netease' },
                    ]), { status: 200, headers: { 'content-type': 'application/json' } });
                }
                return new Response(JSON.stringify(url.includes('source=netease')
                    ? [{ id: 'n1', name: '半句再见', artist: ['孙燕姿'], album: '半句再见', source: 'netease' }]
                    : []), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            return new Response(JSON.stringify({
                url: 'https://m701.music.126.net/x.mp3', br: 320, size: 9_701_921,
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }));

        const match = await findAggregateFullTrack(wanted);
        expect(match?.matchedSongId).toBe('n1');
    });

    it('does not let a trial-length probe win over the other route', async () => {
        // The direct probe measures as a trial; the proxy's copy of the same
        // candidate measures whole and must not be aborted by the trial.
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            const direct = url.startsWith('https://music-api.gdstudio.xyz');
            if (url.includes('types=search')) {
                return new Response(JSON.stringify(url.includes('source=netease')
                    ? [{ id: 'n1', name: '半句再见', artist: ['孙燕姿'], album: '半句再见', source: 'netease' }]
                    : []), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            return new Response(JSON.stringify({
                url: 'https://m701.music.126.net/x.mp3', br: 320,
                size: direct ? 1_200_000 : 9_701_921,
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }));

        const match = await findAggregateFullTrack(wanted);
        expect(match?.providerId).toBe('aggregate-netease');
        expect(match?.estimatedSeconds).toBeGreaterThan(200);
    });

    it('lets the proxy join while the direct route hangs, instead of stacking timeouts', async () => {
        vi.useFakeTimers();
        try {
            vi.stubGlobal('fetch', vi.fn((url: string, init?: { signal?: AbortSignal }) => {
                if (url.startsWith('https://music-api.gdstudio.xyz')) {
                    return new Promise<Response>((_resolve, reject) => {
                        init?.signal?.addEventListener('abort', () => {
                            reject(new DOMException('aborted', 'AbortError'));
                        }, { once: true });
                    });
                }
                return Promise.resolve(new Response(JSON.stringify(
                    url.includes('types=search')
                        ? [{ id: 'n1', name: '半句再见', artist: ['孙燕姿'], album: '半句再见', source: 'netease' }]
                        : { url: 'https://m701.music.126.net/x.mp3', br: 320, size: 9_701_921 },
                ), { status: 200, headers: { 'content-type': 'application/json' } }));
            }));

            const pending = findAggregateFullTrack(wanted);
            // Past the stagger the proxy is in the race and answers while the
            // direct route is still hanging (search, then the probe likewise).
            await vi.advanceTimersByTimeAsync(3_500);
            await expect(pending).resolves.toMatchObject({ providerId: 'aggregate-netease' });
        } finally {
            vi.useRealTimers();
        }
    });


    it('takes the Meting whole copy when the GD origin is down (521)', async () => {
        // MP3 head: ID3v2 tag (10 bytes, size 0) then a 128k MPEG1 Layer III frame.
        const head = new Uint8Array(4096);
        head.set([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
        head.set([0xff, 0xfb, 0x90, 0x00], 10);
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            if (url.includes('music-api.gdstudio.xyz') || url.startsWith('/api/')) {
                return new Response('origin down', { status: 521 });
            }
            if (url.includes('type=search')) {
                return new Response(JSON.stringify([
                    {
                        title: '半句再见', author: '孙燕姿',
                        url: 'https://meting.liveling.top/api?server=netease&type=url&id=548556869',
                    },
                ]), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            return new Response(head, {
                status: 206,
                headers: { 'content-range': 'bytes 0-4095/3880795', 'content-type': 'audio/mpeg' },
            });
        }));

        const match = await findAggregateFullTrack(wanted);

        expect(match).toMatchObject({
            providerId: 'aggregate-meting',
            matchedSongId: '548556869',
            bitrateKbps: 128,
            estimatedSeconds: 243,
        });
        expect(match?.audioUrl).toContain('meting.liveling.top');
    });

    it('does not wait for the slower Meting search once the other answers usable', async () => {
        // One instance hangs (its search regularly lands seconds behind the
        // other's); the usable answer must go straight to the probe instead
        // of stacking the slow search in front of it.
        const head = new Uint8Array(4096);
        head.set([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
        head.set([0xff, 0xfb, 0x90, 0x00], 10);
        vi.stubGlobal('fetch', vi.fn((url: string, init?: { signal?: AbortSignal }) => {
            if (url.includes('music-api.gdstudio.xyz') || url.startsWith('/api/')) {
                return Promise.resolve(new Response('origin down', { status: 521 }));
            }
            if (url.includes('meting.liveling.top') && url.includes('type=search')) {
                return new Promise<Response>((_resolve, reject) => {
                    init?.signal?.addEventListener('abort', () => {
                        reject(new DOMException('aborted', 'AbortError'));
                    }, { once: true });
                });
            }
            if (url.includes('type=search')) {
                return Promise.resolve(new Response(JSON.stringify([
                    {
                        title: '半句再见', author: '孙燕姿',
                        url: 'https://meting.liveling.top/api?server=netease&type=url&id=548556869',
                    },
                ]), { status: 200, headers: { 'content-type': 'application/json' } }));
            }
            return Promise.resolve(new Response(head, {
                status: 206,
                headers: { 'content-range': 'bytes 0-4095/3880795', 'content-type': 'audio/mpeg' },
            }));
        }));

        await expect(findAggregateFullTrack(wanted)).resolves.toMatchObject({
            providerId: 'aggregate-meting',
            matchedSongId: '548556869',
            estimatedSeconds: 243,
        });
    });

    it('lets a second Meting probe join while the first hangs on a slow 522', async () => {
        vi.useFakeTimers();
        try {
            const head = new Uint8Array(4096);
            head.set([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
            head.set([0xff, 0xfb, 0x90, 0x00], 10);
            let probes = 0;
            vi.stubGlobal('fetch', vi.fn((url: string, init?: { signal?: AbortSignal }) => {
                if (url.includes('music-api.gdstudio.xyz') || url.startsWith('/api/')) {
                    return Promise.resolve(new Response('origin down', { status: 521 }));
                }
                if (url.includes('type=search')) {
                    return Promise.resolve(new Response(JSON.stringify([
                        {
                            title: '半句再见', author: '孙燕姿',
                            url: 'https://meting.liveling.top/api?server=netease&type=url&id=548556869',
                        },
                    ]), { status: 200, headers: { 'content-type': 'application/json' } }));
                }
                probes += 1;
                if (probes === 1) {
                    // The slow failure: no answer within the stagger, and
                    // serially it would hold the retry for ~11 s.
                    return new Promise<Response>((_resolve, reject) => {
                        init?.signal?.addEventListener('abort', () => {
                            reject(new DOMException('aborted', 'AbortError'));
                        }, { once: true });
                    });
                }
                return Promise.resolve(new Response(head, {
                    status: 206,
                    headers: { 'content-range': 'bytes 0-4095/3880795', 'content-type': 'audio/mpeg' },
                }));
            }));

            const pending = findAggregateFullTrack(wanted);
            // Past the probe stagger the second probe is in and answers
            // whole while the first still hangs; the Meting hold for a
            // possible GD copy then runs out with GD down.
            await vi.advanceTimersByTimeAsync(6_500);
            await expect(pending).resolves.toMatchObject({
                providerId: 'aggregate-meting',
                estimatedSeconds: 243,
            });
            expect(probes).toBe(2);
        } finally {
            vi.useRealTimers();
        }
    });

    it('rejects a Meting trial-length address', async () => {
        const head = new Uint8Array(4096);
        head.set([0xff, 0xfb, 0x90, 0x00], 0);
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            if (url.includes('type=search')) {
                return new Response(JSON.stringify([
                    {
                        title: '半句再见', author: '孙燕姿',
                        url: 'https://meting.liveling.top/api?server=netease&type=url&id=548556869',
                    },
                ]), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            if (url.includes('type=url')) {
                return new Response(head, {
                    status: 206,
                    headers: { 'content-range': 'bytes 0-4095/481115', 'content-type': 'audio/mpeg' },
                });
            }
            return new Response(JSON.stringify([]), { status: 200 });
        }));

        await expect(findAggregateFullTrack(wanted)).resolves.toBeNull();
    });

    it('aborts in-flight requests when the caller cancels, without trying the proxy', async () => {
        const calls: string[] = [];
        vi.stubGlobal('fetch', vi.fn((url: string, init?: { signal?: AbortSignal }) => {
            calls.push(url);
            return new Promise<Response>((_resolve, reject) => {
                init?.signal?.addEventListener('abort', () => {
                    reject(new DOMException('aborted', 'AbortError'));
                }, { once: true });
            });
        }));
        const controller = new AbortController();
        const pending = findAggregateFullTrack(wanted, controller.signal);
        await vi.waitFor(() => expect(calls.length).toBe(5));
        controller.abort();
        await expect(pending).resolves.toBeNull();
        // No proxy round after the abort: only the five direct searches went out
        // (three GD sources, two Meting instances).
        expect(calls.every(call => call.startsWith('https://'))).toBe(true);
    });
});
