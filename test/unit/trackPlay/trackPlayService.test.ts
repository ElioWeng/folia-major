import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// test/unit/trackPlay/trackPlayService.test.ts
// The browser side of `/api/track`: share-text extraction, wire mapping
// (including Luna lyrics), and the cache-first resolve.

import { appDatabase } from '../../../src/services/appDatabase';
import { writeCachedTrack } from '../../../src/services/repositories/trackCacheRepository';
import {
    TRACK_AUDIO_URL_MAX_AGE_MS,
    extractShareTarget,
    mapWireToPayload,
    resolveTrackPlay,
    resolveTrackPlayDetailed,
    resolveTrackShare,
    trackPlayPayloadToSongResult,
} from '../../../src/services/trackPlayService';
import type { TrackPlayWirePayload } from '../../../src/types/trackPlay';

const wirePayload = (overrides: Partial<TrackPlayWirePayload> = {}): TrackPlayWirePayload => ({
    trackId: '6817324313184569345',
    providerId: 'qishui',
    title: '起风了',
    artist: '买辣椒也用券',
    durationMs: 0,
    audioUrl: 'https://audio.example/x.mp4',
    preview: false,
    lyrics: {
        lrc: '[25810,2810]<0,370,0>这<600,310,0>一',
        lyricFormat: 'luna',
        isPureMusic: false,
    },
    fetchedAt: Date.now(),
    ...overrides,
});

const jsonFetch = (body: unknown, ok = true): typeof fetch => {
    const impl = async () => ({ ok, json: async () => body });
    return impl as unknown as typeof fetch;
};

const errorFetch = (status: number, body: unknown): typeof fetch => {
    const impl = async () => ({ ok: false, status, json: async () => body });
    return impl as unknown as typeof fetch;
};

describe('extractShareTarget', () => {
    it('pulls the short link out of a full share text', () => {
        const text = '《想要去拥抱未成真的梦.#寂寞烟火 #蓝心羽 #推荐音乐》 - _0 https://qishui.douyin.com/s/i48yARTo/ 「汽水音乐」';
        expect(extractShareTarget(text)).toEqual({ kind: 'url', url: 'https://qishui.douyin.com/s/i48yARTo/' });
    });

    it('accepts a bare URL', () => {
        expect(extractShareTarget('https://music.apple.com/us/album/hello/1544494115?i=1544494392'))
            .toEqual({ kind: 'url', url: 'https://music.apple.com/us/album/hello/1544494115?i=1544494392' });
    });

    it('accepts a bare long-digit track id as a Qishui id', () => {
        expect(extractShareTarget('6817324313184569345')).toEqual({ kind: 'trackId', trackId: '6817324313184569345' });
    });

    it('matches nothing in plain text', () => {
        expect(extractShareTarget('just some words 2026')).toEqual({ kind: 'none' });
    });
});

describe('mapWireToPayload', () => {
    it('parses Luna lyrics into absolute word times', () => {
        const payload = mapWireToPayload(wirePayload());
        // One sung line at 25.81s plus the '......' interlude over the intro.
        expect(payload.lyrics).toHaveLength(2);
        expect(payload.lyrics[1]?.fullText).toBe('这一');
        expect(payload.lyrics[1]?.words.map(word => word.startTime)).toEqual([25.81, 26.41]);
        expect(payload.providerId).toBe('qishui');
        expect(payload.preview).toBe(false);
        // The Luna word timings survive the mapping: the player can render them word by word.
        expect(payload.lyricsWordByWord).toBe(true);
    });

    it('parses standard LRC with a translation', () => {
        const payload = mapWireToPayload(wirePayload({
            providerId: 'netease',
            trackId: '123',
            lyrics: {
                lrc: '[00:01.00]hello\n',
                translation: '[00:01.00]你好\n',
                isPureMusic: false,
            },
        }));
        expect(payload.lyrics[0]?.translation).toBe('你好');
        expect(payload.lyricsWordByWord).toBe(false);
    });
});

describe('trackPlayPayloadToSongResult', () => {
    it('converts a NetEase payload into a playable SongResult', () => {
        const song = trackPlayPayloadToSongResult(mapWireToPayload(wirePayload({
            providerId: 'netease',
            trackId: '123',
            title: 'Test',
            artist: 'A, B',
            durationMs: 200000,
        })));
        expect(song?.id).toBe('123');
        expect(song?.sourceRef).toEqual({ kind: 'online', providerId: 'netease', mediaId: '123' });
        expect(song?.artists.map(artist => artist.name)).toEqual(['A', 'B']);
    });

    it('converts a Qishui payload into a playable SongResult through omni', () => {
        const song = trackPlayPayloadToSongResult(mapWireToPayload(wirePayload()));
        expect(song?.id).toBe('6817324313184569345');
        expect(song?.sourceRef).toEqual({ kind: 'online', providerId: 'qishui', mediaId: '6817324313184569345' });
        expect(song?.artists.map(artist => artist.name)).toEqual(['买辣椒也用券']);
    });

    it('refuses to fake any other provider into a playable song', () => {
        expect(trackPlayPayloadToSongResult(mapWireToPayload(wirePayload({
            providerId: 'appleMusic',
            trackId: '123',
        })))).toBeNull();
    });
});

describe('resolveTrackPlay', () => {
    beforeEach(async () => {
        await appDatabase.cachedTracks.clear();
    });

    it('fetches once, then answers from the cache without a second request', async () => {
        const fetchImpl = vi.fn(jsonFetch(wirePayload()));
        const first = await resolveTrackPlay(
            { providerId: 'qishui', trackId: '6817324313184569345' },
            { fetchImpl },
        );
        expect(first?.title).toBe('起风了');
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        const second = await resolveTrackPlay(
            { providerId: 'qishui', trackId: '6817324313184569345' },
            { fetchImpl },
        );
        expect(second?.title).toBe('起风了');
        expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('returns null when the track does not resolve', async () => {
        const fetchImpl = vi.fn(jsonFetch({ error: 'track_not_found' }, false));
        expect(await resolveTrackPlay(
            { providerId: 'qishui', trackId: '1' },
            { fetchImpl },
        )).toBeNull();
    });

    it('maps the in-app appleMusic id to the server apple id', async () => {
        const fetchImpl = vi.fn(jsonFetch(wirePayload({ providerId: 'apple', trackId: '1193701392' })));
        const payload = await resolveTrackPlay(
            { providerId: 'appleMusic', trackId: '1193701392' },
            { fetchImpl },
        );
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(String(fetchImpl.mock.calls[0]?.[0])).toContain('provider=apple');
        expect(payload?.providerId).toBe('apple');
    });

    it('does not fetch for a provider the server does not know', async () => {
        const fetchImpl = vi.fn(jsonFetch(wirePayload()));
        await expect(resolveTrackPlay(
            { providerId: 'kugou', trackId: '123' },
            { fetchImpl },
        )).resolves.toBeNull();
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('re-checks a cached row without an audio URL once it is older than 15 minutes', async () => {
        await writeCachedTrack(wirePayload({
            trackId: '9999999999999999999',
            audioUrl: null,
            fetchedAt: Date.now() - TRACK_AUDIO_URL_MAX_AGE_MS - 1000,
        }));
        const fetchImpl = vi.fn(jsonFetch(wirePayload({ trackId: '9999999999999999999' })));
        const payload = await resolveTrackPlay(
            { providerId: 'qishui', trackId: '9999999999999999999' },
            { fetchImpl },
        );
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(payload?.audioUrl).toBe('https://audio.example/x.mp4');
    });

    it('answers a fresh cached row without an audio URL from the cache', async () => {
        await writeCachedTrack(wirePayload({ trackId: '8888888888888888888', audioUrl: null }));
        const fetchImpl = vi.fn(jsonFetch(wirePayload({ trackId: '8888888888888888888' })));
        const payload = await resolveTrackPlay(
            { providerId: 'qishui', trackId: '8888888888888888888' },
            { fetchImpl },
        );
        expect(fetchImpl).not.toHaveBeenCalled();
        expect(payload?.audioUrl).toBeNull();
    });

    it('does not serve a cached row when the server explicitly refuses', async () => {
        await writeCachedTrack(wirePayload({
            trackId: '7777777777777777777',
            fetchedAt: Date.now() - TRACK_AUDIO_URL_MAX_AGE_MS - 1000,
        }));
        const fetchImpl = vi.fn(errorFetch(404, { error: 'track_not_found' }));
        await expect(resolveTrackPlay(
            { providerId: 'qishui', trackId: '7777777777777777777' },
            { fetchImpl },
        )).resolves.toBeNull();
        expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('falls back to a cached row only when the network fails', async () => {
        await writeCachedTrack(wirePayload({
            trackId: '6666666666666666666',
            fetchedAt: Date.now() - TRACK_AUDIO_URL_MAX_AGE_MS - 1000,
        }));
        const fetchImpl = vi.fn(async () => {
            throw new Error('offline');
        }) as unknown as typeof fetch;
        const payload = await resolveTrackPlay(
            { providerId: 'qishui', trackId: '6666666666666666666' },
            { fetchImpl },
        );
        expect(payload?.title).toBe('起风了');
    });

    // 媒体错误恢复：缓存里的地址刚播失败，绕过它重新解析，拿到上游新签的另一条地址，
    // 而不是把同一条坏链原样返回；新地址照常写回缓存，之后的正常播放仍走缓存。
    it('re-resolves past a fresh cached row when bypassCache is set, and caches the fresh address', async () => {
        await writeCachedTrack(wirePayload({
            trackId: '5555555555555555555',
            audioUrl: 'https://audio.example/old.mp4',
        }));
        const fetchImpl = vi.fn(jsonFetch(wirePayload({
            trackId: '5555555555555555555',
            audioUrl: 'https://audio.example/new.mp4',
        })));
        const { payload } = await resolveTrackPlayDetailed(
            { providerId: 'qishui', trackId: '5555555555555555555' },
            { fetchImpl, bypassCache: true },
        );
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(payload?.audioUrl).toBe('https://audio.example/new.mp4');
        const again = await resolveTrackPlay(
            { providerId: 'qishui', trackId: '5555555555555555555' },
            { fetchImpl },
        );
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(again?.audioUrl).toBe('https://audio.example/new.mp4');
    });

    // 绕过缓存时断网不回落到那条刚播失败的地址：回落它只会再播失败一次。
    it('answers null on a network failure when bypassCache is set, instead of the refused cached row', async () => {
        await writeCachedTrack(wirePayload({
            trackId: '4444444444444444444',
            audioUrl: 'https://audio.example/old.mp4',
        }));
        const fetchImpl = vi.fn(async () => {
            throw new Error('offline');
        }) as unknown as typeof fetch;
        const { payload } = await resolveTrackPlayDetailed(
            { providerId: 'qishui', trackId: '4444444444444444444' },
            { fetchImpl, bypassCache: true },
        );
        expect(payload).toBeNull();
        expect(fetchImpl).toHaveBeenCalledTimes(1);
    });
});

describe('resolveTrackPlay with a bound Qishui cookie', () => {
    let values: Map<string, string>;

    beforeEach(async () => {
        await appDatabase.cachedTracks.clear();
        values = new Map();
        const storage = {
            getItem: (key: string) => values.get(key) ?? null,
            setItem: (key: string, value: string) => values.set(key, value),
            removeItem: (key: string) => { values.delete(key); },
        };
        vi.stubGlobal('localStorage', storage);
        vi.stubGlobal('window', { localStorage: storage });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    const bindCookie = () => values.set('folia_qishui_cookie', 'sessionid=abcdef1234');
    const sentHeaders = (fetchImpl: ReturnType<typeof vi.fn>) => (
        (fetchImpl.mock.calls[0]?.[1] as { headers?: Record<string, string> } | undefined)?.headers
    );

    it('sends X-Qishui-Cookie on a Qishui request when bound', async () => {
        bindCookie();
        const fetchImpl = vi.fn(jsonFetch(wirePayload()));
        await resolveTrackPlay(
            { providerId: 'qishui', trackId: '6817324313184569345' },
            { fetchImpl },
        );
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(sentHeaders(fetchImpl)).toEqual({ 'X-Qishui-Cookie': 'sessionid=abcdef1234' });
    });

    it('sends no cookie header when nothing is bound', async () => {
        const fetchImpl = vi.fn(jsonFetch(wirePayload()));
        await resolveTrackPlay(
            { providerId: 'qishui', trackId: '6817324313184569345' },
            { fetchImpl },
        );
        expect(sentHeaders(fetchImpl)).toBeUndefined();
    });

    it('never sends the cookie header to another provider', async () => {
        bindCookie();
        const fetchImpl = vi.fn(jsonFetch(wirePayload({ providerId: 'netease', trackId: '123' })));
        await resolveTrackPlay({ providerId: 'netease', trackId: '123' }, { fetchImpl });
        expect(sentHeaders(fetchImpl)).toBeUndefined();
    });

    it('treats a stored cookie with a line break as unbound instead of throwing while building headers', async () => {
        // 旧版本存下的含换行 Cookie：真实 fetch 在 new Headers 时直接抛 TypeError，
        // 之前每次汽水请求都这样失败。这里照真实 fetch 的做法构造 Headers。
        values.set('folia_qishui_cookie', 'sessionid=abc\nfoo=bar');
        const fetchImpl = vi.fn(async (_url: unknown, init?: { headers?: Record<string, string> }) => {
            if (init?.headers) new Headers(init.headers);
            return { ok: true, json: async () => wirePayload() };
        });
        const payload = await resolveTrackPlay(
            { providerId: 'qishui', trackId: '6817324313184569345' },
            { fetchImpl: fetchImpl as unknown as typeof fetch },
        );
        expect(payload?.title).toBe('起风了');
        expect(sentHeaders(fetchImpl)).toBeUndefined();
    });

    it('reports an expired credential instead of a bare null', async () => {
        bindCookie();
        const fetchImpl = vi.fn(errorFetch(401, { error: 'qishui_auth_expired' }));
        const { payload, failure } = await resolveTrackPlayDetailed(
            { providerId: 'qishui', trackId: '5555555555555555555' },
            { fetchImpl },
        );
        expect(payload).toBeNull();
        expect(failure).toEqual({ status: 401, code: 'qishui_auth_expired' });
    });

    it('reports an expired credential on a bare Qishui id', async () => {
        bindCookie();
        const fetchImpl = vi.fn(errorFetch(401, { error: 'qishui_auth_expired' }));
        expect(await resolveTrackShare('6817324313184569345', { fetchImpl })).toEqual({
            kind: 'unsupported',
            reason: 'auth-expired',
        });
    });

    it('reports an expired credential on a Qishui share link', async () => {
        const fetchImpl = vi.fn(errorFetch(401, { error: 'qishui_auth_expired' }));
        expect(await resolveTrackShare('https://qishui.douyin.com/s/i48yARTo/', { fetchImpl })).toEqual({
            kind: 'unsupported',
            reason: 'auth-expired',
        });
    });

    it('reports a missing login, not an expired credential, on a bare Qishui id', async () => {
        const fetchImpl = vi.fn(errorFetch(401, { error: 'qishui_auth_required' }));
        expect(await resolveTrackShare('6817324313184569345', { fetchImpl })).toEqual({
            kind: 'unsupported',
            reason: 'auth-required',
        });
    });

    it('reports a missing login, not an expired credential, on a Qishui share link', async () => {
        const fetchImpl = vi.fn(errorFetch(401, { error: 'qishui_auth_required' }));
        expect(await resolveTrackShare('https://qishui.douyin.com/s/i48yARTo/', { fetchImpl })).toEqual({
            kind: 'unsupported',
            reason: 'auth-required',
        });
    });

    it('reports a missing login from resolveTrackPlayDetailed', async () => {
        const fetchImpl = vi.fn(errorFetch(403, { error: 'qishui_auth_required' }));
        const { payload, failure } = await resolveTrackPlayDetailed(
            { providerId: 'qishui', trackId: '5555555555555555555' },
            { fetchImpl },
        );
        expect(payload).toBeNull();
        expect(failure).toEqual({ status: 403, code: 'qishui_auth_required' });
    });

    it('sends the cookie header on a Qishui share link, never on another provider link', async () => {
        bindCookie();
        const fetchImpl = vi.fn(jsonFetch(wirePayload()));
        await resolveTrackShare('https://qishui.douyin.com/s/i48yARTo/', { fetchImpl });
        expect(sentHeaders(fetchImpl)).toEqual({ 'X-Qishui-Cookie': 'sessionid=abcdef1234' });
        const appleFetch = vi.fn(jsonFetch(wirePayload({ providerId: 'apple', trackId: '1193701392' })));
        await resolveTrackShare('https://music.apple.com/us/album/hello/1544494115?i=1544494392', { fetchImpl: appleFetch });
        expect(sentHeaders(appleFetch)).toBeUndefined();
    });
});

describe('resolveTrackShare', () => {
    beforeEach(async () => {
        await appDatabase.cachedTracks.clear();
    });

    it('reports a video share as a video, never as a track', async () => {
        const fetchImpl = vi.fn(jsonFetch(
            { error: 'video_share_no_track', message: 'video', videoId: '7676169824134275304' },
            false,
        ));
        const text = '《想要去拥抱未成真的梦》 https://qishui.douyin.com/s/i48yARTo/ 「汽水音乐」';
        expect(await resolveTrackShare(text, { fetchImpl })).toEqual({
            kind: 'video',
            videoId: '7676169824134275304',
        });
    });

    it('resolves a share link to a track payload', async () => {
        const fetchImpl = vi.fn(jsonFetch(wirePayload()));
        const resolution = await resolveTrackShare('https://qishui.douyin.com/s/i48yARTo/', { fetchImpl });
        expect(resolution.kind).toBe('track');
        if (resolution.kind === 'track') {
            expect(resolution.payload.title).toBe('起风了');
        }
    });

    it('reports text with no link or id as unsupported', async () => {
        const fetchImpl = vi.fn(jsonFetch({}));
        expect(await resolveTrackShare('nothing here', { fetchImpl })).toEqual({
            kind: 'unsupported',
            reason: 'no-link-or-id',
        });
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('reports a server-side outage as unreachable, not as not-found', async () => {
        const fetchImpl = vi.fn(errorFetch(503, { error: 'qishui_api_not_configured' }));
        expect(await resolveTrackShare('https://qishui.douyin.com/s/i48yARTo/', { fetchImpl })).toEqual({
            kind: 'unsupported',
            reason: 'unreachable',
        });
    });
});
