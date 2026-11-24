import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { getAppleMusicTransportAvailability, requestAppleMusic, APPLE_MUSIC_COMPANION_START_ERRORS } from '../../../src/services/onlineMusic/appleMusic/appleMusicTransport';

// The renderer set must stay identical to the main process one (electron/appleMusic/
// companionClient.cjs): the two sides cannot share a definition, so a drift would
// classify the same start failure differently on each side.
const require = createRequire(import.meta.url);
const { COMPANION_START_ERRORS } = require('../../../electron/appleMusic/companionClient.cjs');

// The renderer must receive common provider errors, not companion protocol details or credentials.
afterEach(() => { vi.unstubAllGlobals(); });

describe('Apple Music transport', () => {
    it('keeps the start failure codes identical to the main process', () => {
        expect([...APPLE_MUSIC_COMPANION_START_ERRORS].sort()).toEqual([...COMPANION_START_ERRORS].sort());
    });
    it('returns the companion result through its preload boundary', async () => {
        const request = vi.fn(async () => ({ ok: true, data: { items: [] } }));
        vi.stubGlobal('window', { electron: { appleMusicRequest: request } });
        await expect(requestAppleMusic('search', { query: 'example' })).resolves.toEqual({ items: [] });
        expect(request).toHaveBeenCalledWith('search', { query: 'example' });
    });

    it('maps authentication and malformed-response errors to the common contract', async () => {
        vi.stubGlobal('window', { electron: { appleMusicRequest: vi.fn(async () => ({ ok: false, error: 'auth-required' })) } });
        await expect(requestAppleMusic('playlists')).rejects.toMatchObject({ code: 'auth-required', providerId: 'appleMusic' });
        vi.stubGlobal('window', { electron: { appleMusicRequest: vi.fn(async () => ({ ok: false, error: 'invalid-response' })) } });
        await expect(requestAppleMusic('playlists')).rejects.toMatchObject({ code: 'invalid-response' });
    });

    it('includes only allowlisted playback stages in failures', async () => {
        const request = vi.fn(async () => ({ ok: false, error: 'playback-failed', playbackStage: 'play' }));
        vi.stubGlobal('window', { electron: { appleMusicRequest: request } });
        await expect(requestAppleMusic('playSong')).rejects.toMatchObject({ code: 'not-playable', cause: 'playback-failed', message: 'Apple Music companion request failed (stage: play)' });
        request.mockResolvedValueOnce({ ok: false, error: 'playback-failed', playbackStage: 'private-url-or-token' });
        await expect(requestAppleMusic('playSong')).rejects.toMatchObject({ message: 'Apple Music companion request failed' });
    });
    it('reports an absent desktop bridge without making a request', async () => {
        vi.stubGlobal('window', {});
        await expect(requestAppleMusic('accountStatus')).rejects.toMatchObject({ code: 'unavailable' });
    });

    it('passes ping through as a health check, not a MusicKit call', async () => {
        const request = vi.fn(async () => ({ ok: true, data: {} }));
        vi.stubGlobal('window', { electron: { appleMusicRequest: request } });
        await expect(requestAppleMusic('ping')).resolves.toEqual({});
        expect(request).toHaveBeenCalledWith('ping', {});
    });

    it.each(['companion-not-found', 'companion-start-timeout', 'protocol-mismatch', 'companion-start-failed'])('maps the classified start failure %s to unavailable, keeping its code', async (error) => {
        vi.stubGlobal('window', { electron: { appleMusicRequest: vi.fn(async () => ({ ok: false, error })) } });
        await expect(requestAppleMusic('accountStatus')).rejects.toMatchObject({ code: 'unavailable', cause: error });
    });

    it('maps an unsupported system to unsupported, keeping its code', async () => {
        vi.stubGlobal('window', { electron: { appleMusicRequest: vi.fn(async () => ({ ok: false, error: 'companion-unsupported' })) } });
        await expect(requestAppleMusic('accountStatus')).rejects.toMatchObject({ code: 'unsupported', cause: 'companion-unsupported' });
    });
});

describe('Apple Music transport availability', () => {
    it('offers the source on Windows with the desktop bridge', () => {
        vi.stubGlobal('window', { electron: { platform: 'win32', appleMusicRequest: vi.fn() } });
        expect(getAppleMusicTransportAvailability()).toEqual({ configured: true });
    });
    it('offers the source on macOS with the desktop bridge only', () => {
        const request = vi.fn();
        vi.stubGlobal('window', { electron: { platform: 'darwin', appleMusicRequest: request } });
        expect(getAppleMusicTransportAvailability()).toEqual({ configured: true });
        vi.stubGlobal('window', { electron: { platform: 'linux', appleMusicRequest: request } });
        expect(getAppleMusicTransportAvailability()).toEqual({ configured: false, reason: 'not-configured', messageKey: 'home.appleMusicLinuxUnsupported' });
        vi.stubGlobal('window', { electron: { platform: 'darwin' } });
        expect(getAppleMusicTransportAvailability()).toEqual({ configured: false, reason: 'runtime-unavailable' });
        vi.stubGlobal('window', {});
        expect(getAppleMusicTransportAvailability()).toEqual({ configured: false, reason: 'runtime-unavailable' });
    });
});
