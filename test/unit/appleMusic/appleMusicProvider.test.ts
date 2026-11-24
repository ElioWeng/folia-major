import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAppleMusicProvider } from '../../../src/services/onlineMusic/appleMusic/appleMusicProvider';
import { normalizeAppleMusicSong } from '../../../src/services/onlineMusic/appleMusic/appleMusicNormalize';
import { getOnlineMusicProvider } from '../../../src/services/onlineMusic/providerRegistry';

// A login session must not accept a late account response after cancellation.
afterEach(() => { vi.unstubAllGlobals(); });

describe('Apple Music provider login', () => {
    it('confirms only after the companion supplies a valid account identity', async () => {
        const request = vi.fn(async (operation: string) => operation === 'accountStatus'
            ? { ok: true, data: { id: 'a'.repeat(64), nickname: 'Example' } }
            : { ok: true, data: {} });
        vi.stubGlobal('window', { electron: { appleMusicRequest: request } });
        const provider = createAppleMusicProvider(() => ({ configured: true }));
        const key = await provider.auth!.startLogin!();
        await expect(provider.auth!.checkLogin!(key)).resolves.toEqual({ state: 'confirmed' });
        expect(request).toHaveBeenCalledWith('showWindow', {});
        // The sign-in window goes back into the background once the account is confirmed.
        expect(request).toHaveBeenCalledWith('hideWindow', {});
        expect(provider.capabilities.playback).toBe(false);
    });

    it('discards an account response that arrives after cancel', async () => {
        let resolve!: (value: unknown) => void;
        const pending = new Promise(done => { resolve = done; });
        const request = vi.fn((operation: string) => operation === 'accountStatus'
            ? pending : Promise.resolve({ ok: true, data: {} }));
        vi.stubGlobal('window', { electron: { appleMusicRequest: request } });
        const provider = createAppleMusicProvider(() => ({ configured: true }));
        const key = await provider.auth!.startLogin!();
        const check = provider.auth!.checkLogin!(key);
        await provider.auth!.cancelLogin!(key);
        resolve({ ok: true, data: { id: 'a'.repeat(64), nickname: 'Example' } });
        await expect(check).resolves.toEqual({ state: 'expired' });
    });

    it('treats authentication failure as waiting but propagates unknown identity', async () => {
        const request = vi.fn(async (operation: string) => operation === 'accountStatus'
            ? { ok: false, error: 'auth-required' } : { ok: true, data: {} });
        vi.stubGlobal('window', { electron: { appleMusicRequest: request } });
        const provider = createAppleMusicProvider(() => ({ configured: true }));
        const key = await provider.auth!.startLogin!();
        await expect(provider.auth!.checkLogin!(key)).resolves.toEqual({ state: 'waiting' });
        request.mockImplementation(async (operation: string) => operation === 'accountStatus'
            ? { ok: false, error: 'identity-unavailable' } : { ok: true, data: {} });
        await expect(provider.auth!.checkLogin!(key)).rejects.toMatchObject({ code: 'unavailable', cause: 'identity-unavailable' });
    });

    // Phase 1.5: signing out tells the companion to clear its own session; the kept account
    // snapshot on this side is cleared by the shared account drop (accountRead.test.ts).
    it('tells the companion to log out', async () => {
        const request = vi.fn(async () => ({ ok: true, data: {} }));
        vi.stubGlobal('window', { electron: { appleMusicRequest: request } });
        const provider = createAppleMusicProvider(() => ({ configured: true }));
        await provider.auth!.logout!();
        expect(request).toHaveBeenCalledWith('logout', {});
    });

    // Phase 1.4: each classified start failure names the local-service case, keeps its code,
    // and carries its own readable sentence for the login window.
    it.each(['companion-not-found', 'companion-unsupported', 'companion-start-timeout', 'protocol-mismatch', 'companion-start-failed'])('names the start failure %s with its own sentence', async (cause) => {
        const { OnlineProviderError } = await import('../../../src/types/onlineMusic');
        vi.stubGlobal('window', { electron: { appleMusicRequest: vi.fn() } });
        const provider = createAppleMusicProvider(() => ({ configured: true }));
        const detail = provider.auth!.describeLoginFailure!('start', new OnlineProviderError('unavailable', 'companion failed', 'appleMusic', cause));
        expect(detail).toMatchObject({ case: 'local-service-unavailable', code: cause });
        expect(typeof detail?.message).toBe('string');
        expect(detail?.message?.length).toBeGreaterThan(0);
    });
});

// Apple supplies TTML for a song it has timed lyrics for; the parsed lyric keeps the timing it had.
const wordLevelTtml = [
    '<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" itunes:timing="Word">',
    '<body dur="00:04.000"><div begin="00:01.000" end="00:03.000">',
    '<p begin="00:01.000" end="00:03.000" itunes:key="L1"><span begin="00:01.000" end="00:01.500">Hello</span> <span begin="00:01.500" end="00:02.500">world</span></p>',
    '</div></body></tt>',
].join('');
const lineLevelTtml = wordLevelTtml.replace('itunes:timing="Word"', 'itunes:timing="Line"');

describe('Apple Music lyrics and external playback', () => {
    const song = normalizeAppleMusicSong({ id: '123', type: 'songs', attributes: { name: 'Example' } });

    it('keeps whether Apple gave word-level or line-level timing', async () => {
        const request = vi.fn(async () => ({ ok: true, data: { ttml: wordLevelTtml } }));
        vi.stubGlobal('window', { electron: { appleMusicRequest: request } });
        const provider = createAppleMusicProvider(() => ({ configured: true }));
        const result = await provider.lyrics!.getLyrics(song);
        expect(result.lyrics?.isWordByWord).toBe(true);
        expect(result.lyrics?.ttml?.timingMode).toBe('Word');

        request.mockImplementation(async () => ({ ok: true, data: { ttml: lineLevelTtml } }));
        const lineLevel = await provider.lyrics!.getLyrics(song);
        expect(lineLevel.lyrics?.isWordByWord).toBe(false);
        expect(lineLevel.lyrics?.ttml?.timingMode).toBe('Line');
    });

    it('reports no lyrics rather than an error when Apple has none for the song', async () => {
        vi.stubGlobal('window', { electron: { appleMusicRequest: vi.fn(async () => ({ ok: false, error: 'lyrics-unavailable' })) } });
        const provider = createAppleMusicProvider(() => ({ configured: true }));
        await expect(provider.lyrics!.getLyrics(song)).resolves.toEqual({ lyrics: null, isPureMusic: false });
    });

    it('steers the companion by the catalog id and follows its status', async () => {
        const request = vi.fn(async (operation: string, params?: Record<string, unknown>) => {
            if (operation === 'playbackStatus') {
                return { ok: true, data: {
                    itemId: 'i.library', catalogId: '123', isPlaying: true, state: 2, positionMs: 45000, durationMs: 180000,
                } };
            }
            return { ok: true, data: {} };
        });
        vi.stubGlobal('window', { electron: { appleMusicRequest: request } });
        const provider = createAppleMusicProvider(() => ({ configured: true }));
        const external = provider.externalPlayback!;
        await external.play(song, 12.25);
        expect(request).toHaveBeenCalledWith('playSong', expect.objectContaining({ catalogId: '123', startSec: 12.25, requestKey: expect.any(String) }));
        const status = await external.getStatus(song);
        expect(status).toMatchObject({ mediaId: '123', isPlaying: true, positionMs: 45000, durationMs: 180000, ended: false });
        expect(external.isStatusForSong(song, status)).toBe(true);
        expect(external.isStatusForSong({ ...song, sourceRef: { kind: 'online', providerId: 'appleMusic', mediaId: 'i.other' } }, status)).toBe(false);
    });

    it('sends single repeat to the companion, but never to a live station', async () => {
        const request = vi.fn(async () => ({ ok: true, data: {} }));
        vi.stubGlobal('window', { electron: { appleMusicRequest: request } });
        const provider = createAppleMusicProvider(() => ({ configured: true }));
        const external = provider.externalPlayback!;
        await external.setRepeatOne!(true);
        expect(request).toHaveBeenCalledWith('setRepeatOne', { enabled: true });
        await external.setRepeatOne!(false);
        expect(request).toHaveBeenCalledWith('setRepeatOne', { enabled: false });

        const station = { ...song, sourceRef: { kind: 'online' as const, providerId: 'appleMusic', mediaId: 'ra.123', providerData: { resourceType: 'stations', isLive: true } } };
        await external.play(station, 0);
        expect(request).toHaveBeenCalledWith('playStation', { stationId: 'ra.123' });
        request.mockClear();
        await external.setRepeatOne!(true);
        expect(request).not.toHaveBeenCalledWith('setRepeatOne', expect.anything());
        await external.setRepeatOne!(false);
        expect(request).toHaveBeenCalledWith('setRepeatOne', { enabled: false });
    });

    it('plays an upload by its library id and keeps it out of the prepared tail', async () => {
        const upload = normalizeAppleMusicSong({ id: 'i.abc123', type: 'library-songs', attributes: { name: 'Upload', playParams: { id: 'i.abc123', kind: 'song' } } });
        const request = vi.fn(async (operation: string) => operation === 'playbackStatus'
            ? { ok: true, data: { itemId: 'i.abc123', catalogId: 'i.abc123', isPlaying: true, state: 2, positionMs: 1000, durationMs: 180000 } }
            : { ok: true, data: {} });
        vi.stubGlobal('window', { electron: { appleMusicRequest: request } });
        const provider = createAppleMusicProvider(() => ({ configured: true }));
        const external = provider.externalPlayback!;
        expect(provider.externalPlayback!.canPlay!(upload)).toBe(true);
        await external.play(upload, 0);
        expect(request).toHaveBeenCalledWith('playSong', expect.objectContaining({ catalogId: 'i.abc123' }));
        const status = await external.getStatus(upload);
        expect(status).toMatchObject({ mediaId: 'i.abc123', isPlaying: true });
        expect(external.isStatusForSong(upload, status)).toBe(true);
        expect(external.isPrepared!(upload)).toBe(false);
        // A catalog successor can still be prepared after an upload; an upload is never the tail.
        await external.prepareNext!(upload, [song]);
        expect(request).toHaveBeenCalledWith('prepareNext', { catalogId: 'i.abc123', nextIds: ['123'] });
        await external.play(song, 0);
        request.mockClear();
        await external.prepareNext!(song, [upload]);
        expect(request).toHaveBeenCalledWith('prepareNext', { catalogId: '123', nextIds: [] });
    });

    it('marks the end the player reports and rejects a malformed status', async () => {
        const request = vi.fn(async (): Promise<unknown> => ({ ok: true, data: {
            itemId: '123', catalogId: '123', isPlaying: false, state: 5, positionMs: 180000, durationMs: 180000,
        } }));
        vi.stubGlobal('window', { electron: { appleMusicRequest: request } });
        const provider = createAppleMusicProvider(() => ({ configured: true }));
        await expect(provider.externalPlayback!.getStatus(song)).resolves.toMatchObject({ ended: true });

        // stalled (9) is not the end; completed (10) is.
        request.mockImplementation(async () => ({ ok: true, data: {
            itemId: '123', catalogId: '123', isPlaying: false, state: 9, positionMs: 1000, durationMs: 180000,
        } }));
        await expect(provider.externalPlayback!.getStatus(song)).resolves.toMatchObject({ ended: false });
        request.mockImplementation(async () => ({ ok: true, data: {
            itemId: '123', catalogId: '123', isPlaying: false, state: 10, positionMs: 180000, durationMs: 180000,
        } }));
        await expect(provider.externalPlayback!.getStatus(song)).resolves.toMatchObject({ ended: true });

        request.mockImplementation(async () => ({ ok: true, data: { itemId: '123', isPlaying: true, positionMs: -1, durationMs: 10 } }));
        await expect(provider.externalPlayback!.getStatus(song)).rejects.toMatchObject({ code: 'invalid-response' });
    });

    it('waits through a player with no track instead of calling the answer malformed', async () => {
        const request = vi.fn(async () => ({ ok: true, data: {
            itemId: '', catalogId: '', isPlaying: false, state: 0, positionMs: 0, durationMs: 0,
        } }));
        vi.stubGlobal('window', { electron: { appleMusicRequest: request } });
        const provider = createAppleMusicProvider(() => ({ configured: true }));
        await expect(provider.externalPlayback!.getStatus(song)).resolves.toEqual({
            mediaId: '', isPlaying: false, positionMs: 0, durationMs: 0, ended: false,
        });
    });


    it('retains the completed song identity after MusicKit clears its item and time', async () => {
        let data = { itemId: '123', catalogId: '123', isPlaying: true, state: 2, positionMs: 179000, durationMs: 180000 };
        const request = vi.fn(async () => ({ ok: true, data }));
        vi.stubGlobal('window', { electron: { appleMusicRequest: request } });
        const external = createAppleMusicProvider(() => ({ configured: true })).externalPlayback!;
        await external.play(song, 0);
        await external.getStatus(song);
        data = { itemId: '', catalogId: '', isPlaying: false, state: 3, positionMs: 0, durationMs: 0 };
        await expect(external.getStatus(song)).resolves.toMatchObject({ ended: false });
        data.state = 10;
        await expect(external.getStatus(song)).resolves.toEqual({
            mediaId: '123', isPlaying: false, ended: true, positionMs: 180000, durationMs: 180000,
        });
        // A new attempt has not played: the previous song's completed state cannot skip it.
        await external.play(song, 0);
        await expect(external.getStatus(song)).resolves.toMatchObject({ mediaId: '', ended: false });
    });

    it('does not adopt another song completion or a late sample from an earlier attempt', async () => {
        let data = { itemId: '123', catalogId: '123', isPlaying: true, state: 2, positionMs: 179000, durationMs: 180000 };
        let resolve!: (value: unknown) => void;
        let wait = false;
        const request = vi.fn(async (operation: string): Promise<unknown> => {
            if (operation === 'playbackStatus' && wait) return new Promise(done => { resolve = done; });
            return { ok: true, data };
        });
        vi.stubGlobal('window', { electron: { appleMusicRequest: request } });
        const external = createAppleMusicProvider(() => ({ configured: true })).externalPlayback!;
        await external.play(song, 0);
        await external.getStatus(song);
        data = { ...data, itemId: '456', catalogId: '456' };
        await external.getStatus(song);
        data = { itemId: '', catalogId: '', isPlaying: false, state: 10, positionMs: 0, durationMs: 0 };
        await expect(external.getStatus(song)).resolves.toMatchObject({ ended: false });
        wait = true;
        const late = external.getStatus(song);
        await external.play(song, 0);
        resolve({ ok: true, data: { itemId: '123', catalogId: '123', isPlaying: true, state: 2, positionMs: 179000, durationMs: 180000 } });
        await late;
        wait = false;
        await expect(external.getStatus(song)).resolves.toMatchObject({ mediaId: '', ended: false });
    });


    it('adopts only the approved successor as completion of the old song', async () => {
        let data = { itemId: '123', catalogId: '123', isPlaying: true, state: 2, positionMs: 179000, durationMs: 180000 };
        vi.stubGlobal('window', { electron: { appleMusicRequest: vi.fn(async () => ({ ok: true, data })) } });
        const external = createAppleMusicProvider(() => ({ configured: true })).externalPlayback!;
        await external.play(song, 0);
        await external.getStatus(song);
        const next = normalizeAppleMusicSong({ id: '456', type: 'songs', attributes: { name: 'Next' } });
        await external.prepareNext!(song, [next]);
        data = { ...data, itemId: '456', catalogId: '456', positionMs: 100 };
        await expect(external.getStatus(song)).resolves.toMatchObject({ mediaId: '123', ended: true });
        await external.prepareNext!(song, []);
        await expect(external.getStatus(song)).resolves.toMatchObject({ mediaId: '456', ended: false });
    });


    it('keeps an already prepared handoff when an edit arrives after native advancement', async () => {
        let data = { itemId: '123', catalogId: '123', isPlaying: true, state: 2, positionMs: 179000, durationMs: 180000 };
        let stale = false;
        const request = vi.fn(async (operation: string): Promise<unknown> => operation === 'prepareNext' && stale
            ? { ok: false, error: 'stale-request' } : { ok: true, data });
        vi.stubGlobal('window', { electron: { appleMusicRequest: request } });
        const external = createAppleMusicProvider(() => ({ configured: true })).externalPlayback!;
        const next = normalizeAppleMusicSong({ id: '456', type: 'songs', attributes: { name: 'Next' } });
        const inserted = normalizeAppleMusicSong({ id: '789', type: 'songs', attributes: { name: 'Inserted' } });
        await external.play(song, 0);
        await external.getStatus(song);
        await external.prepareNext!(song, [next]);
        data = { ...data, itemId: '456', catalogId: '456', positionMs: 100, isPlaying: false };
        stale = true;
        await external.prepareNext!(song, [inserted, next]);
        await expect(external.getStatus(song)).resolves.toMatchObject({ mediaId: '123', ended: true });
        await external.prepareNext!(song, []);
        await expect(external.getStatus(song)).resolves.toMatchObject({ mediaId: '123', ended: true });
    });

    // A window rebuild: the companion still plays the song a window that is gone started.
    it('takes over a song another window started: prepares its successors and adopts their native advance', async () => {
        let data = { itemId: '123', catalogId: '123', isPlaying: true, state: 2, positionMs: 179000, durationMs: 180000 };
        const request = vi.fn(async (_operation: string, _params?: Record<string, unknown>) => ({ ok: true, data }));
        vi.stubGlobal('window', { electron: { appleMusicRequest: request } });
        const external = createAppleMusicProvider(() => ({ configured: true })).externalPlayback!;
        const next = normalizeAppleMusicSong({ id: '456', type: 'songs', attributes: { name: 'Next' } });
        // Without a play of this window's there is nothing to prepare successors for.
        await external.prepareNext!(song, [next]);
        expect(request).not.toHaveBeenCalledWith('prepareNext', expect.anything());

        external.adopt!(song);
        await external.getStatus(song);
        await external.prepareNext!(song, [next]);
        expect(request).toHaveBeenCalledWith('prepareNext', { catalogId: '123', nextIds: ['456'] });
        expect(request).not.toHaveBeenCalledWith('playSong', expect.anything());
        data = { ...data, itemId: '456', catalogId: '456', positionMs: 100 };
        await expect(external.getStatus(song)).resolves.toMatchObject({ mediaId: '123', ended: true });
        expect(external.isPrepared!(next)).toBe(true);
    });

    it('takes over a song whose end MusicKit already cleared, and a live station without a song attempt', async () => {
        let data = { itemId: '', catalogId: '', isPlaying: false, state: 10, positionMs: 0, durationMs: 0 };
        const request = vi.fn(async (_operation: string, _params?: Record<string, unknown>) => ({ ok: true, data }));
        vi.stubGlobal('window', { electron: { appleMusicRequest: request } });
        const external = createAppleMusicProvider(() => ({ configured: true })).externalPlayback!;
        external.adopt!(song);
        await expect(external.getStatus(song)).resolves.toMatchObject({ mediaId: '123', ended: true });

        const station = { ...song, sourceRef: { kind: 'online' as const, providerId: 'appleMusic', mediaId: 'ra.123', providerData: { resourceType: 'stations', isLive: true } } };
        external.adopt!(station);
        data = { itemId: 'ra.123', catalogId: 'ra.123', isPlaying: true, state: 2, positionMs: 0, durationMs: 0 };
        await expect(external.getStatus(station)).resolves.toMatchObject({ mediaId: 'ra.123', isPlaying: true });
        await external.prepareNext!(station, [song]);
        // A live broadcast has no timeline: a seek is not sent, as after the station was started here.
        await external.seek(30);
        expect(request).not.toHaveBeenCalledWith('prepareNext', expect.anything());
        expect(request).not.toHaveBeenCalledWith('seek', expect.anything());
    });

    it('is the provider the registry holds', () => {
        const registered = getOnlineMusicProvider('appleMusic');
        expect(registered?.capabilities.externalPlayback).toBe(true);
        expect(registered?.capabilities.playback).toBe(false);
        expect(registered?.externalPlayback).toBeDefined();
    });
});
