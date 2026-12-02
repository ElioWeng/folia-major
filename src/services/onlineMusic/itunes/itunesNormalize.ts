// src/services/onlineMusic/itunes/itunesNormalize.ts
// iTunes Search API 的 track / collection 归一化：只读官方元数据字段。
// Track 的 `previewUrl` 是 30 秒试听音频（AAC，静态地址，无签名过期）；
// `trackViewUrl` 是商店里的曲目页，全曲只在商店侧由购买或订阅播放，
// 这里不编、不猜任何全曲地址。封面只取 `artworkUrl100`，再按官方图片地址的
// 尺寸后缀换成 600 像素一档（只换能对上样子的地址，对不上就用原图）。
// 歌词不由 iTunes 提供，这里不写任何歌词字段；歌词走 Folia 现有的跨源自动匹配，
// 并标注实际提供方。

import type { UnifiedSong } from '../../../types';
import type { MediaId, ProviderCollection } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';

export type ItunesRecord = Record<string, unknown>;
export const record = (raw: unknown): ItunesRecord => raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as ItunesRecord) : {};
// 只接受标量：对象/数组不转 '[object Object]'，直接给空串。
const text = (value: unknown): string => {
    if (value == null) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
    return '';
};

// 封面地址形如 `.../100x100bb.jpg`：把尺寸后缀换成 600x600 一档；
// 样子对不上（不是这套地址）时用原图，不猜别的尺寸。
const coverOf = (raw: unknown): string => {
    const url = text(raw);
    if (!url.startsWith('https://')) return '';
    return url.endsWith('/100x100bb.jpg') ? url.slice(0, -'/100x100bb.jpg'.length).concat('/600x600bb.jpg') : url;
};

const artistOf = (raw: unknown): { id: string; name: string; catalogRef?: { providerId: 'itunes'; kind: 'artist'; id: MediaId } } | null => {
    const artist = record(raw);
    const name = text(artist.artistName);
    if (!name) return null;
    const id = text(artist.artistId);
    return {
        id,
        name,
        ...(id ? { catalogRef: { providerId: 'itunes' as const, kind: 'artist' as const, id: id as MediaId } } : {}),
    };
};

// The record shape the search API returns for a track: `trackId`（数字）, `trackName`,
// `artistName`, `artistId`, `collectionId`, `collectionName`, `artworkUrl100`,
// `trackTimeMillis`, `previewUrl`（30 秒试听）, `trackViewUrl`（商店曲目页）,
// `trackExplicitness`（'explicit' / 'notExplicit'）。
export function normalizeItunesSong(raw: unknown): UnifiedSong {
    const song = record(raw);
    const sourceRef = record(song.sourceRef);
    if (sourceRef.kind === 'online' && sourceRef.providerId === 'itunes') return song as unknown as UnifiedSong;
    const id = text(song.trackId);
    if (!id) throw new OnlineProviderError('invalid-response', 'iTunes track ID is missing', 'itunes');
    const artist = artistOf(song);
    const artists = artist ? [artist] : [];
    const albumId = text(song.collectionId);
    const pageUrl = text(song.trackViewUrl);
    const previewUrl = text(song.previewUrl);
    return {
        id, name: text(song.trackName),
        durationMs: Math.max(0, Number(song.trackTimeMillis) || 0),
        artists,
        album: {
            id: albumId,
            name: text(song.collectionName),
            coverUrl: coverOf(song.artworkUrl100),
            ...(albumId ? { catalogRef: { providerId: 'itunes' as const, kind: 'album' as const, id: albumId as MediaId } } : {}),
        },
        sourceRef: {
            kind: 'online', providerId: 'itunes', mediaId: id,
            providerData: {
                ...(pageUrl.startsWith('https://') ? { pageUrl } : {}),
                // 试听地址是静态 CDN 地址，没有签名过期参数，归一化时留底就能直接播；
                // 播放时没有留底的才重新问详情。
                ...(previewUrl.startsWith('https://') ? { previewUrl } : {}),
                ...(song.trackExplicitness === 'explicit' ? { explicit: true } : {}),
            },
        },
    };
}

// 专辑 / 歌手：都用 `collectionName`（专辑）或 `artistName`（歌手）；
// 封面都是 `artworkUrl100` 换 600 像素一档。
export function normalizeItunesCollection(raw: unknown, type: ProviderCollection['type'] = 'album'): ProviderCollection {
    const item = record(raw);
    if (item.providerId === 'itunes') return item as unknown as ProviderCollection;
    const id = text(item.collectionId ?? item.artistId);
    if (!id) throw new OnlineProviderError('invalid-response', 'iTunes collection ID is missing', 'itunes');
    const trackCount = Number(item.trackCount);
    return {
        providerId: 'itunes',
        id,
        type,
        name: text(item.collectionName) || text(item.artistName),
        coverUrl: coverOf(item.artworkUrl100),
        ...(Number.isFinite(trackCount) && type === 'album' ? { trackCount } : {}),
    };
}
