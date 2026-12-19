import { describe, expect, it, vi } from 'vitest';

// test/unit/onlineMusic/neteaseProxyServerless.test.ts
// 网易云 Node 代理（iad1）（api-ts/netease.ts）：白名单、query/cookie 透传、GET 重试一次、
// POST 不重试、未知路径不转发。上游一律替身，不发真实请求。

import { createNeteaseNodeHandler, createNeteaseProxyHandler } from '../../../api-ts/netease';

const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
});

describe('netease node proxy', () => {
    it('forwards whitelisted path with query and cookie param intact', async () => {
        const fetchImpl = vi.fn(async () => ok({ code: 200 }));
        const handler = createNeteaseProxyHandler(fetchImpl as never, 1000, undefined);
        const res = await handler(new Request(
            'https://preview.example/api/netease?path=/cloudsearch&keywords=x&cookie=abc%3D1',
        ));
        expect(res.status).toBe(200);
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect((fetchImpl.mock.calls as unknown as [string][])[0][0]).toBe(
            'https://api-enhanced-pied-rho.vercel.app/cloudsearch?keywords=x&cookie=abc%3D1',
        );
    });

    it('rejects unknown paths without forwarding', async () => {
        const fetchImpl = vi.fn(async () => ok({}));
        const handler = createNeteaseProxyHandler(fetchImpl as never, 1000, undefined);
        const res = await handler(new Request('https://preview.example/api/netease?path=/admin/secret'));
        expect(res.status).toBe(404);
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('retries GET once on upstream 503', async () => {
        const fetchImpl = vi.fn()
            .mockResolvedValueOnce(ok({}, 503))
            .mockResolvedValueOnce(ok({ code: 200 }));
        const handler = createNeteaseProxyHandler(fetchImpl as never, 1000, undefined);
        const res = await handler(new Request('https://preview.example/api/netease?path=/login/qr/key'));
        expect(res.status).toBe(200);
        expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    it('does not retry write paths and strips reserved params', async () => {
        const fetchImpl = vi.fn(async () => { throw new Error('down'); });
        const handler = createNeteaseProxyHandler(fetchImpl as never, 1000, undefined);
        const res = await handler(new Request(
            'https://preview.example/api/netease?path=/scrobble/v1&id=1&domain=https://evil.example&proxy=http://evil.example',
        ));
        expect(res.status).toBe(502);
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect((fetchImpl.mock.calls as unknown as [string][])[0][0]).not.toContain('evil.example');
    });

    it('rejects POST without forwarding', async () => {
        const fetchImpl = vi.fn(async () => { throw new Error('down'); });
        const handler = createNeteaseProxyHandler(fetchImpl as never, 1000, undefined);
        const res = await handler(new Request('https://preview.example/api/netease?path=/like', {
            method: 'POST',
            body: '{}',
        }));
        expect(res.status).toBe(405);
        expect(fetchImpl).not.toHaveBeenCalled();
    });
    it('forwards the aggregate sub-route with whitelisted params and no cookie', async () => {
        const fetchImpl = vi.fn(async () => ok([{ id: '1' }]));
        const handler = createNeteaseProxyHandler(fetchImpl as never, 1000, undefined);
        const res = await handler(new Request(
            'https://preview.example/api/music-data/gd?path=/gd&types=search&source=joox&name=x&count=8&cookie=SECRET',
            { headers: { cookie: 'MUSIC_U=SECRET' } },
        ));
        expect(res.status).toBe(200);
        const [target, init] = (fetchImpl.mock.calls as unknown as [string, RequestInit][])[0];
        expect(target).toBe('https://music-api.gdstudio.xyz/api.php?types=search&source=joox&name=x&count=8');
        expect(new Headers(init.headers).get('cookie')).toBeNull();
    });

    it('forwards the kuwo aggregate source', async () => {
        const fetchImpl = vi.fn(async () => ok([{ id: '1' }]));
        const handler = createNeteaseProxyHandler(fetchImpl as never, 1000, undefined);
        const res = await handler(new Request(
            'https://preview.example/api/music-data/gd?path=/gd&types=search&source=kuwo&name=x&count=8',
        ));
        expect(res.status).toBe(200);
        const [target] = (fetchImpl.mock.calls as unknown as [string, RequestInit][])[0];
        expect(target).toBe('https://music-api.gdstudio.xyz/api.php?types=search&source=kuwo&name=x&count=8');
    });

    it('rejects aggregate requests outside the whitelist without forwarding', async () => {
        const fetchImpl = vi.fn(async () => ok({}));
        const handler = createNeteaseProxyHandler(fetchImpl as never, 1000, undefined);
        for (const query of ['types=pic&source=netease', 'types=url&source=tencent&id=1']) {
            const res = await handler(new Request(`https://preview.example/api/music-data/gd?path=/gd&${query}`));
            expect(res.status).toBe(400);
        }
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('node adapter bridges (req, res) to the proxy core', async () => {
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ code: 200 }), {
            status: 200,
            headers: { 'content-type': 'application/json', 'set-cookie': 'MUSIC_U=x; Path=/' },
        }));
        const handler = createNeteaseNodeHandler(createNeteaseProxyHandler(fetchImpl as never, 1000, undefined));
        let status = 0;
        let headers: Record<string, string | string[]> = {};
        let body = '';
        await handler(
            { method: 'GET', url: '/api/netease?path=/cloudsearch&keywords=x', headers: { host: 'preview.example', cookie: 'a=1' } },
            {
                writeHead: (s, h) => { status = s; headers = h ?? {}; },
                end: (b) => { body = typeof b === 'string' ? b : new TextDecoder().decode(b); },
            },
        );
        expect(status).toBe(200);
        expect(JSON.parse(body)).toEqual({ code: 200 });
        expect(headers['set-cookie']).toEqual(['MUSIC_U=x; Path=/']);
        const upstreamInit = (fetchImpl.mock.calls as unknown as [string, RequestInit][])[0][1];
        expect(new Headers(upstreamInit.headers).get('cookie')).toBe('a=1');
    });
});
