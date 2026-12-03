// src/services/onlineMusic/appleMusic/appleMusicResolve.ts
// The browser side of /api/apple/resolve: after a share link is pasted, ask the
// same-origin endpoint what song it is, and show the name, the artist and the
// cover it answers. That is all this endpoint is for: it identifies the song,
// it does not serve the full track or the words.
//
// The server may answer a preview address, but this client never reads it: the
// returned type has no preview field at all, so nothing here can hand a trial
// clip to the player or swap the audio source. Playback, the embed player and
// the lyrics matching all keep working exactly as they did.

/** What the endpoint identified, without any audio: title, artist and cover only. */
export interface AppleMusicResolvedTrack {
    id: string;
    storefront: string;
    title: string;
    artist: string;
    album: string | null;
    cover: string | null;
    durationMs: number | null;
    embedUrl: string;
}

/** The same-origin endpoint the paste flow asks. */
export const APPLE_RESOLVE_ENDPOINT = '/api/apple/resolve';

/** Client-side wait cap (milliseconds): the server answers within 5 seconds upstream. */
export const APPLE_RESOLVE_CLIENT_TIMEOUT_MS = 10000;

export interface AppleMusicResolveOptions {
    /** fetch implementation; tests inject a double, the app uses the global fetch. */
    fetchImpl?: typeof fetch;
    /** Wait cap in milliseconds; defaults to APPLE_RESOLVE_CLIENT_TIMEOUT_MS. */
    timeoutMs?: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> => (
    typeof value === 'object' && value !== null && !Array.isArray(value)
);

const isHttpsUrl = (value: unknown): value is string => {
    if (typeof value !== 'string') return false;
    try {
        const url = new URL(value);
        return url.protocol === 'https:';
    } catch {
        return false;
    }
};

/**
 * Reads one endpoint answer into an AppleMusicResolvedTrack, or null when the
 * shape is not what the endpoint promises. The preview address is dropped on
 * purpose: it is not part of this type, so it can never reach the player.
 */
const parseResolvedTrack = (value: unknown): AppleMusicResolvedTrack | null => {
    if (!isRecord(value)) return null;
    const { id, storefront, title, artist, album, cover, durationMs, embedUrl } = value;
    if (typeof id !== 'string' || id === '') return null;
    if (typeof storefront !== 'string' || !/^[a-z]{2}$/.test(storefront)) return null;
    if (typeof title !== 'string' || title === '') return null;
    if (typeof artist !== 'string' || artist === '') return null;
    if (album !== null && typeof album !== 'string') return null;
    if (cover !== null && !isHttpsUrl(cover)) return null;
    if (durationMs !== null && (!Number.isSafeInteger(durationMs) || (durationMs as number) < 0)) return null;
    if (!isHttpsUrl(embedUrl)) return null;
    return {
        id,
        storefront,
        title,
        artist,
        album,
        cover,
        // Number.isSafeInteger is not a narrowing guard here, so the unknown
        // duration still needs the assertion after the checks above.
        durationMs: durationMs as number | null,
        embedUrl,
    };
};

/**
 * Asks /api/apple/resolve what song a pasted share link is. Any failure — the
 * endpoint said no, the answer is malformed, the request timed out — reads as
 * null: the caller simply shows no resolved info, and the embed player and the
 * lyrics matching carry on as if the call never happened.
 */
export const resolveAppleMusicTrackInfo = async (
    sourceUrl: string,
    options: AppleMusicResolveOptions = {},
): Promise<AppleMusicResolvedTrack | null> => {
    const fetchImpl = options.fetchImpl ?? fetch;
    const timeoutMs = options.timeoutMs ?? APPLE_RESOLVE_CLIENT_TIMEOUT_MS;
    // A legacy share on the store's old host names the same song; the endpoint only
    // takes the music.apple.com form, so the host is swapped before asking.
    const canonical = sourceUrl.replace(/^https:\/\/itunes\.apple\.com\//i, 'https://music.apple.com/');
    const url = `${APPLE_RESOLVE_ENDPOINT}?url=${encodeURIComponent(canonical)}`;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const response = await Promise.race([
            fetchImpl(url, { signal: controller.signal }),
            new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => {
                    controller.abort();
                    reject(new Error('Apple resolve timed out'));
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
        return parseResolvedTrack(body);
    } catch {
        return null;
    } finally {
        if (timer !== undefined) clearTimeout(timer);
    }
};
