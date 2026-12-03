import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UnifiedSong } from '@/types';
import { LYRICS_JUDGE_CLIENT_TIMEOUT_MS, LYRICS_JUDGE_ENDPOINT, pickLyricCandidate } from '@/services/onlineMusic/appleMusic/lyricsJudge';
import type { LyricJudgeCandidate, LyricJudgeTarget } from '@/services/onlineMusic/appleMusic/lyricsJudge';

// test/unit/appleMusic/lyricsJudge.test.ts
// The browser side of the lyric judge: it posts the target song and the close
// candidates to the same-origin endpoint and reads back one index. Everything
// that can go wrong reads as no answer (null) — the caller keeps the
// deterministic top candidate — and a song is only ever asked once per session.
// fetch is always injected here; nothing touches the network.

const target = (overrides: Partial<LyricJudgeTarget> = {}): LyricJudgeTarget => ({
    title: 'Shape of You',
    artist: 'Ed Sheeran',
    album: 'Xposed',
    durationMs: 233000,
    ...overrides,
});

const song = (overrides: Partial<UnifiedSong> = {}): UnifiedSong => ({
    id: '1',
    name: 'Shape of You',
    durationMs: 233000,
    artists: [{ id: '1', name: 'Ed Sheeran' }],
    album: { id: '1', name: 'Xposed', coverUrl: '' },
    sourceRef: { kind: 'online', providerId: 'netease', mediaId: '1' },
    ...overrides,
});

const candidate = (overrides: Partial<UnifiedSong> = {}): LyricJudgeCandidate => ({ song: song(overrides) });

const okResponse = (choice: unknown): Response => ({
    ok: true,
    json: async () => ({ choice }),
} as unknown as Response);

describe('asking the lyric judge', () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it('posts the target and the candidates and reads back the chosen index', async () => {
        const fetchImpl = vi.fn(async () => okResponse(1));
        const candidates = [candidate({ id: 'a1' }), candidate({ id: 'a2', durationMs: 235000 })];

        const picked = await pickLyricCandidate('netease', target(), candidates, { fetchImpl });

        expect(picked).toBe(1);
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe(LYRICS_JUDGE_ENDPOINT);
        expect(init.method).toBe('POST');
        expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
        const body = JSON.parse(String(init.body));
        expect(body.target).toEqual({ title: 'Shape of You', artist: 'Ed Sheeran', album: 'Xposed', durationMs: 233000 });
        expect(body.candidates).toHaveLength(2);
        expect(body.candidates[0]).toEqual({ name: 'Shape of You', artist: 'Ed Sheeran', album: 'Xposed', durationMs: 233000 });
        expect(body.candidates[1].durationMs).toBe(235000);
        // The question is built server-side: the browser never sends a prompt.
        expect(body.prompt).toBeUndefined();
    });

    it('sends no album when the target has none', async () => {
        const fetchImpl = vi.fn(async () => okResponse(0));
        const untitled = target({ album: undefined });
        const candidates = [candidate({ id: 'b1' }), candidate({ id: 'b2', durationMs: 235000 })];

        await pickLyricCandidate('netease', untitled, candidates, { fetchImpl });

        const [, callInit] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        const body = JSON.parse(String(callInit.body));
        expect(body.target.album).toBeUndefined();
        expect(body.candidates[0].album).toBe('Xposed');
    });

    it('reads no answer from a failed endpoint, bad JSON, or an unusable choice', async () => {
        const failed = vi.fn(async () => ({ ok: false, json: async () => ({ choice: 0 }) } as unknown as Response));
        expect(await pickLyricCandidate('netease', target(), [candidate({ id: 'c1' }), candidate({ id: 'c2' })], { fetchImpl: failed })).toBeNull();

        const badJson = vi.fn(async () => ({ ok: true, json: async () => { throw new Error('not json'); } } as unknown as Response));
        expect(await pickLyricCandidate('netease', target(), [candidate({ id: 'c3' }), candidate({ id: 'c4' })], { fetchImpl: badJson })).toBeNull();

        const outOfRange = vi.fn(async () => okResponse(2));
        expect(await pickLyricCandidate('netease', target(), [candidate({ id: 'c5' }), candidate({ id: 'c6' })], { fetchImpl: outOfRange })).toBeNull();

        const notANumber = vi.fn(async () => okResponse('1'));
        expect(await pickLyricCandidate('netease', target(), [candidate({ id: 'c7' }), candidate({ id: 'c8' })], { fetchImpl: notANumber })).toBeNull();

        const arrayBody = vi.fn(async () => ({ ok: true, json: async () => [0] } as unknown as Response));
        expect(await pickLyricCandidate('netease', target(), [candidate({ id: 'c9' }), candidate({ id: 'c10' })], { fetchImpl: arrayBody })).toBeNull();
    });

    it('reads no answer when the request fails or times out', async () => {
        const rejecting = vi.fn(async () => { throw new Error('network down'); });
        expect(await pickLyricCandidate('netease', target(), [candidate({ id: 'd1' }), candidate({ id: 'd2' })], { fetchImpl: rejecting })).toBeNull();

        // A fetch that ignores the abort signal must still give up on time.
        const hanging = vi.fn(() => new Promise<Response>(() => undefined));
        const started = Date.now();
        expect(await pickLyricCandidate('netease', target(), [candidate({ id: 'd3' }), candidate({ id: 'd4' })], { fetchImpl: hanging, timeoutMs: 10 })).toBeNull();
        expect(Date.now() - started).toBeLessThan(1000);
    });

    it('does not ask when there is nothing to choose between', async () => {
        const fetchImpl = vi.fn(async () => okResponse(0));
        expect(await pickLyricCandidate('netease', target(), [], { fetchImpl })).toBeNull();
        expect(await pickLyricCandidate('netease', target(), [candidate({ id: 'e1' })], { fetchImpl })).toBeNull();
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('asks a song only once per session and reuses the cached choice', async () => {
        const fetchImpl = vi.fn(async () => okResponse(1));
        const candidates = [candidate({ id: 'f1' }), candidate({ id: 'f2', durationMs: 235000 })];

        expect(await pickLyricCandidate('netease', target(), candidates, { fetchImpl })).toBe(1);
        expect(await pickLyricCandidate('netease', target(), candidates, { fetchImpl })).toBe(1);
        expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('asks again when the candidates or the provider differ', async () => {
        const fetchImpl = vi.fn(async () => okResponse(0));
        const first = [candidate({ id: 'g1' }), candidate({ id: 'g2', durationMs: 235000 })];
        const second = [candidate({ id: 'g1' }), candidate({ id: 'g3', durationMs: 235000 })];

        await pickLyricCandidate('netease', target(), first, { fetchImpl });
        await pickLyricCandidate('netease', target(), second, { fetchImpl });
        await pickLyricCandidate('qq', target(), first, { fetchImpl });
        expect(fetchImpl).toHaveBeenCalledTimes(3);
    });

    it('waits up to the default client timeout', () => {
        expect(LYRICS_JUDGE_CLIENT_TIMEOUT_MS).toBe(10000);
    });
});
