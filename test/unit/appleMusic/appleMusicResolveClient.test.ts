import { afterEach, describe, expect, it, vi } from 'vitest';
import { APPLE_RESOLVE_ENDPOINT, resolveAppleMusicTrackInfo } from '@/services/onlineMusic/appleMusic/appleMusicResolve';

// test/unit/appleMusic/appleMusicResolveClient.test.ts
// The browser side of /api/apple/resolve: it asks the same-origin endpoint what
// song a pasted link is and reads back name, artist and cover. Everything that
// can go wrong reads as no answer (null) — the panel simply shows no resolved
// info, and the embed player and the lyrics matching carry on untouched.
// The server may answer a preview address, and this client reads it into the
// type — only for the trial-clip mode (AppleMusicPreviewMode), which plays it
// through its own <audio>. Nothing else reads the field: the full-track player
// never sees it. fetch is always injected here; nothing touches the network.

const okResponse = (body: unknown): Response => ({
    ok: true,
    json: async () => body,
} as unknown as Response);

const fullBody = {
    id: '1544494392',
    storefront: 'us',
    title: 'Hello',
    artist: 'Adele',
    album: '25',
    cover: 'https://example.org/cover.jpg',
    durationMs: 295502,
    embedUrl: 'https://embed.music.apple.com/us/album/1544494115?i=1544494392',
    previewUrl: 'https://example.org/preview.m4a',
};

describe('asking /api/apple/resolve', () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it('asks the endpoint for the pasted link and reads back name, artist and cover', async () => {
        const fetchImpl = vi.fn(async () => okResponse(fullBody));
        const track = await resolveAppleMusicTrackInfo('https://music.apple.com/us/album/hello/1544494115?i=1544494392', { fetchImpl });

        expect(track).toEqual({
            id: '1544494392',
            storefront: 'us',
            title: 'Hello',
            artist: 'Adele',
            album: '25',
            cover: 'https://example.org/cover.jpg',
            durationMs: 295502,
            embedUrl: 'https://embed.music.apple.com/us/album/1544494115?i=1544494392',
            previewUrl: 'https://example.org/preview.m4a',
        });
        // The preview address survives only as an https address, and only the
        // trial-clip mode reads it — the full-track player never sees it.
        expect(track?.previewUrl).toBe('https://example.org/preview.m4a');
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe(`${APPLE_RESOLVE_ENDPOINT}?url=${encodeURIComponent('https://music.apple.com/us/album/hello/1544494115?i=1544494392')}`);
        expect(init.method).toBeUndefined();
    });

    it('reads nulls when the endpoint has no album, cover or duration', async () => {
        const fetchImpl = vi.fn(async () => okResponse({
            id: '123', storefront: 'us', title: 'Example', artist: 'Artist',
            album: null, cover: null, durationMs: null,
            embedUrl: 'https://embed.music.apple.com/us/album/88?i=123',
        }));
        const track = await resolveAppleMusicTrackInfo('https://music.apple.com/us/song/123', { fetchImpl });
        expect(track).toEqual({
            id: '123', storefront: 'us', title: 'Example', artist: 'Artist',
            album: null, cover: null, durationMs: null,
            embedUrl: 'https://embed.music.apple.com/us/album/88?i=123',
        });
    });

    it('reads no answer from a failed endpoint, bad JSON, or an unusable shape', async () => {
        const failed = vi.fn(async () => ({ ok: false, json: async () => ({}) } as unknown as Response));
        expect(await resolveAppleMusicTrackInfo('https://music.apple.com/us/song/123', { fetchImpl: failed })).toBeNull();

        const badJson = vi.fn(async () => ({ ok: true, json: async () => { throw new Error('bad json'); } } as unknown as Response));
        expect(await resolveAppleMusicTrackInfo('https://music.apple.com/us/song/123', { fetchImpl: badJson })).toBeNull();

        const noTitle = vi.fn(async () => okResponse({ ...fullBody, title: undefined }));
        expect(await resolveAppleMusicTrackInfo('https://music.apple.com/us/song/123', { fetchImpl: noTitle })).toBeNull();

        const httpCover = vi.fn(async () => okResponse({ ...fullBody, cover: 'http://example.org/cover.jpg' }));
        expect(await resolveAppleMusicTrackInfo('https://music.apple.com/us/song/123', { fetchImpl: httpCover })).toBeNull();

        const negativeDuration = vi.fn(async () => okResponse({ ...fullBody, durationMs: -5 }));
        expect(await resolveAppleMusicTrackInfo('https://music.apple.com/us/song/123', { fetchImpl: negativeDuration })).toBeNull();
    });

    it('drops a preview address that is not https, and keeps the song identified', async () => {
        const httpPreview = vi.fn(async () => okResponse({ ...fullBody, previewUrl: 'http://example.org/preview.m4a' }));
        const httpTrack = await resolveAppleMusicTrackInfo('https://music.apple.com/us/song/123', { fetchImpl: httpPreview });
        expect(httpTrack?.title).toBe('Hello');
        expect(httpTrack).not.toHaveProperty('previewUrl');

        const noPreview = vi.fn(async () => okResponse({ ...fullBody, previewUrl: undefined }));
        const noPreviewTrack = await resolveAppleMusicTrackInfo('https://music.apple.com/us/song/123', { fetchImpl: noPreview });
        expect(noPreviewTrack?.title).toBe('Hello');
        expect(noPreviewTrack).not.toHaveProperty('previewUrl');

        const oddPreview = vi.fn(async () => okResponse({ ...fullBody, previewUrl: 42 }));
        const oddTrack = await resolveAppleMusicTrackInfo('https://music.apple.com/us/song/123', { fetchImpl: oddPreview });
        expect(oddTrack?.title).toBe('Hello');
        expect(oddTrack).not.toHaveProperty('previewUrl');
    });

    it('reads no answer when the request hangs past the limit', async () => {
        const hanging = vi.fn(async (_url: Parameters<typeof fetch>[0], init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        }));
        expect(await resolveAppleMusicTrackInfo('https://music.apple.com/us/song/123', { fetchImpl: hanging, timeoutMs: 20 })).toBeNull();
        expect(hanging).toHaveBeenCalledTimes(1);
    });

    it('asks the music host for a legacy itunes.apple.com share', async () => {
        const fetchImpl = vi.fn(async () => okResponse(fullBody));
        await resolveAppleMusicTrackInfo('https://itunes.apple.com/us/album/hello/1544494115?i=1544494392', { fetchImpl });
        const [url] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe(`${APPLE_RESOLVE_ENDPOINT}?url=${encodeURIComponent('https://music.apple.com/us/album/hello/1544494115?i=1544494392')}`);
    });
});
