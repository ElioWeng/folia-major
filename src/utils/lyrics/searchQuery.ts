// src/utils/lyrics/searchQuery.ts
// Shared helpers for constructing lyric search queries from song metadata.

import { normalizeLyricMatchText, stripTitleTrailingDashNote, stripTitleVideoNotes } from './matchScore';

const MAX_ALBUM_QUERY_LENGTH = 48;

const normalizeArtistIdentity = (value: string): string => (
    normalizeLyricMatchText(value).replace(/\s+/gu, '')
);

// Removes a duplicated "artist - title" prefix when the provider already supplies artists separately.
export const normalizeSongTitleForLyricSearch = (
    title?: string | null,
    artist?: string | null,
): string => {
    const trimmedTitle = title?.trim() || '';
    const trimmedArtist = artist?.trim() || '';
    if (!trimmedTitle) return trimmedTitle;
    if (!trimmedArtist) return stripTitleVideoNotes(stripTitleTrailingDashNote(trimmedTitle)).trim();

    const separator = trimmedTitle.match(/^(.+?)\s+-\s+(.+)$/u);
    if (!separator) return stripTitleVideoNotes(stripTitleTrailingDashNote(trimmedTitle)).trim();

    const withoutPrefix = normalizeArtistIdentity(separator[1]) === normalizeArtistIdentity(trimmedArtist)
        ? separator[2].trim()
        : trimmedTitle;
    // A video title's trailing note ("(Official Video)", " - Official Video") names the video,
    // not the song: it is stripped for the lyric query. A version marker (a DJ cut, a remix)
    // is part of the song and survives both strips.
    return stripTitleVideoNotes(stripTitleTrailingDashNote(withoutPrefix)).trim();
};

// The artist a "Artist - Title" video title names, for a second lyric attempt when the
// provider's own artist (a channel name, say) found nothing: the uploader is not always the
// artist, so this is only ever an alternate, never the first artist asked with.
export const getTitlePrefixArtist = (title?: string | null): string | null => {
    const trimmedTitle = title?.trim() || '';
    const separator = trimmedTitle.match(/^(.+?)\s+-\s+(.+)$/u);
    if (!separator) return null;
    const prefix = separator[1].trim();
    const rest = separator[2].trim();
    return prefix && rest ? prefix : null;
};

// Keeps long anime/single album names useful for provider search by dropping catalog notes and credits first.
const normalizeAlbumForLyricSearch = (album?: string | null): string | null => {
    const trimmedAlbum = album?.trim();
    if (!trimmedAlbum) {
        return null;
    }

    if (trimmedAlbum.length <= MAX_ALBUM_QUERY_LENGTH) {
        return trimmedAlbum;
    }

    const compactAlbum = trimmedAlbum
        .replace(/\s*※.*$/u, '')
        .replace(/\s*(歌|歌唱|アーティスト|Artist)\s*[:：]?\s*.+$/iu, '')
        .trim();

    if (compactAlbum.length <= MAX_ALBUM_QUERY_LENGTH) {
        return compactAlbum;
    }

    return compactAlbum.slice(0, MAX_ALBUM_QUERY_LENGTH).trim();
};

export const buildLyricSearchQuery = (
    title?: string | null,
    artist?: string | null,
    album?: string | null
): string => {
    return [normalizeSongTitleForLyricSearch(title, artist), artist?.trim(), normalizeAlbumForLyricSearch(album)]
        .map(part => part?.trim())
        .filter((part): part is string => Boolean(part))
        .join(' - ');
};

export const buildKugouLyricSearchQuery = (keyword: string): string => {
    const trimmedKeyword = keyword.trim();
    if (!trimmedKeyword) {
        return trimmedKeyword;
    }

    const structuredTitle = trimmedKeyword.split(/\s+-\s+/u)[0]?.trim();
    return structuredTitle || trimmedKeyword;
};
