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
    /** Label identity for the player: `aggregate-netease` / `aggregate-joox`. */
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
const AGGREGATE_SOURCES = ['netease', 'joox'] as const;

const SEARCH_COUNT = 8;
// A slow phone network needs longer than the old 3 s direct cap: cutting the
// direct route there and remembering it as down for five minutes sent every
// later probe in the rescue to the Cloudflare-challenged proxy alone, and the
// trial played (reported 2026-12-17). The routes now race staggered instead
// (fetchJson), so a generous per-route cap costs no serial waiting.
const DIRECT_TIMEOUT_MS = 5_000;
const PROXY_TIMEOUT_MS = 6_000;
// How long the direct route gets alone before the proxy joins the race. Long
// enough that a healthy direct answer (the common case) never pays for a
// proxy request, short enough that a hanging direct route does not stack its
// whole timeout in front of the proxy's.
const PROXY_STAGGER_MS = 1_500;
// One retry of the whole lookup when a route failed outright (a 403/521 from
// the aggregate's front is often transient): the wait cap in the caller still
// bounds the total, and a plain no-match answer is never retried.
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

const isEmptyPayload = (data: unknown): boolean =>
    Array.isArray(data) && data.length === 0
    || (typeof data === 'object' && data !== null && Object.keys(data).length === 0);

// Browser-direct first: the aggregate's Cloudflare front lets a phone browser
// through but challenges the serverless proxy's egress IP (403 challenge page),
// so the proxy-only route silently returned nothing on a real phone. The proxy
// stays as the second route for networks where the aggregate host itself is
// unreachable or answers empty. The routes race staggered: the direct route
// gets PROXY_STAGGER_MS alone, then the proxy joins and the first usable
// (non-empty) answer wins, the loser aborted. Serially, a hanging direct
// route stacked its whole timeout in front of the proxy's, and search plus
// probe together outran the caller's wait cap, so the trial played even
// though a route would have answered (reported 2026-12-17). A direct failure
// is not remembered either: one slow answer used to poison the route for
// five minutes, sending every later probe to the challenged proxy alone.
// Null means every route failed outright; an empty payload is a valid answer
// (no such song / no address) and is returned as itself, so the caller can
// tell a dead route (worth one retry) from a plain no-match (not).
const fetchJson = async (query: string, signal?: AbortSignal): Promise<unknown> => {
    throwIfAborted(signal);
    const routes = [
        { url: `https://music-api.gdstudio.xyz/api.php?${query}`, timeoutMs: DIRECT_TIMEOUT_MS, name: 'direct' },
        { url: `/api/music-data/gd?${query}`, timeoutMs: PROXY_TIMEOUT_MS, name: 'proxy' },
    ];
    const controllers = routes.map(() => new AbortController());
    const onAbort = () => controllers.forEach(controller => controller.abort());
    signal?.addEventListener('abort', onAbort, { once: true });
    let emptyAnswer: unknown = null;
    try {
        return await new Promise<unknown>((resolve, reject) => {
            let started = 0;
            let settled = 0;
            let done = false;
            let staggerTimer: ReturnType<typeof setTimeout> | null = null;
            const finish = (value: unknown) => {
                if (done) return;
                done = true;
                if (staggerTimer !== null) clearTimeout(staggerTimer);
                controllers.forEach(controller => controller.abort());
                resolve(value);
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
                        if (value !== null && !isEmptyPayload(value)) {
                            finish(value);
                            return;
                        }
                        if (value !== null) emptyAnswer = value;
                        settled += 1;
                        // The direct route answered unusably before the stagger
                        // fired: the proxy starts now, not after the stagger.
                        if (started < routes.length) {
                            if (staggerTimer !== null) clearTimeout(staggerTimer);
                            staggerTimer = null;
                            startRoute(started);
                        } else if (settled >= routes.length) {
                            finish(emptyAnswer);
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

// Null where every route failed outright (worth the lookup's one retry);
// an empty list is a real answer: no candidates for this source.
const searchAggregate = async (
    source: string,
    wanted: AggregateFallbackInput,
    signal?: AbortSignal,
): Promise<AggregateCandidate[] | null> => {
    const query = `${wanted.title} ${wanted.artist}`.trim();
    const data = await fetchJson(
        `types=search&source=${source}&count=${SEARCH_COUNT}&name=${encodeURIComponent(query)}`,
        signal,
    );
    if (data === null) return null;
    if (!Array.isArray(data)) return [];
    return data.flatMap((item): AggregateCandidate[] => {
        if (!item || typeof item!== 'object') return [];
        const row = item as Record<string, unknown>;
        const id = typeof row.id === 'string' || typeof row.id === 'number'? String(row.id): '';
        const name = typeof row.name === 'string'? row.name: '';
        if (!id ||!name) return [];
        return [{
            id,
            name,
            artist: Array.isArray(row.artist)? row.artist.filter((a): a is string => typeof a === 'string'): [],
            album: typeof row.album === 'string'? row.album: undefined,
            source,
        }];
    });
};

// 'route-failed' where every route failed outright (worth the lookup's one
// retry); null is a real answer that does not qualify as the whole song.
const probeAggregate = async (
    candidate: AggregateCandidate,
    wanted: AggregateFallbackInput,
    score: number,
    signal?: AbortSignal,
): Promise<AggregateFallbackMatch | null | 'route-failed'> => {
    const data = await fetchJson(
        `types=url&source=${candidate.source}&br=320&id=${encodeURIComponent(candidate.id)}`,
        signal,
    );
    if (data === null) return 'route-failed';
    if (typeof data!== 'object') return null;
    const row = data as Record<string, unknown>;
    const audioUrl = typeof row.url === 'string'? row.url: '';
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
interface SourceOutcome {
    match: AggregateFallbackMatch | null;
    /** A route failed outright somewhere in this pipeline, so a retry may answer. */
    routeFailed: boolean;
}

const findInSource = async (
    source: string,
    wanted: AggregateFallbackInput,
    signal: AbortSignal,
): Promise<SourceOutcome> => {
    const candidates = await searchAggregate(source, wanted, signal);
    if (candidates === null) return { match: null, routeFailed: true };
    const eligible = candidates
        .map(candidate => ({ candidate, score: scoreAggregateCandidate(wanted, candidate)}))
        .filter(item => item.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3);
    let routeFailed = false;
    for (const { candidate, score} of eligible) {
        throwIfAborted(signal);
        const match = await probeAggregate(candidate, wanted, score, signal);
        if (match === 'route-failed') routeFailed = true;
        else if (match) return { match, routeFailed };
    }
    return { match: null, routeFailed };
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
    // One round of both pipelines. A round that ends with a route failure and
    // no copy is run once more (RETRY_DELAY_MS): the aggregate's front answers
    // 403/521 transiently, and a single refused round used to settle the play
    // on the trial. A plain no-match answer is not retried.
    for (let round = 0; round < 2; round += 1) {
        if (round > 0) {
            await new Promise<void>(resolve => {
                const timer = setTimeout(resolve, RETRY_DELAY_MS);
                signal?.addEventListener('abort', () => {
                    clearTimeout(timer);
                    resolve();
                }, { once: true });
            });
            if (signal?.aborted) return null;
            console.log(`[AggregateFallback] Retrying the whole-copy lookup for "${wanted.title}" after a route failure`);
        }
        const controller = new AbortController();
        const onAbort = () => controller.abort();
        signal?.addEventListener('abort', onAbort, { once: true });
        try {
            const pipelines = AGGREGATE_SOURCES.map(source => findInSource(source, wanted, controller.signal));
            // First qualified copy wins; a pipeline answering no copy only
            // retires itself. Each pipeline's rejection is folded here so the
            // aborted loser never surfaces as an unhandled rejection.
            const outcome = await new Promise<SourceOutcome>(resolve => {
                let remaining = pipelines.length;
                let routeFailed = false;
                const retire = (failed: boolean) => {
                    routeFailed = routeFailed || failed;
                    if (--remaining === 0) resolve({ match: null, routeFailed });
                };
                for (const pipeline of pipelines) {
                    void pipeline.then(result => {
                        if (result.match) resolve(result);
                        else retire(result.routeFailed);
                    }, () => retire(false));
                }
            });
            if (outcome.match) {
                console.log(`[AggregateFallback] Whole copy of "${wanted.title}" from ${outcome.match.providerId} (score ${outcome.match.score}, ~${outcome.match.estimatedSeconds}s)`);
                return outcome.match;
            }
            if (!outcome.routeFailed || signal?.aborted) break;
        } finally {
            // Winner, no copy, or the caller aborted: nothing from this
            // round keeps fetching into the next one.
            controller.abort();
            signal?.removeEventListener('abort', onAbort);
        }
    }
    if (!signal?.aborted) {
        console.log(`[AggregateFallback] No anonymous whole copy for "${wanted.title}" by ${wanted.artist}`);
    }
    return null;
};
