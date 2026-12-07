import { describe, expect, it, vi } from 'vitest';
import type { ProviderAccountSummary } from '@/types/onlineMusic';

// test/unit/search/searchSources.test.ts
// 搜索页的来源：当前平台总在最前；其余在线平台只列已登录的和不需要登录的（未配置的不列，粘贴链接的除外：
// 它不搜关键词、不用登录、也不需要配好后端）；本地有歌才列，Navidrome 配好了才列。Apple Music 不列：
// 它的粘贴入口已拿掉（2026-12-07），标签只剩空壳。

// The hook beside the rule reads the Navidrome switch at import; the rule itself is pure.
vi.mock('@/services/navidromeService', () => ({ getNavidromeConfig: () => null, isNavidromeEnabled: () => false }));

const { resolveSearchSources, resolveLinkPasteSources } = await import('@/components/app/search/searchSources');

const provider = (providerId: string, overrides: Partial<ProviderAccountSummary> = {}): ProviderAccountSummary => ({
    providerId,
    displayName: providerId,
    shortName: providerId,
    availability: { configured: true },
    requiresAccount: true,
    status: 'anonymous',
    user: null,
    collections: [],
    hydration: 'ready',
    freshness: 'fresh',
    ...overrides,
} as ProviderAccountSummary);

const providers = [
    provider('netease', { status: 'authenticated' }),
    provider('qq'),
    provider('kugou', { status: 'authenticated' }),
    provider('spotify', { status: 'authenticated', availability: { configured: false } }),
    provider('folium.mod.source', { requiresAccount: false }),
];

describe('search sources', () => {
    it('lists the current platform first, then the signed-in and accountless ones, then the library sources that can be searched', () => {
        expect(resolveSearchSources({ providers, activeProviderId: 'netease', hasLocalSongs: true, navidromeReady: true }))
            .toEqual(['netease', 'kugou', 'folium.mod.source', 'local', 'navidrome']);
    });

    it('lists the current platform even when nobody is signed in to it', () => {
        expect(resolveSearchSources({ providers, activeProviderId: 'qq', hasLocalSongs: false, navidromeReady: false }))
            .toEqual(['qq', 'netease', 'kugou', 'folium.mod.source']);
    });

    it('leaves out the local library without songs and Navidrome that is not set up', () => {
        const sources = resolveSearchSources({ providers, activeProviderId: 'kugou', hasLocalSongs: false, navidromeReady: false });
        expect(sources).not.toContain('local');
        expect(sources).not.toContain('navidrome');
        // A platform that is not signed in, or not configured, is not offered.
        expect(sources).not.toContain('qq');
        expect(sources).not.toContain('spotify');
    });

    it('does not list Apple Music: its paste entry was removed, so the tab is gone', () => {
        const sources = resolveSearchSources({
            providers: [
                provider('netease', { status: 'authenticated' }),
                provider('appleMusic', { availability: { configured: false }, status: 'unknown', linkPaste: true }),
                provider('qq'),
            ],
            activeProviderId: 'netease',
            hasLocalSongs: false,
            navidromeReady: false,
        });
        expect(sources).toEqual(['netease']);
    });

    it('still lists another link-paste provider even when it is not configured and nobody is signed in', () => {
        const sources = resolveSearchSources({
            providers: [
                provider('netease', { status: 'authenticated' }),
                provider('qishui', { availability: { configured: false }, status: 'unknown', linkPaste: true }),
                provider('qq'),
            ],
            activeProviderId: 'netease',
            hasLocalSongs: false,
            navidromeReady: false,
        });
        expect(sources).toEqual(['netease', 'qishui']);
    });

    it('does not list a link-paste provider as a paste entry once its keyword search is configured', () => {
        const sources = resolveSearchSources({
            providers: [
                provider('netease', { status: 'authenticated' }),
                provider('qishui', { availability: { configured: true }, status: 'unknown', linkPaste: true, search: true }),
            ],
            activeProviderId: 'netease',
            hasLocalSongs: false,
            navidromeReady: false,
        });
        // Not signed in, so the ordinary rule does not list it either: keyword search stays its entry.
        expect(sources).toEqual(['netease']);
    });

    it('still lists a link-paste provider whose keyword search is undeclared: undeclared counts as no search', () => {
        const sources = resolveSearchSources({
            providers: [
                provider('netease', { status: 'authenticated' }),
                provider('qishui', { availability: { configured: true }, status: 'unknown', linkPaste: true }),
            ],
            activeProviderId: 'netease',
            hasLocalSongs: false,
            navidromeReady: false,
        });
        expect(sources).toEqual(['netease', 'qishui']);
        expect(resolveLinkPasteSources([
            provider('qishui', { availability: { configured: true }, status: 'unknown', linkPaste: true }),
        ])).toEqual(['qishui']);
    });
});

describe('link-paste sources', () => {
    it('excludes Apple Music while keeping the other link-paste providers', () => {
        expect(resolveLinkPasteSources([
            provider('appleMusic', { availability: { configured: false }, status: 'unknown', linkPaste: true }),
            provider('qishui', { availability: { configured: false }, status: 'unknown', linkPaste: true }),
        ])).toEqual(['qishui']);
    });

    it('does not count a link-paste provider whose keyword search is configured', () => {
        expect(resolveLinkPasteSources([
            provider('qishui', { availability: { configured: true }, status: 'unknown', linkPaste: true, search: true }),
        ])).toEqual([]);
    });
});
