import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { UnifiedSong } from '@/types';
import type * as omniModule from '@/services/onlineMusic/omni';

// test/unit/appleMusic/appleMusicLyricsQqLive.test.ts
// 对着真实 QQ 音乐匿名接口的 live 检查：网易云没有带时间戳的可用歌词时，
// Apple Music 歌词面板自动用 QQ 兜底。网易云侧保持 mock（空结果），只有 QQ
// 一侧真正联网：匿名搜索 → 带 qqMid 的候选 → 真实取词 → 带时间戳的词。
// 网页里 QQ 匿名请求走相对地址 /api/lyric-proxy（lyricProxy.ts），vitest 的
// node 环境里没有这个地址，所以测试在 beforeAll 里装一个小垫片，把
// /api/lyric-proxy?url=X 转成直连 X；其他请求原样放行，跑完再拆掉。
// 匿名搜索会被上游以 2001 间歇性拒绝（qqSearch.ts、上游 #473），那不是歌词
// 没找到，而是上游这次不让搜：遇上时测试跳过，不算失败，免得在 CI 里抖。
// 不设 LIVE_QQ_CHECK=1 时整个文件跳过，正常套件和 CI 不联网。
// 跑法：LIVE_QQ_CHECK=1 npx vitest run test/unit/appleMusic/appleMusicLyricsQqLive.test.ts

const runLive = process.env.LIVE_QQ_CHECK === '1';

// QQ 搜索最近一次的结果与错误：上游拒绝在流程里只读作“没有歌词”，测试靠这里
// 把拒绝和真的没找到分开。
const qqLiveState = vi.hoisted(() => ({
    lastError: null as unknown,
    lastItems: [] as UnifiedSong[],
}));

vi.mock('@/services/onlineMusic/omni', async importOriginal => {
    const actual = (await importOriginal()) as unknown as typeof omniModule;
    return {
        omni: {
            ...actual.omni,
            searchProviderSongs: async (...args: Parameters<typeof actual.omni.searchProviderSongs>) => {
                const [providerId] = args;
                // 网易云这出戏是假的：永远搜不到，逼流程走 QQ 兜底。
                if (providerId === 'netease') {
                    return { items: [], hasMore: false, nextOffset: 0 };
                }
                try {
                    const page = await actual.omni.searchProviderSongs(...args);
                    if (providerId === 'qq') qqLiveState.lastItems = page.items;
                    return page;
                } catch (error) {
                    if (providerId === 'qq') qqLiveState.lastError = error;
                    throw error;
                }
            },
        },
    };
});

const { findAppleMusicLyrics } = await import('@/services/onlineMusic/appleMusic/appleMusicLyrics');

// 上游拒绝的特征：外层错的消息里带 "code 2001"，或者 cause 上记着 upstreamCode 2001。
const isUpstreamRefusal = (error: unknown): boolean => {
    let current: unknown = error;
    for (let depth = 0; depth < 5 && current !== null && current !== undefined; depth += 1) {
        if (current instanceof Error && /code 2001/.test(current.message)) return true;
        if ((current as { upstreamCode?: unknown }).upstreamCode === 2001) return true;
        const cause = (current as { cause?: unknown }).cause;
        if (cause === undefined || cause === null) return false;
        current = cause;
    }
    return false;
};

const realFetch = globalThis.fetch.bind(globalThis);

// 把相对地址的 lyric-proxy 请求转成直连目标地址；其余请求原样放行。
const installLyricProxyShim = (): void => {
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.startsWith('/api/lyric-proxy?')) {
            const target = new URL(url, 'http://localhost').searchParams.get('url');
            if (!target) throw new Error('lyric-proxy shim: request without a target url');
            return realFetch(target, init);
        }
        return realFetch(input, init);
    }) as typeof fetch;
};

describe.skipIf(!runLive)('Apple Music lyrics against the real QQ Music API', () => {
    beforeAll(() => {
        installLyricProxyShim();
    });

    afterAll(() => {
        globalThis.fetch = realFetch;
    });

    it('falls back to QQ when NetEase has no usable timed words', async ctx => {
        const found = await findAppleMusicLyrics({
            trackId: '1193701392',
            name: 'Shape of You',
            artist: 'Ed Sheeran',
            albumName: '÷ (Divide)',
            coverUrl: '',
            durationMs: 233000,
        });
        if (!found && isUpstreamRefusal(qqLiveState.lastError)) {
            ctx.skip('QQ anonymous search refused by upstream (code 2001); the fallback path was not exercised');
            return;
        }
        expect(found).not.toBeNull();
        if (!found) return;
        expect(found.provider).toBe('qq');
        expect(found.song.name).toBe('Shape of You');
        expect(found.song.artists.map(artist => artist.name).join(', ')).toContain('Ed Sheeran');
        // 兜底的候选必须带 qqMid：没有它取词那步连请求都发不出去。
        expect(found.song.qqMid).toBeTruthy();
        expect(qqLiveState.lastItems.some(song => song.name === 'Shape of You' && Boolean(song.qqMid))).toBe(true);
        expect(found.lyrics.lines.length).toBeGreaterThan(0);
        expect(found.lyrics.lines.some(line => line.startTime > 0)).toBe(true);
    }, 60000);
});
