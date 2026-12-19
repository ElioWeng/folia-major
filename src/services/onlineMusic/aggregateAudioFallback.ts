// src/services/onlineMusic/aggregateAudioFallback.ts
// Anonymous full-track fallback via a public aggregate catalogue (GDStudio music-api),
// reached browser-direct first (the aggregate sends CORS `*`; its Cloudflare front
// challenges Vercel's egress IPs with a 403 "Just a moment" page, verified 2026-12-17
// on Ma's phone — the same-origin proxy route alone never answered), with Folia's own
// same-origin proxy (`/api/music-data/gd`, merged into the existing netease serverless
// function — no new function, no token/Cookie forwarded) as the fallback.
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
    /** Label identity for the player: `aggregate-netease` / `aggregate-kuwo` / `aggregate-joox`. */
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
}

// NetEase first: its catalogue names are simplified Chinese and match exactly, and
// the anonymous address is the same 320k whole track Coda plays. JOOX second: its
// names are traditional Chinese, matched by similarity below.
// Kuwo is the aggregate's third stable source (simplified names, like
// NetEase): with only two pipelines, one source answering trial-only and
// the other failing left the trial playing even though a whole copy sat
// in the third catalogue (林俊杰《不潮不用花钱》, reported 2026-12-19).
const AGGREGATE_SOURCES = ['netease', 'kuwo', 'joox'] as const;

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
): Promise<AggregateFallbackMatch | null> => {
    let candidates = await searchAggregate(source, wanted, signal);
    if (candidates === null) {
        await waitRetryDelay(signal);
        console.log(`[AggregateFallback] Retrying the ${source} search for "${wanted.title}" after a route failure`);
        candidates = await searchAggregate(source, wanted, signal);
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
        const match = await probeAggregate(item.candidate, wanted, item.score, signal);
        if (match === 'route-failed') failedProbes.push(item);
        else if (match) return match;
    }
    for (const item of failedProbes) {
        await waitRetryDelay(signal);
        console.log(`[AggregateFallback] Retrying the ${source} probe for "${wanted.title}" after a route failure`);
        const match = await probeAggregate(item.candidate, wanted, item.score, signal);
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
        const pipelines = AGGREGATE_SOURCES.map(source => findInSource(source, wanted, controller.signal));
        // First qualified copy wins; a pipeline answering no copy only
        // retires itself. Each pipeline's rejection is folded here so the
        // aborted loser never surfaces as an unhandled rejection.
        const match = await new Promise<AggregateFallbackMatch | null>(resolve => {
            let remaining = pipelines.length;
            for (const pipeline of pipelines) {
                void pipeline.then(result => {
                    if (result) resolve(result);
                    else if (--remaining === 0) resolve(null);
                }, () => {
                    if (--remaining === 0) resolve(null);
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
