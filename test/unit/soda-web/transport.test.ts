import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { guowenyePlaylist, guowenyeProfile, guowenyeTrack } from './fixtures';

// test/unit/soda-web/transport.test.ts
// The Soda Web transport against the guowenye backend, answered by a fake fetch: no real request is ever sent.
const BASE = 'http://127.0.0.1:9';

type FetchHandler = (url: URL, init: any) => unknown;

const okEnvelope = (data: unknown) => ({ ok: true, status: 200, json: async () => ({ code: 0, message: 'success', data, trace_id: 't1' }) });
const failEnvelope = (status: number, code = 50000) => ({ ok: false, status, json: async () => ({ code, message: 'fail', data: null, trace_id: 't1' }) });

describe('Soda Web transport against the guowenye backend', () => {
    let fetchMock: ReturnType<typeof vi.fn>;
    let routes: Map<string, FetchHandler>;

    const loadTransport = async () => {
        vi.resetModules();
        return import('@/services/onlineMusic/soda-web/sodaWebTransport');
    };
    const loadProvider = async () => {
        vi.resetModules();
        return import('@/services/onlineMusic/soda-web/sodaWebProvider');
    };
    const callsTo = (path: string) => fetchMock.mock.calls
        .map(call => String(call[0]))
        .filter(url => new URL(url).pathname === path);

    beforeEach(() => {
        process.env.VITE_SODA_WEB_API_BASE = BASE;
        routes = new Map();
        fetchMock = vi.fn(async (input: unknown, init?: unknown) => {
            const url = new URL(String(input));
            const handler = routes.get(url.pathname);
            if (!handler) throw new Error(`unexpected fetch ${url.pathname}`);
            return handler(url, init);
        });
        vi.stubGlobal('fetch', fetchMock);
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        delete process.env.VITE_SODA_WEB_API_BASE;
        vi.resetModules();
    });

    it('throws not-configured with no base URL and reports availability from it', async () => {
        delete process.env.VITE_SODA_WEB_API_BASE;
        const { getSodaWebTransportAvailability, requestSodaWeb } = await loadTransport();
        expect(getSodaWebTransportAvailability()).toEqual({ configured: false, reason: 'not-configured' });
        await expect(requestSodaWeb('search', { query: 'x', limit: 30, offset: 0 }))
            .rejects.toMatchObject({ code: 'unavailable', message: 'Soda Web needs a backend', providerId: 'soda-web' });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('reports configured with a base URL', async () => {
        const { getSodaWebTransportAvailability } = await loadTransport();
        expect(getSodaWebTransportAvailability()).toEqual({ configured: true });
    });

    it('search maps to /search/mixed and pages the normalized tracks', async () => {
        routes.set('/search/mixed', () => okEnvelope({ tracks: [guowenyeTrack(), guowenyeTrack('2')], upstream: {} }));
        const { requestSodaWeb } = await loadTransport();
        const page = await requestSodaWeb<{ items: unknown[]; hasMore: boolean; nextOffset: number }>('search', { query: '周杰伦', limit: 1, offset: 0 });
        expect(page.items).toHaveLength(1);
        expect(page).toMatchObject({ hasMore: false, nextOffset: 1 });
        const url = new URL(String(fetchMock.mock.calls[0][0]));
        expect(url.pathname).toBe('/search/mixed');
        expect(url.searchParams.get('keywords')).toBe('周杰伦');
        expect(url.searchParams.get('cursor')).toBe('0');
    });

    it('search_playlists maps to /search/playlist', async () => {
        routes.set('/search/playlist', () => okEnvelope({ playlists: [guowenyePlaylist()], upstream: {} }));
        const { requestSodaWeb } = await loadTransport();
        const page = await requestSodaWeb<{ items: unknown[]; hasMore: boolean; nextOffset: number }>('search_playlists', { query: 'x', limit: 30, offset: 0 });
        expect(page.items).toHaveLength(1);
        expect(callsTo('/search/playlist')).toHaveLength(1);
    });

    it('song_detail maps to /song/detail', async () => {
        routes.set('/song/detail', () => okEnvelope(guowenyeTrack()));
        const { requestSodaWeb } = await loadTransport();
        const raw = await requestSodaWeb<Record<string, unknown>>('song_detail', { id: '7079108541549643812' });
        expect(raw.id).toBe('7079108541549643812');
        expect(new URL(String(fetchMock.mock.calls[0][0])).searchParams.get('track_id')).toBe('7079108541549643812');
    });

    it('audio refuses encrypted audio without ever calling a decrypt endpoint', async () => {
        routes.set('/audio/info', () => okEnvelope({ track_id: '1', audio_url: 'https://music.douyin.com/audio.m4a', spade_a: 'abc', has_spade_a: true }));
        const { requestSodaWeb } = await loadTransport();
        await expect(requestSodaWeb('audio', { id: '1', quality: 'standard' }))
            .rejects.toMatchObject({ code: 'unsupported', message: 'Soda Web returned protected audio only; decryption is disabled', providerId: 'soda-web' });
        expect(callsTo('/audio/info')).toHaveLength(1);
        expect(fetchMock.mock.calls.map(call => new URL(String(call[0])).pathname)).not.toContain('/decrypt/spade');
        expect(fetchMock.mock.calls.map(call => new URL(String(call[0])).pathname)).not.toContain('/audio/decrypt');
    });

    it('audio returns a plain address when no spade_a comes back', async () => {
        routes.set('/audio/info', () => okEnvelope({ track_id: '1', audio_url: 'https://music.douyin.com/audio.m4a', spade_a: '', has_spade_a: false }));
        const { requestSodaWeb } = await loadTransport();
        const source = await requestSodaWeb<{ url: string; quality: string }>('audio', { id: '1', quality: 'standard' });
        expect(source.url).toBe('https://music.douyin.com/audio.m4a');
        expect(source.quality).toBe('standard');
    });

    it('audio with no address is not playable', async () => {
        routes.set('/audio/info', () => okEnvelope({ track_id: '1', audio_url: '', spade_a: '', has_spade_a: false }));
        const { requestSodaWeb } = await loadTransport();
        await expect(requestSodaWeb('audio', { id: '1', quality: 'standard' }))
            .rejects.toMatchObject({ code: 'not-playable', providerId: 'soda-web' });
    });

    it('lyrics maps to /lyric and check_tracks stays unimplemented', async () => {
        routes.set('/lyric', () => okEnvelope({ lrc: '[00:01.00]line', lines: [], raw: {} }));
        const { requestSodaWeb } = await loadTransport();
        const data = await requestSodaWeb<{ lrc: string }>('lyrics', { id: '1' });
        expect(data.lrc).toBe('[00:01.00]line');
        await expect(requestSodaWeb('check_tracks', { ids: ['1'] }))
            .rejects.toMatchObject({ code: 'unsupported', providerId: 'soda-web' });
    });

    it('runs the QR login end to end on the mocked backend', async () => {
        let statusCalls = 0;
        routes.set('/auth/qrcode', () => okEnvelope({ token: 'tok1', qrcode: 'data:image/png;base64,abc', qrcode_index_url: 'https://example.invalid/qr', expire_time: 123 }));
        routes.set('/auth/qrcode/status', () => {
            statusCalls += 1;
            return statusCalls === 1
                ? okEnvelope({ status: 'new', auth: { aid: '386088', sessionid: '' } })
                : okEnvelope({ status: 'confirmed', auth: { aid: '386088', sessionid: 'sess1' } });
        });
        routes.set('/auth/me', () => okEnvelope({ profile: guowenyeProfile(), upstream: {} }));
        const { requestSodaWeb } = await loadTransport();
        const key = await requestSodaWeb<{ key: string }>('login_qr_key');
        expect(key).toEqual({ key: 'tok1' });
        const created = await requestSodaWeb<{ imageUrl: string }>('login_qr_create', { key: 'tok1' });
        expect(created).toEqual({ imageUrl: 'data:image/png;base64,abc' });
        expect(await requestSodaWeb('login_qr_check', { key: 'tok1' })).toEqual({ state: 'waiting' });
        expect(await requestSodaWeb('login_qr_check', { key: 'tok1' })).toEqual({ state: 'confirmed' });
        const user = await requestSodaWeb<Record<string, unknown> | null>('login_status');
        expect(user).toMatchObject({ id: 'u1', nickname: 'User' });
        const meCall = fetchMock.mock.calls.find(call => new URL(String(call[0])).pathname === '/auth/me');
        expect(JSON.parse(String((meCall?.[1] as { body?: string })?.body ?? '{}')).sessionid).toBe('sess1');
        await requestSodaWeb('logout');
        expect(await requestSodaWeb('login_status')).toBeNull();
    });

    it('login_qr_create without a key fails and login_status without a session is null', async () => {
        const { requestSodaWeb } = await loadTransport();
        await expect(requestSodaWeb('login_qr_create', { key: 'nope' }))
            .rejects.toMatchObject({ code: 'invalid-response', providerId: 'soda-web' });
        expect(await requestSodaWeb('login_status')).toBeNull();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('maps HTTP failures to the failure sentences', async () => {
        routes.set('/search/mixed', () => failEnvelope(429));
        const { requestSodaWeb } = await loadTransport();
        await expect(requestSodaWeb('search', { query: 'x', limit: 30, offset: 0 }))
            .rejects.toMatchObject({ code: 'unavailable', message: 'Soda Web HTTP 429', providerId: 'soda-web' });
        routes.set('/search/mixed', () => failEnvelope(502));
        await expect(requestSodaWeb('search', { query: 'x', limit: 30, offset: 0 }))
            .rejects.toMatchObject({ code: 'network', message: 'Soda Web HTTP 502', providerId: 'soda-web' });
        fetchMock.mockRejectedValueOnce(new Error('boom'));
        await expect(requestSodaWeb('search', { query: 'x', limit: 30, offset: 0 }))
            .rejects.toMatchObject({ code: 'network', message: 'Soda Web service could not be reached', providerId: 'soda-web' });
    });

    it('a 401 clears the session, so the next login_status is null with no request', async () => {
        routes.set('/auth/qrcode', () => okEnvelope({ token: 'tok1', qrcode: 'data:image/png;base64,abc' }));
        routes.set('/auth/qrcode/status', () => okEnvelope({ status: 'confirmed', auth: { aid: '386088', sessionid: 'sess1' } }));
        routes.set('/auth/me', () => failEnvelope(401));
        const { requestSodaWeb } = await loadTransport();
        await requestSodaWeb('login_qr_key');
        expect(await requestSodaWeb('login_qr_check', { key: 'tok1' })).toEqual({ state: 'confirmed' });
        await expect(requestSodaWeb('login_status'))
            .rejects.toMatchObject({ code: 'auth-required', message: 'Sign in to Soda Web first', providerId: 'soda-web' });
        const callsAfter401 = fetchMock.mock.calls.length;
        expect(await requestSodaWeb('login_status')).toBeNull();
        expect(fetchMock.mock.calls.length).toBe(callsAfter401);
    });

    it('a 2xx envelope with a non-zero code is an invalid response', async () => {
        routes.set('/search/mixed', () => ({ ok: true, status: 200, json: async () => ({ code: 50000, message: 'fail', data: null, trace_id: 't1' }) }));
        const { requestSodaWeb } = await loadTransport();
        await expect(requestSodaWeb('search', { query: 'x', limit: 30, offset: 0 }))
            .rejects.toMatchObject({ code: 'invalid-response', message: 'Soda Web request failed', providerId: 'soda-web' });
    });

    it('other 4xx statuses are invalid responses', async () => {
        routes.set('/search/mixed', () => failEnvelope(404));
        const { requestSodaWeb } = await loadTransport();
        await expect(requestSodaWeb('search', { query: 'x', limit: 30, offset: 0 }))
            .rejects.toMatchObject({ code: 'invalid-response', message: 'Soda Web HTTP 404', providerId: 'soda-web' });
    });

    it('normalizes guowenye search results through the provider', async () => {
        routes.set('/search/mixed', () => okEnvelope({ tracks: [guowenyeTrack()], upstream: {} }));
        routes.set('/song/detail', () => okEnvelope(guowenyeTrack()));
        const { sodaWebProvider } = await loadProvider();
        const page = await sodaWebProvider.search!.searchSongs!('x', 30, 0);
        expect(page.items).toHaveLength(1);
        expect(page.items[0]).toMatchObject({ id: '7079108541549643812', name: 'Guowenye Song', durationMs: 180000 });
        const song = await sodaWebProvider.playback!.getSongDetail!('7079108541549643812');
        expect(song).toMatchObject({ id: '7079108541549643812' });
    });
});
