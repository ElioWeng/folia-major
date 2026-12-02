import { describe, expect, it, vi } from 'vitest';
import { AUDIUS_STREAM_PROBE_ATTEMPTS, AUDIUS_STREAM_PROBE_TIMEOUT_MS, verifyAudiusStreamUrl } from '@/services/onlineMusic/audius/audiusStreamProbe';

// test/unit/onlineMusic/audiusStreamProbe.test.ts
// The one-byte range probe a stream address passes before the player is given it.

const probeResponse = (status: number, contentType: string | null) => ({
    status,
    headers: { get: (name: string) => (name === 'Content-Type' ? contentType : null) },
});

// A probe answer with a body stream: the probe must cancel it once the headers are read.
const probeResponseWithBody = (status: number, contentType: string | null) => {
    const body = { cancel: vi.fn().mockResolvedValue(undefined) };
    return {
        response: {
            status,
            headers: { get: (name: string) => (name === 'Content-Type' ? contentType : null) },
            body,
        },
        body,
    };
};

describe('verifyAudiusStreamUrl', () => {
    it('passes a 206 range answer with an audio content type', async () => {
        const fetchImpl = vi.fn().mockResolvedValue(probeResponse(206, 'audio/mpeg'));
        await expect(verifyAudiusStreamUrl('https://node.example/stream', fetchImpl)).resolves.toBe(true);
        expect(fetchImpl).toHaveBeenCalledWith('https://node.example/stream', expect.objectContaining({
            headers: { Range: 'bytes=0-0' },
            cache: 'no-store',
        }));
    });

    it('passes a 200 answer with an audio content type', async () => {
        const fetchImpl = vi.fn().mockResolvedValue(probeResponse(200, 'audio/mp4; codecs="mp4a.40.2"'));
        await expect(verifyAudiusStreamUrl('https://node.example/stream', fetchImpl)).resolves.toBe(true);
    });

    it('passes a 206 answer with no content type: the status alone proves the node answers', async () => {
        const fetchImpl = vi.fn().mockResolvedValue(probeResponse(206, null));
        await expect(verifyAudiusStreamUrl('https://node.example/stream', fetchImpl)).resolves.toBe(true);
    });

    it('passes a 206 answer labelled application/octet-stream: the browser sniffs the bytes and plays them', async () => {
        const fetchImpl = vi.fn().mockResolvedValue(probeResponse(206, 'application/octet-stream'));
        await expect(verifyAudiusStreamUrl('https://node.example/stream', fetchImpl)).resolves.toBe(true);
    });

    it('cancels the response body once the headers are read, on a pass and on a dead node', async () => {
        const passing = probeResponseWithBody(206, 'audio/mpeg');
        const fetchPass = vi.fn().mockResolvedValue(passing.response);
        await expect(verifyAudiusStreamUrl('https://node.example/stream', fetchPass)).resolves.toBe(true);
        expect(passing.body.cancel).toHaveBeenCalledTimes(1);

        const dead = probeResponseWithBody(503, 'application/json');
        const fetchDead = vi.fn().mockResolvedValue(dead.response);
        await expect(verifyAudiusStreamUrl('https://node.example/stream', fetchDead)).resolves.toBe(false);
        expect(dead.body.cancel).toHaveBeenCalledTimes(1);
    });

    it('fails a dead node: 503, or an error page served as HTML', async () => {
        const dead = vi.fn().mockResolvedValue(probeResponse(503, 'application/json'));
        await expect(verifyAudiusStreamUrl('https://node.example/stream', dead)).resolves.toBe(false);
        const errorPage = vi.fn().mockResolvedValue(probeResponse(200, 'text/html; charset=utf-8'));
        await expect(verifyAudiusStreamUrl('https://node.example/stream', errorPage)).resolves.toBe(false);
    });

    it('fails where fetch throws (a CORS refusal, a connection that never answers)', async () => {
        const fetchImpl = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
        await expect(verifyAudiusStreamUrl('https://node.example/stream', fetchImpl)).resolves.toBe(false);
    });

    it('fails where the node never answers within the timeout', async () => {
        const fetchImpl = vi.fn().mockImplementation((_url: string, init?: { signal?: AbortSignal }) => new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted', 'AbortError')));
        }));
        await expect(verifyAudiusStreamUrl('https://node.example/stream', fetchImpl, 20)).resolves.toBe(false);
    });

    it('probes at most three times, with a five-second timeout each', () => {
        expect(AUDIUS_STREAM_PROBE_ATTEMPTS).toBe(3);
        expect(AUDIUS_STREAM_PROBE_TIMEOUT_MS).toBe(5_000);
    });
});
