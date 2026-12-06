import type { SongResult, UnifiedSong } from '../../../types';
import type { MediaId, ProviderCollection, ProviderUser } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';
import { getPlaybackSourceRef } from '../../../utils/appPlaybackGuards';

// Normalize Spotify Web entities without rounding catalog IDs or guessing playability
// from payment labels. A catalog track carries no playable audio address: the API only
// returns metadata and a 30-second preview URL (preview_url), and full tracks play inside
// Spotify's Web Playback SDK player, so nothing here invents an audio URL. The preview
// URL is kept in sourceRef.providerData as previewUrl, marked as a preview, never as
// the song's audio.
export type SpotifyWebRecord = Record<string, any>;
export const record = (raw: unknown): SpotifyWebRecord => raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
const text = (value: unknown) => value == null ? '' : String(value);
// Cover art comes as an images array, largest first: take the smallest image that is
// still at least 300px wide, and fall back to the smallest image there is.
export function spotifyWebImage(images: unknown): string {
    const list = (Array.isArray(images) ? images : []).map(record).filter(image => text(image.url).startsWith('https://'));
    if (list.length === 0) return '';
    const bigEnough = list.filter(image => Number(image.width) >= 300);
    const picked = bigEnough.length > 0 ? bigEnough[bigEnough.length - 1] : list[list.length - 1];
    return text(picked.url);
}
// The record shape the Web API returns for a track: `id`, `type: 'track'`, `name`,
// `duration_ms`, `artists` ([{ id, name }]), `album` ({ id, name, images }),
// `preview_url` (a 30-second preview, or null), `uri` (`spotify:track:<id>`).
export function normalizeSpotifyWebSong(raw: unknown): UnifiedSong {
    const song = record(raw);
    if (song.sourceRef?.kind === 'online' && song.sourceRef.providerId === 'spotifyWeb') return song as UnifiedSong;
    const id = text(song.id);
    if (!/^[A-Za-z0-9]+$/.test(id)) throw new OnlineProviderError('invalid-response', 'Spotify Web track ID is missing', 'spotifyWeb');
    const artists = (Array.isArray(song.artists) ? song.artists : []).map((artistRaw) => {
        const artist = record(artistRaw);
        const artistId = text(artist.id);
        return {
            id: artistId, name: text(artist.name),
            ...(artistId ? { catalogRef: { providerId: 'spotifyWeb', kind: 'artist' as const, id: artistId } } : {}),
        };
    }).filter(artist => artist.name);
    const album = record(song.album);
    const previewUrl = text(song.preview_url);
    return {
        id, name: text(song.name), durationMs: Math.max(0, Number(song.duration_ms) || 0),
        artists,
        album: { id: text(album.id), name: text(album.name), coverUrl: spotifyWebImage(album.images) },
        sourceRef: {
            kind: 'online', providerId: 'spotifyWeb', mediaId: id,
            ...(previewUrl.startsWith('https://') ? { providerData: { previewUrl } } : {}),
        },
    };
}
// 歌单与喜欢列表里的曲目包着一层 `{ track }`：本地曲目与已下架曲目没有可用的
// track，播客单集也不是歌曲，都跳过；其余的按目录歌曲归一化。
export function normalizeSpotifyWebPlaylistTrack(raw: unknown): UnifiedSong | null {
    const item = record(raw);
    const track: unknown = item.track;
    if (!track || typeof track !== 'object') return null;
    const trackRecord = record(track);
    if (trackRecord.is_local === true) return null;
    if (typeof trackRecord.type === 'string' && trackRecord.type !== 'track') return null;
    try {
        return normalizeSpotifyWebSong(track);
    } catch {
        return null;
    }
}
export function normalizeSpotifyWebCollection(raw: unknown, type = 'playlist'): ProviderCollection {
    const item = record(raw);
    if (item.providerId === 'spotifyWeb') return item as ProviderCollection;
    const id = text(item.id);
    if (!id) throw new OnlineProviderError('invalid-response', 'Spotify Web collection ID is missing', 'spotifyWeb');
    return { providerId: 'spotifyWeb', id, type, name: text(item.name),
        coverUrl: spotifyWebImage(item.images), description: text(item.description) };
}
export function normalizeSpotifyWebUser(raw: unknown): ProviderUser {
    const user = record(raw);
    // The real `/v1/me` shape: `id`, `display_name` (nullable), `images` ([{ url, height,
    // width }]), `product` (`premium` / `free` / `open`). The nickname falls back to the
    // id when Spotify has no display name.
    const id = text(user.id);
    if (!id) throw new OnlineProviderError('invalid-response', 'Spotify Web account ID is missing', 'spotifyWeb');
    const avatarUrl = spotifyWebImage(user.images);
    return { id, nickname: text(user.display_name) || id,
        ...(avatarUrl.startsWith('https://') ? { avatarUrl } : {}) };
}

/** The account type `/v1/me` reports: `premium` for a paying account, `free` otherwise. */
export function spotifyWebAccountProduct(raw: unknown): 'premium' | 'free' | null {
    const product = text(record(raw).product);
    if (product === 'premium') return 'premium';
    if (product === 'free' || product === 'open') return 'free';
    return null;
}
// The id the backend knows a song by: the media id of its source reference. A song from
// another provider, or one with no source reference, is not a Spotify Web song.
export function spotifyWebCatalogSongId(song: MediaId | SongResult): string {
    if (typeof song !== 'object') return String(song);
    const source = getPlaybackSourceRef(song);
    if (source.kind !== 'online' || source.providerId !== 'spotifyWeb') {
        throw new OnlineProviderError('unsupported', 'Song does not belong to Spotify Web', 'spotifyWeb');
    }
    return source.mediaId;
}
