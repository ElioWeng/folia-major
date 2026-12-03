// src/services/onlineMusic/appleMusic/appleMusicEmbed.ts
// Paste an Apple Music share link, play it in Apple's official embed player (embed.music.apple.com).
// No MusicKit, no developer token, no backend: the iframe is the whole player. The iframe is
// cross-origin, so it cannot report playback state back to us; the panel therefore always labels
// the embed a 30-second preview and points at Apple Music for the full song.

export type AppleMusicEmbedKind = 'song' | 'album';

export interface AppleMusicEmbedTarget {
    kind: AppleMusicEmbedKind;
    storefront: string;
    /** The album id, or the song id for a /song/ link. */
    id: string;
    /** The track id inside the album (?i=), only for an album link that picks one track. */
    trackId?: string;
    /** The slug from the share link, decoded for matching against the track's title; the embed builder re-encodes it, so the embed address keeps Apple's own form. */
    slug?: string;
    /** Whether the slug survived decoding, only set when a slug is present: a malformed escape is kept as-is (false), and the embed builder then passes it through instead of re-encoding it. */
    slugDecoded?: boolean;
    /** The share link, normalized to https, for the "open in Apple Music" button. */
    sourceUrl: string;
    /** The address the iframe loads. */
    embedUrl: string;
}

export type AppleMusicEmbedErrorCode = 'empty' | 'notAppleMusic' | 'notSongOrAlbum' | 'noId';

export type AppleMusicEmbedResult =
    | { ok: true; target: AppleMusicEmbedTarget }
    | { ok: false; code: AppleMusicEmbedErrorCode };

const APPLE_MUSIC_HOSTS = new Set(['music.apple.com', 'www.music.apple.com', 'itunes.apple.com']);
const EMBED_KINDS: Record<string, AppleMusicEmbedKind> = { album: 'album', song: 'song' };
const NUMERIC_ID = /^\d+$/;
// Storefronts are two-letter country codes (us, cn, jp, gb, …): the link carries its own.
const STOREFRONT = /^[a-z]{2}$/;

// Decodes a percent-encoded slug for matching, and says whether the decode worked: a malformed escape is kept as-is, and the caller must not re-encode it (that would double-encode the % into %25).
const decodeLinkSlug = (value: string): { value: string; decoded: boolean } => {
    try {
        return { value: decodeURIComponent(value), decoded: true };
    } catch {
        return { value, decoded: false };
    }
};

/** The address the iframe loads for a parsed target. The slug is re-encoded here when it decoded cleanly: the parsed slug is decoded for matching, and a bare Chinese title in the address would break the embed. A slug whose escape was malformed is passed through as-is instead — re-encoding it would turn % into %25. */
export const buildAppleMusicEmbedUrl = (target: Pick<AppleMusicEmbedTarget, 'kind' | 'storefront' | 'id' | 'trackId' | 'slug' | 'slugDecoded'>): string => {
    const slugPart = target.slug ? `${target.slugDecoded === false ? target.slug : encodeURIComponent(target.slug)}/` : '';
    const trackPart = target.kind === 'album' && target.trackId ? `?i=${target.trackId}` : '';
    return `https://embed.music.apple.com/${target.storefront}/${target.kind}/${slugPart}${target.id}${trackPart}`;
};

/**
 * Parses a pasted Apple Music share link into an embed target. Tolerates the forms a share
 * produces: album and song links, any storefront, an album link picking one track (?i=),
 * extra tracking parameters, a missing slug, a trailing slash, the music:// scheme, an http://
 * scheme, a missing scheme, and the legacy itunes.apple.com host. Anything else fails with a code the panel turns into a
 * plain-language error; the input is never fetched, only read.
 */
export const parseAppleMusicLink = (input: string): AppleMusicEmbedResult => {
    const trimmed = input.trim();
    if (!trimmed) return { ok: false, code: 'empty' };
    let url: URL;
    try {
        // A pasted share link carries its scheme; tolerate one pasted without it.
        const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
        const normalized = withScheme.replace(/^music:\/\//i, 'https://').replace(/^http:\/\//i, 'https://');
        url = new URL(normalized);
    } catch {
        return { ok: false, code: 'notAppleMusic' };
    }
    if (url.protocol !== 'https:' || !APPLE_MUSIC_HOSTS.has(url.hostname.toLowerCase())) {
        return { ok: false, code: 'notAppleMusic' };
    }
    const segments = url.pathname.split('/').filter(segment => segment.length > 0);
    const [storefront, kindSegment, ...rest] = segments;
    if (!storefront || !STOREFRONT.test(storefront.toLowerCase())) return { ok: false, code: 'noId' };
    const kind = kindSegment ? EMBED_KINDS[kindSegment.toLowerCase()] : undefined;
    if (!kind) return { ok: false, code: 'notSongOrAlbum' };
    // /{storefront}/{kind}/{id} or /{storefront}/{kind}/{slug}/{id}; anything longer is not a
    // song or album link we can point the embed at.
    if (rest.length === 0 || rest.length > 2) return { ok: false, code: 'noId' };
    const rawId = rest[rest.length - 1];
    // Old shares prefix the id with "id" (…/id1499378108); strip it before the numeric check.
    const id = rawId.replace(/^id/i, '');
    // A share link carries the slug percent-encoded (a Chinese title arrives as
    // %E6%B3%A1%E6%B2%AB); the slug is matched against the track's own title,
    // so it has to be decoded first. A malformed escape is kept as-is rather
    // than rejecting the whole link, and the flag tells the embed builder to
    // pass it through instead of re-encoding it.
    const decodedSlug = rest.length === 2 ? decodeLinkSlug(rest[0]) : undefined;
    const slug = decodedSlug?.value;
    const slugDecoded = decodedSlug?.decoded;
    if (!id || !NUMERIC_ID.test(id)) return { ok: false, code: 'noId' };
    const trackParam = url.searchParams.get('i');
    // An empty ?i= carries no track: treat it as missing instead of rejecting the whole link.
    // Whitespace around the value is trimmed first (?i=+123 decodes to " 123", so it reads as track 123).
    const trackValue = trackParam === null ? null : trackParam.trim();
    if (trackValue !== null && trackValue !== '' && !NUMERIC_ID.test(trackValue)) return { ok: false, code: 'noId' };
    const trackId = kind === 'album' && trackValue ? trackValue : undefined;
    const base = {
        kind,
        storefront: storefront.toLowerCase(),
        id,
        trackId,
        slug,
        slugDecoded,
        sourceUrl: url.toString(),
    };
    return { ok: true, target: { ...base, embedUrl: buildAppleMusicEmbedUrl(base) } };
};
