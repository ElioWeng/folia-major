// test/manual/deezerProbe.mjs
// Manual probe of the Deezer public API (real requests, not part of the test run):
//   node test/manual/deezerProbe.mjs
// Checks the shapes the provider relies on: search totals (Adele as the Western
// example, Jay Chou as the Chinese-language control), track detail with its 30s
// preview URL, the preview MP3 itself (CORS + content type), and album/artist lists.
// Prints PASS/FAIL per check and exits non-zero on any failure. No key is needed.

const BASE = 'https://api.deezer.com';

const checks = [];
const check = (name, ok, detail = '') => {
    checks.push({ name, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const getJson = async (path) => {
    const res = await fetch(`${BASE}${path}`);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`);
    return res.json();
};

const main = async () => {
    const adele = await getJson('/search?q=Adele&limit=1');
    check('search Adele returns data + total', Array.isArray(adele.data) && typeof adele.total === 'number', `total=${adele.total}`);
    const jay = await getJson(`/search?q=${encodeURIComponent('周杰伦')}&limit=1`);
    check('search Jay Chou returns data + total', Array.isArray(jay.data) && typeof jay.total === 'number', `total=${jay.total}`);

    const track = await getJson('/track/3135556');
    check('track 3135556 has title + duration in seconds', track.title === 'Harder, Better, Faster, Stronger' && track.duration === 226, `duration=${track.duration}`);
    check('track has a deezer.com page link', typeof track.link === 'string' && track.link.startsWith('https://www.deezer.com/track/'), track.link);
    check('track has a 30s preview MP3 URL', typeof track.preview === 'string' && track.preview.startsWith('https://cdnt-preview.dzcdn.net/'));
    check('track has artist + album with covers', Boolean(track.artist?.name) && Boolean(track.album?.cover_medium), `${track.artist?.name} / ${track.album?.title}`);

    const preview = await fetch(track.preview, { method: 'HEAD' });
    check('preview MP3 answers 200 with Access-Control-Allow-Origin: *', preview.status === 200 && preview.headers.get('access-control-allow-origin') === '*', `status=${preview.status} content-type=${preview.headers.get('content-type')}`);

    const apiRes = await fetch(`${BASE}/search?q=Adele&limit=1`, { headers: { Origin: 'https://example.com' } });
    check('search API answers no Access-Control-Allow-Origin (wrapper required)', apiRes.headers.get('access-control-allow-origin') === null);

    const albumTracks = await getJson('/album/302127/tracks?limit=1');
    check('album tracks list returns data', Array.isArray(albumTracks.data) && albumTracks.data.length === 1);
    const top = await getJson('/artist/75798/top?limit=1');
    check('artist top tracks return data', Array.isArray(top.data) && top.data.length === 1);
    const missing = await getJson('/track/0');
    check('missing track answers HTTP 200 + error code 800', missing?.error?.code === 800);

    const failed = checks.filter(entry => !entry.ok);
    console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
    if (failed.length > 0) process.exit(1);
};

main().catch(error => {
    console.error(`FAIL  probe crashed — ${error.message}`);
    process.exit(1);
});
