import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// test/unit/onlineMusic/bodianWeb.test.ts
// 波点网页版 transport：没有 Electron 桥时走同源 Vercel 后端（VITE_BODIAN_API_BASE），
// 会话在 POST body 里走、应答信封里回。桌面 IPC 分支在
// test/unit/onlineMusic/bodianTransport.test.ts，那里不动。

const storage = new Map<string, string>();

const localStorageStub = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); },
};

const SESSION = { uid: '12345', token: 'token-1', user: { id: '12345', nickname: 'N', avatarUrl: 'https://example.test/a.jpg' } };

const storeSession = () => {
    storage.set('online_provider:bodian:token', SESSION.token);
    storage.set('online_provider:bodian:userid', SESSION.uid);
    storage.set('online_provider:bodian:user', JSON.stringify(SESSION.user));
};

const loadTransport = async () => {
    const transport = await import('@/services/onlineMusic/bodian/bodianTransport');
    const failure = await import('@/services/onlineMusic/bodian/bodianFailure');
    const types = await import('@/types/onlineMusic');
    const limit = await import('@/services/onlineMusic/login/loginRequestLimit');
    return { ...transport, ...failure, OnlineProviderError: types.OnlineProviderError, LoginRequestTimeout: limit.LoginRequestTimeout, abortLoginRequests: limit.abortLoginRequests };
};

beforeEach(() => {
    vi.resetModules();
    storage.clear();
    vi.stubEnv('VITE_BODIAN_API_BASE', 'https://bodian.example.test');
    vi.stubGlobal('localStorage', localStorageStub);
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

describe('Bodian Web availability', () => {
    it('is configured on the desktop bridge', async () => {
        vi.stubGlobal('window', { electron: { bodianRequest: vi.fn() } });
        const { getBodianTransportAvailability } = await loadTransport();
        expect(getBodianTransportAvailability()).toEqual({ configured: true });
    });

    it('is configured on Web when the backend base is set', async () => {
        vi.stubGlobal('window', undefined);
        const { getBodianTransportAvailability } = await loadTransport();
        expect(getBodianTransportAvailability()).toEqual({ configured: true });
    });

    it('is not-configured on Web when the backend base is missing', async () => {
        vi.stubEnv('VITE_BODIAN_API_BASE', '');
        vi.stubGlobal('window', undefined);
        const { getBodianTransportAvailability } = await loadTransport();
        expect(getBodianTransportAvailability()).toEqual({ configured: false, reason: 'not-configured' });
    });
});

describe('Bodian Web requests', () => {
    it('POSTs the operation to the backend and returns its body', async () => {
        vi.stubGlobal('window', undefined);
        const fetchMock = vi.fn().mockResolvedValue(Response.json({
            status: 200, body: { resultList: [{ id: 1 }], total: 1 }, session: null,
        }));
        vi.stubGlobal('fetch', fetchMock);
        const { requestBodian } = await loadTransport();

        await expect(requestBodian('search', { query: '海阔天空', limit: 5 })).resolves.toEqual({
            resultList: [{ id: 1 }], total: 1,
        });
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0] as [string, Record<string, unknown>];
        expect(url).toBe('https://bodian.example.test/search');
        expect(init.method).toBe('POST');
        // Cross-origin base: no browser credentials go to another origin.
        expect(init.credentials).toBe('omit');
        expect(JSON.parse(String(init.body))).toEqual({
            params: { query: '海阔天空', limit: 5 }, session: null,
        });
        expect(storage.size).toBe(0);
    });

    it('keeps browser credentials on a same-origin base', async () => {
        vi.stubEnv('VITE_BODIAN_API_BASE', '/api/bodian');
        vi.stubGlobal('window', undefined);
        const fetchMock = vi.fn().mockResolvedValue(Response.json({
            status: 200, body: { resultList: [] }, session: null,
        }));
        vi.stubGlobal('fetch', fetchMock);
        const { requestBodian } = await loadTransport();

        await requestBodian('search', { query: 'x' });
        const [url, init] = fetchMock.mock.calls[0] as [string, Record<string, unknown>];
        expect(url).toBe('/api/bodian/search');
        expect(init.credentials).toBe('same-origin');
    });

    it('aborts a sign-in request that is not answered in 20 seconds', async () => {
        vi.useFakeTimers();
        vi.stubGlobal('window', undefined);
        const fetchMock = vi.fn((_url: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')));
        }));
        vi.stubGlobal('fetch', fetchMock);
        const { requestBodian, LoginRequestTimeout } = await loadTransport();

        const pending = requestBodian('login_qr_check', { key: 'QR1' });
        // Attach the rejection handler before advancing the clock: the timer fires
        // while the clock moves, and an unhandled rejection would escape the test.
        const outcome = pending.then(
            () => { throw new Error('expected requestBodian to reject'); },
            (caught: unknown) => caught,
        );
        await vi.advanceTimersByTimeAsync(20000);
        const error = await outcome;
        expect(error).toBeInstanceOf(LoginRequestTimeout);
        expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    });

    // 登录被停下之后才到的确认（fetch 没理会中止、照样回了带会话的信封）不写会话。
    it('does not write the session of a confirmation that arrives after the sign-in was stopped', async () => {
        vi.stubGlobal('window', undefined);
        let answer: (response: Response) => void = () => { };
        const fetchMock = vi.fn(() => new Promise<Response>(resolve => { answer = resolve; }));
        vi.stubGlobal('fetch', fetchMock);
        const { requestBodian, abortLoginRequests } = await loadTransport();

        const outcome = requestBodian('login_qr_check', { key: 'QR1' }).catch((caught: unknown) => caught);
        abortLoginRequests();
        expect(await outcome).toMatchObject({ name: 'AbortError' });

        answer(Response.json({ status: 200, body: { code: 803 }, session: SESSION }));
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(storage.size).toBe(0);
    });

    it('aborts a search that is not answered in 15 seconds', async () => {
        vi.useFakeTimers();
        vi.stubGlobal('window', undefined);
        let signal: AbortSignal | undefined;
        vi.stubGlobal('fetch', vi.fn((_url: unknown, init?: RequestInit) => {
            signal = init?.signal ?? undefined;
            return new Promise<Response>(() => undefined);
        }));
        const { requestBodian, BODIAN_SEARCH_REQUEST_LIMIT_MS } = await loadTransport();
        const { OnlineRequestTimeout } = await import('@/services/onlineMusic/failure/onlineRequestLimit');
        expect(BODIAN_SEARCH_REQUEST_LIMIT_MS).toBe(15_000);

        const pending = requestBodian('search', { query: '海阔天空', limit: 5 });
        // Attach the rejection handler before advancing the clock: the timer fires
        // while the clock moves, and an unhandled rejection would escape the test.
        const outcome = pending.then(
            () => { throw new Error('expected requestBodian to reject'); },
            (caught: unknown) => caught,
        );
        await vi.advanceTimersByTimeAsync(BODIAN_SEARCH_REQUEST_LIMIT_MS - 1);
        expect(signal?.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        const error = await outcome;
        expect(error).toBeInstanceOf(OnlineRequestTimeout);
        expect(error).toMatchObject({ code: 'network' });
        expect(signal?.aborted).toBe(true);
    });

    it('sends the stored session in the body, never in the URL', async () => {
        vi.stubGlobal('window', undefined);
        storeSession();
        const fetchMock = vi.fn().mockResolvedValue(Response.json({
            status: 200, body: { resultList: [] }, session: SESSION,
        }));
        vi.stubGlobal('fetch', fetchMock);
        const { requestBodian } = await loadTransport();

        await requestBodian('search', { query: 'x' });
        const [url, init] = fetchMock.mock.calls[0] as [string, Record<string, unknown>];
        expect(url).not.toContain('token');
        expect(JSON.parse(String(init.body)).session).toEqual(SESSION);
    });

    it('bounds the GridView batch of 150 to 100 on Web too', async () => {
        vi.stubGlobal('window', undefined);
        const fetchMock = vi.fn().mockResolvedValue(Response.json({ status: 200, body: {}, session: null }));
        vi.stubGlobal('fetch', fetchMock);
        const { requestBodian } = await loadTransport();

        await requestBodian('playlist_tracks', { id: '123', limit: 150, offset: 100, source: 5 });
        const [, init] = fetchMock.mock.calls[0] as [string, Record<string, unknown>];
        expect(JSON.parse(String(init.body)).params).toEqual({ id: '123', limit: 100, offset: 100, source: 5 });
    });

    it('persists the confirmed sign-in session from the envelope', async () => {
        vi.stubGlobal('window', undefined);
        const fetchMock = vi.fn().mockResolvedValue(Response.json({
            status: 200, body: { state: 'confirmed' }, session: SESSION,
        }));
        vi.stubGlobal('fetch', fetchMock);
        const { requestBodian } = await loadTransport();

        await expect(requestBodian('login_qr_check', { key: 'QR1' })).resolves.toEqual({ state: 'confirmed' });
        expect(storage.get('online_provider:bodian:token')).toBe('token-1');
        expect(storage.get('online_provider:bodian:userid')).toBe('12345');
        expect(storage.get('online_provider:bodian:user')).toBe(JSON.stringify(SESSION.user));
    });

    it('leaves the stored session alone while a QR poll is still waiting', async () => {
        vi.stubGlobal('window', undefined);
        storeSession();
        const fetchMock = vi.fn().mockResolvedValue(Response.json({
            status: 200, body: { state: 'waiting' }, session: SESSION,
        }));
        vi.stubGlobal('fetch', fetchMock);
        const { requestBodian } = await loadTransport();

        await requestBodian('login_qr_check', { key: 'QR1' });
        expect(storage.get('online_provider:bodian:token')).toBe('token-1');
        expect(storage.get('online_provider:bodian:userid')).toBe('12345');
    });

    it('clears the stored session when the envelope says the package dropped it', async () => {
        vi.stubGlobal('window', undefined);
        storeSession();
        const fetchMock = vi.fn().mockResolvedValue(Response.json({
            error: { code: 'auth-required', message: 'Bodian sign-in is required' }, session: null,
        }));
        vi.stubGlobal('fetch', fetchMock);
        const { requestBodian, describeBodianFailure, OnlineProviderError } = await loadTransport();

        const error = await requestBodian('user_playlists', {}).then(
            () => { throw new Error('expected requestBodian to reject'); },
            (caught: unknown) => caught,
        );
        expect(error).toBeInstanceOf(OnlineProviderError);
        expect(error).toMatchObject({ code: 'auth-required', providerId: 'bodian' });
        expect(storage.get('online_provider:bodian:token')).toBeUndefined();
        expect(storage.get('online_provider:bodian:userid')).toBeUndefined();
        expect(storage.get('online_provider:bodian:user')).toBeUndefined();
        expect(describeBodianFailure('audio', error)).toBeNull();
    });

    it('hands the package error on as it was, and says what it means', async () => {
        vi.stubGlobal('window', undefined);
        const fetchMock = vi.fn().mockResolvedValue(Response.json({
            error: { code: 'not-playable', message: 'Bodian requires additional playback rights' }, session: null,
        }));
        vi.stubGlobal('fetch', fetchMock);
        const { requestBodian, describeBodianFailure } = await loadTransport();

        const error = await requestBodian('audio', { id: '1' }).then(
            () => { throw new Error('expected requestBodian to reject'); },
            (caught: unknown) => caught,
        );
        expect(error).toMatchObject({ code: 'not-playable', message: 'Bodian requires additional playback rights' });
        expect(describeBodianFailure('audio', error)).toEqual({ case: 'entitlement-required' });
    });

    it('reports a missing Web backend as Bodian not usable here', async () => {
        vi.stubEnv('VITE_BODIAN_API_BASE', '');
        vi.stubGlobal('window', undefined);
        const { requestBodian, describeBodianFailure, OnlineProviderError, BODIAN_API_BASE_MISSING } = await loadTransport();

        const error = await requestBodian('search', { query: 'x' }).then(
            () => { throw new Error('expected requestBodian to reject'); },
            (caught: unknown) => caught,
        );
        expect(error).toBeInstanceOf(OnlineProviderError);
        expect(error).toMatchObject({ code: 'unavailable', providerId: 'bodian', message: BODIAN_API_BASE_MISSING });
        expect(describeBodianFailure('audio', error)).toEqual({ case: 'not-configured' });
    });

    it('turns a non-2xx Web answer into a network error with its status', async () => {
        vi.stubGlobal('window', undefined);
        const fetchMock = vi.fn().mockResolvedValue(
            new Response(JSON.stringify({ error: { code: 'upstream-timeout', message: 'Bodian did not answer in time' } }), { status: 504 }),
        );
        vi.stubGlobal('fetch', fetchMock);
        const { requestBodian, describeBodianFailure } = await loadTransport();

        const error = await requestBodian('search', { query: 'x' }).then(
            () => { throw new Error('expected requestBodian to reject'); },
            (caught: unknown) => caught as { code: string; httpStatus?: number },
        );
        expect(error.code).toBe('network');
        expect(error.httpStatus).toBe(504);
        expect(describeBodianFailure('audio', error)).toEqual({ httpStatus: 504 });
    });

    // The 429 branch guards an intermediate layer (a CDN or proxy answering 429 itself):
    // this wrapper never answers 429 — the package folds an upstream 429 into HTTP 200 +
    // `{ error: { code: 'network' } }`, so this test mocks the fetch directly, not the wrapper.
    it('carries the Retry-After a 429 asks for', async () => {
        vi.stubGlobal('window', undefined);
        const fetchMock = vi.fn().mockResolvedValue(
            new Response(JSON.stringify({ error: { code: 'upstream-rate-limited', message: 'slow down' } }), {
                status: 429, headers: { 'Retry-After': '120' },
            }),
        );
        vi.stubGlobal('fetch', fetchMock);
        const { requestBodian } = await loadTransport();

        const error = await requestBodian('search', { query: 'x' }).then(
            () => { throw new Error('expected requestBodian to reject'); },
            (caught: unknown) => caught as { code: string; retryAfterMs?: number },
        );
        expect(error.code).toBe('network');
        expect(error.retryAfterMs).toBe(120000);
    });
});
