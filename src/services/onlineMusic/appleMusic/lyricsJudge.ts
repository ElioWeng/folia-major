import type { UnifiedSong } from '../../../types';

// src/services/onlineMusic/appleMusic/lyricsJudge.ts
// The lyric judge, asked from the browser: when the deterministic match leaves
// two reliable answers too close to call, this module sends the target song and
// the top few candidates to the same-origin judge endpoint (`/api/lyrics-judge`)
// and reads back which candidate the model picked. The model only ever picks
// among the candidates it is given — it never writes lyrics, and it never sees
// a free-form prompt: the endpoint builds the question server-side from the
// structured song data below.
//
// Any failure reads as no answer: the caller falls back to the deterministic
// top candidate, so lyrics never break because the judge is down. A song is
// only ever asked once per session: the answer is cached in memory under the
// target and the candidate list, and a repeated resolution reuses it.

/** The judge endpoint, same-origin: no key ever travels in the browser. */
export const LYRICS_JUDGE_ENDPOINT = '/api/lyrics-judge';

/** How long the browser waits for the endpoint before giving up (the endpoint
 * itself gives up on the model after 8 seconds, so this is the outer bound). */
export const LYRICS_JUDGE_CLIENT_TIMEOUT_MS = 10000;

/** How many judged answers the in-memory cache keeps: one per song is enough,
 * and the oldest goes when the cache fills. */
const LYRICS_JUDGE_CACHE_LIMIT = 50;

export interface LyricJudgeTarget {
    title: string;
    artist: string;
    album?: string;
    durationMs: number;
}

export interface LyricJudgeCandidate {
    song: UnifiedSong;
}

export interface PickLyricCandidateOptions {
    /** fetch implementation; tests inject a stand-in, the browser uses the global one. */
    fetchImpl?: typeof fetch;
    /** How long to wait for the endpoint; defaults to LYRICS_JUDGE_CLIENT_TIMEOUT_MS. */
    timeoutMs?: number;
}

interface JudgeRequestCandidate {
    name: string;
    artist: string;
    album?: string;
    durationMs: number;
}

const judgedChoices = new Map<string, number>();

const cacheKey = (providerId: string, target: LyricJudgeTarget, candidates: LyricJudgeCandidate[]): string => [
    providerId,
    target.title,
    target.artist,
    String(target.durationMs),
    candidates.map(candidate => candidate.song.id).join(','),
].join('|');

const rememberChoice = (key: string, choice: number): void => {
    if (judgedChoices.size >= LYRICS_JUDGE_CACHE_LIMIT) {
        const oldest = judgedChoices.keys().next().value;
        if (oldest !== undefined) judgedChoices.delete(oldest);
    }
    judgedChoices.set(key, choice);
};

const toRequestCandidate = (candidate: LyricJudgeCandidate): JudgeRequestCandidate => ({
    name: candidate.song.name,
    artist: candidate.song.artists.map(artist => artist.name).join(', '),
    ...(candidate.song.album.name ? { album: candidate.song.album.name } : {}),
    durationMs: candidate.song.durationMs,
});

const isUsableChoice = (value: unknown, candidateCount: number): value is number => (
    typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < candidateCount
);

/**
 * Ask the judge which candidate fits the target best, and read back its index
 * into `candidates`. Returns null when there is nothing to judge, when the
 * endpoint cannot be reached, when it answers late, or when its answer is not
 * a usable index — every one of those reads as "no answer", and the caller
 * keeps the deterministic top candidate.
 */
export const pickLyricCandidate = async (
    providerId: string,
    target: LyricJudgeTarget,
    candidates: LyricJudgeCandidate[],
    options: PickLyricCandidateOptions = {},
): Promise<number | null> => {
    if (candidates.length < 2) return null;
    const key = cacheKey(providerId, target, candidates);
    const cached = judgedChoices.get(key);
    if (cached !== undefined && isUsableChoice(cached, candidates.length)) return cached;

    const timeoutMs = options.timeoutMs ?? LYRICS_JUDGE_CLIENT_TIMEOUT_MS;
    const fetchImpl = options.fetchImpl ?? fetch;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        // Race the request against the timeout as well as aborting it: a fetch
        // that ignores the signal must not hang the lyric resolution forever.
        const response = await Promise.race([
            fetchImpl(LYRICS_JUDGE_ENDPOINT, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify({
                    target: {
                        title: target.title,
                        artist: target.artist,
                        ...(target.album !== undefined ? { album: target.album } : {}),
                        durationMs: target.durationMs,
                    },
                    candidates: candidates.map(toRequestCandidate),
                }),
                signal: controller.signal,
            }),
            new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => {
                    controller.abort();
                    reject(new Error('Lyrics judge request timed out'));
                }, timeoutMs);
            }),
        ]);
        if (!response.ok) return null;
        let body: unknown;
        try {
            body = await response.json();
        } catch {
            return null;
        }
        if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
        const choice = (body as { choice?: unknown }).choice;
        if (!isUsableChoice(choice, candidates.length)) return null;
        rememberChoice(key, choice);
        return choice;
    } catch {
        return null;
    } finally {
        if (timer !== undefined) clearTimeout(timer);
    }
};
