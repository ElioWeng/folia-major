// Manual probe of the Audius + iTunes public APIs (real requests, not part of the test run):
//   node test/manual/audiusItunesProbe.mjs
// Checks the shapes the providers rely on: Audius search + track detail with its signed
// stream URL + playlist detail answering a one-element list + an unknown id answering
// HTTP 400, and iTunes search + lookup detail with its 30s preview URL + CORS headers.
// Prints PASS/FAIL per check and exits non-zero on any failure. No key is needed.

const AUDIUS_BASE = 'https://api.audius.co/v1';
const ITUNES_BASE = 'https://itunes.apple.com';
const APP_NAME = 'FoliaProbe';

const checks = [];
const check = (name, ok, detail = '') => {
    checks.push({ name, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const getJson = async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return res.json();
};

const main = async () => {
    // Audius
    const search = await getJson(`${AUDIUS_BASE}/tracks/search?query=Adele&limit=1&app_name=${APP_NAME}`);
    check('Audius search returns a data list', Array.isArray(search.data), `n=${search.data?.length}`);
    const track = await getJson(`${AUDIUS_BASE}/tracks/2GpX6?app_name=${APP_NAME}`);
    check('Audius track 2GpX6 has title + duration in seconds', track.data?.title === 'Hello- Adele (Viváswan Cover)' && track.data?.duration === 228, `duration=${track.data?.duration}`);
    check('Audius track has a signed stream URL', typeof track.data?.stream?.url === 'string' && track.data.stream.url.includes('/tracks/cidstream/'));
    check('Audius track is streamable and not gated', track.data?.is_streamable === true && track.data?.is_stream_gated === false);
    check('Audius track has a page permalink', typeof track.data?.permalink === 'string' && track.data.permalink.startsWith('/'));
    const playlist = await getJson(`${AUDIUS_BASE}/playlists/63514?app_name=${APP_NAME}`);
    check('Audius playlist detail answers a one-element list', Array.isArray(playlist.data) && playlist.data.length === 1 && playlist.data[0]?.playlist_name === 'MONKEYS CHILL');
    const missing = await fetch(`${AUDIUS_BASE}/tracks/ZZZZZZZ?app_name=${APP_NAME}`);
    check('Audius unknown track answers HTTP 400 + invalid trackId', missing.status === 400 && (await missing.json())?.error === 'invalid trackId', `status=${missing.status}`);
    const apiRes = await fetch(`${AUDIUS_BASE}/tracks/search?query=Adele&limit=1&app_name=${APP_NAME}`, { headers: { Origin: 'https://example.com' } });
    check('Audius search API answers Access-Control-Allow-Origin: * (browser-direct)', apiRes.headers.get('access-control-allow-origin') === '*');

    // iTunes
    const itunes = await getJson(`${ITUNES_BASE}/search?term=Adele&media=music&entity=song&limit=1&country=US`);
    check('iTunes search returns results', Array.isArray(itunes.results) && itunes.results.length === 1, `resultCount=${itunes.resultCount}`);
    check('iTunes track has trackId + trackTimeMillis + previewUrl', typeof itunes.results[0]?.trackId === 'number' && typeof itunes.results[0]?.trackTimeMillis === 'number' && typeof itunes.results[0]?.previewUrl === 'string' && itunes.results[0].previewUrl.startsWith('https://audio-ssl.itunes.apple.com/'));
    const lookup = await getJson(`${ITUNES_BASE}/lookup?id=1544491998&country=US`);
    check('iTunes lookup by track id returns the track', lookup.results?.[0]?.trackName === 'Someone Like You', `trackName=${lookup.results?.[0]?.trackName}`);
    const albumTracks = await getJson(`${ITUNES_BASE}/lookup?id=1544491232&entity=song&limit=3&country=US`);
    check('iTunes album lookup returns the album first, then its songs', albumTracks.results?.[0]?.wrapperType === 'collection' && albumTracks.results?.[1]?.wrapperType === 'track', `n=${albumTracks.results?.length}`);
    const cors = await fetch(`${ITUNES_BASE}/search?term=Adele&media=music&limit=1`, { headers: { Origin: 'https://example.com' } });
    check('iTunes search API answers Access-Control-Allow-Origin: * (browser-direct)', cors.headers.get('access-control-allow-origin') === '*');

    const failed = checks.filter(entry => !entry.ok);
    console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
    if (failed.length > 0) process.exit(1);
};

main().catch(error => {
    console.log(`FAIL  probe crashed — ${error.message}`);
    process.exit(1);
});
