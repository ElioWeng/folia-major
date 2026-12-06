// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { disconnectSpotifyWebPlayer, spotifyWebExternalPlayback } from '@/services/onlineMusic/spotifyWeb/spotifyWebExternalPlayback';
import { normalizeSpotifyWebSong } from '@/services/onlineMusic/spotifyWeb/spotifyWebNormalize';
import { omni } from '@/services/onlineMusic/omni';
import { track } from './fixtures';

// The Web Playback SDK steering with a stubbed `window.Spotify` player and mocked
// fetch: no real SDK script is loaded, no real request is sent, no real account plays.
describe('Spotify Web external playback', () => {
    type Listener = (payload: { device_id?: string; message?: string }) => void;

    class FakeSpotifyPlayer {
        static instances: FakeSpotifyPlayer[] = [];
        listeners = new Map<string, Listener[]>();
        state: unknown = null;
        connectCalls = 0;
        disconnectCalls = 0;
        pauseCalls = 0;
        resumeCalls = 0;
        seekCalls: number[] = [];
        activateCalls = 0;
        options: { name: string; getOAuthToken: (callback: (token: string) => void) => void };

        constructor(options: { name: string; getOAuthToken: (callback: (token: string) => void) => void }) {
            this.options = options;
            FakeSpotifyPlayer.instances.push(this);
        }

        addListener(event: string, callback: Listener): boolean {
            const list = this.listeners.get(event) ?? [];
            list.push(callback);
            this.listeners.set(event, list);
            return true;
        }

        removeListener(): boolean {
            return true;
        }

        emit(event: string, payload: { device_id?: string; message?: string } = {}) {
            this.listeners.get(event)?.forEach((callback) => callback(payload));
        }

        async connect(): Promise<boolean> {
            this.connectCalls += 1;
            setTimeout(() => this.emit('ready', { device_id: 'fake-device-id' }), 0);
            return true;
        }

        disconnect(): void {
            this.disconnectCalls += 1;
        }

        async getCurrentState(): Promise<unknown> {
            return this.state;
        }

        async pause(): Promise<void> {
            this.pauseCalls += 1;
        }

        async resume(): Promise<void> {
            this.resumeCalls += 1;
        }

        async seek(positionMs: number): Promise<void> {
            this.seekCalls.push(positionMs);
        }

        async activateElement(): Promise<void> {
            this.activateCalls += 1;
        }
    }

    const seedSession = (overrides: Record<string, unknown> = {}) => {
        localStorage.setItem('online_provider:spotifyWeb:session', JSON.stringify({
            accessToken: 'fake-access-token',
            refreshToken: 'fake-refresh-token',
            expiresAtMs: Date.now() + 3_600_000,
            product: 'premium',
            ...overrides,
        }));
    };

    const jsonResponse = (status: number, body: unknown) => ({
        ok: status >= 200 && status < 300,
        status,
        text: async () => (body === null ? '' : JSON.stringify(body)),
        headers: { get: () => null },
    });

    const song = () => normalizeSpotifyWebSong(track());

    beforeEach(() => {
        vi.stubEnv('VITE_SPOTIFY_CLIENT_ID', 'fake-client-id');
        vi.stubGlobal('fetch', vi.fn());
        (window as unknown as { Spotify: unknown }).Spotify = { Player: FakeSpotifyPlayer };
        FakeSpotifyPlayer.instances = [];
        seedSession();
    });

    afterEach(() => {
        disconnectSpotifyWebPlayer();
        delete (window as unknown as { Spotify?: unknown }).Spotify;
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        localStorage.clear();
        sessionStorage.clear();
    });

    it('refuses to play without a session, and reports a free account as subscription-required', async () => {
        expect(spotifyWebExternalPlayback.canPlay!(song())).toBe(true);
        seedSession({ product: 'free' });
        expect(spotifyWebExternalPlayback.canPlay!(song())).toBe(false);
        vi.mocked(fetch).mockResolvedValueOnce(
            jsonResponse(403, { error: { status: 403, message: 'Player command failed: Premium required', reason: 'PREMIUM_REQUIRED' } }) as unknown as Response,
        );
        await expect(spotifyWebExternalPlayback.play!(song(), 0))
            .rejects.toMatchObject({ code: 'subscription-required', providerId: 'spotifyWeb' });

        localStorage.clear();
        expect(spotifyWebExternalPlayback.canPlay!(song())).toBe(false);
        await expect(spotifyWebExternalPlayback.play!(song(), 0))
            .rejects.toMatchObject({ code: 'auth-required', providerId: 'spotifyWeb' });
    });

    it('hands the player a fresh token through getOAuthToken', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(204, null) as unknown as Response);
        await spotifyWebExternalPlayback.play!(song(), 0);
        const player = FakeSpotifyPlayer.instances[0]!;
        const token = await new Promise<string>((resolve) => player.options.getOAuthToken(resolve));
        expect(token).toBe('fake-access-token');
    });

    it('transfers playback to the SDK device at the requested position', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(204, null) as unknown as Response);
        await spotifyWebExternalPlayback.play!(song(), 12);
        const player = FakeSpotifyPlayer.instances[0]!;
        expect(player.connectCalls).toBe(1);
        expect(player.activateCalls).toBe(1);
        const call = vi.mocked(fetch).mock.calls[0];
        expect(call[0]).toBe('https://api.spotify.com/v1/me/player/play?device_id=fake-device-id');
        expect(call[1]?.method).toBe('PUT');
        expect(JSON.parse(String(call[1]?.body ?? '{}'))).toEqual({
            uris: ['spotify:track:4uLU6hMCjMI75M1A2tKUQC'],
            position_ms: 12000,
        });
        expect(FakeSpotifyPlayer.instances).toHaveLength(1);
    });

    it('drives pause, resume and seek through the SDK player', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(204, null) as unknown as Response);
        await spotifyWebExternalPlayback.play!(song(), 0);
        const player = FakeSpotifyPlayer.instances[0]!;
        await spotifyWebExternalPlayback.pause!();
        await spotifyWebExternalPlayback.resume!();
        await spotifyWebExternalPlayback.seek!(30);
        expect(player.pauseCalls).toBe(1);
        expect(player.resumeCalls).toBe(1);
        expect(player.seekCalls).toEqual([30000]);
    });

    it('maps the player state, falling back to the track duration and then the song duration', async () => {
        // No player yet: nothing is sounding.
        await expect(spotifyWebExternalPlayback.getStatus!(song())).resolves.toMatchObject({
            mediaId: '4uLU6hMCjMI75M1A2tKUQC', isPlaying: false, positionMs: 0, durationMs: 200000, ended: false,
        });
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(204, null) as unknown as Response);
        await spotifyWebExternalPlayback.play!(song(), 0);
        const player = FakeSpotifyPlayer.instances[0]!;
        player.state = {
            paused: false, position: 12345, duration: 200000,
            track_window: { current_track: { uri: 'spotify:track:4uLU6hMCjMI75M1A2tKUQC', duration_ms: 200000 } },
        };
        await expect(spotifyWebExternalPlayback.getStatus!(song())).resolves.toMatchObject({
            mediaId: '4uLU6hMCjMI75M1A2tKUQC', isPlaying: true, positionMs: 12345, durationMs: 200000, ended: false,
        });
        player.state = {
            paused: true, position: 5000,
            track_window: { current_track: { uri: 'spotify:track:4uLU6hMCjMI75M1A2tKUQC', duration_ms: 180000 } },
        };
        await expect(spotifyWebExternalPlayback.getStatus!(song())).resolves.toMatchObject({
            isPlaying: false, positionMs: 5000, durationMs: 180000,
        });
        player.state = null;
        await expect(spotifyWebExternalPlayback.getStatus!(song())).resolves.toMatchObject({
            isPlaying: false, positionMs: 0, durationMs: 200000,
        });
    });

    it('queues up to five upcoming tracks once, and resets the queue for a new song', async () => {
        vi.mocked(fetch).mockResolvedValue(jsonResponse(204, null) as unknown as Response);
        await spotifyWebExternalPlayback.play!(song(), 0);
        const next = normalizeSpotifyWebSong(track('5BCQLQyCrcL0xK9rZxC8t7'));
        await spotifyWebExternalPlayback.prepareNext!(song(), [next, next, song()]);
        const queueCalls = vi.mocked(fetch).mock.calls.filter((call) => String(call[0]).includes('/me/player/queue'));
        expect(queueCalls).toHaveLength(1);
        expect(String(queueCalls[0]?.[0])).toContain('uri=spotify%3Atrack%3A5BCQLQyCrcL0xK9rZxC8t7');
        // The same upcoming list again: already queued, so nothing more is sent.
        await spotifyWebExternalPlayback.prepareNext!(song(), [next]);
        expect(vi.mocked(fetch).mock.calls.filter((call) => String(call[0]).includes('/me/player/queue'))).toHaveLength(1);
    });

    it('refuses further playback once the SDK reports a non-Premium account', async () => {
        vi.mocked(fetch).mockResolvedValue(jsonResponse(204, null) as unknown as Response);
        await spotifyWebExternalPlayback.play!(song(), 0);
        const player = FakeSpotifyPlayer.instances[0]!;
        player.emit('account_error', { message: 'Premium required' });
        expect(spotifyWebExternalPlayback.canPlay!(song())).toBe(false);
        await expect(spotifyWebExternalPlayback.play!(song(), 0))
            .rejects.toMatchObject({ code: 'subscription-required', providerId: 'spotifyWeb' });
        expect(JSON.parse(localStorage.getItem('online_provider:spotifyWeb:session') ?? '{}')).toMatchObject({ product: 'free' });
    });

    it('adopts the queued next track when the SDK advances on its own', async () => {
        vi.mocked(fetch).mockResolvedValue(jsonResponse(204, null) as unknown as Response);
        const first = song();
        const second = normalizeSpotifyWebSong(track('5BCQLQyCrcL0xK9rZxC8t7'));
        await spotifyWebExternalPlayback.play!(first, 0);
        const player = FakeSpotifyPlayer.instances[0]!;
        await spotifyWebExternalPlayback.prepareNext!(first, [second]);
        player.state = {
            paused: false, position: 1000, duration: 200000,
            track_window: { current_track: { id: '4uLU6hMCjMI75M1A2tKUQC', uri: 'spotify:track:4uLU6hMCjMI75M1A2tKUQC', duration_ms: 200000 } },
        };
        await expect(spotifyWebExternalPlayback.getStatus!(first)).resolves.toMatchObject({
            mediaId: '4uLU6hMCjMI75M1A2tKUQC', isPlaying: true,
        });
        player.state = {
            paused: false, position: 500, duration: 180000,
            track_window: { current_track: { id: '5BCQLQyCrcL0xK9rZxC8t7', uri: 'spotify:track:5BCQLQyCrcL0xK9rZxC8t7', duration_ms: 180000 } },
        };
        await expect(spotifyWebExternalPlayback.getStatus!(first)).resolves.toEqual({
            mediaId: '4uLU6hMCjMI75M1A2tKUQC', isPlaying: false, ended: true, durationMs: 200000, positionMs: 200000,
        });
        const callsBefore = vi.mocked(fetch).mock.calls.length;
        await spotifyWebExternalPlayback.play!(second, 0);
        expect(vi.mocked(fetch).mock.calls.slice(callsBefore).filter((call) => String(call[0]).includes('/me/player/play'))).toHaveLength(0);
        await expect(spotifyWebExternalPlayback.getStatus!(second)).resolves.toMatchObject({
            mediaId: '5BCQLQyCrcL0xK9rZxC8t7', isPlaying: true, positionMs: 500, durationMs: 180000, ended: false,
        });
    });

    it('reports the foreign track when the user plays another song elsewhere', async () => {
        vi.mocked(fetch).mockResolvedValue(jsonResponse(204, null) as unknown as Response);
        await spotifyWebExternalPlayback.play!(song(), 0);
        const player = FakeSpotifyPlayer.instances[0]!;
        player.state = {
            paused: false, position: 1000, duration: 200000,
            track_window: { current_track: { id: '4uLU6hMCjMI75M1A2tKUQC', uri: 'spotify:track:4uLU6hMCjMI75M1A2tKUQC', duration_ms: 200000 } },
        };
        await spotifyWebExternalPlayback.getStatus!(song());
        player.state = {
            paused: false, position: 3000, duration: 240000,
            track_window: { current_track: { id: '6rqhFgbbKwnb9MLmUQDhG6', uri: 'spotify:track:6rqhFgbbKwnb9MLmUQDhG6', duration_ms: 240000 } },
        };
        await expect(spotifyWebExternalPlayback.getStatus!(song())).resolves.toMatchObject({
            mediaId: '6rqhFgbbKwnb9MLmUQDhG6', isPlaying: true, positionMs: 3000, durationMs: 240000, ended: false,
        });
    });

    it('reports the asked song as not playing when the SDK state lags before the first play', async () => {
        vi.mocked(fetch).mockResolvedValue(jsonResponse(204, null) as unknown as Response);
        await spotifyWebExternalPlayback.play!(song(), 0);
        const player = FakeSpotifyPlayer.instances[0]!;
        player.state = {
            paused: false, position: 3000, duration: 240000,
            track_window: { current_track: { id: '6rqhFgbbKwnb9MLmUQDhG6', uri: 'spotify:track:6rqhFgbbKwnb9MLmUQDhG6', duration_ms: 240000 } },
        };
        await expect(spotifyWebExternalPlayback.getStatus!(song())).resolves.toEqual({
            mediaId: '4uLU6hMCjMI75M1A2tKUQC', isPlaying: false, positionMs: 0, durationMs: 200000, ended: false,
        });
    });

    it('reports the asked song as ended when the SDK is already well into a queued next track', async () => {
        vi.mocked(fetch).mockResolvedValue(jsonResponse(204, null) as unknown as Response);
        const first = song();
        const second = normalizeSpotifyWebSong(track('5BCQLQyCrcL0xK9rZxC8t7'));
        await spotifyWebExternalPlayback.play!(first, 0);
        const player = FakeSpotifyPlayer.instances[0]!;
        await spotifyWebExternalPlayback.prepareNext!(first, [second]);
        // No poll ever saw the first song playing, but the SDK is already 5s
        // into the queued next track: lag cannot explain that, so the first
        // song is reported as ended instead of stalling the queue.
        player.state = {
            paused: false, position: 5000, duration: 180000,
            track_window: { current_track: { id: '5BCQLQyCrcL0xK9rZxC8t7', uri: 'spotify:track:5BCQLQyCrcL0xK9rZxC8t7', duration_ms: 180000 } },
        };
        await expect(spotifyWebExternalPlayback.getStatus!(first)).resolves.toEqual({
            mediaId: '4uLU6hMCjMI75M1A2tKUQC', isPlaying: false, ended: true, durationMs: 200000, positionMs: 200000,
        });
    });

    it('still reports not playing when the SDK only just reached a queued next track', async () => {
        vi.mocked(fetch).mockResolvedValue(jsonResponse(204, null) as unknown as Response);
        const first = song();
        const second = normalizeSpotifyWebSong(track('5BCQLQyCrcL0xK9rZxC8t7'));
        await spotifyWebExternalPlayback.play!(first, 0);
        const player = FakeSpotifyPlayer.instances[0]!;
        await spotifyWebExternalPlayback.prepareNext!(first, [second]);
        player.state = {
            paused: false, position: 500, duration: 180000,
            track_window: { current_track: { id: '5BCQLQyCrcL0xK9rZxC8t7', uri: 'spotify:track:5BCQLQyCrcL0xK9rZxC8t7', duration_ms: 180000 } },
        };
        await expect(spotifyWebExternalPlayback.getStatus!(first)).resolves.toEqual({
            mediaId: '4uLU6hMCjMI75M1A2tKUQC', isPlaying: false, positionMs: 0, durationMs: 200000, ended: false,
        });
    });

    it('connects the player only once for concurrent steering calls', async () => {
        vi.mocked(fetch).mockResolvedValue(jsonResponse(204, null) as unknown as Response);
        await Promise.all([
            spotifyWebExternalPlayback.play!(song(), 0),
            spotifyWebExternalPlayback.pause!(),
        ]);
        expect(FakeSpotifyPlayer.instances).toHaveLength(1);
        expect(FakeSpotifyPlayer.instances[0]!.connectCalls).toBe(1);
    });

    it('tears the player down on disconnect', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(204, null) as unknown as Response);
        await spotifyWebExternalPlayback.play!(song(), 0);
        const player = FakeSpotifyPlayer.instances[0]!;
        disconnectSpotifyWebPlayer();
        expect(player.disconnectCalls).toBe(1);
        await expect(spotifyWebExternalPlayback.getStatus!(song())).resolves.toMatchObject({ isPlaying: false });
    });

    it('reports full-track availability by account tier, counting an unread tier as blocked', () => {
        // Premium: the player sounds whole songs.
        expect(spotifyWebExternalPlayback.canPlayFullTrack!(song())).toBe(true);
        expect(omni.canPlayFullTrackExternally(song())).toBe(true);
        // Free: known blocked.
        seedSession({ product: 'free' });
        expect(spotifyWebExternalPlayback.canPlayFullTrack!(song())).toBe(false);
        expect(omni.canPlayFullTrackExternally(song())).toBe(false);
        // Unread tier: blocked too — the queue must not gamble a play on it — while the
        // plain `canPlay` stays optimistic about the same session.
        seedSession({ product: null });
        expect(spotifyWebExternalPlayback.canPlayFullTrack!(song())).toBe(false);
        expect(omni.canPlayFullTrackExternally(song())).toBe(false);
        expect(spotifyWebExternalPlayback.canPlay!(song())).toBe(true);
        // Signed out: blocked.
        localStorage.clear();
        expect(spotifyWebExternalPlayback.canPlayFullTrack!(song())).toBe(false);
        expect(omni.canPlayFullTrackExternally(song())).toBe(false);
    });
});
