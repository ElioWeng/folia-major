// Minimal fake responses shaped like the KKBOX Open API v1.1 resources (Phase 0
// capability report); no real accounts, tokens or credentials are stored in fixtures.
export const track = (id = '4qD8v9Z9Z9Z9Z9Z9') => ({
    id,
    name: '夜に駆ける',
    duration: 300000,
    url: `https://www.kkbox.com/tw/en/song/${id}`,
    track_number: 1,
    explicitness: false,
    available_territories: ['TW', 'HK', 'SG', 'MY', 'JP'],
    album: {
        id: '9aB8v9Z9Z9Z9Z9Z9',
        name: 'THE BOOK',
        images: [
            { url: 'https://i.kkbox.com/image-1000.jpg', height: 1000, width: 1000 },
            { url: 'https://i.kkbox.com/image-500.jpg', height: 500, width: 500 },
            { url: 'https://i.kkbox.com/image-160.jpg', height: 160, width: 160 },
        ],
        artist: { id: '8aB8v9Z9Z9Z9Z9Z9', name: 'YOASOBI', url: 'https://www.kkbox.com/tw/en/artist/8aB8v9Z9Z9Z9Z9Z9' },
    },
});

export const trackWithArtists = (id = '4qD8v9Z9Z9Z9Z9Z9') => ({
    ...track(id),
    artists: [
        { id: '8aB8v9Z9Z9Z9Z9Z9', name: 'YOASOBI' },
        { id: '7aB8v9Z9Z9Z9Z9Z9', name: 'Ayase' },
    ],
});

export const playlist = (id = '5qD8v9Z9Z9Z9Z9Z9') => ({
    id,
    title: '華語速爆新歌',
    description: '本週最熱門的華語新歌',
    url: `https://www.kkbox.com/tw/en/playlist/${id}`,
    images: [
        { url: 'https://i.kkbox.com/playlist-1000.jpg', height: 1000, width: 1000 },
        { url: 'https://i.kkbox.com/playlist-300.jpg', height: 300, width: 300 },
    ],
    updated_at: '2026-11-20T00:00:00+08:00',
    owner: { id: 'kkbox', name: 'KKBOX', description: 'KKBOX 編輯' },
});

export const album = (id = '9aB8v9Z9Z9Z9Z9Z9') => ({
    id,
    name: 'THE BOOK',
    url: `https://www.kkbox.com/tw/en/album/${id}`,
    explicitness: false,
    available_territories: ['TW', 'HK'],
    release_date: '2021-01-06',
    images: [
        { url: 'https://i.kkbox.com/album-500.jpg', height: 500, width: 500 },
        { url: 'https://i.kkbox.com/album-160.jpg', height: 160, width: 160 },
    ],
    artist: { id: '8aB8v9Z9Z9Z9Z9Z9', name: 'YOASOBI' },
});

export const artist = (id = '8aB8v9Z9Z9Z9Z9Z9') => ({
    id,
    name: 'YOASOBI',
    url: `https://www.kkbox.com/tw/en/artist/${id}`,
    images: [{ url: 'https://i.kkbox.com/artist-500.jpg', height: 500, width: 500 }],
});

// A list answer: `data` / `paging` / `summary`, as the SDKs describe it.
export const listResponse = (items: unknown[] = [track()], next: string | null = null, total?: number) => ({
    data: items,
    paging: { offset: 0, limit: 20, previous: null, next },
    summary: { total: total ?? items.length },
});

export const searchResponse = (items: unknown[] = [track()], next: string | null = null) => ({
    tracks: listResponse(items, next),
    albums: listResponse([], null, 0),
    artists: listResponse([], null, 0),
    playlists: listResponse([], null, 0),
});
