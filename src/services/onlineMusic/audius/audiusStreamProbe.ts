// src/services/onlineMusic/audius/audiusStreamProbe.ts
// A stream address the track detail hands out, checked before the player is given it:
// the content node behind it may be dead (a 503 "database not healthy", a connection
// that never answers), and the player would then sit at 00:00 in silence without ever
// firing `error`. A one-byte range read proves the node is serving this track right now.
// The check runs over fetch, under the same CORS rules the player itself plays under,
// so an address this check cannot read is one the browser could not play either.

/** How many times `getAudioSource` re-asks the track detail for a fresh stream address. */
export const AUDIUS_STREAM_PROBE_ATTEMPTS = 3;

/** How long one range probe waits for the content node to answer. */
export const AUDIUS_STREAM_PROBE_TIMEOUT_MS = 5_000;

/**
 * Whether `url` serves audio right now: a `Range: bytes=0-0` read answers 200/206
 * with an audio content type. Anything else — a 503 from a dead node, a timeout, a
 * CORS refusal, an error page — is not playable, and the caller asks for a fresh
 * address instead. A 200/206 answer with no content type at all is still a live node
 * serving the byte range, so it passes: the status alone proves the node answers.
 * So does `application/octet-stream`: a node that does not label the bytes serves
 * them unlabelled, and the browser sniffs them and plays them anyway. The body is
 * cancelled once the headers are read: only one byte was asked for, and leaving the
 * stream open would hold the connection until the node finishes sending.
 */
export const verifyAudiusStreamUrl = async (
    url: string,
    fetchImpl: typeof fetch = fetch,
    timeoutMs: number = AUDIUS_STREAM_PROBE_TIMEOUT_MS,
): Promise<boolean> => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetchImpl(url, {
            headers: { Range: 'bytes=0-0' },
            signal: controller.signal,
            // A cached 206 would say nothing about whether the node is alive now.
            cache: 'no-store',
        });
        if (response.status !== 200 && response.status !== 206) {
            void response.body?.cancel();
            return false;
        }
        const contentType = response.headers.get('Content-Type')?.toLowerCase() ?? '';
        const playable = contentType === '' || contentType.includes('audio')
            || contentType.includes('application/octet-stream');
        void response.body?.cancel();
        return playable;
    } catch {
        return false;
    } finally {
        clearTimeout(timeout);
    }
};
