import { describe, expect, it } from 'vitest';

// test/unit/onlineMusic/qishuiRecommendServerless.test.ts
// The recommendation entry (`/api/qishuiRecommend`, api-ts/qishuiRecommend.ts +
// api-ts/_qishui.ts): recommended playlists and one playlist's tracks, with
// the upstream replaced by a double — never a real request. Fixtures follow
// the shapes the qishui-api normalizers hand out (see api-ts/_qishui.ts).

import { createQishuiClient } from '../../../api-ts/_qishui';
import { createQishuiRecommendHandler } from '../../../api-ts/qishuiRecommend';
import type { TrackFetch, TrackFetchResponse } from '../../../api-ts/track';

const QISHUI_BASE = 'https://qishui.example';
const PLAYLIST_ID = '7031086059618945038';
const TRACK_ID = '6817324313184569345';

const jsonResponse = (data: unknown, status = 200, url = 'http://localhost/'): TrackFetchResponse => ({
    ok: status < 400,
    status,
    url,
    json: async () => data,
    text: async () => JSON.stringify(data),
});

const recommendBody = {
    code: 0,
    message: 'ok',
    data: {
        playlists: [
            {
                id: PLAYLIST_ID,
                title: '晚安歌单',
                type: 0,
                description: '睡前听的歌',
                cover_url: 'https://cover.example/p.jpg',
                count_tracks: 42,
            },
            { id: '', title: '没有 id 的不算' },
        ],
        has_more: true,
        next_cursor: 'next-1',
        session_id: 'session-1',
    },
    trace_id: 'trace-1',
};

const detailBody = {
    code: 0,
    message: 'ok',
    data: {
        playlist: {
            id: PLAYLIST_ID,
            title: '晚安歌单',
            type: 0,
            description: '睡前听的歌',
            cover_url: 'https://cover.example/p.jpg',
            count_tracks: 42,
        },
        media_resources: [
            {
                id: 'r1',
                type: 'track',
                track: {
                    id: TRACK_ID,
                    name: '起风了',
                    duration: 322,
                    artists: [{ id: '6815467550739007489', name: '买辣椒也用券' }],
                    album: { id: '6817324312773543938', name: '起风了', cover_url: 'https://cover.example/a.jpg' },
                },
            },
            {
                id: 'r2',
                type: 'track',
                track: {
                    id: '6817324313184569346',
                    name: '毫秒计时的歌',
                    duration: 200000,
                    artists: [],
                },
            },
            { id: 'r3', type: 'track', track: { id: '', name: '没有 id 的不算' } },
        ],
        has_more: false,
        next_cursor: '',
    },
    trace_id: 'trace-2',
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

describe('fetchRecommendedPlaylists', () => {
    it('parses the upstream playlist cards and drops entries with no id', async () => {
        const calls: string[] = [];
        const fetchImpl: TrackFetch = async (url) => {
            calls.push(url);
            return jsonResponse(recommendBody);
        };
        const client = createQishuiClient({ base: QISHUI_BASE, fetchImpl });
        const result = await client.fetchRecommendedPlaylists(10, undefined);
        expect(calls[0]).toContain('/recommend/playlist?count=10');
        expect(result).toEqual({
            ok: true,
            playlists: [{
                id: PLAYLIST_ID,
                title: '晚安歌单',
                description: '睡前听的歌',
                coverUrl: 'https://cover.example/p.jpg',
                trackCount: 42,
                playlistType: 0,
            }],
            hasMore: true,
            nextCursor: 'next-1',
        });
    });

    it('maps upstream 401/403 to expired when a Cookie is bound, required when anonymous', async () => {
        const fetchImpl: TrackFetch = async () => jsonResponse({ code: 401, message: 'unauthorized' }, 401);
        const client = createQishuiClient({ base: QISHUI_BASE, fetchImpl });
        const withCookie = await client.fetchRecommendedPlaylists(10, undefined, { cookie: 'sessionid=abc' });
        expect(withCookie).toEqual({ ok: false, status: 401, code: 'qishui_auth_expired', message: 'Qishui login has expired' });
        const anonymous = await client.fetchRecommendedPlaylists(10, undefined);
        expect(anonymous).toEqual({ ok: false, status: 401, code: 'qishui_auth_required', message: 'Qishui login is required' });
    });

    it('reports 503 when no upstream is configured', async () => {
        const client = createQishuiClient({ base: undefined, fetchImpl: async () => jsonResponse({}) });
        const result = await client.fetchRecommendedPlaylists(10, undefined);
        expect(result).toEqual({ ok: false, status: 503, code: 'qishui_api_not_configured', message: expect.any(String) });
    });

    it('appends the image template suffix a Luna CDN cover needs', async () => {
        const body = {
            code: 0,
            data: {
                playlists: [
                    {
                        id: '1',
                        title: 'Douyin image object',
                        url_cover: {
                            uri: 'ies-music/cover.jpg',
                            urls: ['https://p3-luna.douyinpic.com/img/'],
                            template_prefix: 'tplv-b829550vbb',
                        },
                    },
                    {
                        id: '2',
                        title: 'Top-level string, template only in nested raw',
                        cover_url: 'https://p3-luna.douyinpic.com/img/ies-music/other.jpg',
                        raw: { url_cover: { template_prefix: 'tplv-b829550vbb' } },
                    },
                    {
                        id: '3',
                        title: 'Already suffixed',
                        cover_url: 'https://p3-luna.douyinpic.com/img/ies-music/done.jpg~tplv-b829550vbb-image.image',
                        raw: { url_cover: { template_prefix: 'tplv-b829550vbb' } },
                    },
                    {
                        id: '4',
                        title: 'No template anywhere',
                        cover_url: 'https://cover.example/plain.jpg',
                    },
                ],
                has_more: false,
                next_cursor: '',
            },
        };
        const fetchImpl: TrackFetch = async () => jsonResponse(body);
        const client = createQishuiClient({ base: QISHUI_BASE, fetchImpl });
        const result = await client.fetchRecommendedPlaylists(10, undefined);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.playlists.map(entry => entry.coverUrl)).toEqual([
            'https://p3-luna.douyinpic.com/img/ies-music/cover.jpg~tplv-b829550vbb-image.image',
            'https://p3-luna.douyinpic.com/img/ies-music/other.jpg~tplv-b829550vbb-image.image',
            'https://p3-luna.douyinpic.com/img/ies-music/done.jpg~tplv-b829550vbb-image.image',
            'https://cover.example/plain.jpg',
        ]);
    });
});

describe('fetchPlaylistDetail', () => {
    it('parses the playlist meta and its tracks, seconds and milliseconds both read as lengths', async () => {
        const calls: string[] = [];
        const fetchImpl: TrackFetch = async (url) => {
            calls.push(url);
            return jsonResponse(detailBody);
        };
        const client = createQishuiClient({ base: QISHUI_BASE, fetchImpl });
        const result = await client.fetchPlaylistDetail(PLAYLIST_ID, 20, undefined);
        expect(calls[0]).toContain(`/playlist/detail?playlist_id=${PLAYLIST_ID}`);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.playlist?.title).toBe('晚安歌单');
        expect(result.tracks).toHaveLength(2);
        expect(result.tracks[0]).toEqual({
            id: TRACK_ID,
            name: '起风了',
            durationMs: 322000,
            artists: [{ id: '6815467550739007489', name: '买辣椒也用券' }],
            album: { id: '6817324312773543938', name: '起风了', coverUrl: 'https://cover.example/a.jpg' },
        });
        expect(result.tracks[1]?.durationMs).toBe(200000);
        expect(result.hasMore).toBe(false);
    });

    it('rejects a non-numeric playlist id before any request', async () => {
        const calls: string[] = [];
        const fetchImpl: TrackFetch = async (url) => {
            calls.push(url);
            return jsonResponse(detailBody);
        };
        const client = createQishuiClient({ base: QISHUI_BASE, fetchImpl });
        const result = await client.fetchPlaylistDetail('not-a-number', 20, undefined);
        expect(calls).toHaveLength(0);
        expect(result).toEqual({ ok: false, status: 400, code: 'invalid_request', message: expect.any(String) });
    });

    it('reads hasMore from raw when the fork drops the top-level flag', async () => {
        // The live fork's normalizePlaylistDetail returns has_more only inside
        // raw (verified 2026-12-05): a detail body without a top-level flag
        // must still page forward.
        const body = {
            ...detailBody,
            data: { ...detailBody.data, has_more: undefined, raw: { has_more: true }, next_cursor: 'c2' },
        };
        const fetchImpl: TrackFetch = async () => jsonResponse(body);
        const client = createQishuiClient({ base: QISHUI_BASE, fetchImpl });
        const result = await client.fetchPlaylistDetail(PLAYLIST_ID, 20, undefined);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.hasMore).toBe(true);
        expect(result.nextCursor).toBe('c2');
    });

    it('suffices album covers with the playlist template when albums carry no template of their own', async () => {
        // Live album shape 2026-12-05: {id, name, cover_url, release_date} —
        // no url_cover, no raw — so the album template can only come from the
        // playlist's own raw.url_cover.
        const body = {
            code: 0,
            data: {
                playlist: {
                    id: PLAYLIST_ID,
                    title: '晚安歌单',
                    cover_url: 'https://p3-luna.douyinpic.com/img/ies-music/list.jpg',
                    raw: { url_cover: { template_prefix: 'tplv-b829550vbb' } },
                },
                media_resources: [
                    {
                        id: 'r1',
                        type: 'track',
                        track: {
                            id: TRACK_ID,
                            name: '起风了',
                            duration: 322,
                            artists: [],
                            album: {
                                id: '6817324312773543938',
                                name: '起风了',
                                cover_url: 'https://p3-luna.douyinpic.com/img/tos-cn-v-2774c002/okgAbEdDrBAerDH4CDBUAUOBFAdIQIfZot6ALi',
                            },
                        },
                    },
                ],
                has_more: false,
                next_cursor: '',
            },
        };
        const fetchImpl: TrackFetch = async () => jsonResponse(body);
        const client = createQishuiClient({ base: QISHUI_BASE, fetchImpl });
        const result = await client.fetchPlaylistDetail(PLAYLIST_ID, 20, undefined);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.playlist?.coverUrl).toBe(
            'https://p3-luna.douyinpic.com/img/ies-music/list.jpg~tplv-b829550vbb-image.image',
        );
        expect(result.tracks[0]?.album?.coverUrl).toBe(
            'https://p3-luna.douyinpic.com/img/tos-cn-v-2774c002/okgAbEdDrBAerDH4CDBUAUOBFAdIQIfZot6ALi~tplv-b829550vbb-image.image',
        );
    });

    it('reports an unknown playlist as 404, upstream and empty alike', async () => {
        const fetchImpl: TrackFetch = async () => jsonResponse({ code: 404, message: 'not found' }, 404);
        const client = createQishuiClient({ base: QISHUI_BASE, fetchImpl });
        const upstream404 = await client.fetchPlaylistDetail(PLAYLIST_ID, 20, undefined);
        expect(upstream404).toEqual({ ok: false, status: 404, code: 'playlist_not_found', message: 'No such playlist on Qishui' });

        const emptyFetch: TrackFetch = async () => jsonResponse({ code: 0, data: { playlist: null, media_resources: [] } });
        const emptyClient = createQishuiClient({ base: QISHUI_BASE, fetchImpl: emptyFetch });
        const empty = await emptyClient.fetchPlaylistDetail(PLAYLIST_ID, 20, undefined);
        expect(empty).toEqual({ ok: false, status: 404, code: 'playlist_not_found', message: 'No such playlist on Qishui' });
    });
});

describe('createQishuiRecommendHandler', () => {
    const handlerFetch: TrackFetch = async (url) => {
        if (url.startsWith(`${QISHUI_BASE}/recommend/playlist`)) return jsonResponse(recommendBody);
        if (url.startsWith(`${QISHUI_BASE}/playlist/detail`)) return jsonResponse(detailBody);
        return jsonResponse({}, 404);
    };

    it('lists recommended playlists', async () => {
        const handler = createQishuiRecommendHandler({ fetchImpl: handlerFetch, qishuiApiBase: QISHUI_BASE });
        const res = createResponse();
        await handler({ method: 'GET', url: '/api/qishuiRecommend?count=10', headers: {} }, res);
        expect(res.statusCode).toBe(200);
        expect(bodyOf(res).playlists).toHaveLength(1);
        expect(bodyOf(res).nextCursor).toBe('next-1');
    });

    it('reads one playlist detail', async () => {
        const handler = createQishuiRecommendHandler({ fetchImpl: handlerFetch, qishuiApiBase: QISHUI_BASE });
        const res = createResponse();
        await handler({ method: 'GET', url: `/api/qishuiRecommend?playlistId=${PLAYLIST_ID}&count=20`, headers: {} }, res);
        expect(res.statusCode).toBe(200);
        expect(bodyOf(res).playlist.id).toBe(PLAYLIST_ID);
        expect(bodyOf(res).tracks).toHaveLength(2);
    });

    it('rejects a non-numeric playlist id with 400 and other methods with 405', async () => {
        const handler = createQishuiRecommendHandler({ fetchImpl: handlerFetch, qishuiApiBase: QISHUI_BASE });
        const badId = createResponse();
        await handler({ method: 'GET', url: '/api/qishuiRecommend?playlistId=abc', headers: {} }, badId);
        expect(badId.statusCode).toBe(400);
        expect(bodyOf(badId).error).toBe('invalid_request');
        const post = createResponse();
        await handler({ method: 'POST', url: '/api/qishuiRecommend', headers: {} }, post);
        expect(post.statusCode).toBe(405);
    });

    it('reports 503 when no upstream is configured', async () => {
        const handler = createQishuiRecommendHandler({ fetchImpl: handlerFetch, qishuiApiBase: '' });
        const res = createResponse();
        await handler({ method: 'GET', url: '/api/qishuiRecommend', headers: {} }, res);
        expect(res.statusCode).toBe(503);
        expect(bodyOf(res).error).toBe('qishui_api_not_configured');
    });

    it('passes an upstream 401 through as the expired-credential code when a Cookie is bound', async () => {
        const authFetch: TrackFetch = async () => jsonResponse({ code: 401, message: 'unauthorized' }, 401);
        const handler = createQishuiRecommendHandler({ fetchImpl: authFetch, qishuiApiBase: QISHUI_BASE });
        const res = createResponse();
        await handler({ method: 'GET', url: '/api/qishuiRecommend', headers: { 'X-Qishui-Cookie': 'sessionid=abc' } }, res);
        expect(res.statusCode).toBe(401);
        expect(bodyOf(res).error).toBe('qishui_auth_expired');
    });
});
