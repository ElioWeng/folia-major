import { describe, expect, it } from 'vitest';

// test/unit/onlineMusic/qishuiSearchServerless.test.ts
// The search entry (`/api/qishuiSearch`, api-ts/qishuiSearch.ts): keyword search
// over the upstream /search, with the upstream replaced by a double — never a
// real request. Fixtures follow the shapes the upstream hands out: the mixed
// search's result_groups, a plain tracks list, and the empty object an empty
// search answers with. The bound Cookie rides the Cookie header to the
// upstream; an empty page is a 200 with no tracks, not an error.

import { createQishuiSearchHandler, fetchUpstreamSearchTracks, parseSearchTracks } from '../../../api-ts/qishuiSearch';
import type { QishuiSearchFetch, QishuiSearchFetchResponse } from '../../../api-ts/qishuiSearch';

const QISHUI_BASE = 'https://qishui.example';
const TRACK_ID = '6817324313184569345';

const jsonResponse = (data: unknown, status = 200, url = 'http://localhost/'): QishuiSearchFetchResponse => ({
    ok: status < 400,
    status,
    url,
    json: async () => data,
    text: async () => JSON.stringify(data),
});

const groupsBody = {
    code: 0,
    message: 'ok',
    data: {
        result_groups: [{
            data: [
                { entity: { track: {
                    id: TRACK_ID,
                    name: '起风了',
                    duration: 322,
                    artists: [{ id: '6815467550739007489', name: '买辣椒也用券' }],
                    album: { id: '6817324312773543938', name: '起风了', cover_url: 'https://cover.example/a.jpg' },
                } } },
                { entity: { track_wrapper: { track: {
                    id: '6817324313184569346',
                    name: '毫秒计时的歌',
                    duration_ms: 200000,
                    artists: [],
                } } } },
                { entity: { track: { id: '', name: '没有 id 的不算' } } },
                { entity: { playlist: { id: '9', title: '歌单不是曲目' } } },
            ],
        }],
    },
    trace_id: 'trace-1',
};

const tracksBody = {
    code: 0,
    message: 'ok',
    data: {
        tracks: [{
            id: TRACK_ID,
            name: '起风了',
            duration_ms: 325868,
            artists: [{ id: '6815467550739007489', name: '买辣椒也用券' }],
        }],
    },
    trace_id: 'trace-2',
};

const emptyBody = {
    code: 0,
    message: 'success',
    data: {},
    trace_id: 'trace-3',
};

const createResponse = (): { statusCode: number; headers: Record<string, string | string[]>; bodyText: string } & {
    writeHead: (status: number, headers?: Record<string, string | string[]>) => void;
    end: (body?: string) => void;
} => {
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
    };
    return res;
};

const bodyOf = (res: { bodyText: string }): any => JSON.parse(res.bodyText);

describe('parseSearchTracks', () => {
    it('reads the mixed result_groups shape and drops entries with no id or no track', () => {
        const tracks = parseSearchTracks(groupsBody);
        expect(tracks.map(entry => entry.id)).toEqual([TRACK_ID, '6817324313184569346']);
        expect(tracks[0].name).toBe('起风了');
        expect(tracks[0].durationMs).toBe(322000);
        expect(tracks[1].durationMs).toBe(200000);
    });

    it('reads a plain tracks list', () => {
        const tracks = parseSearchTracks(tracksBody);
        expect(tracks).toEqual([{
            id: TRACK_ID,
            name: '起风了',
            durationMs: 325868,
            artists: [{ id: '6815467550739007489', name: '买辣椒也用券' }],
        }]);
    });

    it('reads a list array and a bare array, and answers an empty object with no tracks', () => {
        expect(parseSearchTracks({ data: { list: [{ id: '7', name: '列表里的歌', duration: 60 }] } }).map(entry => entry.id)).toEqual(['7']);
        expect(parseSearchTracks([{ id: '8', name: '数组里的歌', duration: 61 }]).map(entry => entry.id)).toEqual(['8']);
        expect(parseSearchTracks(emptyBody)).toEqual([]);
        expect(parseSearchTracks(null)).toEqual([]);
        expect(parseSearchTracks({})).toEqual([]);
    });
});

describe('fetchUpstreamSearchTracks', () => {
    it('asks the upstream /search with the keyword and forwards the bound Cookie', async () => {
        const seen: Array<{ url: string; headers?: Record<string, string> }> = [];
        const fetchImpl: QishuiSearchFetch = async (url, init) => {
            seen.push({ url, headers: init?.headers });
            return jsonResponse(groupsBody);
        };
        const result = await fetchUpstreamSearchTracks(QISHUI_BASE, '起风了', 20, undefined, { fetchImpl, cookie: 'sessionid=abc' });
        expect(seen[0].url).toContain('/search?keywords=%E8%B5%B7%E9%A3%8E%E4%BA%86');
        expect(seen[0].headers?.Cookie).toBe('sessionid=abc');
        expect(result).toEqual({
            ok: true,
            tracks: expect.arrayContaining([expect.objectContaining({ id: TRACK_ID })]),
            hasMore: false,
            nextCursor: '',
        });
    });

    it('maps upstream 401/403 to expired when a Cookie is bound, required when anonymous', async () => {
        const fetchImpl: QishuiSearchFetch = async () => jsonResponse({ code: 401, message: 'unauthorized' }, 401);
        const withCookie = await fetchUpstreamSearchTracks(QISHUI_BASE, '起风了', 20, undefined, { fetchImpl, cookie: 'sessionid=abc' });
        expect(withCookie).toEqual({ ok: false, status: 401, code: 'qishui_auth_expired', message: 'Qishui login has expired' });
        const anonymous = await fetchUpstreamSearchTracks(QISHUI_BASE, '起风了', 20, undefined, { fetchImpl });
        expect(anonymous).toEqual({ ok: false, status: 401, code: 'qishui_auth_required', message: 'Qishui login is required' });
        const forbidden: QishuiSearchFetch = async () => jsonResponse({ code: 403, message: 'forbidden' }, 403);
        const forbiddenWithCookie = await fetchUpstreamSearchTracks(QISHUI_BASE, '起风了', 20, undefined, { fetchImpl: forbidden, cookie: 'sessionid=abc' });
        expect(forbiddenWithCookie).toEqual({ ok: false, status: 403, code: 'qishui_auth_expired', message: 'Qishui login has expired' });
        const forbiddenAnonymous = await fetchUpstreamSearchTracks(QISHUI_BASE, '起风了', 20, undefined, { fetchImpl: forbidden });
        expect(forbiddenAnonymous).toEqual({ ok: false, status: 403, code: 'qishui_auth_required', message: 'Qishui login is required' });
    });

    it('times out when the upstream never answers', async () => {
        const fetchImpl: QishuiSearchFetch = async (_url, init) => new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
                const error = new Error('aborted');
                error.name = 'AbortError';
                reject(error);
            });
        });
        const result = await fetchUpstreamSearchTracks(QISHUI_BASE, '起风了', 20, undefined, { fetchImpl, timeoutMs: 5 });
        expect(result).toEqual({ ok: false, status: 504, code: 'upstream_timeout', message: 'qishui-api did not answer in time' });
    });

    it('reports a full page as having more, with the next offset as the cursor', async () => {
        const fullPage = {
            code: 0,
            message: 'ok',
            data: {
                tracks: Array.from({ length: 20 }, (_entry, index) => ({
                    id: `t${index}`,
                    name: `歌${index}`,
                    duration_ms: 180000,
                    artists: [],
                })),
            },
        };
        const fetchImpl: QishuiSearchFetch = async () => jsonResponse(fullPage);
        const first = await fetchUpstreamSearchTracks(QISHUI_BASE, '起风了', 20, undefined, { fetchImpl });
        expect(first).toEqual({
            ok: true,
            tracks: expect.arrayContaining([expect.objectContaining({ id: 't0' }), expect.objectContaining({ id: 't19' })]),
            hasMore: true,
            nextCursor: '20',
        });
        expect(first.ok && first.tracks).toHaveLength(20);
        const second = await fetchUpstreamSearchTracks(QISHUI_BASE, '起风了', 20, '20', { fetchImpl });
        expect(second.ok && second.nextCursor).toBe('40');
    });

    it('reports 503 when no upstream is configured', async () => {
        const result = await fetchUpstreamSearchTracks(undefined, '起风了', 20, undefined, { fetchImpl: async () => jsonResponse({}) });
        expect(result).toEqual({ ok: false, status: 503, code: 'qishui_api_not_configured', message: expect.any(String) });
    });
});

describe('createQishuiSearchHandler', () => {
    it('answers a keyword search with parsed tracks, and an empty search with an empty page', async () => {
        const seen: Array<{ headers?: Record<string, string> }> = [];
        const handler = createQishuiSearchHandler({
            qishuiApiBase: QISHUI_BASE,
            fetchImpl: async (_url, init) => {
                seen.push({ headers: init?.headers });
                return jsonResponse(groupsBody);
            },
        });
        const res = createResponse();
        await handler({ method: 'GET', url: '/api/qishuiSearch?q=%E8%B5%B7%E9%A3%8E%E4%BA%86&limit=20', headers: { 'X-Qishui-Cookie': 'sessionid=abc' } }, res);
        expect(res.statusCode).toBe(200);
        expect(bodyOf(res).tracks.map((entry: { id: string }) => entry.id)).toEqual([TRACK_ID, '6817324313184569346']);
        // The bound Cookie the handler was handed is the Cookie the upstream is asked with.
        expect(seen[0].headers?.Cookie).toBe('sessionid=abc');

        const anonymousSeen: Array<{ headers?: Record<string, string> }> = [];
        const anonymousHandler = createQishuiSearchHandler({
            qishuiApiBase: QISHUI_BASE,
            fetchImpl: async (_url, init) => {
                anonymousSeen.push({ headers: init?.headers });
                return jsonResponse(groupsBody);
            },
        });
        const anonymousRes = createResponse();
        await anonymousHandler({ method: 'GET', url: '/api/qishuiSearch?q=%E8%B5%B7%E9%A3%8E%E4%BA%86', headers: {} }, anonymousRes);
        expect(anonymousRes.statusCode).toBe(200);
        expect(anonymousSeen[0].headers?.Cookie).toBeUndefined();

        const emptyHandler = createQishuiSearchHandler({
            qishuiApiBase: QISHUI_BASE,
            fetchImpl: async () => jsonResponse(emptyBody),
        });
        const emptyRes = createResponse();
        await emptyHandler({ method: 'GET', url: '/api/qishuiSearch?q=%E8%B5%B7%E9%A3%8E%E4%BA%86', headers: {} }, emptyRes);
        expect(emptyRes.statusCode).toBe(200);
        expect(bodyOf(emptyRes)).toEqual({ tracks: [], hasMore: false, nextCursor: '' });
    });

    it('rejects a missing keyword, a non-GET method, and a missing upstream', async () => {
        const handler = createQishuiSearchHandler({
            qishuiApiBase: QISHUI_BASE,
            fetchImpl: async () => jsonResponse(groupsBody),
        });
        const noQuery = createResponse();
        await handler({ method: 'GET', url: '/api/qishuiSearch', headers: {} }, noQuery);
        expect(noQuery.statusCode).toBe(400);
        const wrongMethod = createResponse();
        await handler({ method: 'POST', url: '/api/qishuiSearch?q=x', headers: {} }, wrongMethod);
        expect(wrongMethod.statusCode).toBe(405);
        const unconfigured = createQishuiSearchHandler({
            qishuiApiBase: undefined,
            fetchImpl: async () => jsonResponse(groupsBody),
        });
        const noBase = createResponse();
        await unconfigured({ method: 'GET', url: '/api/qishuiSearch?q=x', headers: {} }, noBase);
        expect(noBase.statusCode).toBe(503);
    });
});
