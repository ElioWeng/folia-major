import type { UnifiedSong } from '../../../types';
import type { ProviderCollection, ProviderUser } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';

// Normalize car entities without rounding 64-bit media IDs or guessing playability from payment labels.
export type QishuiRecord = Record<string, any>;
export const record = (raw: unknown): QishuiRecord => raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
const text = (value: unknown) => value == null ? '' : String(value);
export function qishuiImage(raw: unknown): string {
    if (typeof raw === 'string') return raw.startsWith('https://') ? raw : '';
    const value = record(raw);
    const url = Array.isArray(value.urls) ? value.urls.find((item: unknown) => typeof item === 'string' && item.startsWith('https://')) : '';
    if (!url) return '';
    return value.uri && url.endsWith('/') ? `${url}${value.uri}${value.template_prefix ? `~${value.template_prefix}-image.image` : ''}` : url;
}
export function normalizeQishuiSong(raw: unknown): UnifiedSong {
    const song = record(raw);
    if (song.sourceRef?.kind === 'online' && song.sourceRef.providerId === 'qishui') return song as UnifiedSong;
    const base = record(song.base_info);
    const id = text(base.id || song.id);
    if (!/^\d+$/.test(id)) throw new OnlineProviderError('invalid-response', 'Qishui track ID is missing', 'qishui');
    const related = record(song.related_info);
    const album = record(related.album_link);
    const artists = Array.isArray(related.artist_links) ? related.artist_links : base.song_maker_team?.composers || [];
    return {
        id, name: text(base.name), durationMs: Math.max(0, Number(base.duration_ms) || 0),
        artists: artists.filter((artist: QishuiRecord) => artist.name).map((artist: QishuiRecord) => ({
            id: text(artist.id), name: text(artist.name), ...(artist.id ? { catalogRef: { providerId: 'qishui', kind: 'artist' as const, id: text(artist.id) } } : {}),
        })),
        // The car SDK has no album endpoint; retain metadata without an unusable album link.
        album: { id: text(album.id), name: text(album.name), coverUrl: qishuiImage(song.display_info?.cover_url) },
        sourceRef: { kind: 'online', providerId: 'qishui', mediaId: id },
    };
}
export function normalizeQishuiCollection(raw: unknown, type = 'playlist'): ProviderCollection {
    const item = record(raw);
    if (item.providerId === 'qishui') return item as ProviderCollection;
    const base = record(item.base_info);
    if (!base.id) throw new OnlineProviderError('invalid-response', 'Qishui collection ID is missing', 'qishui');
    const owner = record(item.relation_info?.owner);
    return { providerId: 'qishui', id: text(base.id), type, name: text(base.title || base.name),
        coverUrl: qishuiImage(type === 'artist' ? base.url_avatar : item.display_info?.url_cover), description: text(base.desc || base.intro),
        ...(item.resource_cnt?.track_cnt == null ? {} : { trackCount: Number(item.resource_cnt.track_cnt) }),
        ...(owner.id ? { creator: { id: text(owner.id), nickname: text(owner.nickname) } } : {}),
        ...(item.isOwned == null ? {} : { isOwned: Boolean(item.isOwned) }), providerData: { ownerId: text(base.owner_id || owner.id) },
        ...(Number(base.type) === 1 && item.isOwned === true ? { isLiked: true } : {}),
    };
}
export function normalizeQishuiUser(raw: unknown): ProviderUser {
    const user = record(raw);
    if (!user.id) throw new OnlineProviderError('invalid-response', 'Qishui account ID is missing', 'qishui');
    return { id: text(user.id), nickname: text(user.nickname), avatarUrl: qishuiImage(user.avatar), vipType: user.isVip ? 1 : 0 };
}

export type QishuiServerTrack = {
    id: string;
    name: string;
    durationMs: number;
    artists: Array<{ id: string; name: string }>;
    album?: { id: string; name: string; coverUrl?: string };
};

export type QishuiServerPlaylist = {
    id: string;
    title: string;
    description?: string;
    coverUrl?: string;
    trackCount?: number;
    playlistType?: number;
};

/** A server playlist's track, from `/api/qishuiRecommend`, into a playable song. */
export const normalizeQishuiServerTrack = (track: QishuiServerTrack): UnifiedSong => ({
    id: track.id,
    name: track.name,
    artists: track.artists.map(artist => ({ id: artist.id, name: artist.name })),
    album: track.album
        ? { id: track.album.id, name: track.album.name, ...(track.album.coverUrl ? { coverUrl: track.album.coverUrl } : {}) }
        : { id: '', name: '' },
    durationMs: track.durationMs,
    sourceRef: { kind: 'online', providerId: 'qishui', mediaId: track.id },
});

/** A server playlist, from `/api/qishuiRecommend`, into a collection the song list page can open. */
export const normalizeQishuiServerPlaylist = (playlist: QishuiServerPlaylist): ProviderCollection => ({
    id: playlist.id,
    name: playlist.title,
    type: 'playlist',
    ...(playlist.description ? { description: playlist.description } : {}),
    ...(playlist.coverUrl ? { coverUrl: playlist.coverUrl } : {}),
    ...(playlist.trackCount !== undefined ? { trackCount: playlist.trackCount } : {}),
    providerId: 'qishui',
    providerData: {
        via: 'track-server',
        ...(playlist.playlistType !== undefined ? { playlistType: playlist.playlistType } : {}),
    },
});
