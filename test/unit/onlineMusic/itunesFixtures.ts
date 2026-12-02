// Minimal fake responses shaped like the iTunes Search API resources
// (verified against live responses 2026-12-02); no real accounts or keys involved.
// Ids 1544491998 / 1544491232 / 262836961 are the real ids of Adele's
// "Someone Like You", its album "21" and Adele seen in those responses.

export const track = (id = 1544491998) => ({
    wrapperType: 'track',
    kind: 'song',
    artistId: 262836961,
    collectionId: 1544491232,
    trackId: id,
    artistName: 'Adele',
    collectionName: '21',
    trackName: 'Someone Like You',
    trackViewUrl: `https://music.apple.com/us/album/someone-like-you/1544491232?i=${id}&uo=4`,
    previewUrl: 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview211/v4/08/22/2e/08222e25-43f5-20e6-a442-b8127ac83368/mzaf_1689070223363740216.plus.aac.p.m4a',
    artworkUrl30: 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/eb/ca/25/ebca2596-cd1e-b295-91a3-771c868d0a79/191404113868.png/30x30bb.jpg',
    artworkUrl60: 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/eb/ca/25/ebca2596-cd1e-b295-91a3-771c868d0a79/191404113868.png/60x60bb.jpg',
    artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/eb/ca/25/ebca2596-cd1e-b295-91a3-771c868d0a79/191404113868.png/100x100bb.jpg',
    trackExplicitness: 'notExplicit',
    discCount: 1,
    discNumber: 1,
    trackCount: 12,
    trackNumber: 11,
    trackTimeMillis: 285240,
    country: 'USA',
    currency: 'USD',
    primaryGenreName: 'Pop',
});

export const album = (id = 1544491232) => ({
    wrapperType: 'collection',
    collectionType: 'Album',
    artistId: 262836961,
    collectionId: id,
    artistName: 'Adele',
    collectionName: '21',
    collectionViewUrl: `https://music.apple.com/us/album/21/${id}?uo=4`,
    artworkUrl60: 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/eb/ca/25/ebca2596-cd1e-b295-91a3-771c868d0a79/191404113868.png/60x60bb.jpg',
    artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/eb/ca/25/ebca2596-cd1e-b295-91a3-771c868d0a79/191404113868.png/100x100bb.jpg',
    trackCount: 12,
});

export const artist = (id = 262836961) => ({
    wrapperType: 'artist',
    artistType: 'Artist',
    artistName: 'Adele',
    artistLinkUrl: `https://music.apple.com/us/artist/adele/${id}?uo=4`,
    artistId: id,
    primaryGenreName: 'Pop',
    primaryGenreId: 14,
});

// A search answer: `results` with `resultCount` counting the returned items, not the total.
export const searchResponse = (items: unknown[] = [track()]) => ({
    resultCount: items.length,
    results: items,
});

// A lookup answer: the first result is the resource itself, the rest are its list
// (album tracks, artist songs or artist albums); an unknown id answers zero results.
export const lookupResponse = (items: unknown[] = [track()]) => ({
    resultCount: items.length,
    results: items,
});
export const missingIdResponse = { resultCount: 0, results: [] };
