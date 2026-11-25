import type { LocalSong, SongResult, UnifiedSong } from '../../types';
import type { JsonValue } from '../../types/onlineMusic';
import { normalizeM3uPath } from '../../services/localPlaylistFileService';
import { getPlaybackSourceRef } from '../../utils/appPlaybackGuards';
import { toStoredSongSnapshot } from '../../utils/songSnapshot';

// src/components/song-notes/songNotesFoliaFileSong.ts
// 「时刻」文件里一首歌的写法（读、写、在本机曲库里认回来）：从上游歌单文件模块
// （src/services/foliaPlaylist/foliaPlaylistFile.ts @ c1671e7fc）里拆出来的纯函数，原样搬过来，
// 只改了三处——见下面「本机适配」：
// - 本仓库没有歌单文件服务（src/services/foliaPlaylist/ 不存在），所以歌单那半边
//   （serializeFoliaPlaylistFile / parseFoliaPlaylistFile / previewFoliaPlaylistFile 与出处、
//   条目）没有搬；只搬了「时刻」文件用到的读、写、认歌这一面。
// - getFoliaEntryLocalSongId（key 是 `local:<id>`）与 buildLocalEntrySong（本地歌拼 SongResult）
//   是上游 foliaPlaylistEntries.ts / foliaPlaylistRows.ts 里同名函数的原样移植。
// - normalizeM3uPath 用的是本仓库已有的 localPlaylistFileService.ts 里的同名函数
//   （与上游 foliaPlaylistM3u.ts 里的逐行一致，已核对过）。
// 文件是不可信的数据：读的时候照白名单重新拼，凭据、内网地址都不收（规则见原模块注释）。

const SOURCE_DATA_MAX_CHARS = 16_384;

type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
// 控制字符与改变显示方向的字符不要：它们进了歌名、歌单名只会把界面弄乱。
const UNPRINTABLE = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu;
const HAS_UNPRINTABLE = /[\p{Cc}‪-‮⁦-⁩]/u;
const clip = (value: unknown, max: number): string => (typeof value === 'string' ? value.replace(UNPRINTABLE, '').slice(0, max) : '');
const finite = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
/** 时长的上限（七天）：再长的不是一首歌的时长。 */
const MAX_DURATION_MS = 7 * 24 * 3600 * 1000;
const mediaIdOf = (value: unknown): string | number | undefined => {
    if (typeof value === 'string') return value.length > 0 && value.length <= 256 && !HAS_UNPRINTABLE.test(value) ? value : undefined;
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
};
// 键名是凭据的：音源自己的数据里整项不要，封面地址的查询串里有它就不要这个地址。
// 不按「键名里含某几个字母」猜（那样 designId、signal、author 这类也会中）：键名先按写法拆成词
// （驼峰、下划线、连字符、点），再对着下面几张明确的表认。规则写在 docs/folia-playlist-file.md。
// 十家内置音源的歌附带数据里实际用到的键逐个对过（test/unit/services/foliaPlaylist/foliaPlaylistFile.test.ts
// 里有清单）：除了一家的 freeSign（上游发的签名，是不是跟账号绑定不清楚，按签名处理、不带），没有一个会被删。
// 拆出来的词等于其中一个就算。
const CREDENTIAL_WORDS = new Set([
    'password', 'passwd', 'pwd', 'passphrase', 'passcode', 'credential', 'credentials', 'auth', 'authkey',
    'authorization', 'authorisation', 'bearer', 'jwt', 'apikey', 'apikeys', 'csrf', 'xsrf', 'fsig', 'signature',
]);
// 词里含有其中一个就算（musictokenv2、usercookies、clientsecrets、PHPSESSID 这类连写的也认得出）。
const CREDENTIAL_PARTS = ['token', 'cookie', 'secret', 'sessionid', 'sessid', 'password', 'passwd', 'credential', 'apikey', 'authorization', 'authorisation', 'signature'];
// 相邻两个词合起来才算的（passWord、api_keys、privateKey、accessKey）。
const CREDENTIAL_PAIRS: ReadonlyArray<[string, ReadonlySet<string>]> = [
    ['pass', new Set(['word', 'phrase', 'code'])],
    ['api', new Set(['key', 'keys'])],
    ['private', new Set(['key', 'keys'])],
    ['access', new Set(['key', 'keys'])],
    ['secret', new Set(['key', 'keys'])],
];
// 以 session 开头或结尾的词算；这两个英文词只是碰巧以它结尾。
const NOT_SESSION = new Set(['obsession', 'possession']);
// sign、sig 只在是键名的最后一个词时算（freeSign、md5Sign、sign）：signIn、signUpDate、signType 不是签名。
const SIGN_WORDS = new Set(['sign', 'sig']);
const keyWords = (key: string): string[] => key
    // OAuth 是一个词，不拆成 O + Auth。
    .replace(/OAuth/g, 'Oauth')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map(word => word.toLowerCase());
/** 这个键名（或查询串里的参数名）是不是凭据。 */
export const isCredentialKeyName = (key: string): boolean => {
    const words = keyWords(key);
    return words.some((word, index) => (
        CREDENTIAL_WORDS.has(word)
        || CREDENTIAL_PARTS.some(part => word.includes(part))
        || ((word.startsWith('session') || word.endsWith('session')) && !NOT_SESSION.has(word))
        || (SIGN_WORDS.has(word) && index === words.length - 1)
        || CREDENTIAL_PAIRS.some(([first, seconds]) => word === first && seconds.has(words[index + 1] ?? ''))
    ));
};
const PRIVATE_HOST = /^(localhost|.*\.(local|lan|internal|home\.arpa)|127\..*|10\..*|192\.168\..*|172\.(1[6-9]|2\d|3[01])\..*|169\.254\..*|0\.0\.0\.0|\[.*\])$/i;
/**
 * 能进文件、也能从文件里读进来的封面地址：http / https，主机不是本机或内网（读进来的地址界面会自动去取图），
 * 查询串里没有像凭据的键（自建服务器的封面常带 api_key，Subsonic 一类带 u + t / p）。
 */
const coverUrlOf = (value: unknown): string | undefined => {
    const text = typeof value === 'string' && value.length <= 2048 ? value : '';
    if (!/^https?:\/\/[^\s"'<>]+$/i.test(text)) return undefined;
    try {
        const url = new URL(text);
        if (url.username || url.password || PRIVATE_HOST.test(url.hostname)) return undefined;
        const keys = [...url.searchParams.keys()];
        if (keys.some(isCredentialKeyName)) return undefined;
        if (keys.includes('u') && (keys.includes('t') || keys.includes('p'))) return undefined;
        return text;
    } catch {
        return undefined;
    }
};
const SOURCE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const ITEM_KIND = /^[A-Za-z0-9._-]{1,64}$/;
const CATALOG_KINDS = new Set(['album', 'artist', 'playlist']);
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** 文件里一条本地歌带的、用来在另一台机器的曲库里重新找到同一个文件的东西。 */
export type FoliaFileLocalHint = {
    /** 导入时的相对路径（含导入的那个文件夹的名字），用 `/` 分隔。 */
    path?: string;
    fileName?: string;
    fileSize?: number;
    durationMs?: number;
};

// 地址里可能带着令牌（查询串、片段；相对地址带查询串的也算），或者只在这台机器上有意义（blob、data、file）：不写出去。
const isCarryingUrl = (value: string): boolean => (
    /^(blob|data|file|filesystem):/i.test(value) || (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) && /[?#]/.test(value)) || /\?[^\s?]*=/.test(value)
);

const cleanSourceData = (value: unknown, depth = 0): JsonValue | undefined => {
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
    if (typeof value === 'string') return isCarryingUrl(value) ? undefined : value;
    if (depth >= 6) return undefined;
    if (Array.isArray(value)) {
        return value.slice(0, 256).flatMap((item) => {
            const cleaned = cleanSourceData(item, depth + 1);
            return cleaned === undefined ? [] : [cleaned];
        });
    }
    if (!isRecord(value)) return undefined;
    const out: Record<string, JsonValue> = {};
    for (const [key, item] of Object.entries(value)) {
        if (UNSAFE_KEYS.has(key) || key.length > 128 || isCredentialKeyName(key)) continue;
        const cleaned = cleanSourceData(item, depth + 1);
        if (cleaned !== undefined) out[key] = cleaned;
    }
    return out;
};

const sourceDataOf = (value: unknown): Record<string, JsonValue> | undefined => {
    const cleaned = cleanSourceData(value);
    if (!isRecord(cleaned) || Object.keys(cleaned).length === 0) return undefined;
    return JSON.stringify(cleaned).length <= SOURCE_DATA_MAX_CHARS ? cleaned : undefined;
};

const catalogRefOf = (value: unknown, sourceId: string): UnifiedSong['album']['catalogRef'] | undefined => {
    if (!isRecord(value) || value.providerId !== sourceId || typeof value.kind !== 'string' || !CATALOG_KINDS.has(value.kind)) return undefined;
    const id = mediaIdOf(value.id);
    return id === undefined ? undefined : { providerId: sourceId, kind: value.kind as 'album' | 'artist' | 'playlist', id };
};

const textList = (value: unknown): string[] | undefined => {
    if (!Array.isArray(value)) return undefined;
    const list = value.map(item => clip(item, 300)).filter(Boolean).slice(0, 16);
    return list.length > 0 ? list : undefined;
};

/**
 * 一首歌照白名单重新拼一遍：显示用的字段（歌名、歌手、专辑、封面、时长……）。写出去和读进来都过这一道。
 * `sourceId` 给了（在线歌）：专辑、歌手能打开的页面只认这个音源自己的。封面只留 http / https 的。
 */
const displayFieldsOf = (song: Json, sourceId: string | null, keepCover: boolean): Pick<SongResult, 'name' | 'artists' | 'album' | 'durationMs'> & Partial<SongResult> => {
    const album = isRecord(song.album) ? song.album : {};
    const coverUrl = keepCover ? coverUrlOf(album.coverUrl) : undefined;
    const albumRef = sourceId ? catalogRefOf(album.catalogRef, sourceId) : undefined;
    const artists = (Array.isArray(song.artists) ? song.artists : []).slice(0, 64).flatMap((artist: unknown) => {
        if (!isRecord(artist)) return [];
        const name = clip(artist.name, 300);
        if (!name) return [];
        const ref = sourceId ? catalogRefOf(artist.catalogRef, sourceId) : undefined;
        return [{ id: mediaIdOf(artist.id) ?? 0, name, ...(ref ? { catalogRef: ref } : {}) }];
    });
    const aliases = textList(song.aliases);
    const translatedNames = textList(song.translatedNames);
    const durationMs = finite(song.durationMs);
    return {
        name: clip(song.name, 500),
        artists,
        album: {
            id: mediaIdOf(album.id) ?? 0,
            name: clip(album.name, 500),
            ...(coverUrl ? { coverUrl } : {}),
            ...(albumRef ? { catalogRef: albumRef } : {}),
        },
        durationMs: durationMs !== undefined && durationMs > 0 && durationMs <= MAX_DURATION_MS ? Math.round(durationMs) : 0,
        ...(aliases ? { aliases } : {}),
        ...(translatedNames ? { translatedNames } : {}),
        ...(song.isPureMusic === true ? { isPureMusic: true } : {}),
        ...(song.isVideo === true ? { isVideo: true } : {}),
        ...(typeof song.itemKind === 'string' && ITEM_KIND.test(song.itemKind) ? { itemKind: song.itemKind } : {}),
    };
};

/** 在线歌：白名单字段加上它的来源（音源 id、歌的 id、音源自己的数据）。不成样子回 null。 */
const onlineSongOf = (song: Json): UnifiedSong | null => {
    const ref = isRecord(song.sourceRef) ? song.sourceRef : null;
    if (!ref || ref.kind !== 'online' || typeof ref.providerId !== 'string' || !SOURCE_ID.test(ref.providerId)) return null;
    const mediaId = typeof ref.mediaId === 'string' ? ref.mediaId : '';
    if (!mediaId || mediaId.length > 512 || HAS_UNPRINTABLE.test(mediaId)) return null;
    const fields = displayFieldsOf(song, ref.providerId, true);
    if (!fields.name) return null;
    const variant = clip(ref.variant, 64);
    const providerData = sourceDataOf(ref.providerData);
    return {
        id: mediaIdOf(song.id) ?? mediaId,
        ...fields,
        sourceRef: {
            kind: 'online',
            providerId: ref.providerId,
            mediaId,
            ...(variant ? { variant } : {}),
            ...(providerData ? { providerData } : {}),
        },
    };
};

/**
 * 读进来的在线歌，它的 id 和来源（sourceRef.mediaId）说的是不是同一首。歌单按 mediaId 认歌、去重、播放，宿主里别的
 * 地方（给别的模组看的 id 等）用的是歌的 id：两样对不上的条目，显示的和实际拿去用的可以是两首歌。
 * 对得上的只有两种：id 就是 mediaId；或者 id 是音源自己的数据（providerData 最外层）里写着的另一个 id——
 * 有的音源给歌两个 id（公开契约的 publicId：播放用的那个作 mediaId，另一个留作歌的 id，并且也放在它自己的数据里）。
 * 文件里没写 id、或 id 不成样子的，用 mediaId 当 id，不算对不上。
 * 这挡的是 id 指向一首附带数据里根本没提的歌（手改出来的、别的工具拼错的）；附带数据本身也是文件写的，
 * 有意连它一起改的文件这里分不出来，那要靠音源自己核对。
 */
const onlineIdAgrees = (rawId: unknown, song: UnifiedSong): boolean => {
    const id = mediaIdOf(rawId);
    const ref = song.sourceRef;
    if (id === undefined || ref.kind !== 'online' || String(id) === ref.mediaId) return true;
    return Object.values(ref.providerData ?? {}).some(value => (
        (typeof value === 'string' || typeof value === 'number') && String(value) === String(id)
    ));
};

/** Navidrome 的歌在文件里的样子：没有任何地址（它们带着账号的令牌），封面只留图的 id。 */
export type FoliaFileNavidromeSong = {
    id: string;
    albumId?: string;
    artistId?: string;
    path?: string;
    suffix?: string;
    contentType?: string;
    bitRate?: number;
    bitDepth?: number;
    samplingRate?: number;
    channelCount?: number;
    coverArtId?: string;
};

const coverArtIdOf = (url: unknown): string | undefined => {
    if (typeof url !== 'string') return undefined;
    try {
        return clip(new URL(url).searchParams.get('id'), 256) || undefined;
    } catch {
        return undefined;
    }
};

const navidromeFieldsOf = (data: Json, id: string, coverArtId: string | undefined): FoliaFileNavidromeSong => {
    const text = (key: string, max = 256) => clip(data[key], max) || undefined;
    const number = (key: string) => {
        const value = finite(data[key]);
        return value !== undefined && value >= 0 ? value : undefined;
    };
    const fields: FoliaFileNavidromeSong = {
        id,
        albumId: text('albumId'),
        artistId: text('artistId'),
        path: text('path', 1024),
        suffix: text('suffix', 16),
        contentType: text('contentType', 64),
        bitRate: number('bitRate'),
        bitDepth: number('bitDepth'),
        samplingRate: number('samplingRate'),
        channelCount: number('channelCount'),
        coverArtId,
    };
    return Object.fromEntries(Object.entries(fields).filter((pair: [string, unknown]) => pair[1] !== undefined)) as FoliaFileNavidromeSong;
};

const localHintOf = (song: LocalSong): FoliaFileLocalHint => {
    const path = normalizeM3uPath(song.filePath) ?? undefined;
    return {
        ...(path ? { path: path.slice(0, 1024) } : {}),
        ...(song.fileName ? { fileName: song.fileName.slice(0, 512) } : {}),
        ...(Number.isFinite(song.fileSize) && song.fileSize > 0 ? { fileSize: song.fileSize } : {}),
        ...(Number.isFinite(song.duration) && song.duration > 0 ? { durationMs: Math.round(song.duration) } : {}),
    };
};

/**
 * 一首歌写进 Folia 文件的样子（歌单文件的条目、时刻文件里的歌共用）：`source` 加上 `song`，本地歌另带 `local`（认回文件的线索），
 * Navidrome 的另带 `navidrome`。`key` 是它在歌单或时刻里的 key（本地歌按它找曲库里的记录）。
 * 写不出来的回 null：曲库里找不到的本地歌（没有能让别处认回它的东西），认不出来源的歌。
 */
export const writeFoliaFileSong = (
    { key, song }: { key: string; song: SongResult },
    localSongsById: ReadonlyMap<string, LocalSong>,
): ({ source: 'online' | 'navidrome' | 'local' } & Json) | null => {
    const raw = song as unknown as Json;
    const localSongId = getFoliaEntryLocalSongId({ key });
    if (localSongId !== null) {
        const localSong = localSongsById.get(localSongId);
        if (!localSong) return null;
        // 显示用的字段取曲库此刻的记录（存着的快照只是引用）。
        const display = displayFieldsOf(buildLocalEntrySong(localSong) as unknown as Json, null, false);
        return { source: 'local', song: display, local: localHintOf(localSong) };
    }
    const ref = getPlaybackSourceRef(song);
    if (ref.kind === 'navidrome' && ref.mediaId) {
        const data = isRecord(raw.navidromeData) ? raw.navidromeData : {};
        const album = isRecord(raw.album) ? raw.album : {};
        const coverArtId = coverArtIdOf(data.coverArtUrl) ?? coverArtIdOf(album.coverUrl);
        return { source: 'navidrome', song: displayFieldsOf(raw, null, false), navidrome: navidromeFieldsOf(data, ref.mediaId, coverArtId) };
    }
    const online = ref.kind === 'online' ? onlineSongOf({ ...raw, sourceRef: ref }) : null;
    return online ? { source: 'online', song: online } : null;
};

/** 文件里读出来的一首歌（歌单文件的条目、时刻文件里的歌共用）。 */
export type FoliaFileSong =
    | { source: 'online'; song: UnifiedSong }
    | { source: 'navidrome'; song: SongResult; navidrome: FoliaFileNavidromeSong }
    | { source: 'local'; title: string; local: FoliaFileLocalHint };

const localHintFrom = (value: unknown): FoliaFileLocalHint | null => {
    if (!isRecord(value)) return null;
    const path = typeof value.path === 'string' ? normalizeM3uPath(value.path.slice(0, 1024)) : null;
    const fileName = clip(value.fileName, 512);
    const fileSize = finite(value.fileSize);
    const durationMs = finite(value.durationMs);
    if (!path && !fileName) return null;
    return {
        ...(path ? { path } : {}),
        ...(fileName ? { fileName } : {}),
        ...(fileSize !== undefined && fileSize > 0 ? { fileSize } : {}),
        ...(durationMs !== undefined && durationMs > 0 ? { durationMs } : {}),
    };
};

/**
 * 读文件里的一首歌（`source`、`song`，加上 `local` 或 `navidrome`）。不成样子回 null；在线歌的 id 和它的来源说的
 * 不是同一首，回 'mismatched-id'。歌单文件的条目、时刻文件里的歌都走这一道。
 */
export const readFoliaFileSong = (value: unknown): FoliaFileSong | 'mismatched-id' | null => {
    if (!isRecord(value) || !isRecord(value.song)) return null;
    if (value.source === 'online') {
        const song = onlineSongOf(value.song);
        if (!song) return null;
        if (!onlineIdAgrees(value.song.id, song)) return 'mismatched-id';
        return { source: 'online', song };
    }
    if (value.source === 'navidrome') {
        const data = isRecord(value.navidrome) ? value.navidrome : null;
        const id = data ? clip(data.id, 256) : '';
        if (!data || !id || id !== data.id) return null;
        const fields = displayFieldsOf(value.song, null, false);
        if (!fields.name) return null;
        const coverArtId = clip(data.coverArtId, 256) || undefined;
        return { source: 'navidrome', song: { id, ...fields }, navidrome: navidromeFieldsOf(data, id, coverArtId) };
    }
    if (value.source === 'local') {
        const local = localHintFrom(value.local);
        return local ? { source: 'local', title: clip(value.song.name, 500), local } : null;
    }
    return null;
};

// ---- 本地歌重新认 ----

export interface FoliaLocalMatchIndex {
    byPath: Map<string, LocalSong[]>;
    byRelativePath: Map<string, LocalSong[]>;
    byFileName: Map<string, LocalSong[]>;
}

const push = (map: Map<string, LocalSong[]>, key: string, song: LocalSong) => {
    const list = map.get(key);
    if (list) list.push(song);
    else map.set(key, [song]);
};
const withoutRoot = (path: string): string => {
    const at = path.indexOf('/');
    return at >= 0 ? path.slice(at + 1) : path;
};

export const buildFoliaLocalMatchIndex = (localSongs: readonly LocalSong[]): FoliaLocalMatchIndex => {
    const index: FoliaLocalMatchIndex = { byPath: new Map(), byRelativePath: new Map(), byFileName: new Map() };
    for (const song of localSongs) {
        const path = normalizeM3uPath(song.filePath)?.toLocaleLowerCase();
        if (path) {
            push(index.byPath, path, song);
            push(index.byRelativePath, withoutRoot(path), song);
        }
        const fileName = (song.fileName || path?.split('/').pop() || '').toLocaleLowerCase();
        if (fileName) push(index.byFileName, fileName, song);
    }
    return index;
};

/** 时长差在这以内算同一个文件（不同的解码器量出来的时长会差一点）。 */
const DURATION_TOLERANCE_MS = 1500;

// 候选里只剩一首才算认出来。路径对上的（requireEvidence 为 false）只有一首就认——除非线索里大小和时长都有、
// 而这一首两样都对不上（同一个路径上放的是另一个文件）；不止一首、或只是文件名对上时，
// 要文件大小或时长作证：两样都对得上的优先，否则对得上其中一样的，唯一才认。
const single = (candidates: readonly LocalSong[] | undefined, hint: FoliaFileLocalHint, requireEvidence: boolean): LocalSong | null => {
    if (!candidates || candidates.length === 0) return null;
    const sizeOk = (song: LocalSong) => hint.fileSize !== undefined && song.fileSize === hint.fileSize;
    const durationOk = (song: LocalSong) => hint.durationMs !== undefined && Math.abs(song.duration - hint.durationMs) <= DURATION_TOLERANCE_MS;
    if (candidates.length === 1 && !requireEvidence) {
        const contradicted = hint.fileSize !== undefined && hint.durationMs !== undefined && !sizeOk(candidates[0]) && !durationOk(candidates[0]);
        return contradicted ? null : candidates[0];
    }
    const both = candidates.filter(song => sizeOk(song) && durationOk(song));
    if (both.length > 0) return both.length === 1 ? both[0] : null;
    const either = candidates.filter(song => sizeOk(song) || durationOk(song));
    return either.length === 1 ? either[0] : null;
};

/**
 * 文件里的一条本地歌在这台机器的曲库里是哪一首；认不出来回 null。按顺序：
 * 1. 整条路径一样（不分大小写）；2. 去掉最前面那个导入文件夹的名字后一样（文件夹换了名字、换了位置）——
 * 去掉以后只剩文件名的（文件就在导入的文件夹底下）等于只比了文件名，照第 3 步要证据；
 * 3. 文件名一样，并且文件大小或时长对得上。每一步只在剩下唯一一首时才认。不按歌名、歌手找。
 */
export const matchFoliaLocalSong = (hint: FoliaFileLocalHint, index: FoliaLocalMatchIndex): LocalSong | null => {
    const path = hint.path?.toLocaleLowerCase();
    if (path) {
        const exact = single(index.byPath.get(path), hint, false);
        if (exact) return exact;
        const rest = withoutRoot(path);
        const relative = single(index.byRelativePath.get(rest), hint, !rest.includes('/'))
            ?? single(index.byRelativePath.get(path), hint, !path.includes('/'));
        if (relative) return relative;
    }
    const fileName = (hint.fileName || path?.split('/').pop() || '').toLocaleLowerCase();
    return fileName ? single(index.byFileName.get(fileName), hint, true) : null;
};

/** Navidrome 的地址要用这台机器上的账号现拼；没配置就没有。 */
export interface FoliaFileNavidromeUrls {
    stream(songId: string): string;
    coverArt(coverArtId: string): string;
}

const navidromeSongOf = (entry: Extract<FoliaFileSong, { source: 'navidrome' }>, urls: FoliaFileNavidromeUrls | null): SongResult => {
    const { coverArtId, ...data } = entry.navidrome;
    const coverArtUrl = urls && coverArtId ? urls.coverArt(coverArtId) : undefined;
    const song = {
        ...entry.song,
        // 和 navidromeApi.toNavidromeSong 一样的 id 规则。
        id: -Math.abs(parseInt(data.id.replace(/\D/g, ''), 10) || 1),
        album: { ...entry.song.album, ...(coverArtUrl ? { coverUrl: coverArtUrl } : {}) },
        isNavidrome: true,
        sourceRef: { kind: 'navidrome', mediaId: data.id },
        navidromeData: {
            albumId: '',
            artistId: '',
            path: '',
            suffix: '',
            ...data,
            streamUrl: urls ? urls.stream(data.id) : '',
            ...(coverArtUrl ? { coverArtUrl } : {}),
        },
    };
    return song as unknown as SongResult;
};

/** 读进来的一首歌在这台设备上的样子：本地歌在曲库里认（认不出来回 null），Navidrome 的封面地址用这台设备上的账号拼。 */
export const songOfFoliaFileSong = (
    item: FoliaFileSong,
    index: FoliaLocalMatchIndex,
    navidromeUrls: FoliaFileNavidromeUrls | null,
): SongResult | null => {
    if (item.source === 'local') {
        const match = matchFoliaLocalSong(item.local, index);
        return match ? buildLocalEntrySong(match) : null;
    }
    return item.source === 'online' ? item.song : navidromeSongOf(item, navidromeUrls);
};

// ---- 本机适配：上游 foliaPlaylistEntries.ts / foliaPlaylistRows.ts 的同名函数原样移植 ----

/** 条目是本地歌时给出它的 songId，否则 null（key 是 `local:<id>`）。 */
const getFoliaEntryLocalSongId = (entry: { key: string }): string | null => (
    entry.key.startsWith('local:') ? entry.key.slice('local:'.length) : null
);

const buildLocalEntrySongFromMetadata = (localSong: LocalSong): SongResult => {
    const useImported = localSong.titleOrigin === 'import';
    const artistNames = (useImported ? undefined : localSong.onlineMetadata?.artists.map(artist => artist.name))
        ?? localSong.importedMetadata.artistNames;
    const albumName = (useImported ? undefined : localSong.onlineMetadata?.album?.name) ?? localSong.importedMetadata.albumName ?? '';
    const song: UnifiedSong = {
        id: localSong.id,
        name: localSong.title || localSong.fileName || '',
        artists: artistNames.filter(Boolean).map(name => ({ id: 0, name })),
        album: { id: 0, name: albumName },
        durationMs: typeof localSong.duration === 'number' ? localSong.duration : 0,
        isLocal: true,
        localRef: { songId: localSong.id },
        sourceRef: { kind: 'local', mediaId: localSong.id },
    };
    return toStoredSongSnapshot(song);
};

/**
 * 本地曲库的一条记录拼成 SongResult：只有引用和名字（没有封面、没有文件），显示时以曲库里的记录为准。
 * 上游是歌单的 buildLocalEntrySong；这里给「时刻」文件的写出、读入认歌用。
 */
export const buildLocalEntrySong = (localSong: LocalSong): SongResult => {
    try {
        return buildLocalEntrySongFromMetadata(localSong);
    } catch (error) {
        // 曲库里的记录缺了该有的字段（不该发生）：只留引用和名字，不让一条坏记录挡住导入或导出。
        console.warn('[SongNotes] A local song record is malformed; keeping the reference only', localSong.id, error);
        const song: UnifiedSong = {
            id: localSong.id,
            name: localSong.title || localSong.fileName || '',
            artists: [],
            album: { id: 0, name: '' },
            durationMs: 0,
            isLocal: true,
            localRef: { songId: localSong.id },
            sourceRef: { kind: 'local', mediaId: localSong.id },
        };
        return toStoredSongSnapshot(song);
    }
};

