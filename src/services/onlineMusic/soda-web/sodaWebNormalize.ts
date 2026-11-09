import type { SongResult, UnifiedSong } from '../../../types';
import type { MediaId, ProviderCollection, ProviderUser } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';
import { getPlaybackSourceRef } from '../../../utils/appPlaybackGuards';

// Normalize Soda Web entities without rounding 64-bit media IDs or guessing playability from payment labels.
export type SodaWebRecord = Record<string, any>;
export const record = (raw: unknown): SodaWebRecord => raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
const text = (value: unknown) => value == null ? '' : String(value);
export function sodaWebImage(raw: unknown): string {
    if (typeof raw === 'string') return raw.startsWith('https://') ? raw : '';
    const value = record(raw);
    const url = Array.isArray(value.urls) ? value.urls.find((item: unknown) => typeof item === 'string' && item.startsWith('https://')) : '';
    if (!url) return '';
    return value.uri && url.endsWith('/') ? `${url}${value.uri}${value.template_prefix ? `~${value.template_prefix}-image.image` : ''}` : url;
}
// The record shape a Web backend would hand over is the same car-protocol entity shape the
// desktop adapter reads (base_info / related_info / display_info); only the provider id differs.
// The guowenye backend answers with a second shape instead — plain id / name / artists /
// album records (its own /search/mixed normalization and the /song/detail H5 path) — so
// both are accepted here. Duration: only an explicit duration_ms is trusted, kept in the
// record's raw upstream copy; a bare duration has no documented unit upstream, so it is
// not guessed at.
export function normalizeSodaWebSong(raw: unknown): UnifiedSong {
    const song = record(raw);
    if (song.sourceRef?.kind === 'online' && song.sourceRef.providerId === 'soda-web') return song as UnifiedSong;
    const base = record(song.base_info);
    const id = text(base.id || song.id || song.track_id);
    if (!/^\d+$/.test(id)) throw new OnlineProviderError('invalid-response', 'Soda Web track ID is missing', 'soda-web');
    const related = record(song.related_info);
    const album = record(related.album_link);
    const albumRaw = record(song.album);
    const artists = Array.isArray(related.artist_links) ? related.artist_links
        : Array.isArray(song.artists) ? song.artists : base.song_maker_team?.composers || [];
    return {
        id, name: text(base.name || song.name), durationMs: Math.max(0, Number(base.duration_ms ?? record(song.raw).duration_ms ?? song.duration_ms) || 0),
        artists: artists.filter((artist: SodaWebRecord) => artist.name).map((artist: SodaWebRecord) => ({
            id: text(artist.id), name: text(artist.name), ...(artist.id ? { catalogRef: { providerId: 'soda-web', kind: 'artist' as const, id: text(artist.id) } } : {}),
        })),
        // The car SDK has no album endpoint; retain metadata without an unusable album link.
        album: { id: text(album.id || albumRaw.id), name: text(album.name || albumRaw.name), coverUrl: sodaWebImage(song.display_info?.cover_url ?? albumRaw.cover_url ?? albumRaw.coverUrl ?? song.cover_url) },
        sourceRef: { kind: 'online', providerId: 'soda-web', mediaId: id },
    };
}
export function normalizeSodaWebCollection(raw: unknown, type = 'playlist'): ProviderCollection {
    const item = record(raw);
    if (item.providerId === 'soda-web') return item as ProviderCollection;
    const base = record(item.base_info);
    if (!base.id) {
        // The guowenye backend's playlist shape (its /search/playlist normalization):
        // plain id / title / description / cover_url / count_tracks, no base_info.
        const id = text(item.id);
        if (!/^\d+$/.test(id)) throw new OnlineProviderError('invalid-response', 'Soda Web collection ID is missing', 'soda-web');
        return { providerId: 'soda-web', id, type, name: text(item.title || item.name),
            coverUrl: sodaWebImage(item.cover_url ?? item.coverUrl), description: text(item.description || item.desc || item.intro),
            ...(item.count_tracks == null ? {} : { trackCount: Number(item.count_tracks) }) };
    }
    const owner = record(item.relation_info?.owner);
    return { providerId: 'soda-web', id: text(base.id), type, name: text(base.title || base.name),
        coverUrl: sodaWebImage(type === 'artist' ? base.url_avatar : item.display_info?.url_cover), description: text(base.desc || base.intro),
        ...(item.resource_cnt?.track_cnt == null ? {} : { trackCount: Number(item.resource_cnt.track_cnt) }),
        ...(owner.id ? { creator: { id: text(owner.id), nickname: text(owner.nickname) } } : {}),
        ...(item.isOwned == null ? {} : { isOwned: Boolean(item.isOwned) }), providerData: { ownerId: text(base.owner_id || owner.id) },
        ...(Number(base.type) === 1 && item.isOwned === true ? { isLiked: true } : {}),
    };
}
export function normalizeSodaWebUser(raw: unknown): ProviderUser {
    const user = record(raw);
    if (!user.id) throw new OnlineProviderError('invalid-response', 'Soda Web account ID is missing', 'soda-web');
    // The guowenye backend's profile shape spells the VIP flag is_vip; the car shape
    // spells it isVip. The backend's profile carries no avatar.
    return { id: text(user.id), nickname: text(user.nickname), avatarUrl: sodaWebImage(user.avatar), vipType: (user.isVip || user.is_vip) ? 1 : 0 };
}
// The id the backend knows a song by: the media id of its source reference. A song from another
// provider, or one with no source reference, is not a Soda Web song.
export function sodaWebSongId(song: MediaId | SongResult): string {
    if (typeof song !== 'object') return String(song);
    const source = getPlaybackSourceRef(song);
    if (source.kind !== 'online' || source.providerId !== 'soda-web') {
        throw new OnlineProviderError('unsupported', 'Song does not belong to Soda Web', 'soda-web');
    }
    return source.mediaId;
}
