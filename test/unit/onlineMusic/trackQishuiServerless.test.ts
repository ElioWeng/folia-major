import { afterEach, describe, expect, it, vi } from 'vitest';

// test/unit/onlineMusic/trackQishuiServerless.test.ts
// Vercel 曲目聚合入口的汽水音乐分支（api-ts/track.ts + api-ts/_qishui.ts）：
// 分享解析、视频分享分支、加密判定、未配置。上游一律用替身代替，
// 绝不发真实请求；夹具照 2026-12-04 本地实测的响应形状写（音频地址已脱敏）。

import { createQishuiClient, parseQishuiLandingUrl, resolveQishuiApiBase } from '../../../api-ts/_qishui';
import { createTrackHandler } from '../../../api-ts/track';
import type { TrackFetch, TrackFetchResponse, TrackHttpRequest, TrackHttpResponse } from '../../../api-ts/track';

const QISHUI_BASE = 'https://qishui.example';
const SHORT_LINK = 'https://qishui.douyin.com/s/i48yARTo/';
const LANDING_VIDEO = 'https://music.douyin.com/qishui/share/ugc_video?ugc_video_id=7676169824134275304';
const TRACK_ID = '6817324313184569345';

const createResponse = (): TrackHttpResponse & { statusCode: number; headers: Record<string, string | string[]>; bodyText: string } => {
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

const jsonResponse = (data: unknown, url = 'http://localhost/'): TrackFetchResponse => ({
    ok: true,
    status: 200,
    url,
    json: async () => data,
    text: async () => JSON.stringify(data),
});

const qishuiDetail = {
    code: 0,
    data: {
        track_id: TRACK_ID,
        name: '起风了',
        artists: [{ id: '6815467550739007489', name: '买辣椒也用券' }],
        album: { id: '6817324312773543938', name: '起风了' },
        audio_url: 'https://v3-luna.douyinvod.example/audio.mp4?a=1&mime_type=audio_mp4',
        lyric: '[25810,2810]<0,370,0>这<600,310,0>一',
        // Live shape 2026-12-05 (local qishui-api, anonymous): the full length
        // and the preview marker live only in raw — the served audio is the
        // 60-second preview (media_id == preview.vid), not the full track.
        raw: {
            seo_track: {
                track: {
                    duration: 325868,
                    vid: 'v10ad6aa0000c0ffplfkgcg6t3sb0vhg',
                    preview: { duration: 60047, vid: 'v10ad6g50000d3nl1tfog65ogcko95qg' },
                },
            },
            track_player: { media_id: 'v10ad6g50000d3nl1tfog65ogcko95qg' },
        },
    },
};

// Same upstream shape, but the served audio is the full track: media_id is
// the full vid even though a preview object is present (南来北往 · 花粥,
// track 7037392736646858766, live 2026-12-05).
const qishuiDetailFullTrack = {
    code: 0,
    data: {
        ...qishuiDetail.data,
        track_id: '7037392736646858766',
        name: '南来北往',
        artists: [{ id: '7037392736646858767', name: '花粥' }],
        album: { id: '7037392736646858768', name: '南来北往' },
        raw: {
            seo_track: {
                track: {
                    duration: 181342,
                    vid: 'v03ad6g10000cdvm0ojc77u63604poog',
                    preview: { duration: 30047, vid: 'v02ad6g10000cbfl4orc77u29gi5fvug' },
                },
            },
            track_player: { media_id: 'v03ad6g10000cdvm0ojc77u63604poog' },
        },
    },
};

const qishuiLyric = {
    code: 0,
    data: {
        lrc: '[25810,2810]<0,370,0>这<600,310,0>一<910,300,0>路\n[29010,2570]<0,370,0>顺<600,330,0>着',
        lines: [],
    },
};

const qishuiAudioInfo = {
    code: 0,
    data: {
        track_id: TRACK_ID,
        audio_url: 'https://v11-luna.douyinvod.example/audio.mp4?a=1&mime_type=audio_mp4',
        has_audio_url: true,
        spade_a: '',
        has_spade_a: false,
        play_auth: null,
    },
};

interface QishuiFakeOptions {
    shareIds?: { track_id: string; video_id: string; playlist_id: string };
    audioInfo?: Record<string, unknown>;
    audioInfoThrows?: boolean;
    detail?: Record<string, unknown>;
    detailStatus?: number;
    lyric?: Record<string, unknown>;
    lyricStatus?: number;
}

const createQishuiFetch = (options: QishuiFakeOptions = {}): { fetchImpl: TrackFetch; calls: string[]; inits: Array<{ signal?: AbortSignal; headers?: Record<string, string> }> } => {
    const calls: string[] = [];
    const inits: Array<{ signal?: AbortSignal; headers?: Record<string, string> }> = [];
    const fetchImpl: TrackFetch = async (url, init) => {
        calls.push(url);
        inits.push(init ?? {});
        if (url.startsWith(`${QISHUI_BASE}/share/resolve`)) {
            return jsonResponse({
                code: 0,
                data: {
                    ids: options.shareIds ?? { track_id: '', video_id: '', playlist_id: '' },
                    resource_types: [],
                    primary_type: '',
                },
            });
        }
        if (url.startsWith(`${QISHUI_BASE}/song/detail`)) {
            const response = jsonResponse(options.detail ?? qishuiDetail);
            return options.detailStatus !== undefined
                ? { ...response, status: options.detailStatus, ok: options.detailStatus < 400 }
                : response;
        }
        if (url.startsWith(`${QISHUI_BASE}/lyric`)) {
            const response = jsonResponse(options.lyric ?? qishuiLyric);
            return options.lyricStatus !== undefined
                ? { ...response, status: options.lyricStatus, ok: options.lyricStatus < 400 }
                : response;
        }
        if (url.startsWith(`${QISHUI_BASE}/audio/info`)) {
            if (options.audioInfoThrows) {
                throw new Error('audio info down');
            }
            return jsonResponse(options.audioInfo ? { code: 0, data: options.audioInfo } : qishuiAudioInfo);
        }
        if (url === SHORT_LINK) {
            // 跟随跳转：只读最终 URL，不读页面内容。
            return jsonResponse({}, LANDING_VIDEO);
        }
        throw new Error(`unexpected upstream url: ${url}`);
    };
    return { fetchImpl, calls, inits };
};

const run = async (
    req: TrackHttpRequest,
    fetchImpl: TrackFetch,
    qishuiApiBase: string | undefined = QISHUI_BASE,
    extra: { timeoutMs?: number } = {},
): Promise<{ res: ReturnType<typeof createResponse>; body: any }> => {
    const res = createResponse();
    await createTrackHandler({
        fetchImpl,
        neteaseApiBase: 'https://netease.example',
        qishuiApiBase,
        timeoutMs: extra.timeoutMs,
        now: () => 1700000000000,
    })(req, res);
    return { res, body: bodyOf(res) };
};

// token 只走服务端环境变量：测试用 stubEnv 注入，跑完恢复。
afterEach(() => { vi.unstubAllEnvs(); });

describe('resolveQishuiApiBase', () => {
    it('accepts an absolute http(s) address and rejects anything else', () => {
        expect(resolveQishuiApiBase('https://qishui.example/')).toBe('https://qishui.example');
        expect(resolveQishuiApiBase('http://localhost:3300')).toBe('http://localhost:3300');
        expect(resolveQishuiApiBase('/api/qishui')).toBeUndefined();
        expect(resolveQishuiApiBase('')).toBeUndefined();
        expect(resolveQishuiApiBase(undefined)).toBeUndefined();
    });
});

describe('parseQishuiLandingUrl', () => {
    it('reads a video share id', () => {
        expect(parseQishuiLandingUrl(LANDING_VIDEO)).toEqual({ kind: 'video', videoId: '7676169824134275304' });
    });

    it('reads a track id when present', () => {
        expect(parseQishuiLandingUrl('https://music.douyin.com/qishui/share/?track_id=123'))
            .toEqual({ kind: 'track', trackId: '123' });
    });

    it('returns unknown for anything else', () => {
        expect(parseQishuiLandingUrl('https://music.douyin.com/qishui/share/?foo=1')).toEqual({ kind: 'unknown' });
        expect(parseQishuiLandingUrl('not a url')).toEqual({ kind: 'unknown' });
    });
});

describe('track handler: Qishui share links', () => {
    it('answers a video share with 422 video_share_no_track, never a fabricated track', async () => {
        const { fetchImpl } = createQishuiFetch();
        const { res, body } = await run(
            { method: 'GET', url: `/api/track?shareUrl=${encodeURIComponent(SHORT_LINK)}` },
            fetchImpl,
        );
        expect(res.statusCode).toBe(422);
        expect(body.error).toBe('video_share_no_track');
        expect(body.videoId).toBe('7676169824134275304');
        expect(body).not.toHaveProperty('trackId');
    });

    it('follows /share/resolve when it already names a track (no redirect fetch)', async () => {
        const { fetchImpl, calls } = createQishuiFetch({
            shareIds: { track_id: TRACK_ID, video_id: '', playlist_id: '' },
        });
        const { res, body } = await run(
            { method: 'GET', url: `/api/track?shareUrl=${encodeURIComponent(SHORT_LINK)}` },
            fetchImpl,
        );
        expect(res.statusCode).toBe(200);
        expect(body.title).toBe('起风了');
        expect(calls.some(url => url === SHORT_LINK)).toBe(false);
    });
});

describe('track handler: Qishui track', () => {
    it('aggregates detail + lyric + audio info, marking the served 60-second preview as a preview', async () => {
        const { fetchImpl } = createQishuiFetch();
        const { res, body } = await run(
            { method: 'GET', url: `/api/track?provider=qishui&id=${TRACK_ID}` },
            fetchImpl,
        );
        expect(res.statusCode).toBe(200);
        expect(body.providerId).toBe('qishui');
        expect(body.trackId).toBe(TRACK_ID);
        expect(body.title).toBe('起风了');
        expect(body.artist).toBe('买辣椒也用券');
        expect(body.audioUrl).toContain('douyinvod.example');
        // The served audio is the 60-second preview (media_id == preview.vid),
        // while the full track is 325868ms: the payload must say so honestly,
        // and the player shows the trial notice instead of a full track.
        expect(body.durationMs).toBe(325868);
        expect(body.preview).toBe(true);
        expect(body.lyrics.lyricFormat).toBe('luna');
        expect(body.lyrics.lrc).toContain('[25810,2810]<0,370,0>');
    });

    it('marks a full track as not a preview even when the upstream carries a preview object', async () => {
        const { fetchImpl } = createQishuiFetch({ detail: qishuiDetailFullTrack });
        const { res, body } = await run(
            { method: 'GET', url: '/api/track?provider=qishui&id=7037392736646858766' },
            fetchImpl,
        );
        expect(res.statusCode).toBe(200);
        expect(body.title).toBe('南来北往');
        expect(body.durationMs).toBe(181342);
        expect(body.preview).toBe(false);
    });

    it('reports durationMs 0 and no preview when the upstream detail carries no raw block', async () => {
        const { fetchImpl } = createQishuiFetch({
            detail: { ...qishuiDetail, data: { ...qishuiDetail.data, raw: undefined } },
        });
        const { res, body } = await run(
            { method: 'GET', url: `/api/track?provider=qishui&id=${TRACK_ID}` },
            fetchImpl,
        );
        expect(res.statusCode).toBe(200);
        expect(body.durationMs).toBe(0);
        expect(body.preview).toBe(false);
    });

    it('reads a string duration the same as a number', async () => {
        const { fetchImpl } = createQishuiFetch({
            detail: {
                ...qishuiDetail,
                data: {
                    ...qishuiDetail.data,
                    raw: {
                        seo_track: { track: { duration: '325868', vid: 'v-full', preview: { duration: 60047, vid: 'v-prev' } } },
                        track_player: { media_id: 'v-prev' },
                    },
                },
            },
        });
        const { res, body } = await run(
            { method: 'GET', url: `/api/track?provider=qishui&id=${TRACK_ID}` },
            fetchImpl,
        );
        expect(res.statusCode).toBe(200);
        expect(body.durationMs).toBe(325868);
        expect(body.preview).toBe(true);
    });

    it('judges a preview by the served file length when no media_id is served', async () => {
        // Real upstream shape: video_model is a JSON string carrying
        // video_duration in seconds (verified live 2026-12-05).
        const detailWithVideoDuration = (videoDuration: number, asString = true) => ({
            ...qishuiDetail,
            data: {
                ...qishuiDetail.data,
                raw: {
                    seo_track: { track: { duration: 325868, vid: 'v-full', preview: { duration: 60047, vid: 'v-prev' } } },
                    track_player: { video_model: asString ? JSON.stringify({ video_duration: videoDuration }) : { video_duration: videoDuration } },
                },
            },
        });
        const preview = await run(
            { method: 'GET', url: `/api/track?provider=qishui&id=${TRACK_ID}` },
            createQishuiFetch({ detail: detailWithVideoDuration(60.001) }).fetchImpl,
        );
        expect(preview.res.statusCode).toBe(200);
        expect(preview.body.preview).toBe(true);
        const full = await run(
            { method: 'GET', url: `/api/track?provider=qishui&id=${TRACK_ID}` },
            createQishuiFetch({ detail: detailWithVideoDuration(325.9) }).fetchImpl,
        );
        expect(full.res.statusCode).toBe(200);
        expect(full.body.preview).toBe(false);
        const objectForm = await run(
            { method: 'GET', url: `/api/track?provider=qishui&id=${TRACK_ID}` },
            createQishuiFetch({ detail: detailWithVideoDuration(60.001, false) }).fetchImpl,
        );
        expect(objectForm.body.preview).toBe(true);
        const brokenJson = await run(
            { method: 'GET', url: `/api/track?provider=qishui&id=${TRACK_ID}` },
            createQishuiFetch({
                detail: {
                    ...qishuiDetail,
                    data: {
                        ...qishuiDetail.data,
                        raw: {
                            seo_track: { track: { duration: 325868, vid: 'v-full', preview: { duration: 60047, vid: 'v-prev' } } },
                            track_player: { video_model: '{not json' },
                        },
                    },
                },
            }).fetchImpl,
        );
        expect(brokenJson.res.statusCode).toBe(200);
        // Unparseable video_model falls through to the duration comparison.
        expect(brokenJson.body.preview).toBe(true);
    });

    it('judges a preview by the served vid even when the preview object is missing', async () => {
        const { fetchImpl } = createQishuiFetch({
            detail: {
                ...qishuiDetail,
                data: {
                    ...qishuiDetail.data,
                    raw: {
                        seo_track: { track: { duration: 200000, vid: 'v-full' } },
                        track_player: { media_id: 'v-something-else' },
                    },
                },
            },
        });
        const { res, body } = await run(
            { method: 'GET', url: `/api/track?provider=qishui&id=${TRACK_ID}` },
            fetchImpl,
        );
        expect(res.statusCode).toBe(200);
        expect(body.preview).toBe(true);
    });

    it('calls a 60-second trial of a 65-second song a preview, not a full track', async () => {
        const { fetchImpl } = createQishuiFetch({
            detail: {
                ...qishuiDetail,
                data: {
                    ...qishuiDetail.data,
                    raw: {
                        seo_track: { track: { duration: 65000, vid: 'v-full', preview: { duration: 60000, vid: 'v-prev' } } },
                        track_player: {},
                    },
                },
            },
        });
        const { res, body } = await run(
            { method: 'GET', url: `/api/track?provider=qishui&id=${TRACK_ID}` },
            fetchImpl,
        );
        expect(res.statusCode).toBe(200);
        expect(body.durationMs).toBe(65000);
        expect(body.preview).toBe(true);
    });

    it('passes the preview start offset through as clipStartMs, only for previews', async () => {
        const detailWithStart = {
            ...qishuiDetail,
            data: {
                ...qishuiDetail.data,
                raw: {
                    seo_track: { track: { duration: 226813, vid: 'v-full', preview: { duration: 30001, vid: 'v-prev', start: 35520 } } },
                    track_player: { media_id: 'v-prev' },
                },
            },
        };
        const { fetchImpl } = createQishuiFetch({ detail: detailWithStart });
        const { res, body } = await run(
            { method: 'GET', url: `/api/track?provider=qishui&id=${TRACK_ID}` },
            fetchImpl,
        );
        expect(res.statusCode).toBe(200);
        expect(body.preview).toBe(true);
        expect(body.clipStartMs).toBe(35520);
        const full = await run(
            { method: 'GET', url: '/api/track?provider=qishui&id=7037392736646858766' },
            createQishuiFetch({ detail: qishuiDetailFullTrack }).fetchImpl,
        );
        expect(full.body.preview).toBe(false);
        expect(full.body).not.toHaveProperty('clipStartMs');
    });

    it('fails an encrypted track with 422 track_encrypted, never decrypting', async () => {
        const { fetchImpl, calls } = createQishuiFetch({
            audioInfo: {
                track_id: TRACK_ID,
                audio_url: 'https://v11-luna.douyinvod.example/audio.mp4',
                has_audio_url: true,
                spade_a: 'encrypted-blob',
                has_spade_a: true,
                play_auth: null,
            },
        });
        const { res, body } = await run(
            { method: 'GET', url: `/api/track?provider=qishui&id=${TRACK_ID}` },
            fetchImpl,
        );
        expect(res.statusCode).toBe(422);
        expect(body.error).toBe('track_encrypted');
        expect(calls.some(url => url.includes('/decrypt') || url.includes('/download') || url.includes('/media/player'))).toBe(false);
    });

    it('maps an empty-name track to 404', async () => {
        const { fetchImpl } = createQishuiFetch({
            detail: { code: 0, data: { track_id: '1', name: '', artists: [], album: null, audio_url: '', lyric: '' } },
        });
        const { res, body } = await run(
            { method: 'GET', url: '/api/track?provider=qishui&id=1' },
            fetchImpl,
        );
        expect(res.statusCode).toBe(404);
        expect(body.error).toBe('track_not_found');
    });

    it('returns audioUrl null when there is no audio, without claiming a preview', async () => {
        const { fetchImpl } = createQishuiFetch({
            audioInfo: {
                track_id: TRACK_ID,
                audio_url: '',
                has_audio_url: false,
                spade_a: '',
                has_spade_a: false,
                play_auth: null,
            },
            detail: { ...qishuiDetail, data: { ...qishuiDetail.data, audio_url: '' } },
        });
        const { res, body } = await run(
            { method: 'GET', url: `/api/track?provider=qishui&id=${TRACK_ID}` },
            fetchImpl,
        );
        expect(res.statusCode).toBe(200);
        expect(body.audioUrl).toBeNull();
        expect(body.preview).toBe(false);
    });

    it('fails with 502 when the audio check itself fails, never falling back to the detail link', async () => {
        const { fetchImpl } = createQishuiFetch({ audioInfoThrows: true });
        const { res, body } = await run(
            { method: 'GET', url: `/api/track?provider=qishui&id=${TRACK_ID}` },
            fetchImpl,
        );
        expect(res.statusCode).toBe(502);
        expect(body.error).toBe('upstream_failed');
        expect(body.audioUrl).toBeUndefined();
    });

    it('does not fall back to the detail link when the audio check says there is no audio', async () => {
        const { fetchImpl } = createQishuiFetch({
            audioInfo: {
                track_id: TRACK_ID,
                audio_url: '',
                has_audio_url: false,
                spade_a: '',
                has_spade_a: false,
                play_auth: null,
            },
        });
        const { res, body } = await run(
            { method: 'GET', url: `/api/track?provider=qishui&id=${TRACK_ID}` },
            fetchImpl,
        );
        expect(res.statusCode).toBe(200);
        expect(body.audioUrl).toBeNull();
        expect(body.preview).toBe(false);
    });

    it('answers 503 when QISHUI_API_BASE is not set', async () => {
        const { fetchImpl, calls } = createQishuiFetch();
        const { res, body } = await run(
            { method: 'GET', url: `/api/track?provider=qishui&id=${TRACK_ID}` },
            fetchImpl,
            '',
        );
        expect(res.statusCode).toBe(503);
        expect(body.error).toBe('qishui_api_not_configured');
        expect(calls).toEqual([]);
    });

    it('returns 503 without any upstream call when the client itself has no base', async () => {
        const result = await createQishuiClient({}).fetchTrack(TRACK_ID);
        expect(result).toEqual({
            ok: false,
            status: 503,
            code: 'qishui_api_not_configured',
            message: 'QISHUI_API_BASE is not set: no qishui-api is reachable from this deployment',
        });
    });
});

describe('track handler: Qishui token header', () => {
    it('sends X-Qishui-Token on every upstream call when a token is set', async () => {
        vi.stubEnv('QISHUI_API_TOKEN', 'test-token');
        const { fetchImpl, inits } = createQishuiFetch({
            shareIds: { track_id: TRACK_ID, video_id: '', playlist_id: '' },
        });
        const { res } = await run(
            { method: 'GET', url: `/api/track?shareUrl=${encodeURIComponent(SHORT_LINK)}` },
            fetchImpl,
        );
        expect(res.statusCode).toBe(200);
        // 分享解析与取曲目的上游调用都带头。
        expect(inits.length).toBeGreaterThan(0);
        for (const init of inits) {
            expect(init.headers?.['X-Qishui-Token']).toBe('test-token');
        }
    });

    it('sends no token header when no token is set', async () => {
        vi.stubEnv('QISHUI_API_TOKEN', '');
        const { fetchImpl, inits } = createQishuiFetch();
        const { res } = await run(
            { method: 'GET', url: `/api/track?provider=qishui&id=${TRACK_ID}` },
            fetchImpl,
        );
        expect(res.statusCode).toBe(200);
        expect(inits.length).toBeGreaterThan(0);
        for (const init of inits) {
            expect(init.headers).toBeUndefined();
        }
    });

    it('treats a blank token as unset', async () => {
        vi.stubEnv('QISHUI_API_TOKEN', '   ');
        const { fetchImpl, inits } = createQishuiFetch();
        const { res } = await run(
            { method: 'GET', url: `/api/track?provider=qishui&id=${TRACK_ID}` },
            fetchImpl,
        );
        expect(res.statusCode).toBe(200);
        for (const init of inits) {
            expect(init.headers).toBeUndefined();
        }
    });
});

describe('track handler: Qishui cookie binding', () => {
    it('forwards a bound cookie as the upstream Cookie header, keeping the token header', async () => {
        vi.stubEnv('QISHUI_API_TOKEN', 'test-token');
        const { fetchImpl, inits } = createQishuiFetch();
        const { res, body } = await run(
            {
                method: 'GET',
                url: `/api/track?provider=qishui&id=${TRACK_ID}`,
                headers: { 'X-Qishui-Cookie': 'sessionid=abcdef1234' },
            },
            fetchImpl,
        );
        expect(res.statusCode).toBe(200);
        expect(body.title).toBe('起风了');
        expect(inits.length).toBeGreaterThan(0);
        for (const init of inits) {
            expect(init.headers?.Cookie).toBe('sessionid=abcdef1234');
            expect(init.headers?.['X-Qishui-Token']).toBe('test-token');
        }
    });

    it('reads the cookie header whatever its casing', async () => {
        const { fetchImpl, inits } = createQishuiFetch();
        const { res } = await run(
            {
                method: 'GET',
                url: `/api/track?provider=qishui&id=${TRACK_ID}`,
                headers: { 'x-qishui-cookie': 'sessionid=abcdef1234' },
            },
            fetchImpl,
        );
        expect(res.statusCode).toBe(200);
        expect(inits.length).toBeGreaterThan(0);
        for (const init of inits) {
            expect(init.headers?.Cookie).toBe('sessionid=abcdef1234');
        }
    });

    it('sends no Cookie header upstream when nothing is bound', async () => {
        const { fetchImpl, inits } = createQishuiFetch();
        const { res } = await run(
            { method: 'GET', url: `/api/track?provider=qishui&id=${TRACK_ID}` },
            fetchImpl,
        );
        expect(res.statusCode).toBe(200);
        for (const init of inits) {
            expect(init.headers?.Cookie).toBeUndefined();
        }
    });

    it('answers an upstream 401 with qishui_auth_expired, never a generic failure', async () => {
        const { fetchImpl } = createQishuiFetch({ detailStatus: 401 });
        const { res, body } = await run(
            {
                method: 'GET',
                url: `/api/track?provider=qishui&id=${TRACK_ID}`,
                headers: { 'X-Qishui-Cookie': 'sessionid=expired' },
            },
            fetchImpl,
        );
        expect(res.statusCode).toBe(401);
        expect(body.error).toBe('qishui_auth_expired');
        expect(body).not.toHaveProperty('trackId');
    });

    it('answers an anonymous upstream 401 with qishui_auth_required, never auth expired', async () => {
        const { fetchImpl } = createQishuiFetch({ detailStatus: 401 });
        const { res, body } = await run(
            {
                method: 'GET',
                url: `/api/track?provider=qishui&id=${TRACK_ID}`,
            },
            fetchImpl,
        );
        expect(res.statusCode).toBe(401);
        expect(body.error).toBe('qishui_auth_required');
        expect(body).not.toHaveProperty('trackId');
    });

    it('still returns the track when only the lyric call answers 403, with the inline lyric as fallback', async () => {
        const { fetchImpl } = createQishuiFetch({
            lyricStatus: 403,
            lyric: { code: 403, message: 'login required' },
        });
        const { res, body } = await run(
            {
                method: 'GET',
                url: `/api/track?provider=qishui&id=${TRACK_ID}`,
            },
            fetchImpl,
        );
        expect(res.statusCode).toBe(200);
        expect(body.title).toBe('起风了');
        expect(body.audioUrl).toContain('douyinvod.example');
        expect(body.lyrics.lrc).toContain('[25810,2810]<0,370,0>');
    });

    it('still returns the track when only the lyric call answers 403 with a bound cookie', async () => {
        const { fetchImpl } = createQishuiFetch({
            lyricStatus: 403,
            lyric: { code: 403, message: 'login required' },
        });
        const { res, body } = await run(
            {
                method: 'GET',
                url: `/api/track?provider=qishui&id=${TRACK_ID}`,
                headers: { 'X-Qishui-Cookie': 'sessionid=abcdef1234' },
            },
            fetchImpl,
        );
        expect(res.statusCode).toBe(200);
        expect(body.title).toBe('起风了');
    });
});

describe('track handler: Qishui timeout', () => {
    it('answers 504 upstream_timeout when the upstream never answers', async () => {
        const hangingFetch: TrackFetch = async (_url, init) => {
            await new Promise<never>((_resolve, reject) => {
                init?.signal?.addEventListener('abort', () => {
                    const error = new Error('The operation was aborted');
                    error.name = 'AbortError';
                    reject(error);
                });
            });
            throw new Error('unreachable');
        };
        const { res, body } = await run(
            { method: 'GET', url: `/api/track?provider=qishui&id=${TRACK_ID}` },
            hangingFetch,
            QISHUI_BASE,
            { timeoutMs: 30 },
        );
        expect(res.statusCode).toBe(504);
        expect(body.error).toBe('upstream_timeout');
    });
});
