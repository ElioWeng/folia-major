// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import vercelLyricProxy from '../../../api-ts/lyric-proxy';
import builtLyricProxy from '../../../api/lyric-proxy.js';
import { handleLyricProxy } from '../../../worker/lyric-proxy';

// test/unit/services/lyricProxyRelays.test.ts
// The web relays /api/lyric-proxy forwarding a JSON POST to QQ's musicu, as the QQ adapter sends a song lookup
// (`requestQqMusicu`) and as QQ lyrics and the anonymous search send theirs: Vercel's source in api-ts/, the
// file built from it in api/ (Vercel and the Docker backend run it), and Cloudflare's in worker/. Recorded with
// a fake fetch; no request leaves the test. The dev server's relay (vite.config.ts) and the desktop's CORS
// allowance (electron/main.cjs) are not here: they are checked by hand.

const MUSICU = 'https://u.y.qq.com/cgi-bin/musicu.fcg';
const SENT = {
    comm: { ct: 24, cv: 0 },
    q0: { module: 'music.pf_song_detail_svr', method: 'get_song_detail_yqq', param: { song_type: 0, song_id: 97773 } },
};
// What musicu answers: JSON, sent as text/plain.
const ANSWER = JSON.stringify({ code: 0, q0: { code: 0, data: { track_info: { id: 97773, mid: '0039MnYb0qxYhV', name: '晴天' } } } });
const ANSWER_TYPE = 'text/plain; charset=utf-8';

type Recorded = { url: string; init: RequestInit };

/** A fake fetch that records each request and answers as musicu would. */
const recordMusicu = (status = 200, headers: Record<string, string> = {}) => {
    const requests: Recorded[] = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        requests.push({ url: String(url), init: init ?? {} });
        return new Response(ANSWER, { status, headers: { 'content-type': ANSWER_TYPE, ...headers } });
    });
    vi.stubGlobal('fetch', fetchMock);
    return { requests, fetchMock };
};

/** A Vercel response object that records what the handler set and sent. */
const recordingResponse = () => {
    const recorded: { headers: Record<string, string>; status?: number; sent?: unknown; json?: unknown; ended: boolean } = { headers: {}, ended: false };
    const res = {
        setHeader: (key: string, value: string) => { recorded.headers[key.toLowerCase()] = value; },
        status: (code: number) => { recorded.status = code; return res; },
        send: (value: unknown) => { recorded.sent = value; return res; },
        json: (value: unknown) => { recorded.json = value; return res; },
        end: () => { recorded.ended = true; return res; },
    };
    return { res, recorded };
};

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe.each([
    ['api-ts/lyric-proxy.ts', vercelLyricProxy],
    ['api/lyric-proxy.js', builtLyricProxy],
])('the Vercel relay (%s)', (_file, handler: (req: any, res: any) => Promise<unknown>) => {
    it('forwards a musicu POST with its JSON body, without the page\'s cookies, and hands back QQ\'s bytes and type', async () => {
        const { requests } = recordMusicu();
        const { res, recorded } = recordingResponse();

        await handler({
            method: 'POST',
            query: { url: MUSICU },
            headers: { 'content-type': 'application/json', cookie: 'a=b' },
            body: SENT,
        }, res);

        expect(requests).toHaveLength(1);
        const [{ url, init }] = requests;
        expect(url).toBe(MUSICU);
        expect(init.method).toBe('POST');
        expect(JSON.parse(String(init.body))).toEqual(SENT);
        const headers = init.headers as Record<string, string>;
        expect(headers.Cookie).toBe('tmeLoginType=-1;');
        expect(headers).not.toHaveProperty('cookie');
        expect(recorded.status).toBe(200);
        expect(Buffer.from(recorded.sent as Uint8Array).toString('utf8')).toBe(ANSWER);
        expect(recorded.headers['content-type']).toBe(ANSWER_TYPE);
    });

    it('refuses a target that is not a QQ or KuGou host, without fetching it', async () => {
        const { fetchMock } = recordMusicu();
        const { res, recorded } = recordingResponse();

        await handler({ method: 'POST', query: { url: 'https://example.com/' }, headers: {}, body: SENT }, res);

        expect(recorded.status).toBe(403);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('forwards a KuGou cover image from kgimg.com instead of refusing it', async () => {
        const { requests } = recordMusicu();
        const { res, recorded } = recordingResponse();

        await handler({ method: 'GET', query: { url: 'https://p1.kgimg.com/cover.jpg' }, headers: {} }, res);

        expect(requests).toHaveLength(1);
        expect(requests[0].url).toBe('https://p1.kgimg.com/cover.jpg');
        expect(recorded.status).toBe(200);
    });
});

describe('the Cloudflare relay (worker/lyric-proxy.ts)', () => {
    const relayed = (target: string) => new Request(`https://folia.example/api/lyric-proxy?url=${encodeURIComponent(target)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(SENT),
    });

    // requestQqMusicu reads the wait of a refused request from Retry-After, which only this relay hands on.
    it.each([200, 429])('forwards a musicu POST with its body and hands back QQ\'s %s as it came, Retry-After included', async (status) => {
        const { requests } = recordMusicu(status, { 'Retry-After': '25' });

        const response = await handleLyricProxy(relayed(MUSICU));

        expect(requests).toHaveLength(1);
        const [{ url, init }] = requests;
        expect(url).toBe(MUSICU);
        expect(init.method).toBe('POST');
        expect(JSON.parse(new TextDecoder().decode(init.body as ArrayBuffer))).toEqual(SENT);
        expect(response.status).toBe(status);
        await expect(response.text()).resolves.toBe(ANSWER);
        expect(response.headers.get('content-type')).toBe(ANSWER_TYPE);
        expect(response.headers.get('retry-after')).toBe('25');
    });

    it('refuses a target that is not a QQ or KuGou host, without fetching it', async () => {
        const { fetchMock } = recordMusicu();

        const response = await handleLyricProxy(relayed('https://example.com/'));

        expect(response.status).toBe(403);
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

// The Cloudflare relay's trial-audio branch: same rules as the Vercel relay's audio branch
// (audio/mpeg answer, Range forwarded, 2 MB cap, no redirect following), in Worker shape.
describe('the Cloudflare relay trial-audio branch (worker/lyric-proxy.ts)', () => {
    const audioRequest = (target: string, range?: string) => new Request(
        `https://folia.example/api/lyric-proxy?audioUrl=${encodeURIComponent(target)}`,
        { method: 'GET', ...(range ? { headers: { Range: range } } : {}) },
    );
    const trialUrl = 'https://m702.music.126.net/abc/123.mp3?vuutv=token';
    const mp3 = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x00]);

    const recordAudio = (body: Uint8Array, contentType = 'audio/mpeg', status = 200, extraHeaders: Record<string, string> = {}) => {
        const requests: Recorded[] = [];
        const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
            requests.push({ url: String(url), init: init ?? {} });
            const bytes = body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer;
            return new Response(bytes, { status, headers: { 'content-type': contentType, ...extraHeaders } });
        });
        vi.stubGlobal('fetch', fetchMock);
        return { requests, fetchMock };
    };

    it('proxies a trial clip as audio/mpeg, rewriting an octet-stream answer', async () => {
        recordAudio(mp3, 'application/octet-stream');

        const response = await handleLyricProxy(audioRequest(trialUrl));

        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toBe('audio/mpeg');
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(response.headers.get('accept-ranges')).toBe('bytes');
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(mp3);
    });

    it('forwards Range and answers 206 with the upstream Content-Range', async () => {
        const { requests } = recordAudio(mp3, 'audio/mpeg', 206, { 'content-range': 'bytes 0-5/481115' });

        const response = await handleLyricProxy(audioRequest(trialUrl, 'bytes=0-5'));

        expect(response.status).toBe(206);
        expect(response.headers.get('content-range')).toBe('bytes 0-5/481115');
        expect((requests[0].init.headers as { Range?: string }).Range).toBe('bytes=0-5');
    });

    it('refuses a host outside the audio allowlist, without fetching it', async () => {
        const { fetchMock } = recordAudio(mp3);

        const response = await handleLyricProxy(audioRequest('https://evil.example/x.mp3'));

        expect(response.status).toBe(403);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('refuses dzcdn lookalike hosts, without fetching them', async () => {
        const { fetchMock } = recordAudio(mp3);

        for (const target of [
            'https://cdnt-preview.dzcdn.net.evil.com/x.mp3',
            'https://fakecdnt-preview.dzcdn.net/x.mp3',
            'https://x.cdnt-preview.dzcdn.net/x.mp3',
        ]) {
            const response = await handleLyricProxy(audioRequest(target));
            expect(response.status).toBe(403);
        }
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('proxies a dzcdn preview clip as audio/mpeg', async () => {
        recordAudio(mp3);

        const response = await handleLyricProxy(audioRequest(
            'https://cdnt-preview.dzcdn.net/api/1/1/6/4/7/0/647d7f6b6e422d9585e1c28fb4cae95f.mp3?hdnea=exp=1796748940~hmac=abc',
        ));

        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toBe('audio/mpeg');
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(mp3);
    });

    it('answers 502 when the upstream does not answer audio', async () => {
        recordAudio(new Uint8Array([1]), 'text/html', 200);

        const response = await handleLyricProxy(audioRequest(trialUrl));

        expect(response.status).toBe(502);
        expect((await response.json() as { error: string }).error).toBe('upstream_not_audio');
    });

    it('answers the audio branch 400 for an empty ?audioUrl=', async () => {
        recordAudio(mp3);

        const response = await handleLyricProxy(new Request('https://folia.example/api/lyric-proxy?audioUrl=', { method: 'GET' }));

        expect(response.status).toBe(400);
        expect((await response.json() as { error: string }).error).toBe('invalid_request');
    });

    it('does not follow a redirect off the allowlisted host', async () => {
        const { requests } = recordAudio(new Uint8Array([]), 'audio/mpeg', 302, { location: 'https://evil.example/x.mp3' });

        const response = await handleLyricProxy(audioRequest(trialUrl));

        expect(response.status).toBe(502);
        expect(requests[0].init.redirect).toBe('manual');
    });

    it('answers 502 for a 206 without Content-Range', async () => {
        recordAudio(mp3, 'audio/mpeg', 206);

        const response = await handleLyricProxy(audioRequest(trialUrl, 'bytes=0-5'));

        expect(response.status).toBe(502);
    });

    it('answers 502 from the header pre-check when the clip claims more than a trial', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            headers: {
                get: (name: string) => {
                    const lower = name.toLowerCase();
                    if (lower === 'content-type') return 'audio/mpeg';
                    if (lower === 'content-length') return String(2 * 1024 * 1024 + 1);
                    return null;
                },
            },
            arrayBuffer: async () => mp3.buffer.slice(mp3.byteOffset, mp3.byteOffset + mp3.byteLength) as ArrayBuffer,
        }));

        const response = await handleLyricProxy(audioRequest(trialUrl));

        expect(response.status).toBe(502);
        expect((await response.json() as { error: string }).error).toBe('upstream_too_large');
    });

    it('answers 502 for audio that is not mpeg, instead of mislabelling it', async () => {
        recordAudio(mp3, 'audio/flac', 200);

        const response = await handleLyricProxy(audioRequest(trialUrl));

        expect(response.status).toBe(502);
        expect((await response.json() as { error: string }).error).toBe('upstream_not_audio');
    });

    it('answers 405 for a non-GET audio request', async () => {
        recordAudio(mp3);

        const response = await handleLyricProxy(new Request(
            `https://folia.example/api/lyric-proxy?audioUrl=${encodeURIComponent(trialUrl)}`,
            { method: 'POST' },
        ));

        expect(response.status).toBe(405);
    });

    it('answers 502 when the upstream cannot be reached at all', async () => {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('boom')));

        const response = await handleLyricProxy(audioRequest(trialUrl));

        expect(response.status).toBe(502);
        expect((await response.json() as { error: string }).error).toBe('upstream_failed');
    });
});

describe('the Cloudflare relay trial-audio stall guard (worker/lyric-proxy.ts)', () => {
    const audioRequest = (target: string) => new Request(
        `https://folia.example/api/lyric-proxy?audioUrl=${encodeURIComponent(target)}`,
        { method: 'GET' },
    );
    const trialUrl = 'https://m702.music.126.net/abc/123.mp3?vuutv=token';

    it('cuts off a trial stream that goes quiet after the first chunk instead of hanging forever', async () => {
        vi.useFakeTimers();
        try {
            const stream = new ReadableStream<Uint8Array>({
                start(controller) {
                    controller.enqueue(new Uint8Array([1, 2, 3]));
                    // Never enqueues again and never closes: the stall guard must cut it off.
                },
            });
            vi.stubGlobal('fetch', vi.fn(async () => new Response(stream, {
                status: 200,
                headers: { 'content-type': 'audio/mpeg', 'content-length': '6' },
            })));
            const response = await handleLyricProxy(audioRequest(trialUrl));
            expect(response.status).toBe(200);
            const reader = response.body!.getReader();
            const first = await reader.read();
            expect(first.done).toBe(false);
            expect(first.value).toEqual(new Uint8Array([1, 2, 3]));
            await vi.advanceTimersByTimeAsync(8000);
            await expect(reader.read()).rejects.toThrow('upstream_timeout');
        } finally {
            vi.useRealTimers();
        }
    });
});
