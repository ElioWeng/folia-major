import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestBodian } from '@/services/onlineMusic/bodian/bodianTransport';
import { abortLoginRequests, LOGIN_REQUEST_LIMIT_MS, LoginRequestTimeout } from '@/services/onlineMusic/login/loginRequestLimit';
import { describeBodianFailure } from '@/services/onlineMusic/bodian/bodianFailure';
import { OnlineProviderError } from '@/types/onlineMusic';

// test/unit/onlineMusic/bodianTransport.test.ts

afterEach(() => vi.unstubAllGlobals());

// 取出 requestBodian 的拒绝值；意外 resolve 时让用例失败。
const rejectionOf = (promise: Promise<unknown>) => promise.then(
    () => { throw new Error('expected requestBodian to reject'); },
    (caught: unknown) => caught as OnlineProviderError,
);

describe('Bodian page-size adaptation', () => {
    it.each([150, 1000])('bounds the GridView batch of %s while preserving its physical cursor', async limit => {
        const data = { list: [{ id: 1 }], bodianPagination: { nextOffset: 200, hasMore: true } };
        const bodianRequest = vi.fn().mockResolvedValue({ ok: true, data });
        vi.stubGlobal('window', { electron: { bodianRequest } });
        expect(await requestBodian('playlist_tracks', { id: '123', limit, offset: 100, source: 5 })).toEqual(data);
        expect(bodianRequest).toHaveBeenCalledWith('playlist_tracks', { id: '123', limit: 100, offset: 100, source: 5 });
    });
});

// What the errors mean for playback and the grid is bodianFailure.ts's to say: these read the facts through it.
describe('Bodian transport failures', () => {
    it('reports a missing desktop bridge as Bodian not usable here', async () => {
        vi.stubGlobal('window', { electron: {} });
        const error = await rejectionOf(requestBodian('audio', { id: '1' }));
        expect(error).toBeInstanceOf(OnlineProviderError);
        expect(error).toMatchObject({ code: 'unavailable', providerId: 'bodian' });
        expect(describeBodianFailure('audio', error)).toEqual({ case: 'not-configured' });
    });

    it('reports a rejected IPC call as the local service failing and keeps the cause', async () => {
        const ipcFailure = new Error('IPC channel closed');
        vi.stubGlobal('window', { electron: { bodianRequest: vi.fn().mockRejectedValue(ipcFailure) } });
        const error = await rejectionOf(requestBodian('audio', { id: '1' }));
        expect(error).toBeInstanceOf(OnlineProviderError);
        expect(error.cause).toBe(ipcFailure);
        expect(describeBodianFailure('audio', error)).toEqual({ case: 'local-service-stopped' });
    });

    it.each([
        [{ code: 'network', message: 'Bodian request timed out' }, 'network', null],
        [{ code: 'network', message: 'Bodian HTTP 503' }, 'network', { httpStatus: 503 }],
        [{ code: 'not-playable', message: 'Bodian requires additional playback rights' }, 'not-playable', { case: 'entitlement-required' }],
        [{ code: 'not-playable', message: 'Bodian preview is unavailable' }, 'not-playable', { case: 'preview-only' }],
        [{ code: 'auth-required', message: 'Bodian requires additional playback rights' }, 'auth-required', { signedOut: true }],
        [{ code: 'auth-required', message: 'Bodian rejected the request (code 11012)' }, 'auth-required', { code: '11012' }],
        [{ code: 'region-restricted', message: '由于版权保护，该资源仅限中国大陆地区使用' },
            'region-restricted', { message: '由于版权保护，该资源仅限中国大陆地区使用' }],
    ])('hands the package error %j on as it was, and says what it means', async (bridgeError, code, said) => {
        vi.stubGlobal('window', { electron: { bodianRequest: vi.fn().mockResolvedValue({ ok: false, error: bridgeError }) } });
        const error = await rejectionOf(requestBodian('audio', { id: '1' }));
        expect(error).toBeInstanceOf(OnlineProviderError);
        expect(error).toMatchObject({ providerId: 'bodian', code, message: bridgeError.message });
        expect(describeBodianFailure('audio', error)).toEqual(said);
    });

    it('keeps auth-required for library sign-in failures so session cleanup still runs', async () => {
        const bridgeError = { code: 'auth-required', message: 'Bodian sign-in is required' };
        vi.stubGlobal('window', { electron: { bodianRequest: vi.fn().mockResolvedValue({ ok: false, error: bridgeError }) } });
        await expect(requestBodian('user_albums')).rejects.toMatchObject({ code: 'auth-required', message: 'Bodian sign-in is required' });
    });

    it('gives up on a hanging desktop search after the search limit', async () => {
        // 桌面桥调不认 signal：过了时限只是不再等它，底层的桥调用照旧跑完。
        vi.useFakeTimers();
        vi.stubGlobal('window', { electron: { bodianRequest: vi.fn(() => new Promise(() => undefined)) } });
        const { BODIAN_SEARCH_REQUEST_LIMIT_MS } = await import('@/services/onlineMusic/bodian/bodianTransport');
        const { OnlineRequestTimeout } = await import('@/services/onlineMusic/failure/onlineRequestLimit');
        expect(BODIAN_SEARCH_REQUEST_LIMIT_MS).toBe(15_000);

        const pending = requestBodian('search', { query: '海阔天空', limit: 5 });
        const outcome = pending.then(
            () => { throw new Error('expected requestBodian to reject'); },
            (caught: unknown) => caught,
        );
        await vi.advanceTimersByTimeAsync(BODIAN_SEARCH_REQUEST_LIMIT_MS);
        const error = await outcome;
        expect(error).toBeInstanceOf(OnlineRequestTimeout);
        expect(error).toMatchObject({ code: 'network' });
        vi.useRealTimers();
    });

    it('gives up on a hanging desktop lyric fetch after the lyric limit', async () => {
        // 歌词请求和搜歌一样是等着它才往下走的：播放器要等歌词到了才起播，卡住的歌词请求在
        // 15 秒内失败，而不是让播放器一直等下去。
        vi.useFakeTimers();
        vi.stubGlobal('window', { electron: { bodianRequest: vi.fn(() => new Promise(() => undefined)) } });
        const { BODIAN_LYRIC_REQUEST_LIMIT_MS } = await import('@/services/onlineMusic/bodian/bodianTransport');
        const { OnlineRequestTimeout } = await import('@/services/onlineMusic/failure/onlineRequestLimit');
        expect(BODIAN_LYRIC_REQUEST_LIMIT_MS).toBe(15_000);

        const pending = requestBodian('lyrics', { id: '123' });
        const outcome = pending.then(
            () => { throw new Error('expected requestBodian to reject'); },
            (caught: unknown) => caught,
        );
        await vi.advanceTimersByTimeAsync(BODIAN_LYRIC_REQUEST_LIMIT_MS);
        const error = await outcome;
        expect(error).toBeInstanceOf(OnlineRequestTimeout);
        expect(error).toMatchObject({ code: 'network' });
        vi.useRealTimers();
    });

    // 桌面登录和网页版一样套登录的 20 秒时限：桥不认 signal，过了时限只是不再等它，
    // 主进程那边的请求照原样跑完，晚到的确认仍可能被主进程保留（bodianTransport 的注释）。
    it('gives up on a hanging desktop sign-in check after the sign-in limit', async () => {
        vi.useFakeTimers();
        const bodianRequest = vi.fn(() => new Promise(() => undefined));
        vi.stubGlobal('window', { electron: { bodianRequest } });

        const outcome = rejectionOf(requestBodian('login_qr_check', { key: 'qr-key' }));
        await vi.advanceTimersByTimeAsync(LOGIN_REQUEST_LIMIT_MS - 1);
        expect(vi.getTimerCount()).toBe(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(await outcome).toBeInstanceOf(LoginRequestTimeout);
        expect(bodianRequest).toHaveBeenCalledWith('login_qr_check', { key: 'qr-key' });
        expect(vi.getTimerCount()).toBe(0);
        vi.useRealTimers();
    });

    // 登录被停下时桌面登录也不再等：当场以 AbortError 失败，不等桥回来。
    it('stops waiting for a desktop sign-in check when the sign-in is stopped', async () => {
        vi.stubGlobal('window', { electron: { bodianRequest: vi.fn(() => new Promise(() => undefined)) } });

        const outcome = rejectionOf(requestBodian('login_qr_check', { key: 'qr-key' }));
        abortLoginRequests();
        expect(await outcome).toMatchObject({ name: 'AbortError' });
    });
});
