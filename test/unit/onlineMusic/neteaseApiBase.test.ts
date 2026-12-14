import { afterEach, describe, expect, it, vi } from 'vitest';

// test/unit/onlineMusic/neteaseApiBase.test.ts
// 网页版网易云 API 地址折算（resolveNeteaseClientApiBase）：同源代理浏览器可见
// 路径 2026-12-15 改中性名 /api/music-data；部署环境变量里可能还留着旧值
// /api/netease，必须映射到新路径，本地/桌面/mock 的绝对地址原样保留。

describe('netease client api base', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.resetModules();
    });

    it('maps the legacy same-origin path to the neutral path', async () => {
        const { resolveNeteaseClientApiBase } = await import('@/services/onlineMusic/netease/netease');
        expect(resolveNeteaseClientApiBase('/api/netease')).toBe('/api/music-data');
    });

    it('maps legacy variants: trailing slash, surrounding whitespace, absolute same-origin URL', async () => {
        const { resolveNeteaseClientApiBase } = await import('@/services/onlineMusic/netease/netease');
        expect(resolveNeteaseClientApiBase('/api/netease/')).toBe('/api/music-data');
        expect(resolveNeteaseClientApiBase('  /api/netease  ')).toBe('/api/music-data');
        expect(resolveNeteaseClientApiBase('https://preview.example/api/netease/')).toBe('https://preview.example/api/music-data');
    });

    it('defaults to the neutral same-origin path when unset or empty', async () => {
        const { resolveNeteaseClientApiBase } = await import('@/services/onlineMusic/netease/netease');
        expect(resolveNeteaseClientApiBase(undefined)).toBe('/api/music-data');
        expect(resolveNeteaseClientApiBase(null)).toBe('/api/music-data');
        expect(resolveNeteaseClientApiBase('')).toBe('/api/music-data');
    });

    it('keeps the new path as configured', async () => {
        const { resolveNeteaseClientApiBase } = await import('@/services/onlineMusic/netease/netease');
        expect(resolveNeteaseClientApiBase('/api/music-data')).toBe('/api/music-data');
        expect(resolveNeteaseClientApiBase('/api/music-data/')).toBe('/api/music-data');
    });

    it('maps the proxy upstream address itself to the same-origin path', async () => {
        // Preview 的环境变量实际是这个上游绝对地址（2026-12-15 线上包核实）：
        // 不映射浏览器就直连上游域名，不走同源代理。
        const { resolveNeteaseClientApiBase } = await import('@/services/onlineMusic/netease/netease');
        expect(resolveNeteaseClientApiBase('https://api-enhanced-pied-rho.vercel.app')).toBe('/api/music-data');
        expect(resolveNeteaseClientApiBase('https://api-enhanced-pied-rho.vercel.app/')).toBe('/api/music-data');
    });

    it('keeps local and mock absolute addresses untouched', async () => {
        const { resolveNeteaseClientApiBase } = await import('@/services/onlineMusic/netease/netease');
        expect(resolveNeteaseClientApiBase('http://localhost:3000')).toBe('http://localhost:3000');
        expect(resolveNeteaseClientApiBase('http://127.0.0.1:4173/__mock_netease__')).toBe('http://127.0.0.1:4173/__mock_netease__');
    });

    it('reads a legacy env value as the neutral path, and an unset env as the default', async () => {
        vi.stubEnv('VITE_NETEASE_API_BASE', '/api/netease');
        const legacy = await import('@/services/onlineMusic/netease/netease');
        expect(legacy.getNeteaseRemoteApiBase()).toBe('/api/music-data');

        vi.resetModules();
        vi.stubEnv('VITE_NETEASE_API_BASE', '');
        const unset = await import('@/services/onlineMusic/netease/netease');
        expect(unset.getNeteaseRemoteApiBase()).toBe('/api/music-data');
    });
});
