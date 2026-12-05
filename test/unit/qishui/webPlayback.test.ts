import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';

// test/unit/qishui/webPlayback.test.ts
// Qishui playback on the web: no Electron bridge, so audio and lyrics resolve
// through `/api/track` (trackPlayService, mocked here — no real request).
// The desktop bridge path is untouched: with a bridge present, the provider
// still asks it.

import { resolveTrackPlayDetailed } from '@/services/trackPlayService';
import { omni } from '@/services/onlineMusic/omni';
import { qishuiProvider } from '@/services/onlineMusic/qishui/qishuiProvider';
import { isQishuiWebRuntime, resolveQishuiWebAudioSource, resolveQishuiWebLyrics } from '@/services/onlineMusic/qishui/qishuiWebPlayback';
import type { SongResult } from '@/types';
import type { TrackPlayPayload } from '@/types/trackPlay';

vi.mock('@/services/trackPlayService', async (importOriginal) => ({
    ...(await importOriginal()),
    resolveTrackPlayDetailed: vi.fn(),
}));

const mockedResolve = vi.mocked(resolveTrackPlayDetailed);

const song = (): SongResult => ({
    id: '6817324313184569345',
    name: '起风了',
    artists: [{ id: '6815467550739007489', name: '买辣椒也用券' }],
    album: { id: '6817324312773543938', name: '起风了' },
    durationMs: 322000,
    sourceRef: { kind: 'online', providerId: 'qishui', mediaId: '6817324313184569345' },
});

const payload = (overrides: Partial<TrackPlayPayload> = {}): TrackPlayPayload => ({
    trackId: '6817324313184569345',
    providerId: 'qishui',
    title: '起风了',
    artist: '买辣椒也用券',
    durationMs: 322000,
    audioUrl: 'https://audio.example/x.mp4',
    preview: false,
    lyrics: [
        { startTime: 25.81, endTime: 28.62, fullText: '这一', words: [
            { text: '这', startTime: 25.81, endTime: 26.18 },
            { text: '一', startTime: 26.41, endTime: 26.72 },
        ] },
    ],
    lyricsWordByWord: true,
    isPureMusic: false,
    fetchedAt: 1234567890,
    ...overrides,
});

afterEach(() => {
    vi.unstubAllGlobals();
    mockedResolve.mockReset();
});

describe('Qishui web playback', () => {
    it('plays the `/api/track` address on the web, with the trial flag riding along', async () => {
        vi.stubGlobal('window', {});
        expect(isQishuiWebRuntime()).toBe(true);
        mockedResolve.mockResolvedValue({ payload: payload({ preview: true, clipStartMs: 30000 }), failure: undefined });
        const source = await resolveQishuiWebAudioSource(song(), 'standard');
        expect(source).toEqual({
            url: 'https://audio.example/x.mp4',
            fetchedAt: 1234567890,
            quality: 'standard',
            preview: true,
            clipStartMs: 30000,
        });
        expect(mockedResolve).toHaveBeenCalledWith({ providerId: 'qishui', trackId: '6817324313184569345', quality: 'standard' });
    });

    // 媒体错误恢复：绕过 Dexie 缓存重新解析，而不是把刚播失败的地址原样返回。
    it('re-resolves past the cached address when forceRefresh is set', async () => {
        vi.stubGlobal('window', {});
        mockedResolve.mockResolvedValue({ payload: payload(), failure: undefined });
        const source = await resolveQishuiWebAudioSource(song(), 'standard', { forceRefresh: true });
        expect(source?.url).toBe('https://audio.example/x.mp4');
        expect(mockedResolve).toHaveBeenCalledWith(
            { providerId: 'qishui', trackId: '6817324313184569345', quality: 'standard' },
            { bypassCache: true },
        );
    });

    it('returns no address when the provider has no audio for the track', async () => {
        vi.stubGlobal('window', {});
        mockedResolve.mockResolvedValue({ payload: payload({ audioUrl: undefined }), failure: undefined });
        expect(await resolveQishuiWebAudioSource(song(), 'standard')).toBeNull();
        mockedResolve.mockResolvedValue({ payload: null, failure: { status: 404, code: 'track_not_found' } });
        expect(await resolveQishuiWebAudioSource(song(), 'standard')).toBeNull();
        mockedResolve.mockResolvedValue({ payload: null, failure: { status: 422, code: 'track_encrypted' } });
        expect(await resolveQishuiWebAudioSource(song(), 'standard')).toBeNull();
    });

    it('throws an expired credential apart from a missing login, and the network apart from both', async () => {
        vi.stubGlobal('window', {});
        mockedResolve.mockResolvedValue({ payload: null, failure: { status: 401, code: 'qishui_auth_expired' } });
        await expect(resolveQishuiWebAudioSource(song(), 'standard')).rejects.toMatchObject({ code: 'auth-expired', providerId: 'qishui' });
        mockedResolve.mockResolvedValue({ payload: null, failure: { status: 401, code: 'qishui_auth_required' } });
        await expect(resolveQishuiWebAudioSource(song(), 'standard')).rejects.toMatchObject({ code: 'auth-required', providerId: 'qishui' });
        mockedResolve.mockResolvedValue({ payload: null, failure: undefined });
        await expect(resolveQishuiWebAudioSource(song(), 'standard')).rejects.toMatchObject({ code: 'network' });
        mockedResolve.mockResolvedValue({ payload: null, failure: { status: 502 } });
        await expect(resolveQishuiWebAudioSource(song(), 'standard')).rejects.toMatchObject({ code: 'network' });
    });

    it('reads lyrics from the same payload, keeping the word-by-word timings', async () => {
        vi.stubGlobal('window', {});
        mockedResolve.mockResolvedValue({ payload: payload(), failure: undefined });
        const result = await resolveQishuiWebLyrics(song());
        expect(result.lyrics?.isWordByWord).toBe(true);
        expect(result.lyrics?.lines[0]).toMatchObject({ startTime: 25.81, fullText: '这一' });
        expect(result.isPureMusic).toBe(false);
    });

    it('throws on lyrics when the track does not resolve, so the caller can fall back', async () => {
        vi.stubGlobal('window', {});
        mockedResolve.mockResolvedValue({ payload: null, failure: { status: 404, code: 'track_not_found' } });
        await expect(resolveQishuiWebLyrics(song())).rejects.toMatchObject({ code: 'unavailable' });
    });

    it('still asks the desktop bridge when one is present', async () => {
        const request = vi.fn(async () => ({ ok: true, data: { url: 'https://bridge.example/x.mp4', fetchedAt: 42, quality: 'standard' } }));
        vi.stubGlobal('window', { electron: { qishuiRequest: request } });
        expect(isQishuiWebRuntime()).toBe(false);
        const source = await qishuiProvider.playback!.getAudioSource!(song(), 'standard');
        expect(request).toHaveBeenCalledWith('audio', { id: '6817324313184569345', quality: 'standard' });
        expect(source).toMatchObject({ url: 'https://bridge.example/x.mp4' });
        expect(mockedResolve).not.toHaveBeenCalled();
    });

    it('plays through omni on the web: the provider routes audio and lyrics without a bridge', async () => {
        vi.stubGlobal('window', {});
        mockedResolve.mockResolvedValue({ payload: payload(), failure: undefined });
        const source = await omni.getAudioSource(song(), 'standard');
        expect(source?.url).toBe('https://audio.example/x.mp4');
        const lyrics = await omni.getLyrics(song());
        expect(lyrics.lyrics?.lines[0]).toMatchObject({ fullText: '这一' });
    });
});
