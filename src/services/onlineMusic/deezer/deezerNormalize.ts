// src/services/onlineMusic/deezer/deezerNormalize.ts
// Deezer 公开 API 的 track / collection 归一化：只读官方元数据字段。
// Track 的 `preview` 是 30 秒试听 MP3（`cdnt-preview.dzcdn.net`）；播放时经同源
// `/api/lyric-proxy` 中继后在浏览器 `<audio>` 里播，不再直连该 CDN；`link` 是 deezer.com 上的全曲页面，全曲只在 Deezer 侧由 Premium
// 用户播放，官方指南明文禁止经 API 暴露全曲 URL，这里不编、不猜任何全曲地址。
// `duration` 单位是秒（实测响应：181 秒的歌 `duration: 181`），归一化成毫秒。
// 歌词不由 Deezer 提供，这里不写任何歌词字段；歌词走 Folia 现有的跨源自动匹配，并标注实际提供方。

import type { UnifiedSong } from '../../../types';
import type { MediaId, ProviderCollection } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';

export type DeezerRecord = Record<string, unknown>;
export const record = (raw: unknown): DeezerRecord => raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as DeezerRecord) : {};
// 只接受标量：对象/数组不转 '[object Object]'，直接给空串。
const text = (value: unknown): string => {
    if (value == null) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
    return '';
};

// 封面是 `cover_small` / `cover_medium` / `cover_big` / `cover_xl`（56 / 250 / 500 / 1000px，
// 实测响应里就是这四个固定尺寸；不带后缀的 `cover` 是 `api.deezer.com/.../image` 的 API 地址，
// 不是 CDN 图片，不用它）。按返回的尺寸挑最接近展示尺寸的一张，不硬编码官方未公布的尺寸。
const IMAGE_WIDTHS: Readonly<Record<string, number>> = { small: 56, medium: 250, big: 500, xl: 1000 };
export function deezerImage(images: DeezerRecord, prefix: 'cover' | 'picture', targetWidth = 300): string {
    const list = (['small', 'medium', 'big', 'xl'] as const)
        .map(size => ({ url: text(images[`${prefix}_${size}`]), width: IMAGE_WIDTHS[size] }))
        .filter(image => image.url.startsWith('https://'));
    if (list.length === 0) return '';
    const bigEnough = list.filter(image => image.width >= targetWidth);
    if (bigEnough.length > 0) return bigEnough.sort((a, b) => a.width - b.width)[0].url;
    return list.sort((a, b) => b.width - a.width)[0].url;
}

const artistOf = (raw: unknown): { id: string; name: string; catalogRef?: { providerId: 'deezer'; kind: 'artist'; id: MediaId } } | null => {
    const artist = record(raw);
    const name = text(artist.name);
    if (!name) return null;
    const id = text(artist.id);
    return {
        id,
        name,
        ...(id ? { catalogRef: { providerId: 'deezer' as const, kind: 'artist' as const, id: id as MediaId } } : {}),
    };
};

// Track 的歌手：`artist` 单个对象（搜索与详情都只有这一个字段，没有 artists 数组）。
const normalizeDeezerArtists = (song: DeezerRecord) => {
    const artist = artistOf(song.artist);
    return artist ? [artist] : [];
};

// The record shape the public API returns for a track: `id`（数字）, `title`, `duration`（秒）,
// `link`（deezer.com 全曲页）, `preview`（30 秒试听 MP3）, `explicit_lyrics`, `readable`,
// `artist`（{ id, name, picture_* }）, `album`（{ id, title, cover_* }）。
// `available_countries` 有 213 个、无 CN——不存进 providerData（太长）：地区只按每首歌的
// `readable` 认，Deezer 不服务中国大陆这一事实写在 UPSTREAMS.md 的 Deezer 一节。
export function normalizeDeezerSong(raw: unknown): UnifiedSong {
    const song = record(raw);
    const sourceRef = record(song.sourceRef);
    if (sourceRef.kind === 'online' && sourceRef.providerId === 'deezer') return song as unknown as UnifiedSong;
    const id = text(song.id);
    if (!id) throw new OnlineProviderError('invalid-response', 'Deezer track ID is missing', 'deezer');
    const artists = normalizeDeezerArtists(song);
    const album = record(song.album);
    const albumId = text(album.id);
    const pageUrl = text(song.link);
    const previewUrl = text(song.preview);
    const readable = song.readable;
    return {
        id, name: text(song.title),
        // duration 单位是秒（实测），换算成毫秒。
        durationMs: Math.max(0, (Number(song.duration) || 0) * 1000),
        artists,
        album: {
            id: albumId,
            name: text(album.title),
            coverUrl: deezerImage(album, 'cover'),
            ...(albumId ? { catalogRef: { providerId: 'deezer' as const, kind: 'album' as const, id: albumId as MediaId } } : {}),
        },
        sourceRef: {
            kind: 'online', providerId: 'deezer', mediaId: id,
            providerData: {
                ...(pageUrl.startsWith('https://') ? { pageUrl } : {}),
                // 试听地址只作归一化时留底：真正播放时 provider 重新问详情拿新鲜的——
                // preview URL 带签名过期参数（hdnea），缓存的地址会过期。
                ...(previewUrl.startsWith('https://') ? { previewUrl } : {}),
                ...(song.explicit_lyrics === true ? { explicit: true } : {}),
                // readable 是上游按请求方 IP 判的（中间层是 Vercel 服务器的 IP，不是听者的），
                // 只用来标“这首歌在上游那边不可读”，不当成听者所在地区的判定。
                ...(typeof readable === 'boolean' ? { readable } : {}),
            },
        },
    };
}

// 专辑 / 歌手 / 歌单：都用 `title`（歌单、专辑）或 `name`（歌手）；封面分别是 cover_* / picture_*。
// `type` 默认 'playlist'。
export function normalizeDeezerCollection(raw: unknown, type: ProviderCollection['type'] = 'playlist'): ProviderCollection {
    const item = record(raw);
    if (item.providerId === 'deezer') return item as unknown as ProviderCollection;
    const id = text(item.id);
    if (!id) throw new OnlineProviderError('invalid-response', 'Deezer collection ID is missing', 'deezer');
    const trackCount = Number(item.nb_tracks);
    const description = text(item.description);
    const prefix = type === 'artist' ? 'picture' : type === 'album' ? 'cover' : 'picture';
    return {
        providerId: 'deezer',
        id,
        type,
        name: text(item.title) || text(item.name),
        coverUrl: deezerImage(item, prefix),
        ...(description ? { description } : {}),
        ...(Number.isFinite(trackCount) ? { trackCount } : {}),
    };
}
