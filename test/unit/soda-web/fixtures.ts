// Minimal fake responses shaped like the desktop car entities; no real accounts, tickets or encryption keys are stored in fixtures.
export const track = (id = '7676337516358617115') => ({
    base_info: { id, name: 'Song', duration_ms: 200000 },
    related_info: { artist_links: [{ id: '42', name: 'Artist' }], album_link: { id: '43', name: 'Album' } },
    display_info: { cover_url: { uri: 'cover', urls: ['https://p3.douyinpic.com/'], template_prefix: 'tplv-test' } },
});

// Fake guowenye/qishui-api records (its own /search/mixed normalization and the
// /song/detail H5 path). The duration unit is not documented upstream: only an
// explicit duration_ms in raw is trusted, so the fake carries it there.
export const guowenyeTrack = (id = '7079108541549643812') => ({
    id, name: 'Guowenye Song', duration: 0, vid: 'v1', media_type: 'track',
    album: { id: '71', name: 'Guowenye Album', cover_url: 'https://p3.douyinpic.com/cover.jpg', release_date: null },
    artists: [{ id: '42', name: 'Artist', avatar_url: '', raw: {} }],
    stats: {}, raw: { duration_ms: 180000 },
});

export const guowenyePlaylist = (id = '7096700219496368135') => ({
    id, title: 'Guowenye Playlist', type: 0, description: 'A list', cover_url: 'https://p3.douyinpic.com/list.jpg', count_tracks: 12, raw: {},
});

export const guowenyeProfile = () => ({ id: 'u1', nickname: 'User', douyin_id: 'd1', is_vip: true, vip_stage: '', raw: {} });
