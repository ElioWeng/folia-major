// Minimal fake responses shaped like the Deezer public API resources
// (verified against live responses 2026-12-01); no real accounts or keys involved.
// Ids 3135556 / 302127 / 75798 are the real ids of the Daft Punk track, the
// Discovery album and Adele seen in those responses; the preview URL is shortened
// (the live one carries a signed hdnea expiry parameter).

export const track = (id = 3135556) => ({
    id,
    readable: true,
    title: 'Harder, Better, Faster, Stronger',
    title_short: 'Harder, Better, Faster, Stronger',
    title_version: '',
    link: `https://www.deezer.com/track/${id}`,
    duration: 226,
    rank: 810329,
    explicit_lyrics: false,
    preview: 'https://cdnt-preview.dzcdn.net/api/1/1/6/a/2/0/6a2c0a5670afe821e08fc5154909534a.mp3',
    artist: {
        id: 27,
        name: 'Daft Punk',
        link: 'https://www.deezer.com/artist/27',
        picture_small: 'https://cdn-images.dzcdn.net/images/artist/56x56-000000-80-0-0.jpg',
        picture_medium: 'https://cdn-images.dzcdn.net/images/artist/250x250-000000-80-0-0.jpg',
        picture_big: 'https://cdn-images.dzcdn.net/images/artist/500x500-000000-80-0-0.jpg',
        picture_xl: 'https://cdn-images.dzcdn.net/images/artist/1000x1000-000000-80-0-0.jpg',
    },
    album: {
        id: 302127,
        title: 'Discovery',
        link: 'https://www.deezer.com/album/302127',
        cover_small: 'https://cdn-images.dzcdn.net/images/cover/56x56-000000-80-0-0.jpg',
        cover_medium: 'https://cdn-images.dzcdn.net/images/cover/250x250-000000-80-0-0.jpg',
        cover_big: 'https://cdn-images.dzcdn.net/images/cover/500x500-000000-80-0-0.jpg',
        cover_xl: 'https://cdn-images.dzcdn.net/images/cover/1000x1000-000000-80-0-0.jpg',
    },
});

export const album = (id = 302127) => ({
    id,
    title: 'Discovery',
    link: `https://www.deezer.com/album/${id}`,
    cover_small: 'https://cdn-images.dzcdn.net/images/cover/56x56-000000-80-0-0.jpg',
    cover_medium: 'https://cdn-images.dzcdn.net/images/cover/250x250-000000-80-0-0.jpg',
    cover_big: 'https://cdn-images.dzcdn.net/images/cover/500x500-000000-80-0-0.jpg',
    cover_xl: 'https://cdn-images.dzcdn.net/images/cover/1000x1000-000000-80-0-0.jpg',
    nb_tracks: 14,
    artist: { id: 27, name: 'Daft Punk' },
});

export const artist = (id = 75798) => ({
    id,
    name: 'Adele',
    link: `https://www.deezer.com/artist/${id}`,
    picture_small: 'https://cdn-images.dzcdn.net/images/artist/56x56-000000-80-0-0.jpg',
    picture_medium: 'https://cdn-images.dzcdn.net/images/artist/250x250-000000-80-0-0.jpg',
    picture_big: 'https://cdn-images.dzcdn.net/images/artist/500x500-000000-80-0-0.jpg',
    picture_xl: 'https://cdn-images.dzcdn.net/images/artist/1000x1000-000000-80-0-0.jpg',
    nb_album: 4,
    nb_fan: 12345678,
});

export const playlist = (id = 14355453841) => ({
    id,
    title: 'Chill',
    description: 'Chill tracks',
    public: true,
    nb_tracks: 715,
    link: `https://www.deezer.com/playlist/${id}`,
    picture_small: 'https://cdn-images.dzcdn.net/images/playlist/56x56-000000-80-0-0.jpg',
    picture_medium: 'https://cdn-images.dzcdn.net/images/playlist/250x250-000000-80-0-0.jpg',
    picture_big: 'https://cdn-images.dzcdn.net/images/playlist/500x500-000000-80-0-0.jpg',
    picture_xl: 'https://cdn-images.dzcdn.net/images/playlist/1000x1000-000000-80-0-0.jpg',
});

// A list answer: `data` / `total` / `next`, as the public API returns it.
export const listResponse = (items: unknown[] = [track()], next: string | null = null, total?: number) => ({
    data: items,
    total: total ?? items.length,
    next,
});

// Deezer answers a missing id with HTTP 200 + an error object, not a 404.
export const missingIdResponse = { error: { type: 'DataException', message: 'no data', code: 800 } };
