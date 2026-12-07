import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchKugouLyrics, searchKugouLyrics } from '@/services/onlineMusic/kugou/kugouLyricProvider';
import type { SongResult } from '@/types';

// test/unit/lyrics/kugouLyricProvider.test.ts

const getProxiedTarget = (requestUrl: string): URL => {
    const proxyUrl = new URL(requestUrl, 'http://localhost');
    return new URL(proxyUrl.searchParams.get('url') || requestUrl);
};

const encodeUtf8Base64 = (text: string): string => (
    btoa(String.fromCharCode(...new TextEncoder().encode(text)))
);

describe('Kugou lyric provider', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('uses the provider album audio id instead of the hash song identity', async () => {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(new Response(JSON.stringify({
                candidates: [{ id: 'lyric-id', accesskey: 'lyric-key' }],
            }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
            .mockResolvedValueOnce(new Response(JSON.stringify({
                content: encodeUtf8Base64('[00:01.00]测试歌词'),
                contenttype: 2,
            }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
        vi.stubGlobal('fetch', fetchMock);

        const song: SongResult = {
            id: '8C2F0C043E99779C8910C78E43DBC42A',
            name: '挪德卡莱 Nod-Krai',
            artists: [{ id: 1, name: 'HOYO-MiX' }, { id: 2, name: 'AURORA' }],
            album: { id: 164446399, name: '原神-幽暮衬映之月 Outside It Is Growing Dark' },
            durationMs: 239_000,
            kgHash: '8C2F0C043E99779C8910C78E43DBC42A',
            sourceRef: {
                kind: 'online',
                providerId: 'kugou',
                mediaId: '8C2F0C043E99779C8910C78E43DBC42A',
                providerData: { albumAudioId: 500617606 },
            },
        };

        await expect(fetchKugouLyrics(song)).resolves.not.toBeNull();

        const searchUrl = getProxiedTarget(String(fetchMock.mock.calls[0][0]));
        expect(searchUrl.searchParams.get('album_audio_id')).toBe('500617606');
        expect(searchUrl.searchParams.get('hash')).toBe(song.kgHash);
        // The web route goes through the app's own function, which is behind the
        // deployment's protection: the request carries the session cookie.
        expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials: 'same-origin' });
    });

    it('does not infer album_audio_id from a numeric song id', async () => {
        const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ candidates: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
        }));
        vi.stubGlobal('fetch', fetchMock);

        const song: SongResult = {
            id: 500617606,
            name: 'Song',
            artists: [],
            album: { id: 0, name: '' },
            durationMs: 0,
            kgHash: 'HASH-IDENTITY',
            sourceRef: {
                kind: 'online', providerId: 'kugou', mediaId: 'HASH-IDENTITY', providerData: {},
            },
        };

        await expect(fetchKugouLyrics(song)).resolves.toBeNull();

        const searchUrl = getProxiedTarget(String(fetchMock.mock.calls[0][0]));
        expect(searchUrl.searchParams.has('album_audio_id')).toBe(false);
    });

    it('sends the session cookie when the fallback search runs through the web relay', async () => {
        const fetchMock = vi.fn()
            .mockRejectedValueOnce(new Error('boom'))
            .mockResolvedValueOnce(new Response(JSON.stringify({ data: { info: [] } }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            }));
        vi.stubGlobal('fetch', fetchMock);

        await expect(searchKugouLyrics('光年之外')).resolves.toEqual([]);

        expect(fetchMock).toHaveBeenCalledTimes(2);
        // The web route goes through the app's own function, which is behind the
        // deployment's protection: the request carries the session cookie.
        expect(fetchMock.mock.calls[1][1]).toMatchObject({ credentials: 'same-origin' });
    });

    it('sends no credentials when the fallback search runs directly in Electron', async () => {
        // isElectron is read when the module loads, so the module is re-imported
        // after the desktop bridge is stubbed in.
        vi.stubGlobal('window', { electron: {} });
        const fetchMock = vi.fn()
            .mockRejectedValueOnce(new Error('boom'))
            .mockResolvedValueOnce(new Response(JSON.stringify({ data: { info: [] } }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            }));
        vi.stubGlobal('fetch', fetchMock);
        vi.resetModules();
        const { searchKugouLyrics: desktopSearch } = await import('@/services/onlineMusic/kugou/kugouLyricProvider');

        await expect(desktopSearch('光年之外')).resolves.toEqual([]);

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(fetchMock.mock.calls[1][1]).toMatchObject({ credentials: 'omit' });
    });

    it('sends no credentials when the lyric search runs directly in Electron', async () => {
        vi.stubGlobal('window', { electron: {} });
        const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
            error_code: 0,
            data: { lists: [] },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
        vi.stubGlobal('fetch', fetchMock);
        vi.resetModules();
        const { searchKugouLyrics: desktopSearch } = await import('@/services/onlineMusic/kugou/kugouLyricProvider');

        await expect(desktopSearch('光年之外')).resolves.toEqual([]);

        expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials: 'omit' });
    });
});
