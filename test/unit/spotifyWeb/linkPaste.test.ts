// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseSpotifyWebLink } from '@/services/onlineMusic/spotifyWeb/spotifyWebLinkPaste';
import { omni } from '@/services/onlineMusic/omni';
import { playlist, track } from './fixtures';

// 粘贴链接解析与解析后的去向：mock fetch，不发真实请求。
describe('Spotify Web link parsing', () => {
    const cases: Array<[string, { kind: string; id: string } | null]> = [
        ['https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC', { kind: 'track', id: '4uLU6hMCjMI75M1A2tKUQC' }],
        ['https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=abc123', { kind: 'track', id: '4uLU6hMCjMI75M1A2tKUQC' }],
        ['https://open.spotify.com/intl-de/track/4uLU6hMCjMI75M1A2tKUQC', { kind: 'track', id: '4uLU6hMCjMI75M1A2tKUQC' }],
        ['听听这首 https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC', { kind: 'track', id: '4uLU6hMCjMI75M1A2tKUQC' }],
        ['https://open.spotify.com/playlist/37i9dQZF1DX4WYpdgoIcn6', { kind: 'playlist', id: '37i9dQZF1DX4WYpdgoIcn6' }],
        ['https://open.spotify.com/album/6JWc4iAiJ9l7Z5q2X3Y4Z5', { kind: 'album', id: '6JWc4iAiJ9l7Z5q2X3Y4Z5' }],
        ['https://open.spotify.com/artist/42aaaaaaaaaaaaaaaaaaaa', { kind: 'artist', id: '42aaaaaaaaaaaaaaaaaaaa' }],
        ['spotify:track:4uLU6hMCjMI75M1A2tKUQC', { kind: 'track', id: '4uLU6hMCjMI75M1A2tKUQC' }],
        ['spotify:playlist:37i9dQZF1DX4WYpdgoIcn6', { kind: 'playlist', id: '37i9dQZF1DX4WYpdgoIcn6' }],
        ['spotify:album:6JWc4iAiJ9l7Z5q2X3Y4Z5', { kind: 'album', id: '6JWc4iAiJ9l7Z5q2X3Y4Z5' }],
        ['spotify:artist:42aaaaaaaaaaaaaaaaaaaa', { kind: 'artist', id: '42aaaaaaaaaaaaaaaaaaaa' }],
        ['', null],
        ['  ', null],
        ['hello', null],
        ['https://open.spotify.com/track/short', null],
        ['https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQCC', null],
        ['https://example.com/track/4uLU6hMCjMI75M1A2tKUQC', null],
        ['https://open.spotify.com/user/someone', null],
        ['https://open.spotify.com/episode/4uLU6hMCjMI75M1A2tKUQC', { kind: 'episode', id: '4uLU6hMCjMI75M1A2tKUQC' }],
        ['https://open.spotify.com/show/4uLU6hMCjMI75M1A2tKUQC', { kind: 'show', id: '4uLU6hMCjMI75M1A2tKUQC' }],
        ['https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC?utm_source=generator', { kind: 'track', id: '4uLU6hMCjMI75M1A2tKUQC' }],
        ['spotify:episode:4uLU6hMCjMI75M1A2tKUQC', { kind: 'episode', id: '4uLU6hMCjMI75M1A2tKUQC' }],
        ['spotify:show:4uLU6hMCjMI75M1A2tKUQC', { kind: 'show', id: '4uLU6hMCjMI75M1A2tKUQC' }],
    ];
    it.each(cases)('parses %s', (text, expected) => {
        expect(parseSpotifyWebLink(text)).toEqual(expected);
    });
});

describe('Spotify Web pasted-link resolution', () => {
    const seedSession = () => {
        localStorage.setItem('online_provider:spotifyWeb:session', JSON.stringify({
            accessToken: 'fake-access-token',
            refreshToken: 'fake-refresh-token',
            expiresAtMs: Date.now() + 3_600_000,
            product: 'premium',
        }));
    };

    const jsonResponse = (status: number, body: unknown) => ({
        ok: status >= 200 && status < 300,
        status,
        text: async () => (body === null ? '' : JSON.stringify(body)),
        headers: { get: () => null },
    });

    beforeEach(() => {
        vi.stubEnv('VITE_SPOTIFY_CLIENT_ID', 'fake-client-id');
        vi.stubGlobal('fetch', vi.fn());
        seedSession();
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        localStorage.clear();
        sessionStorage.clear();
    });

    it('resolves a pasted track link to a song for the queue', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, track()) as unknown as Response);
        const resolution = await omni.resolvePastedLink('spotifyWeb', 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=x');
        expect(resolution).toMatchObject({
            kind: 'track',
            song: {
                durationMs: 200000,
                sourceRef: { kind: 'online', providerId: 'spotifyWeb', mediaId: '4uLU6hMCjMI75M1A2tKUQC' },
            },
        });
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('https://api.spotify.com/v1/tracks/4uLU6hMCjMI75M1A2tKUQC');
    });

    it('resolves a pasted playlist link to its collection', async () => {
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(200, playlist()) as unknown as Response);
        const resolution = await omni.resolvePastedLink('spotifyWeb', 'spotify:playlist:37i9dQZF1DX4WYpdgoIcn6');
        expect(resolution).toMatchObject({
            kind: 'playlist',
            collection: { providerId: 'spotifyWeb', id: '37i9dQZF1DX4WYpdgoIcn6' },
        });
        expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('https://api.spotify.com/v1/playlists/37i9dQZF1DX4WYpdgoIcn6');
    });

    it('parses album and artist links but does not open them yet', async () => {
        await expect(omni.resolvePastedLink('spotifyWeb', 'https://open.spotify.com/album/6JWc4iAiJ9l7Z5q2X3Y4Z5'))
            .resolves.toEqual({ kind: 'unsupported', reason: 'unsupported-kind' });
        await expect(omni.resolvePastedLink('spotifyWeb', 'spotify:artist:42aaaaaaaaaaaaaaaaaaaa'))
            .resolves.toEqual({ kind: 'unsupported', reason: 'unsupported-kind' });
        expect(fetch).not.toHaveBeenCalled();
    });

    it('answers unsupported-podcast for episode and show links instead of no-link-or-id', async () => {
        await expect(omni.resolvePastedLink('spotifyWeb', 'https://open.spotify.com/episode/4uLU6hMCjMI75M1A2tKUQC'))
            .resolves.toEqual({ kind: 'unsupported', reason: 'unsupported-podcast' });
        await expect(omni.resolvePastedLink('spotifyWeb', 'spotify:show:4uLU6hMCjMI75M1A2tKUQC'))
            .resolves.toEqual({ kind: 'unsupported', reason: 'unsupported-podcast' });
        expect(fetch).not.toHaveBeenCalled();
    });

    it('answers no-link-or-id for unparseable text, and not-found for a deleted track', async () => {
        await expect(omni.resolvePastedLink('spotifyWeb', 'not a link'))
            .resolves.toEqual({ kind: 'unsupported', reason: 'no-link-or-id' });
        vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(404, { error: { status: 404, message: 'Not found' } }) as unknown as Response);
        await expect(omni.resolvePastedLink('spotifyWeb', 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC'))
            .resolves.toEqual({ kind: 'unsupported', reason: 'not-found' });
    });
});
