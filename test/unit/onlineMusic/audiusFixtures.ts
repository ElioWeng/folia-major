// Minimal fake responses shaped like the Audius public API resources
// (verified against live responses 2026-12-02); no real accounts or keys involved.
// Ids 2GpX6 / E7NM7 / 63514 are the real ids of the Vivaswan Adele cover,
// its uploader and the MONKEYS CHILL playlist seen in those responses; the stream URL
// is shortened (the live one carries a signed expiry parameter).

export const track = (id = '2GpX6') => ({
    id,
    title: 'Hello- Adele (Viváswan Cover)',
    duration: 228,
    permalink: '/vivaxswan/hello-adele-viváswan-cover',
    is_streamable: true,
    is_stream_gated: false,
    is_delete: false,
    stream: { url: 'https://val010.open-audio-validator.com/tracks/cidstream/QmP6V6bn27genUKJ7DYFkjpqYa2ZJBJv9hP48dJdAje1XY?signature=shortened' },
    artwork: {
        '150x150': 'https://val006.open-audio-validator.com/content/QmZhYteFbJbxfiNerBAZMNLptw5FFNqyF3j7tP4ajdhu3R/150x150.jpg',
        '480x480': 'https://val006.open-audio-validator.com/content/QmZhYteFbJbxfiNerBAZMNLptw5FFNqyF3j7tP4ajdhu3R/480x480.jpg',
        '1000x1000': 'https://val006.open-audio-validator.com/content/QmZhYteFbJbxfiNerBAZMNLptw5FFNqyF3j7tP4ajdhu3R/1000x1000.jpg',
    },
    user: {
        id: 'E7NM7',
        name: 'Vivaswan',
        handle: 'vivaxswan',
        profile_picture: {
            '150x150': 'https://audius-content-3.figment.io/content/QmW9f6D814fVBNsmEUcuv3KB2j8dywGYw2uPSpCwiYDq3n/150x150.jpg',
            '480x480': 'https://audius-content-3.figment.io/content/QmW9f6D814fVBNsmEUcuv3KB2j8dywGYw2uPSpCwiYDq3n/480x480.jpg',
            '1000x1000': 'https://audius-content-3.figment.io/content/QmW9f6D814fVBNsmEUcuv3KB2j8dywGYw2uPSpCwiYDq3n/1000x1000.jpg',
        },
    },
});

export const user = (id = 'E7NM7') => ({
    id,
    name: 'Vivaswan',
    handle: 'vivaxswan',
    profile_picture: {
        '150x150': 'https://audius-content-3.figment.io/content/QmW9f6D814fVBNsmEUcuv3KB2j8dywGYw2uPSpCwiYDq3n/150x150.jpg',
        '480x480': 'https://audius-content-3.figment.io/content/QmW9f6D814fVBNsmEUcuv3KB2j8dywGYw2uPSpCwiYDq3n/480x480.jpg',
        '1000x1000': 'https://audius-content-3.figment.io/content/QmW9f6D814fVBNsmEUcuv3KB2j8dywGYw2uPSpCwiYDq3n/1000x1000.jpg',
    },
});

export const playlist = (id = 63514) => ({
    playlist_id: id,
    playlist_name: 'MONKEYS CHILL',
    description: '🍌',
    is_album: false,
    artwork: {
        '150x150': 'https://v.audius.rickyrombo.com/content/QmY3KHSqRCWj1cKi678Gc5TsGcyventVWTpng5VbZXNcVA/150x150.jpg',
        '480x480': 'https://v.audius.rickyrombo.com/content/QmY3KHSqRCWj1cKi678Gc5TsGcyventVWTpng5VbZXNcVA/480x480.jpg',
        '1000x1000': 'https://v.audius.rickyrombo.com/content/QmY3KHSqRCWj1cKi678Gc5TsGcyventVWTpng5VbZXNcVA/1000x1000.jpg',
    },
});

export const albumPlaylist = (id = 63515) => ({
    ...playlist(id),
    playlist_name: 'Chill Album',
    is_album: true,
});

// A list answer: `{ data: [...] }`, as the public API returns it (no total).
export const listResponse = (items: unknown[] = [track()]) => ({
    data: items,
});

// A detail answer: `{ data: <resource> }`; the playlist detail is the odd one out
// and answers `{ data: [<resource>] }` (a one-element list).
export const detailResponse = (item: unknown) => ({ data: item });
export const playlistDetailResponse = (item: unknown) => ({ data: [item] });

// Audius answers an unknown id with HTTP 400 + `{ code: 400, error: 'invalid trackId' }`
// for tracks and users, and HTTP 404 + `{ code: 404, error: 'playlist not found' }` for
// playlists (both verified live 2026-12-02); the transport turns either into null, not a failure.
export const missingIdResponse = { code: 400, error: 'invalid trackId' };
export const missingPlaylistResponse = { code: 404, error: 'playlist not found' };
