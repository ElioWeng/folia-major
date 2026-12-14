import { describe, expect, it, vi } from 'vitest';

// test/unit/onlineMusic/neteaseProxyServerless.test.ts
// 网易云 Node 代理（iad1）（api-ts/netease.ts）：白名单、query/cookie 透传、GET 重试一次、
// POST 不重试、未知路径不转发。上游一律替身，不发真实请求。

import { createNeteaseProxyHandler } from '../../../api-ts/netease';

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
});
