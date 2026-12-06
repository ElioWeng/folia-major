// Minimal fake responses shaped like the Spotify Web API resources; no real
// accounts, tokens or credentials are stored in fixtures.
export const track = (id = '4uLU6hMCjMI75M1A2tKUQC') => ({
    id, type: 'track',
    name: 'Song', duration_ms: 200000,
    artists: [{ id: '42', name: 'Artist', type: 'artist', uri: 'spotify:artist:42' }],
    album: {
        id: '6JWc4iAiJ9l7Z5q2X3Y4Z5', name: 'Album', type: 'album',
        images: [
            { url: 'https://i.scdn.co/image/640.jpg', height: 640, width: 640 },
            { url: 'https://i.scdn.co/image/300.jpg', height: 300, width: 300 },
            { url: 'https://i.scdn.co/image/64.jpg', height: 64, width: 64 },
        ],
    },
    preview_url: 'https://p.scdn.co/mp3-preview/abc',
    uri: `spotify:track:${id}`,
    external_urls: { spotify: `https://open.spotify.com/track/${id}` },
    explicit: false,
});

export const playlist = (id = '37i9dQZF1DX4WYpdgoIcn6') => ({
    id, type: 'playlist',
    name: 'Playlist', description: 'A list',
    images: [
        { url: 'https://i.scdn.co/image/640.jpg', height: 640, width: 640 },
        { url: 'https://i.scdn.co/image/300.jpg', height: 300, width: 300 },
    ],
    owner: { id: 'spotify', display_name: 'Spotify' },
});

export const account = (id = 'spotify-user-id') => ({
    id, display_name: 'Listener', email: 'listener@example.com', product: 'premium',
    images: [{ url: 'https://example.com/avatar.jpg', height: 640, width: 640 }],
    type: 'user', uri: `spotify:user:${id}`,
});

/** Authorization-code / refresh-token 换 token 的响应形状。 */
export const tokenResponse = (overrides: Record<string, unknown> = {}) => ({
    access_token: 'fake-access-token',
    token_type: 'Bearer',
    scope: 'streaming user-read-email user-read-private user-modify-playback-state',
    expires_in: 3600,
    refresh_token: 'fake-refresh-token',
    ...overrides,
});

export const searchResponse = (items: unknown[] = [track()], next: string | null = null) => ({
    tracks: { items, total: items.length, next, href: 'https://api.spotify.com/v1/search?q=test&type=track' },
});

/** `/v1/me/playlists` 的分页形状。 */
export const playlistPage = (items: unknown[] = [playlist()], next: string | null = null, total?: number) => ({
    items, total: total ?? items.length, next, href: 'https://api.spotify.com/v1/me/playlists',
});

/** 歌单曲目 / 喜欢列表里的一行：`{ track }` 包裹的曲目。 */
export const playlistTrack = (id = '4uLU6hMCjMI75M1A2tKUQC', overrides: Record<string, unknown> = {}) => ({
    added_at: '2026-01-01T00:00:00Z',
    track: track(id),
    ...overrides,
});

/** `/v1/playlists/{id}/tracks` 与 `/v1/me/tracks` 的分页形状。 */
export const playlistTracksPage = (items: unknown[] = [playlistTrack()], next: string | null = null, total?: number) => ({
    items, total: total ?? items.length, next, href: 'https://api.spotify.com/v1/playlists/37i9dQZF1DX4WYpdgoIcn6/tracks',
});
