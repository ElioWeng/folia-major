// src/services/onlineMusic/aggregateAudioFallback.ts
// Anonymous full-track fallback via a public aggregate catalogue (GDStudio music-api),
// reached browser-direct first (the aggregate sends CORS `*`; its Cloudflare front
// challenges Vercel's egress IPs with a 403 "Just a moment" page, verified 2026-12-17
// on Ma's phone — the same-origin proxy route alone never answered), with Folia's own
// same-origin proxy (`/api/music-data/gd`, merged into the existing netease serverless
// function — no new function, no token/Cookie forwarded) as the fallback. A second,
// independent aggregate family (public Meting instances, CORS `*`) races alongside:
// when the GD origin went down whole (521, 2026-12-19) every GD source died together
// and the trial played, while a Meting instance still answered the whole track
// (林俊杰《不潮不用花钱》 3,737,017 bytes at 128k ≈ 233 s, measured that day).
// This is the Coda web player's trick: the aggregate answers a whole-track address
// without any account, so a membership song whose own provider hands out only a trial
// (or no address at all) can still play whole. It is NOT an official route: the
// aggregate may be blocked or change at any time, so every failure here reads as
// "no fallback" and the caller keeps its existing behaviour (trial / unavailable).
//
// Matching is strict, because a wrong song played aloud is worse than a trial:
// title and artist must both match (traditional/simplified variants tolerated by
// character similarity), version markers (live/DJ/remix/cover/伴奏…) must agree, and
// the probed address must measure as the whole song — its byte size over its bitrate
// estimates the play length, which must land near the song's stated duration and
// well past any trial clip.

export interface AggregateFallbackInput {
    title: string;
    artist: string;
    durationMs: number;
    album?: string;
}

export interface AggregateFallbackMatch {
    audioUrl: string;
    /** Label identity: `aggregate-netease` / `aggregate-kuwo` / `aggregate-joox` / `aggregate-meting`. */
    providerId: string;
    matchedSongId: string;
    score: number;
    /** Estimated play length of the probed address, seconds. */
    estimatedSeconds: number;
    /** Bitrate the aggregate reported for the address, kbps (its quality tier). */
    bitrateKbps: number;
}

interface AggregateCandidate {
    id: string;
    name: string;
    artist: string[];
    album?: string;
    source: string;
    /** Which aggregate family found it; decides how its address is probed. */
    family: 'gd' | 'meting';
}

// NetEase first: its catalogue names are simplified Chinese and match exactly, and
// the anonymous address is the same 320k whole track Coda plays. JOOX second: its
// names are traditional Chinese, matched by similarity below.
// Kuwo is the aggregate's third stable source (simplified names, like
// NetEase): with only two pipelines, one source answering trial-only and
// the other failing left the trial playing even though a whole copy sat
// in the third catalogue (林俊杰《不潮不用花钱》, reported 2026-12-19).
const AGGREGATE_SOURCES = ['netease', 'kuwo', 'joox'] as const;

// Independent Meting instances (not the GD origin): search on either, the
// address always resolved through the first — the second instance's own url
// route answered 404 for the same ids its search returned (measured
// 2026-12-19), but its search still names the NetEase id, which the first
// instance resolves whole. Both send CORS `*`, so the phone asks directly.
const METING_SEARCH_BASES = [
    'https://meting.liveling.top/api',
    'https://api.i-meto.com/meting/api',
] as const;
const METING_URL_BASE = METING_SEARCH_BASES[0];

const SEARCH_COUNT = 8;
// A slow phone network needs longer than the old 3 s direct cap: cutting the
// direct route there and remembering it as down for five minutes sent every
// later probe in the rescue to the Cloudflare-challenged proxy alone, and the
// trial played (reported 2026-12-17). The routes now race staggered instead
// (fetchJson), so a generous per-route cap costs no serial waiting. The cap
// is 16 s, not 5: the aggregate's own search regularly answers slower than
// 5 s when its origin is loaded (measured 2026-12-19, searches landing at
// 14-15 s while other probes 521'd), and a 5 s cap aborted every route
// before the answer arrived, so the retry repeated the same abort and the
// trial played. The caller's wait cap still bounds the total.
const DIRECT_TIMEOUT_MS = 16_000;
const PROXY_TIMEOUT_MS = 16_000;
// How long the direct route gets alone before the proxy joins the race. Long
// enough that a healthy direct answer (the common case) never pays for a
// proxy request, short enough that a hanging direct route does not stack its
// whole timeout in front of the proxy's.
const PROXY_STAGGER_MS = 1_500;
// One retry of just the failed search or probe when a route failed outright
// (a 403/521 from the aggregate's front is often transient): the wait cap in
// the caller still bounds the total, and a plain no-match answer is never
// retried.
const RETRY_DELAY_MS = 800;

/** Kept for callers that reset route state between lookups; routes are raced per query now, nothing is remembered. */
export const resetAggregateDirectRoute = (): void => { };

// A trial clip is never longer than about a minute; a whole song estimate must clear
// this floor and agree with the stated duration (when known) within the tolerance.
const MIN_FULL_SECONDS = 75;
const DURATION_TOLERANCE_RATIO = 0.12;
const DURATION_TOLERANCE_SECONDS = 20;

const VERSION_MARKERS = [
    'live', 'dj', 'remix', 'cover', '伴奏', '翻唱', '现场', '現場', '混音',
    'instrumental', 'off vocal', 'karaoke', '加速', '慢速', '抖音', '片段',
];

const normalize = (value: string): string => value
    .toLowerCase()
    .replace(/[\s\-_·・,，.。!！?？'"“”‘’()（）[\]/\\:：;；&＆+＋~～]/g, '');

/** Core title without a trailing version note in brackets, for similarity scoring. */
const coreTitle = (value: string): string => normalize(
    value.replace(/[（(][^）)]*[）)]/g, '').replace(/\s*-\s*.*$/, ''),
);

const versionMarkersOf = (value: string): string[] => {
    const lower = value.toLowerCase();
    return VERSION_MARKERS.filter(marker => lower.includes(marker));
};

const sameVersionMarkers = (a: string, b: string): boolean => {
    const markersA = versionMarkersOf(a);
    const markersB = versionMarkersOf(b);
    return markersA.length === markersB.length && markersA.every(marker => markersB.includes(marker));
};

/** Character-set Jaccard similarity; tolerates traditional/simplified variants. */
export const aggregateTextSimilarity = (a: string, b: string): number => {
    const setA = new Set(Array.from(a));
    const setB = new Set(Array.from(b));
    if (!setA.size ||!setB.size) return 0;
    let common = 0;
    for (const ch of setA) if (setB.has(ch)) common += 1;
    return common / new Set([...setA,...setB]).size;
};

/**
* How well a candidate names the wanted song, 0 when it must not stand in for it:
* title similarity at least 0.6, artist similarity at least 0.5 (or an exact album
* match alongside a strong title), and identical version markers.
*/
export const scoreAggregateCandidate = (
    wanted: AggregateFallbackInput,
    candidate: { name: string; artist: string[]; album?: string},
): number => {
    if (!sameVersionMarkers(wanted.title, candidate.name)) return 0;
    const titleSimilarity = aggregateTextSimilarity(coreTitle(wanted.title), coreTitle(candidate.name));
    if (titleSimilarity < 0.6) return 0;
    const wantedArtist = normalize(wanted.artist.split(/[,，/、&＆]/)[0]?? wanted.artist);
    const artistSimilarity = Math.max(
        0,
        ...candidate.artist.map(name => aggregateTextSimilarity(wantedArtist, normalize(name))),
    );
    const albumMatched = Boolean(wanted.album && candidate.album
&& aggregateTextSimilarity(normalize(wanted.album), normalize(candidate.album)) >= 0.8);
    if (artistSimilarity < 0.5 &&!(albumMatched && titleSimilarity >= 0.9)) return 0;
    return Math.round(titleSimilarity * 60 + artistSimilarity * 40);
};

/** Estimated play length from a probed address's size and bitrate, seconds. */
export const estimateAggregateSeconds = (sizeBytes: number, bitrateKbps: number): number => {
    if (!Number.isFinite(sizeBytes) ||!Number.isFinite(bitrateKbps) || sizeBytes <= 0 || bitrateKbps <= 0) return 0;
    return sizeBytes / (bitrateKbps * 125);
};

/** Whether an estimated length is the whole song, not a trial clip or another cut. */
export const isAggregateWholeSong = (estimatedSeconds: number, durationMs: number): boolean => {
    if (estimatedSeconds < MIN_FULL_SECONDS) return false;
    if (durationMs <= 0) return true;
    const wantedSeconds = durationMs / 1000;
    const tolerance = Math.max(DURATION_TOLERANCE_SECONDS, wantedSeconds * DURATION_TOLERANCE_RATIO);
    return Math.abs(estimatedSeconds - wantedSeconds) <= tolerance;
};

// An aborted lookup (the caller gave up: wait cap, song change, the own provider
// won) is not a route failure: it must neither mark the direct route down nor
// fall through to the proxy for another round of requests nobody wants.
const abortError = (signal?: AbortSignal): Error => {
    const reason: unknown = signal?.reason;
    return reason instanceof Error ? reason : new Error('Aggregate lookup aborted');
};
const throwIfAborted = (signal?: AbortSignal): void => {
    if (signal?.aborted) throw abortError(signal);
};

const fetchJsonOnce = async (
    url: string,
    timeoutMs: number,
    route: string,
    signal?: AbortSignal,
): Promise<unknown> => {
    throwIfAborted(signal);
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json'}});
        throwIfAborted(signal);
        if (!res.ok) {
            console.log(`[AggregateFallback] ${route} route answered HTTP ${res.status}`);
            return null;
        }
        return await res.json() as unknown;
    } catch (error) {
        if (signal?.aborted) throw abortError(signal);
        console.log(`[AggregateFallback] ${route} route failed (${error instanceof Error ? error.name : 'error'})`);
        return null;
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
    }
};

// One query's answer across the two routes. `usable` is an answer the caller
// can act on (a search holding a candidate that actually scores, a probe
// whose address measures as the whole song); `empty` is both routes plainly
// saying there is nothing usable - an empty answer, a candidate list where
// nothing scores, an address that measures as a trial; `failed` is a route
// that answered unusably - refused, timed out, or non-empty garbage -
// possibly alongside a plain answer from the other route.
type FetchOutcome =
    | { kind: 'usable'; data: unknown }
    | { kind: 'empty' }
    | { kind: 'failed' };

// How one route's payload reads: `usable` ends the race, `plain` is a
// well-formed answer with nothing usable in it, `garbage` is anything else.
type PayloadKind = 'usable' | 'plain' | 'garbage';

// Browser-direct first: the aggregate's Cloudflare front lets a phone browser
// through but challenges the serverless proxy's egress IP (403 challenge page),
// so the proxy-only route silently returned nothing on a real phone. The proxy
// stays as the second route for networks where the aggregate host itself is
// unreachable. The routes race staggered: the direct route gets
// PROXY_STAGGER_MS alone, then the proxy joins. Serially, a hanging direct
// route stacked its whole timeout in front of the proxy's, and search plus
// probe together outran the caller's wait cap, so the trial played even
// though a route would have answered (reported 2026-12-17). A direct failure
// is not remembered either: one slow answer used to poison the route for
// five minutes, sending every later probe to the challenged proxy alone.
//
// Only a usable answer wins the race, and usable is strict: a search whose
// candidates none of them score, or a probe whose address measures as a
// trial, is not usable merely for being well-formed - held as a plain answer
// while the other route is asked, instead of aborting it and settling on a
// copy that cannot play whole. A plain answer from the direct route does not
// settle the query either: the two routes leave from different places, and
// what one region's catalogue answers empty or trial-only the other may
// answer whole, so the proxy is asked before "nothing" is concluded. But a
// plain answer alongside a failed route is not conclusive - the failed route
// may have been the one that would have answered - so the query reads as
// failed and the caller may retry it once. Both routes plain is the plain
// conclusion and is never retried.
const fetchJson = async (
    query: string,
    classify: (data: unknown) => PayloadKind,
    signal?: AbortSignal,
): Promise<FetchOutcome> => {
    throwIfAborted(signal);
    const routes = [
        { url: `https://music-api.gdstudio.xyz/api.php?${query}`, timeoutMs: DIRECT_TIMEOUT_MS, name: 'direct' },
        { url: `/api/music-data/gd?${query}`, timeoutMs: PROXY_TIMEOUT_MS, name: 'proxy' },
    ];
    const controllers = routes.map(() => new AbortController());
    const onAbort = () => controllers.forEach(controller => controller.abort());
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
        return await new Promise<FetchOutcome>((resolve, reject) => {
            let started = 0;
            let settled = 0;
            let sawFailure = false;
            let done = false;
            let staggerTimer: ReturnType<typeof setTimeout> | null = null;
            const finish = (outcome: FetchOutcome) => {
                if (done) return;
                done = true;
                if (staggerTimer !== null) clearTimeout(staggerTimer);
                controllers.forEach(controller => controller.abort());
                resolve(outcome);
            };
            const startRoute = (index: number) => {
                started += 1;
                const route = routes[index];
                void fetchJsonOnce(route.url, route.timeoutMs, route.name, controllers[index].signal)
                    .then(value => {
                        if (done) return;
                        if (signal?.aborted) {
                            done = true;
                            reject(abortError(signal));
                            return;
                        }
                        const kind = value === null ? 'garbage' : classify(value);
                        if (kind === 'usable') {
                            finish({ kind: 'usable', data: value });
                            return;
                        }
                        settled += 1;
                        if (kind === 'garbage') sawFailure = true;
                        // Plain or failed, the other route gets its chance
                        // now, not after the stagger: a plain direct answer
                        // is not the conclusion while the proxy is unasked.
                        if (started < routes.length) {
                            if (staggerTimer !== null) clearTimeout(staggerTimer);
                            staggerTimer = null;
                            startRoute(started);
                            return;
                        }
                        if (settled >= routes.length) {
                            finish(sawFailure ? { kind: 'failed' } : { kind: 'empty' });
                        }
                    }, () => {
                        // fetchJsonOnce throws only on abort; a caller abort
                        // rejects the whole query, a loser abort is ignored.
                        if (done) return;
                        if (signal?.aborted) {
                            done = true;
                            reject(abortError(signal));
                        }
                    });
            };
            startRoute(0);
            staggerTimer = setTimeout(() => {
                staggerTimer = null;
                if (!done && started < routes.length) startRoute(started);
            }, PROXY_STAGGER_MS);
        });
    } finally {
        signal?.removeEventListener('abort', onAbort);
    }
};

const waitRetryDelay = async (signal: AbortSignal): Promise<void> => {
    await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, RETRY_DELAY_MS);
        signal.addEventListener('abort', () => {
            clearTimeout(timer);
            resolve();
        }, { once: true });
    });
    throwIfAborted(signal);
};

const parseAggregateCandidates = (data: unknown, source: string): AggregateCandidate[] => {
    if (!Array.isArray(data)) return [];
    return data.flatMap((item): AggregateCandidate[] => {
        if (!item || typeof item !== 'object') return [];
        const row = item as Record<string, unknown>;
        const id = typeof row.id === 'string' || typeof row.id === 'number' ? String(row.id) : '';
        const name = typeof row.name === 'string' ? row.name : '';
        if (!id || !name) return [];
        return [{
            id,
            name,
            artist: Array.isArray(row.artist) ? row.artist.filter((a): a is string => typeof a === 'string') : [],
            album: typeof row.album === 'string' ? row.album : undefined,
            source,
            family: 'gd' as const,
        }];
    });
};

// Null where the routes failed (worth this source's one retry); an empty
// list is a real answer: no candidates for this source.
const searchAggregate = async (
    source: string,
    wanted: AggregateFallbackInput,
    signal?: AbortSignal,
): Promise<AggregateCandidate[] | null> => {
    const query = `${wanted.title} ${wanted.artist}`.trim();
    const outcome = await fetchJson(
        `types=search&source=${source}&count=${SEARCH_COUNT}&name=${encodeURIComponent(query)}`,
        // Usable only where a candidate actually scores for this song: a list
        // of other songs is a plain no-match, not a win over the other route.
        data => !Array.isArray(data)
            ? 'garbage'
            : parseAggregateCandidates(data, source)
                .some(candidate => scoreAggregateCandidate(wanted, candidate) > 0)
                ? 'usable'
                : 'plain',
        signal,
    );
    if (outcome.kind === 'failed') return null;
    if (outcome.kind === 'empty') return [];
    return parseAggregateCandidates(outcome.data, source);
};

// 'route-failed' where the routes failed (worth this candidate's one retry);
// null is a real answer that does not qualify as the whole song.
const probeAggregate = async (
    candidate: AggregateCandidate,
    wanted: AggregateFallbackInput,
    score: number,
    signal?: AbortSignal,
): Promise<AggregateFallbackMatch | null | 'route-failed'> => {
    const outcome = await fetchJson(
        `types=url&source=${candidate.source}&br=320&id=${encodeURIComponent(candidate.id)}`,
        // Usable only where the address measures as the whole song: a
        // trial-length address from one route must not abort the other
        // route, whose copy may measure whole.
        data => {
            if (typeof data !== 'object' || data === null || Array.isArray(data)) return 'garbage';
            const row = data as Record<string, unknown>;
            if (Object.keys(row).length === 0) return 'plain';
            if (typeof row.url !== 'string' || !/^https:\/\//.test(row.url)) return 'garbage';
            const estimatedSeconds = estimateAggregateSeconds(Number(row.size), Number(row.br));
            return isAggregateWholeSong(estimatedSeconds, wanted.durationMs) ? 'usable' : 'plain';
        },
        signal,
    );
    if (outcome.kind === 'failed') return 'route-failed';
    if (outcome.kind === 'empty' || typeof outcome.data !== 'object' || outcome.data === null) return null;
    const row = outcome.data as Record<string, unknown>;
    const audioUrl = typeof row.url === 'string' ? row.url : '';
    if (!/^https:\/\//.test(audioUrl)) return null;
    const bitrateKbps = Number(row.br);
    const estimatedSeconds = estimateAggregateSeconds(Number(row.size), bitrateKbps);
    if (!isAggregateWholeSong(estimatedSeconds, wanted.durationMs)) return null;
    return {
        audioUrl,
        providerId: `aggregate-${candidate.source}`,
        matchedSongId: candidate.id,
        score,
        estimatedSeconds: Math.round(estimatedSeconds),
        bitrateKbps,
    };
};


const parseMetingCandidates = (data: unknown): AggregateCandidate[] => {
    if (!Array.isArray(data)) return [];
    return data.flatMap((item): AggregateCandidate[] => {
        if (!item || typeof item !== 'object') return [];
        const row = item as Record<string, unknown>;
        const name = typeof row.title === 'string' ? row.title : '';
        const author = typeof row.author === 'string' ? row.author : '';
        // The NetEase id rides in the result's url route; nothing else in the
        // payload names it, and only a plain numeric id is ever resolved.
        const id = typeof row.url === 'string'
            ? new URLSearchParams(row.url.split('?')[1] ?? '').get('id') ?? ''
            : '';
        if (!name || !/^\d+$/.test(id)) return [];
        return [{ id, name, artist: author ? [author] : [], source: 'netease', family: 'meting' as const }];
    });
};

const searchMeting = async (
    base: string,
    wanted: AggregateFallbackInput,
    signal?: AbortSignal,
): Promise<AggregateCandidate[] | null> => {
    const query = `${wanted.title} ${wanted.artist}`.trim();
    const value = await fetchJsonOnce(
        `${base}?server=netease&type=search&id=${encodeURIComponent(query)}`,
        DIRECT_TIMEOUT_MS,
        'meting',
        signal,
    );
    if (value === null || !Array.isArray(value)) return null;
    return parseMetingCandidates(value);
};

// MPEG audio bitrate tables (kbps) by frame-header index; index 0/15 invalid.
const MP3_BITRATES_MPEG1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const MP3_BITRATES_MPEG2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];

/** Bitrate of the first MP3 frame in a head slice (ID3v2 tag skipped), kbps, 0 when unreadable. */
export const parseMp3BitrateKbps = (bytes: Uint8Array): number => {
    let offset = 0;
    if (bytes.length > 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
        const size = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14)
            | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f);
        offset = 10 + size;
    }
    for (let i = offset; i + 3 < bytes.length; i += 1) {
        if (bytes[i] !== 0xff || (bytes[i + 1] & 0xe0) !== 0xe0) continue;
        const version = (bytes[i + 1] >> 3) & 0x3;
        const layer = (bytes[i + 1] >> 1) & 0x3;
        if (version === 1 || layer !== 1) continue;
        const index = (bytes[i + 2] >> 4) & 0xf;
        const table = version === 3 ? MP3_BITRATES_MPEG1_L3 : MP3_BITRATES_MPEG2_L3;
        if (table[index]) return table[index];
    }
    return 0;
};

// A Meting address is proved whole the same way a GD one is — size over
// bitrate against the stated duration — but the instance reports neither:
// a ranged head fetch (the audio host sends CORS `*`) reads the total from
// Content-Range and the bitrate from the first MP3 frame. The endpoint URL
// itself is what plays, so each play re-resolves a fresh signed address
// instead of caching one that expires.
const readHeadBytes = async (res: Response, limit: number): Promise<Uint8Array> => {
    if (!res.body) return new Uint8Array(await res.arrayBuffer()).slice(0, limit);
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
        while (length < limit) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            length += value.length;
        }
    } finally {
        // A host ignoring Range answers 200 with the whole song; never
        // download more than the head window to judge it.
        await reader.cancel().catch(() => undefined);
    }
    const head = new Uint8Array(Math.min(length, limit));
    let at = 0;
    for (const chunk of chunks) {
        head.set(chunk.slice(0, head.length - at), at);
        at += chunk.length;
        if (at >= head.length) break;
    }
    return head;
};

const id3TagBytes = (bytes: Uint8Array): number => (
    bytes.length > 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33
        ? 10 + (((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14)
            | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f))
        : 0
);

const probeMetingOnce = async (
    candidate: AggregateCandidate,
    wanted: AggregateFallbackInput,
    score: number,
    base: string,
    signal?: AbortSignal,
): Promise<AggregateFallbackMatch | null | 'route-failed'> => {
    throwIfAborted(signal);
    const audioUrl = `${base}?server=netease&type=url&id=${encodeURIComponent(candidate.id)}`;
    const fetchHead = async (start: number): Promise<{ total: number; head: Uint8Array } | 'route-failed'> => {
        const controller = new AbortController();
        const onAbort = () => controller.abort();
        signal?.addEventListener('abort', onAbort, { once: true });
        const timer = setTimeout(() => controller.abort(), DIRECT_TIMEOUT_MS);
        try {
            const res = await fetch(audioUrl, {
                signal: controller.signal,
                headers: { range: `bytes=${start}-${start + 4095}` },
            });
            throwIfAborted(signal);
            if (!res.ok) {
                console.log(`[AggregateFallback] meting route answered HTTP ${res.status}`);
                return 'route-failed';
            }
            const range = res.headers.get('content-range') ?? '';
            const total = Number(/\/(\d+)$/.exec(range)?.[1] ?? res.headers.get('content-length') ?? 0);
            const head = await readHeadBytes(res, 4096);
            throwIfAborted(signal);
            return { total, head };
        } finally {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
        }
    };
    try {
        const first = await fetchHead(0);
        if (first === 'route-failed') return 'route-failed';
        let bitrateKbps = parseMp3BitrateKbps(first.head);
        if (!bitrateKbps) {
            // A large ID3 tag (embedded cover) pushes the first frame past
            // the head window; fetch the window where the frames start.
            const tagBytes = id3TagBytes(first.head);
            if (tagBytes > first.head.length && tagBytes < first.total) {
                const second = await fetchHead(tagBytes);
                if (second === 'route-failed') return 'route-failed';
                bitrateKbps = parseMp3BitrateKbps(second.head);
            }
        }
        if (!bitrateKbps) {
            console.log(`[AggregateFallback] meting copy of "${wanted.title}" has no readable MP3 frame`);
            return null;
        }
        const estimatedSeconds = estimateAggregateSeconds(first.total, bitrateKbps);
        if (!isAggregateWholeSong(estimatedSeconds, wanted.durationMs)) return null;
        return {
            audioUrl,
            providerId: 'aggregate-meting',
            matchedSongId: candidate.id,
            score,
            estimatedSeconds: Math.round(estimatedSeconds),
            bitrateKbps,
        };
    } catch (error) {
        if (signal?.aborted) throw abortError(signal);
        console.log(`[AggregateFallback] meting probe failed (${error instanceof Error ? error.name : 'error'})`);
        return 'route-failed';
    }
};

// The Meting origin drops connections intermittently (closed/522 on
// roughly every other probe, measured 2026-12-19): a route failure is
// retried here twice more before the pipeline's own retry, while a plain
// trial-length answer is conclusive and never retried. The retries race
// staggered instead of running serially: a 522 from this origin takes
// ~11 s to land (measured 2026-12-21, twice in a row, then a 2.6 s
// success), so two serial failures alone ate the caller's whole wait cap
// and the trial played. A second probe joins after the stagger if the
// first has not answered; the first conclusive answer (whole or plain)
// wins and aborts the rest. The caller's wait cap still bounds the total.
const METING_PROBE_STAGGER_MS = 3_500;
const probeMeting = async (
    candidate: AggregateCandidate,
    wanted: AggregateFallbackInput,
    score: number,
    signal?: AbortSignal,
): Promise<AggregateFallbackMatch | null | 'route-failed'> => {
    // The second instance's url route answered 401/404 in measurement, but
    // it is still tried last: if the first instance is down whole, a
    // refused answer costs one request and a working one saves the play.
    const bases = [METING_URL_BASE, METING_URL_BASE, METING_SEARCH_BASES[1]];
    const probeController = new AbortController();
    const onAbort = () => probeController.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
        return await new Promise<AggregateFallbackMatch | null | 'route-failed'>((resolve, reject) => {
            let started = 0;
            let settled = 0;
            let done = false;
            const timers: ReturnType<typeof setTimeout>[] = [];
            const finish = (result: AggregateFallbackMatch | null | 'route-failed') => {
                if (done) return;
                done = true;
                timers.forEach(timer => clearTimeout(timer));
                probeController.abort();
                resolve(result);
            };
            const startProbe = (index: number) => {
                started += 1;
                void probeMetingOnce(candidate, wanted, score, bases[index], probeController.signal)
                    .then(match => {
                        if (done) return;
                        if (signal?.aborted) {
                            done = true;
                            timers.forEach(timer => clearTimeout(timer));
                            reject(abortError(signal));
                            return;
                        }
                        if (match !== 'route-failed') {
                            finish(match);
                            return;
                        }
                        settled += 1;
                        // A fast failure brings the next probe in now, not
                        // after its stagger.
                        if (started < bases.length) {
                            startProbe(started);
                        } else if (settled >= bases.length) {
                            finish('route-failed');
                        }
                    }, () => {
                        // probeMetingOnce throws only on abort; a caller
                        // abort rejects the whole probe, the loser abort
                        // above lands here after done and is ignored.
                        if (done) return;
                        if (signal?.aborted) {
                            done = true;
                            timers.forEach(timer => clearTimeout(timer));
                            reject(abortError(signal));
                        }
                    });
            };
            startProbe(0);
            for (let index = 1; index < bases.length; index += 1) {
                timers.push(setTimeout(() => {
                    if (!done && started === index) startProbe(index);
                }, METING_PROBE_STAGGER_MS * index));
            }
        });
    } finally {
        signal?.removeEventListener('abort', onAbort);
    }
};

const probeCandidate = (
    candidate: AggregateCandidate,
    wanted: AggregateFallbackInput,
    score: number,
    signal?: AbortSignal,
): Promise<AggregateFallbackMatch | null | 'route-failed'> => candidate.family === 'meting'
    ? probeMeting(candidate, wanted, score, signal)
    : probeAggregate(candidate, wanted, score, signal);

// One source's pipeline: search, keep its best few candidates (at most three per
// source, so one source's crowd cannot push the other's only match out of the
// pool), probe them best-first. Sequential within a source: probing all six at
// once would multiply requests for a race whose first qualified answer ends it.
//
// Retries stay inside the pipeline and reuse what already answered: a failed
// search is retried once for this source only, and a failed probe is retried
// once for that candidate only, after the other candidates have had their
// chance. A search that answered is never re-run, a probe that answered is
// never re-probed, and the other source is never restarted - restarting the
// whole lookup for one route's failure used to multiply a partial failure
// into a second full round of searches and probes.
const findInSource = async (
    source: string,
    wanted: AggregateFallbackInput,
    signal: AbortSignal,
    meting = false,
): Promise<AggregateFallbackMatch | null> => {
    // One Meting pipeline, not one per instance: both search the same
    // NetEase catalogue and would probe the same ids on the same resolver,
    // doubling load on a fragile public instance. Both searches race; the
    // first answer holding a scoring candidate is used at once — waiting
    // for the slower instance too (Promise.all) stacked its whole search
    // time in front of the probe while the GD family was down, and the
    // caller's wait cap settled the play on the trial (measured
    // 2026-12-21: one instance answered in ~2 s, the other in ~7 s, for
    // the same song). Plain answers are held until both settle, and only
    // both failing reads as failed. The losing search is aborted the
    // moment a usable answer lands.
    const searchMetingBoth = async (): Promise<AggregateCandidate[] | null> => {
        const searchController = new AbortController();
        const onAbort = () => searchController.abort();
        signal.addEventListener('abort', onAbort, { once: true });
        try {
            return await new Promise<AggregateCandidate[] | null>((resolve, reject) => {
                let settled = 0;
                let plain: AggregateCandidate[] | null = null;
                let done = false;
                for (const base of METING_SEARCH_BASES) {
                    void searchMeting(base, wanted, searchController.signal).then(answer => {
                        if (done) return;
                        if (signal.aborted) {
                            done = true;
                            reject(abortError(signal));
                            return;
                        }
                        if (answer?.some(candidate => scoreAggregateCandidate(wanted, candidate) > 0)) {
                            done = true;
                            searchController.abort();
                            resolve(answer);
                            return;
                        }
                        if (answer !== null && plain === null) plain = answer;
                        settled += 1;
                        if (settled >= METING_SEARCH_BASES.length) {
                            done = true;
                            resolve(plain);
                        }
                    }, () => {
                        // searchMeting throws only on abort; a caller abort
                        // rejects the whole search, the loser abort above
                        // lands here after done and is ignored.
                        if (done) return;
                        if (signal.aborted) {
                            done = true;
                            reject(abortError(signal));
                        }
                    });
                }
            });
        } finally {
            signal.removeEventListener('abort', onAbort);
        }
    };
    const search = () => meting ? searchMetingBoth() : searchAggregate(source, wanted, signal);
    let candidates = await search();
    if (candidates === null) {
        await waitRetryDelay(signal);
        console.log(`[AggregateFallback] Retrying the ${source} search for "${wanted.title}" after a route failure`);
        candidates = await search();
        if (candidates === null) return null;
    }
    const eligible = candidates
        .map(candidate => ({ candidate, score: scoreAggregateCandidate(wanted, candidate) }))
        .filter(item => item.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3);
    const failedProbes: typeof eligible = [];
    for (const item of eligible) {
        throwIfAborted(signal);
        const match = await probeCandidate(item.candidate, wanted, item.score, signal);
        if (match === 'route-failed') failedProbes.push(item);
        else if (match) return match;
    }
    for (const item of failedProbes) {
        await waitRetryDelay(signal);
        console.log(`[AggregateFallback] Retrying the ${source} probe for "${wanted.title}" after a route failure`);
        const match = await probeCandidate(item.candidate, wanted, item.score, signal);
        if (match && match !== 'route-failed') return match;
    }
    return null;
};

/**
 * The anonymous whole-track copy of a song from the aggregate catalogue, or null.
 * Both sources run in parallel and the first qualified whole track wins: every
 * candidate that reaches a probe already passed the strict title, artist and
 * version checks, and the probe itself proves the whole length, so waiting for
 * the slowest source to compare scores among qualified copies would only buy a
 * possibly-better label with seconds of silence. Score and source order still
 * decide what is probed first within each source; they just do not hold
 * the winner hostage. The losing pipeline is
 * aborted the moment a winner lands, and `signal` aborts the whole lookup the
 * same way (wait cap, song change, the own provider's whole track). Never throws.
 */
export const findAggregateFullTrack = async (
    wanted: AggregateFallbackInput,
    signal?: AbortSignal,
): Promise<AggregateFallbackMatch | null> => {
    if (!wanted.title.trim() || !wanted.artist.trim()) return null;
    if (signal?.aborted) return null;
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
        const pipelines = [
            ...AGGREGATE_SOURCES.map(source => findInSource(source, wanted, controller.signal)),
            findInSource('meting', wanted, controller.signal, true),
        ];
        // First qualified copy wins; a pipeline answering no copy only
        // retires itself. Each pipeline's rejection is folded here so the
        // aborted loser never surfaces as an unhandled rejection.
        const match = await new Promise<AggregateFallbackMatch | null>(resolve => {
            let remaining = pipelines.length;
            let held: AggregateFallbackMatch | null = null;
            let holdTimer: ReturnType<typeof setTimeout> | null = null;
            let done = false;
            const finish = (result: AggregateFallbackMatch | null) => {
                if (done) return;
                done = true;
                if (holdTimer !== null) clearTimeout(holdTimer);
                resolve(result);
            };
            for (const pipeline of pipelines) {
                void pipeline.then(result => {
                    if (done) return;
                    remaining -= 1;
                    // A Meting copy measures 128k where GD answers 320k:
                    // held briefly so a healthy-but-slow GD pipeline can
                    // still win on quality (the held copy is then cached
                    // for 20 minutes, so the downgrade would stick), but
                    // never held past the grace or once GD has settled.
                    if (result && result.providerId === 'aggregate-meting'
                        && result.bitrateKbps < 320 && remaining > 0 && !held) {
                        held = result;
                        holdTimer = setTimeout(() => finish(held), 2_500);
                    } else if (result) {
                        finish(result);
                        return;
                    }
                    if (remaining === 0) finish(held);
                }, () => {
                    if (done) return;
                    if (--remaining === 0) finish(held);
                });
            }
        });
        if (match) {
            console.log(`[AggregateFallback] Whole copy of "${wanted.title}" from ${match.providerId} (score ${match.score}, ~${match.estimatedSeconds}s)`);
            return match;
        }
    } finally {
        // Winner, no copy, or the caller aborted: nothing keeps fetching.
        controller.abort();
        signal?.removeEventListener('abort', onAbort);
    }
    if (!signal?.aborted) {
        console.log(`[AggregateFallback] No anonymous whole copy for "${wanted.title}" by ${wanted.artist}`);
    }
    return null;
};
