// src/services/onlineMusic/audius/audiusNormalize.ts
// Audius 公开 API 的 track / collection 归一化：只读官方元数据字段。
// Track 的 `stream.url` 是带签名参数的整曲音频地址（内容节点直链，签名会过期，
// 播放时 provider 重新问详情拿新鲜的，不缓存）。`permalink` 是站内曲目页路径。
// `is_streamable` 为 false 或 `is_stream_gated` 为 true 的歌没有可播的整曲地址；
// `is_delete` 为 true 的歌已被删除。歌词不由 Audius 提供，这里不写任何歌词字段；
// 歌词走 Folia 现有的跨源自动匹配，并标注实际提供方。
// 曲库以独立音乐人、混音与翻唱为主，没有主流大厂目录；专辑不是一等资源，
// 标成专辑的歌单（`is_album: true`）按歌单 id 读详情与曲目。

import type { UnifiedSong } from '../../../types';
import type { MediaId, ProviderCollection } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';

export type AudiusRecord = Record<string, unknown>;
export const record = (raw: unknown): AudiusRecord => raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as AudiusRecord) : {};
// 只接受标量：对象/数组不转 '[object Object]'，直接给空串。
const text = (value: unknown): string => {
    if (value == null) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
    return '';
};

// 封面是 `artwork` / `profile_picture` 里的 `150x150` / `480x480` / `1000x1000`
// 三档直链（主机是各内容节点的域名，每首歌不一定相同，不按主机认平台）。
// 按返回的尺寸挑最接近展示尺寸的一张，不硬编码官方未公布的尺寸。
const IMAGE_WIDTHS: Readonly<Record<string, number>> = { '150x150': 150, '480x480': 480, '1000x1000': 1000 };
export function audiusImage(images: AudiusRecord, targetWidth = 300): string {
    const list = (['150x150', '480x480', '1000x1000'] as const)
        .map(size => ({ url: text(images[size]), width: IMAGE_WIDTHS[size] }))
        .filter(image => image.url.startsWith('https://'));
    if (list.length === 0) return '';
    const bigEnough = list.filter(image => image.width >= targetWidth);
    if (bigEnough.length > 0) return bigEnough.sort((a, b) => a.width - b.width)[0].url;
    return list.sort((a, b) => b.width - a.width)[0].url;
}

// Track 的歌手就是上传它的用户（`user` 对象）；`artists` 是协作者，实测里为 null，
// 这里不读它：只认上传者，不猜协作者的形状。
const normalizeAudiusArtists = (track: AudiusRecord) => {
    const user = record(track.user);
    const id = text(user.id);
    const name = text(user.name);
    if (!name) return [];
    return [{
        id,
        name,
        ...(id ? { catalogRef: { providerId: 'audius' as const, kind: 'artist' as const, id: id as MediaId } } : {}),
    }];
};

// The record shape the public API returns for a track: `id`（base 编码的字符串，
// 详情与播放都认它，不是数字 `track_id`）, `title`, `duration`（秒）, `permalink`
// （站内页路径）, `stream: { url }`（带签名参数的整曲地址）, `is_streamable`,
// `is_stream_gated`, `is_delete`, `artwork`（三档封面）, `user`（上传者）。
// `is_available` 不单独存：删歌与不可播由下面的三个标志位认。
export function normalizeAudiusSong(raw: unknown): UnifiedSong {
    const track = record(raw);
    const sourceRef = record(track.sourceRef);
    if (sourceRef.kind === 'online' && sourceRef.providerId === 'audius') return track as unknown as UnifiedSong;
    const id = text(track.id);
    if (!id) throw new OnlineProviderError('invalid-response', 'Audius track ID is missing', 'audius');
    const artists = normalizeAudiusArtists(track);
    const stream = record(track.stream);
    const streamUrl = text(stream.url);
    const permalink = text(track.permalink);
    const pageUrl = permalink.startsWith('/') ? `https://audius.co${permalink}` : '';
    const isStreamable = track.is_streamable;
    const isStreamGated = track.is_stream_gated;
    const isDelete = track.is_delete;
    return {
        id, name: text(track.title),
        // duration 单位是秒（实测），换算成毫秒。
        durationMs: Math.max(0, (Number(track.duration) || 0) * 1000),
        artists,
        // Audius 的曲目不挂专辑：`album_backlink` 实测为 null，这里只留封面，
        // 不编一个专辑 id；没有 catalogRef，界面不会把它当成可打开的专辑。
        album: { id: '', name: '', coverUrl: audiusImage(record(track.artwork)) },
        sourceRef: {
            kind: 'online', providerId: 'audius', mediaId: id,
            providerData: {
                ...(pageUrl ? { pageUrl } : {}),
                // 整曲地址只作归一化时留底：真正播放时 provider 重新问详情拿新鲜的——
                // stream.url 带签名过期参数，缓存的地址会过期。
                ...(streamUrl.startsWith('https://') ? { streamUrl } : {}),
                ...(typeof isStreamable === 'boolean' ? { isStreamable } : {}),
                ...(typeof isStreamGated === 'boolean' ? { isStreamGated } : {}),
                ...(typeof isDelete === 'boolean' ? { isDelete } : {}),
            },
        },
    };
}

// 歌单 / 专辑（`is_album: true` 的歌单）/ 歌手（用户）：都用 `playlist_name`（歌单、专辑）
// 或 `name`（歌手）；封面分别是 `artwork` / `profile_picture` 的三档图。
export function normalizeAudiusCollection(raw: unknown, type: ProviderCollection['type'] = 'playlist'): ProviderCollection {
    const item = record(raw);
    if (item.providerId === 'audius') return item as unknown as ProviderCollection;
    // 歌单详情上游回的是单元素数组：transport 已拆成单个对象，这里只防一手。
    const single = Array.isArray(raw) && raw.length === 1 ? record(raw[0]) : item;
    const id = text(single.id ?? single.playlist_id ?? single.user_id);
    if (!id) throw new OnlineProviderError('invalid-response', 'Audius collection ID is missing', 'audius');
    const description = text(single.description);
    const cover = type === 'artist' ? audiusImage(record(single.profile_picture)) : audiusImage(record(single.artwork));
    return {
        providerId: 'audius',
        id,
        type,
        name: text(single.playlist_name) || text(single.name),
        coverUrl: cover,
        ...(description ? { description } : {}),
    };
}
