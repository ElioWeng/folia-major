// src/services/onlineMusic/kkbox/kkboxNormalize.ts
// KKBOX Open API v1.1 的 track / collection 归一化：只读官方元数据字段，不编音频地址。
// Track 没有音频 URL：`url` 是 KKBOX 网页链接，归一化后存在 sourceRef.providerData.pageUrl，
// 由 provider 的 getSongPageUrl 交给界面作“在 KKBOX 打开”跳转。歌词不由 KKBOX 提供，
// 这里不写任何歌词字段；歌词走 Folia 现有的跨源自动匹配，并标注实际提供方。

import type { UnifiedSong } from '../../../types';
import type { MediaId, ProviderCollection } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';

export type KkboxRecord = Record<string, unknown>;
export const record = (raw: unknown): KkboxRecord => raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as KkboxRecord) : {};
// 只接受标量：对象/数组不转 '[object Object]'，直接给空串。
const text = (value: unknown): string => {
    if (value == null) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
    return '';
};

// 封面是 images 数组（{height, width, url}）：按返回的 width 挑最接近展示尺寸的一张，
// 不硬编码 KKBOX 提供哪些尺寸（官方未公布尺寸清单，见 UPSTREAMS.md 的 KKBOX 一节）。
export function kkboxImage(images: unknown, targetWidth = 300): string {
    const list = (Array.isArray(images) ? images : [])
        .map(record)
        .filter(image => text(image.url).startsWith('https://'))
        .map(image => ({ url: text(image.url), width: Number(image.width) || 0 }));
    if (list.length === 0) return '';
    const bigEnough = list.filter(image => image.width >= targetWidth);
    if (bigEnough.length > 0) return bigEnough.sort((a, b) => a.width - b.width)[0].url;
    return list.sort((a, b) => b.width - a.width)[0].url;
}

const artistOf = (raw: unknown, fallbackId: string): { id: string; name: string; catalogRef?: { providerId: 'kkbox'; kind: 'artist'; id: MediaId } } | null => {
    const artist = record(raw);
    const name = text(artist.name);
    if (!name) return null;
    const id = text(artist.id) || fallbackId;
    return {
        id,
        name,
        ...(id && text(artist.id) ? { catalogRef: { providerId: 'kkbox' as const, kind: 'artist' as const, id: text(artist.id) as MediaId } } : {}),
    };
};

// Track 的歌手：`artists` 数组（若返回），否则专辑里的单个 `album.artist`。
const normalizeKkboxArtists = (song: KkboxRecord) => {
    if (Array.isArray(song.artists)) {
        return song.artists
            .map((artistRaw: unknown, index: number) => artistOf(artistRaw, `kkbox-artist-${index}`))
            .filter((artist): artist is NonNullable<typeof artist> => artist !== null);
    }
    const albumArtist = artistOf(record(song.album).artist, 'kkbox-artist-0');
    return albumArtist ? [albumArtist] : [];
};

// The record shape the Open API returns for a track: `id`, `name`, `duration`, `url`
// (the KKBOX web page, not audio), `track_number`, `explicitness`,
// `available_territories`, `album` ({ id, name, images, artist }).
export function normalizeKkboxSong(raw: unknown): UnifiedSong {
    const song = record(raw);
    const sourceRef = record(song.sourceRef);
    if (sourceRef.kind === 'online' && sourceRef.providerId === 'kkbox') return song as unknown as UnifiedSong;
    const id = text(song.id);
    if (!id) throw new OnlineProviderError('invalid-response', 'KKBOX track ID is missing', 'kkbox');
    const artists = normalizeKkboxArtists(song);
    const album = record(song.album);
    const albumId = text(album.id);
    const pageUrl = text(song.url);
    const trackNumber = Number(song.track_number);
    // explicitness 的真实类型官方未注明（可能是布尔或字符串）：原样保留，不转字符串。
    const explicitness = typeof song.explicitness === 'string' || typeof song.explicitness === 'boolean'
        ? song.explicitness
        : undefined;
    return {
        id, name: text(song.name),
        // duration 单位官方未注明，按毫秒处理（官方未注明单位，待真实响应核实）。
        // TODO: 以真实响应核实 duration 的单位。
        durationMs: Math.max(0, Number(song.duration) || 0),
        artists,
        album: {
            id: albumId,
            name: text(album.name),
            coverUrl: kkboxImage(album.images),
            ...(albumId ? { catalogRef: { providerId: 'kkbox' as const, kind: 'album' as const, id: albumId as MediaId } } : {}),
        },
        sourceRef: {
            kind: 'online', providerId: 'kkbox', mediaId: id,
            providerData: {
                ...(pageUrl.startsWith('https://') ? { pageUrl } : {}),
                ...(Number.isFinite(trackNumber) ? { trackNumber } : {}),
                ...(explicitness ? { explicitness } : {}),
            },
        },
    };
}

// 歌单 / 专辑 / 歌手：歌单用 `title`（不是 `name`），专辑和歌手用 `name`；
// 封面都是 images 数组。`type` 默认 'playlist'。
export function normalizeKkboxCollection(raw: unknown, type: ProviderCollection['type'] = 'playlist'): ProviderCollection {
    const item = record(raw);
    if (item.providerId === 'kkbox') return item as unknown as ProviderCollection;
    const id = text(item.id);
    if (!id) throw new OnlineProviderError('invalid-response', 'KKBOX collection ID is missing', 'kkbox');
    const trackCount = Number(item.trackCount ?? item.track_count);
    const description = text(item.description);
    return {
        providerId: 'kkbox',
        id,
        type,
        name: text(item.name) || text(item.title),
        coverUrl: kkboxImage(item.images),
        ...(description ? { description } : {}),
        ...(Number.isFinite(trackCount) ? { trackCount } : {}),
    };
}
