import { describe, expect, it } from 'vitest';

// test/unit/appleMusic/lyricsJudgeLive.test.ts
// 对着真实 Cloudflare Workers AI 的 live 检查：裁判入口收到一道选择题时，模型
// 真的答一个可用序号。凭据只从进程环境变量读（CLOUDFLARE_AI_TOKEN 与
// CLOUDFLARE_ACCOUNT_ID，Vercel 上只配 Preview 范围）；没有凭据时整个文件
// 跳过，不算失败，免得在 CI 里抖；凭据值绝不写进测试与输出。
// 不设 LIVE_CLOUDFLARE_AI_CHECK=1 时整个文件跳过，正常套件和 CI 不联网。
// 跑法：LIVE_CLOUDFLARE_AI_CHECK=1 CLOUDFLARE_AI_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... npx vitest run test/unit/appleMusic/lyricsJudgeLive.test.ts

import { createLyricsJudgeHandler } from '../../../api-ts/lyrics-judge';
import type { LyricsJudgeHttpResponse } from '../../../api-ts/lyrics-judge';

const runLive = process.env.LIVE_CLOUDFLARE_AI_CHECK === '1';

describe.skipIf(!runLive)('Lyrics judge against the real Cloudflare Workers AI', () => {
    it('answers a close call with a usable choice', async ctx => {
        const token = process.env.CLOUDFLARE_AI_TOKEN;
        const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
        if (!token || !accountId) {
            ctx.skip('No Cloudflare Workers AI credentials in the environment; the live check cannot run');
            return;
        }
        const res = {
            statusCode: 0,
            headers: {} as Record<string, string | string[]>,
            bodyText: '',
            writeHead(status: number, headers: Record<string, string | string[]> = {}) {
                res.statusCode = status;
                res.headers = headers;
            },
            end(body = '') {
                res.bodyText = body;
            },
        } as LyricsJudgeHttpResponse & { statusCode: number; headers: Record<string, string | string[]>; bodyText: string };
        await createLyricsJudgeHandler()({
            method: 'POST',
            url: '/api/lyrics-judge',
            body: {
                target: { title: 'Shape of You', artist: 'Ed Sheeran', album: 'Xposed', durationMs: 233000 },
                candidates: [
                    { name: 'Shape of You', artist: 'Ed Sheeran', album: 'Xposed', durationMs: 233000 },
                    { name: 'Shape of You (Live)', artist: 'Ed Sheeran', album: 'Xposed', durationMs: 236000 },
                ],
            },
        }, res);
        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.bodyText) as { choice?: unknown };
        expect(typeof body.choice).toBe('number');
        expect(body.choice).toBeGreaterThanOrEqual(0);
        expect(body.choice).toBeLessThanOrEqual(1);
    }, 60000);
});
