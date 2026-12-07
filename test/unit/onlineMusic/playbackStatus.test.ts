import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/services/onlineMusic/providerRegistry';
import { getPlaybackStatus, getPlaybackStatusLabels, getSongTag } from '@/services/onlineMusic/songAvailability';
import { clearConfirmedPlaybackStatuses, noteConfirmedPlaybackStatus, subscribeConfirmedPlaybackStatus } from '@/services/onlineMusic/confirmedPlaybackStatus';
import { useOnlineProviderAccountStore } from '@/stores/useOnlineProviderAccountStore';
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

// A song with its own media id, so a session verdict noted for it never leaks into
// another song of the same provider in the same test run.
const distinctSong = (
    providerId: string,
    mediaId: string,
    providerData: Record<string, JsonValue> = {},
    extra: Partial<UnifiedSong> = {},
): UnifiedSong => ({
    id: `${providerId}-${mediaId}`,
    name: 'Test Song',
    artists: [{ id: 'a1', name: 'Artist' }],
    album: { id: 'al1', name: 'Album' },
    durationMs: 200_000,
    sourceRef: { kind: 'online', providerId, mediaId, providerData },
    ...extra,
});

const labels = getPlaybackStatusLabels((key: string) => key);

describe('playback status labels', () => {
    beforeEach(() => {
        clearConfirmedPlaybackStatuses();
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

    it('NetEase does not label a membership-flagged song premium-required before any audio is resolved', () => {
        // The flag is the song's own attribute, not this session's permission: the backend
        // hands out whole addresses for flagged songs, so the flag alone never labels the row.
        expect(getPlaybackStatus(song('netease', {}, { fee: 1 }))).toBe('free-full');
        expect(getPlaybackStatus(song('netease', {}, { fee: 4 }))).toBe('free-full');
        expect(getPlaybackStatus(song('netease', {}, { fee: 8 }))).toBe('free-full');
        expect(getPlaybackStatus(song('netease', {}, { fee: 0 }))).toBe('free-full');
    });

    it('NetEase does not read the membership fee from the privilege as a label either', () => {
        expect(getPlaybackStatus(song('netease', {}, { privilege: { st: 0, fee: 1 } }))).toBe('free-full');
    });

    it('QQ plays full tracks free', () => {
        expect(getPlaybackStatus(song('qq'))).toBe('free-full');
    });

    it('QQ marks a taken-down song unavailable', () => {
        expect(getPlaybackStatus(song('qq', { takenDown: true }))).toBe('unavailable');
    });

    it('QQ does not label a membership song premium-required before any audio is resolved', () => {
        expect(getPlaybackStatus(song('qq', { payPlay: true }))).toBe('free-full');
    });

    it('KuGou plays full tracks free', () => {
        expect(getPlaybackStatus(song('kugou'))).toBe('free-full');
    });

    it('KuGou does not label a membership song premium-required before any audio is resolved', () => {
        expect(getPlaybackStatus(song('kugou', { privilege: 10 }))).toBe('free-full');
        expect(getPlaybackStatus(song('kugou', { privilege: 5 }))).toBe('free-full');
    });

    it('a flagged song this session got a whole address for plays free', () => {
        // The 起风了 case: a membership flag on the song, a whole address for this session.
        const flagged = distinctSong('netease', 'flagged-whole', {}, { fee: 1 });
        noteConfirmedPlaybackStatus(flagged, 'free-full');
        expect(getPlaybackStatus(flagged)).toBe('free-full');
        expect(getSongTag(flagged, { unavailable: 'U', video: 'MV', playbackStatus: labels })).toBe('');
    });

    it('a flagged song this session only got a trial clip of needs a membership', () => {
        const flagged = distinctSong('netease', 'flagged-trial', {}, { fee: 1 });
        noteConfirmedPlaybackStatus(flagged, 'premium-required');
        expect(getPlaybackStatus(flagged)).toBe('premium-required');
        expect(getSongTag(flagged, { unavailable: 'U', video: 'MV', playbackStatus: labels })).toBe('status.playbackPremiumRequired');
    });

    it('F4: a fee:1 original with st:-100/pl:0 shows no label on a fresh search; the label comes only from its audio answer', () => {
        // The 周深《起风了》 shape from the probe: fee 1, privilege st -100, pl 0. On a
        // fresh search — no audio resolved for it yet in this session — the row shows
        // no tag: the fee and the privilege are the catalogue's attributes, not this
        // session's permission. The tag appears only once this session's audio answer
        // for it is known (a trial clip noted here), which is the single path to the
        // label: no fee-based labelling path exists for a NetEase search row.
        const original = distinctSong('netease', 'f4-original', {}, { fee: 1, privilege: { st: -100, pl: 0 } });
        expect(getPlaybackStatus(original)).toBe('free-full');
        expect(getSongTag(original, { unavailable: 'U', video: 'MV', playbackStatus: labels })).toBe('');
        noteConfirmedPlaybackStatus(original, 'premium-required');
        expect(getPlaybackStatus(original)).toBe('premium-required');
        expect(getSongTag(original, { unavailable: 'U', video: 'MV', playbackStatus: labels })).toBe('status.playbackPremiumRequired');
    });

    it('a flagged song with no audio for this session stays premium-required, and only for itself', () => {
        const premium = distinctSong('netease', 'genuinely-premium', {}, { fee: 1 });
        const other = distinctSong('netease', 'other-flagged', {}, { fee: 1 });
        noteConfirmedPlaybackStatus(premium, 'premium-required');
        expect(getPlaybackStatus(premium)).toBe('premium-required');
        expect(getPlaybackStatus(other)).toBe('free-full');
        // A fresh session starts without a verdict: the record is not a property of the song.
        clearConfirmedPlaybackStatuses();
        expect(getPlaybackStatus(premium)).toBe('free-full');
    });

    it('the session verdict is a record, not a property written back onto the song', () => {
        const flagged = distinctSong('netease', 'not-written-back', {}, { fee: 1 });
        noteConfirmedPlaybackStatus(flagged, 'premium-required');
        expect(flagged.fee).toBe(1);
        expect(flagged.sourceRef.kind === 'online' ? flagged.sourceRef.playbackStatus : undefined).toBeUndefined();
    });

    it('a status stamped on the song itself wins over the session verdict', () => {
        const stamped = distinctSong('kkbox', 'stamped');
        if (stamped.sourceRef.kind === 'online') stamped.sourceRef.playbackStatus = 'free-full';
        noteConfirmedPlaybackStatus(stamped, 'premium-required');
        expect(getPlaybackStatus(stamped)).toBe('free-full');
    });

    describe('session verdicts follow the signed-in account', () => {
        const tag = (song: UnifiedSong) => getSongTag(song, { unavailable: 'U', video: 'MV', playbackStatus: labels });
        const signIn = (id: string) => useOnlineProviderAccountStore.getState().updateAccount('netease', {
            status: 'authenticated', user: { id, nickname: 'Member' }, hydration: 'ready', freshness: 'fresh',
        });
        const signOut = () => useOnlineProviderAccountStore.getState().clearAccount('netease');

        beforeEach(() => {
            useOnlineProviderAccountStore.setState({ accounts: {} });
            clearConfirmedPlaybackStatuses();
        });
        afterEach(() => {
            useOnlineProviderAccountStore.setState({ accounts: {} });
            clearConfirmedPlaybackStatuses();
        });

        it('a verdict noted anonymously does not label the song after signing in', () => {
            const flagged = distinctSong('netease', 'anon-trial', {}, { fee: 1 });
            noteConfirmedPlaybackStatus(flagged, 'premium-required');
            expect(getPlaybackStatus(flagged)).toBe('premium-required');
            expect(tag(flagged)).toBe('status.playbackPremiumRequired');

            signIn('member-1');

            // The row falls back to the provider's default until the next audio answer
            // under the signed-in account re-notes it: no re-play of each song is needed
            // for the stale label to go away.
            expect(getPlaybackStatus(flagged)).toBe('free-full');
            expect(tag(flagged)).toBe('');
        });

        it('a verdict noted while signed in does not label the song after signing out', () => {
            signIn('member-1');
            const flagged = distinctSong('netease', 'member-trial', {}, { fee: 1 });
            noteConfirmedPlaybackStatus(flagged, 'premium-required');
            expect(getPlaybackStatus(flagged)).toBe('premium-required');
            expect(tag(flagged)).toBe('status.playbackPremiumRequired');

            signOut();

            expect(getPlaybackStatus(flagged)).toBe('free-full');
            expect(tag(flagged)).toBe('');
        });

        it('a verdict noted under one account does not apply under another', () => {
            signIn('member-1');
            const flagged = distinctSong('netease', 'other-account-trial', {}, { fee: 1 });
            noteConfirmedPlaybackStatus(flagged, 'premium-required');

            signIn('member-2');

            expect(getPlaybackStatus(flagged)).toBe('free-full');
            noteConfirmedPlaybackStatus(flagged, 'premium-required');
            expect(getPlaybackStatus(flagged)).toBe('premium-required');
        });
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

describe('confirmed playback status subscription', () => {
    // A mounted search row computes its tag once at render: it only learns a verdict was
    // recorded for its song when a listener tells it, so the subscription is what makes
    // the row's tag appear without a fresh search.
    beforeEach(() => {
        clearConfirmedPlaybackStatuses();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('tells listeners when a verdict is recorded, and stops after unsubscribe', () => {
        const listener = vi.fn();
        const unsubscribe = subscribeConfirmedPlaybackStatus(listener);
        noteConfirmedPlaybackStatus(distinctSong('netease', 'sub-1'), 'premium-required');
        expect(listener).toHaveBeenCalledTimes(1);
        unsubscribe();
        noteConfirmedPlaybackStatus(distinctSong('netease', 'sub-2'), 'free-full');
        expect(listener).toHaveBeenCalledTimes(1);
    });

    it('does not tell listeners when the verdict does not change', () => {
        const listener = vi.fn();
        const unsubscribe = subscribeConfirmedPlaybackStatus(listener);
        const testSong = distinctSong('netease', 'sub-3');
        noteConfirmedPlaybackStatus(testSong, 'premium-required');
        expect(listener).toHaveBeenCalledTimes(1);
        noteConfirmedPlaybackStatus(testSong, 'premium-required');
        expect(listener).toHaveBeenCalledTimes(1);
        unsubscribe();
    });

    it('tells listeners when the record is cleared', () => {
        const listener = vi.fn();
        const unsubscribe = subscribeConfirmedPlaybackStatus(listener);
        noteConfirmedPlaybackStatus(distinctSong('netease', 'sub-4'), 'free-full');
        expect(listener).toHaveBeenCalledTimes(1);
        clearConfirmedPlaybackStatuses();
        expect(listener).toHaveBeenCalledTimes(2);
        unsubscribe();
    });

    it('does not tell listeners when clearing an already empty record', () => {
        const listener = vi.fn();
        const unsubscribe = subscribeConfirmedPlaybackStatus(listener);
        clearConfirmedPlaybackStatuses();
        expect(listener).not.toHaveBeenCalled();
        unsubscribe();
    });

    it('still tells the other listeners when one listener throws', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const throwing = vi.fn(() => { throw new Error('listener broke'); });
        const healthy = vi.fn();
        const unsubscribeThrowing = subscribeConfirmedPlaybackStatus(throwing);
        const unsubscribeHealthy = subscribeConfirmedPlaybackStatus(healthy);
        expect(() => noteConfirmedPlaybackStatus(distinctSong('netease', 'sub-5'), 'premium-required')).not.toThrow();
        expect(throwing).toHaveBeenCalledTimes(1);
        expect(healthy).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalled();
        unsubscribeThrowing();
        unsubscribeHealthy();
    });
});
