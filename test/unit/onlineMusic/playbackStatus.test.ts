import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/services/onlineMusic/providerRegistry';
import { getPlaybackStatus, getPlaybackStatusLabels, getSongTag } from '@/services/onlineMusic/songAvailability';
import type { UnifiedSong } from '@/types';
import type { JsonValue } from '@/types/onlineMusic';

// test/unit/onlineMusic/playbackStatus.test.ts
// The six unified playback-status labels: what pressing play on a song can give, resolved
// per song and per source from the provider's own declaration and the flags it stored on
// the song — never guessed, and no label where a provider cannot say.

const song = (
    providerId: string,
    providerData: Record<string, JsonValue> = {},
    extra: Partial<UnifiedSong> = {},
): UnifiedSong => ({
    id: `${providerId}-1`,
    name: 'Test Song',
    artists: [{ id: 'a1', name: 'Artist' }],
    album: { id: 'al1', name: 'Album' },
    durationMs: 200_000,
    sourceRef: { kind: 'online', providerId, mediaId: `${providerId}-1`, providerData },
    ...extra,
});

const labels = getPlaybackStatusLabels((key: string) => key);

describe('playback status labels', () => {
    beforeEach(() => {
        vi.stubEnv('VITE_DEEZER_API_BASE', '/api/deezer');
        vi.stubEnv('VITE_KKBOX_API_BASE', '/api/kkbox');
        vi.stubEnv('VITE_QQ_API_BASE', '/api/qq');
        vi.stubEnv('VITE_KUGOU_API_BASE', '/api/kugou');
        vi.stubEnv('VITE_BODIAN_API_BASE', '/api/bodian');
        vi.stubEnv('VITE_SPOTIFY_CLIENT_ID', 'test-client-id');
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('Audius plays full tracks free', () => {
        expect(getPlaybackStatus(song('audius'))).toBe('free-full');
    });

    it('Audius marks a deleted track unavailable', () => {
        expect(getPlaybackStatus(song('audius', { isDelete: true }))).toBe('unavailable');
    });

    it('Audius marks a not-streamable track unavailable', () => {
        expect(getPlaybackStatus(song('audius', { isStreamable: false }))).toBe('unavailable');
    });

    it('Audius marks a gated track premium-required', () => {
        expect(getPlaybackStatus(song('audius', { isStreamGated: true }))).toBe('premium-required');
    });

    it('Deezer plays a 30-second preview free', () => {
        expect(getPlaybackStatus(song('deezer'))).toBe('free-preview');
    });

    it('Deezer marks an unreadable track region-restricted', () => {
        expect(getPlaybackStatus(song('deezer', { readable: false }))).toBe('region-restricted');
    });

    it('Deezer without its backend base is unavailable', () => {
        vi.stubEnv('VITE_DEEZER_API_BASE', '');
        expect(getPlaybackStatus(song('deezer'))).toBe('unavailable');
    });

    it('iTunes plays a 30-second preview free', () => {
        expect(getPlaybackStatus(song('itunes', { previewUrl: 'https://example.com/preview.m4a' }))).toBe('free-preview');
    });

    it('iTunes without a preview has no audio', () => {
        expect(getPlaybackStatus(song('itunes'))).toBe('unavailable');
    });

    it('KKBOX has no audio in Folia', () => {
        expect(getPlaybackStatus(song('kkbox'))).toBe('unavailable');
    });

    it('YouTube Music without its desktop bridge is unavailable on the web', () => {
        expect(getPlaybackStatus(song('ytm'))).toBe('unavailable');
    });

    it('YouTube Music plays full tracks free on the desktop bridge', () => {
        vi.stubGlobal('window', { electron: { ytmRequest: vi.fn() } });
        expect(getPlaybackStatus(song('ytm'))).toBe('free-full');
    });

    it('NetEase plays full tracks free', () => {
        expect(getPlaybackStatus(song('netease', {}, { privilege: { st: 0 } }))).toBe('free-full');
    });

    it('NetEase marks a taken-down song unavailable', () => {
        expect(getPlaybackStatus(song('netease', {}, { privilege: { st: -200 } }))).toBe('unavailable');
    });

    it('NetEase marks a membership song premium-required', () => {
        expect(getPlaybackStatus(song('netease', {}, { fee: 1 }))).toBe('premium-required');
        expect(getPlaybackStatus(song('netease', {}, { fee: 4 }))).toBe('premium-required');
        expect(getPlaybackStatus(song('netease', {}, { fee: 8 }))).toBe('premium-required');
        expect(getPlaybackStatus(song('netease', {}, { fee: 0 }))).toBe('free-full');
    });

    it('NetEase reads the membership fee from the privilege where the song has none', () => {
        expect(getPlaybackStatus(song('netease', {}, { privilege: { st: 0, fee: 1 } }))).toBe('premium-required');
    });

    it('QQ plays full tracks free', () => {
        expect(getPlaybackStatus(song('qq'))).toBe('free-full');
    });

    it('QQ marks a taken-down song unavailable', () => {
        expect(getPlaybackStatus(song('qq', { takenDown: true }))).toBe('unavailable');
    });

    it('QQ marks a membership song premium-required', () => {
        expect(getPlaybackStatus(song('qq', { payPlay: true }))).toBe('premium-required');
    });

    it('KuGou plays full tracks free', () => {
        expect(getPlaybackStatus(song('kugou'))).toBe('free-full');
    });

    it('KuGou marks a membership song premium-required', () => {
        expect(getPlaybackStatus(song('kugou', { privilege: 10 }))).toBe('premium-required');
        expect(getPlaybackStatus(song('kugou', { privilege: 5 }))).toBe('free-full');
    });

    it('Spotify Web needs Premium for full tracks', () => {
        expect(getPlaybackStatus(song('spotifyWeb'))).toBe('premium-required');
    });

    it('Spotify Web without a client id is unavailable', () => {
        vi.stubEnv('VITE_SPOTIFY_CLIENT_ID', '');
        expect(getPlaybackStatus(song('spotifyWeb'))).toBe('unavailable');
    });

    it('fnmusic plays full tracks free from the listener’s own server', () => {
        expect(getPlaybackStatus(song('fnmusic'))).toBe('free-full');
    });

    it('fnmusic is unavailable on the web, where the desktop bridge is missing', () => {
        vi.stubGlobal('window', {});
        expect(getPlaybackStatus(song('fnmusic'))).toBe('unavailable');
    });

    it('fnmusic plays full tracks free on the desktop bridge', () => {
        vi.stubGlobal('window', { electron: { fnmusicRequest: vi.fn() } });
        expect(getPlaybackStatus(song('fnmusic'))).toBe('free-full');
    });

    it('an out-of-scope provider declares no status, so it shows no label', () => {
        vi.stubGlobal('window', { electron: { qishuiRequest: vi.fn() } });
        expect(getPlaybackStatus(song('qishui'))).toBeNull();
        expect(getPlaybackStatus(song('bodian'))).toBeNull();
    });

    it('a status stamped on the song itself wins over the provider default', () => {
        const stamped = song('kkbox');
        if (stamped.sourceRef.kind === 'online') stamped.sourceRef.playbackStatus = 'free-full';
        expect(getPlaybackStatus(stamped)).toBe('free-full');
    });

    it('a local song has no playback status', () => {
        const local = song('netease');
        local.sourceRef = { kind: 'local', mediaId: 'local-1' };
        expect(getPlaybackStatus(local)).toBeNull();
    });

    it('shows the status tag on rows, except free-full which shows nothing', () => {
        expect(getSongTag(song('deezer'), { unavailable: 'U', video: 'MV', playbackStatus: labels })).toBe('status.playbackFreePreview');
        expect(getSongTag(song('deezer', { readable: false }), { unavailable: 'U', video: 'MV', playbackStatus: labels })).toBe('status.playbackRegionRestricted');
        expect(getSongTag(song('kkbox'), { unavailable: 'U', video: 'MV', playbackStatus: labels })).toBe('status.playbackUnavailable');
        expect(getSongTag(song('audius'), { unavailable: 'U', video: 'MV', playbackStatus: labels })).toBe('');
    });

    it('shows no status tag where the row passes no status labels', () => {
        expect(getSongTag(song('deezer'), { unavailable: 'U', video: 'MV' })).toBe('');
    });
});
