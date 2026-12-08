import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';

// test/unit/onlineMusic/audioProxyServer.test.ts
// The trial-audio proxy (`/api/lyric-proxy?audioUrl=`, api-ts/lyric-proxy.ts) against a
// REAL http.ServerResponse — not the mock in audioProxy.test.ts. That mock's
// `write` was an arrow function, so it never caught the detached `res.write` call
// that threw on a real response, killed the stream and answered 0 bytes after
// headers already promised a body. These tests run the real handler through a
// real local server and read the answer with a real client.

import { createAudioHandler } from '../../../api-ts/lyric-proxy';
import type { AudioProxyFetch, AudioProxyFetchResponse } from '../../../api-ts/lyric-proxy';

const BYTES_PER_CHUNK = 1000;
const CHUNK_COUNT = 6;
const CHUNK_DELAY_MS = 100;

const chunk = (fill: number): Uint8Array => new Uint8Array(BYTES_PER_CHUNK).fill(fill);

const slowStream = (chunks: Uint8Array[], delayMs: number): ReadableStream<Uint8Array> => new ReadableStream<Uint8Array>({
    async start(controller) {
        for (const part of chunks) {
            await new Promise(resolve => setTimeout(resolve, delayMs));
            controller.enqueue(part);
        }
        controller.close();
    },
});

const audioResponse = (body: Uint8Array, stream: ReadableStream<Uint8Array> | null, status = 200, extraHeaders: Record<string, string> = {}): AudioProxyFetchResponse => ({
    ok: status >= 200 && status < 300,
    status,
    headers: {
        get: (name: string) => {
            const lower = name.toLowerCase();
            if (lower === 'content-type') return 'audio/mpeg';
            if (lower === 'content-length') return String(body.byteLength);
            return extraHeaders[lower] ?? null;
        },
    },
    arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
    ...(stream === null ? { body: null } : { body: stream }),
});

const audioUrl = (target = 'https://m702.music.126.net/abc/123.mp3?vuutv=token'): string => (
    `/api/lyric-proxy?audioUrl=${encodeURIComponent(target)}`
);

let server: http.Server | null = null;

afterEach(async () => {
    if (!server) return;
    const closing = server;
    server = null;
    closing.closeAllConnections?.();
    await new Promise<void>(resolve => closing.close(() => resolve()));
});

const serve = async (handler: ReturnType<typeof createAudioHandler>): Promise<string> => {
    server = http.createServer((req, res) => {
        void handler(req as never, res as never);
    });
    await new Promise<void>(resolve => server?.listen(0, '127.0.0.1', () => resolve()));
    const address = server?.address();
    if (!address || typeof address === 'string') throw new Error('The test server did not listen');
    return `http://127.0.0.1:${address.port}`;
};

describe('trial audio proxy through a real ServerResponse', () => {
    it('streams the whole clip: first chunk before the upstream finishes, all bytes arrive', async () => {
        const parts = Array.from({ length: CHUNK_COUNT }, (_, index) => chunk(index + 1));
        const handler = createAudioHandler({
            fetchImpl: (async () => audioResponse(
                Buffer.concat(parts),
                slowStream(parts, CHUNK_DELAY_MS),
            )) as never,
        });
        const origin = await serve(handler);

        const startedAt = Date.now();
        const response = await fetch(`${origin}${audioUrl()}`, { headers: { Connection: 'close' } });
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toBe('audio/mpeg');
        expect(response.headers.get('content-length')).toBe(String(BYTES_PER_CHUNK * CHUNK_COUNT));
        const reader = response.body?.getReader();
        expect(reader).toBeDefined();
        const received: Uint8Array[] = [];
        let firstChunkAt: number | null = null;
        for (;;) {
            const { done, value } = await reader!.read();
            if (done) break;
            if (firstChunkAt === null) firstChunkAt = Date.now() - startedAt;
            received.push(value);
        }
        const totalMs = Date.now() - startedAt;
        expect(firstChunkAt).not.toBeNull();
        // The upstream takes CHUNK_COUNT * CHUNK_DELAY_MS to finish; the first
        // chunk must reach the client well before that, or the answer is not
        // streaming at all.
        expect(firstChunkAt!).toBeLessThan(CHUNK_COUNT * CHUNK_DELAY_MS);
        expect(totalMs).toBeLessThan(CHUNK_COUNT * CHUNK_DELAY_MS + 5000);
        const body = Buffer.concat(received);
        expect(body.byteLength).toBe(BYTES_PER_CHUNK * CHUNK_COUNT);
        expect(body).toEqual(Buffer.concat(parts));
    });

    it('streams a Range slice as 206 with the upstream Content-Range', async () => {
        const full = Buffer.concat(Array.from({ length: CHUNK_COUNT }, (_, index) => chunk(index + 1)));
        const handler = createAudioHandler({
            fetchImpl: (async (_url: string, init: Parameters<AudioProxyFetch>[1]) => {
                const range = init?.headers?.Range ?? 'bytes=0-999';
                const match = /bytes=(\d+)-(\d+)/.exec(range);
                const start = match ? Number(match[1]) : 0;
                const end = match ? Number(match[2]) : full.byteLength - 1;
                const slice = full.subarray(start, end + 1);
                return audioResponse(slice, slowStream([slice], 0), 206, {
                    'content-range': `bytes ${start}-${end}/${full.byteLength}`,
                });
            }) as never,
        });
        const origin = await serve(handler);

        const response = await fetch(`${origin}${audioUrl()}`, { headers: { Range: 'bytes=0-999', Connection: 'close' } });
        expect(response.status).toBe(206);
        expect(response.headers.get('content-range')).toBe('bytes 0-999/6000');
        expect(response.headers.get('content-length')).toBe('1000');
        const body = Buffer.from(await response.arrayBuffer());
        expect(body.byteLength).toBe(1000);
        expect(body).toEqual(full.subarray(0, 1000));
    });
});
