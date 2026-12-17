import { afterEach, describe, expect, it, vi } from 'vitest';

// test/unit/aggregateAudioFallback.test.ts
// 匿名聚合全曲兜底：匹配（歌名+歌手+版本标记）、整曲判定（大小/码率估时长）、
// 同源代理请求形状。上游一律替身，不发真实请求。

import {
    estimateAggregateSeconds,
    findAggregateFullTrack,
    isAggregateWholeSong,
    scoreAggregateCandidate,
} from '@/services/onlineMusic/aggregateAudioFallback';

const wanted = { title: '半句再见', artist: '孙燕姿', durationMs: 242_000, album: '半句再见' };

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
        });
        for (const call of fetchMock.mock.calls) {
            expect(String(call[0])).toMatch(/^https:\/\/music-api\.gdstudio\.xyz\/api\.php\?/);
        }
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

    it('returns null when the probed address is only a trial', async () => {
        vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
            url.includes('types=search')
                ? [{ id: '1', name: '半句再见', artist: ['孙燕姿'], source: 'netease' }]
                : { url: 'https://m701.music.126.net/trial.mp3', br: 320, size: 1_200_000 },
        ), { status: 200, headers: { 'content-type': 'application/json' } })));

        await expect(findAggregateFullTrack(wanted)).resolves.toBeNull();
    });
});
