import type { SongResult, UnifiedSong } from '../../../types';
import { OnlineProviderError } from '../../../types/onlineMusic';
import type {
    AudioQualityPreference,
    DailyStyleGroup,
    ListeningRankRange,
    LoginDiagnosticLine,
    MediaId,
    OnlineMusicProvider,
    ProviderCollection,
    ProviderLyricsResult,
    ProviderSongAvailability,
    ProviderSongReplacement,
    ProviderArtistSummary,
    ProviderUser,
} from '../../../types/onlineMusic';
import { getPersonalFmRequestOptions } from '../../../stores/usePersonalFmModeStore';
import { parseNeteaseChorusRanges, processNeteaseLyrics } from '../../../utils/lyrics/neteaseProcessing';
import { getPlaybackSourceRef } from '../../../utils/appPlaybackGuards';
import { toFiniteNumber } from '../../../utils/replayGain';
import { createProviderSongMetadata } from '../../../utils/songMetadata';
import { NeteaseLoginHttpError, NETEASE_SEARCH_REQUEST_LIMIT_MS, getNeteaseRemoteApiBase, httpErrorStatusOf, neteaseAnswerHadSession, neteaseApi, resolveNeteaseSongAvailability } from './netease';
import i18n from '../../../i18n/config';
import { readProviderSessionValue, removeProviderSessionValue, writeProviderSessionValue } from '../providerStorage';
import { readNeteaseOldAccountCache, removeNeteaseOldAccountCache } from './neteaseOldAccountCache';
import { collectNeteaseLoginDiagnostics } from './neteaseLoginDiagnostics';
import { describeNeteaseLoginFailure, neteaseCheckFailure } from './neteaseLoginFailure';
import { describeNeteaseFailure, isRefusedNeteaseAnswer, neteaseAnswerError, neteaseNoUrlError, NO_RIGHT_CODE } from './neteaseFailure';
import { neteaseLocalService, watchNeteaseLocalService } from './neteaseLocalService';
import { createNeteaseExplore } from './neteaseExplore';
import { rankNeteaseSearchSongs } from './neteaseSearchRanking';
import { neteaseRaw } from './neteaseRaw';
import { noteConfirmedPlaybackStatus } from '../confirmedPlaybackStatus';
import { LISTENING_RANK_RANGES, listeningRankCollection, listeningRankPage, withListenCount } from '../listeningRank';
import { canRunLoginSelfCheck, runLoginSelfCheck } from '../loginSelfCheck';
import { diagnosticLine, formatDiagnosticClock } from '../login/loginDiagnosticReport';

// src/services/onlineMusic/netease/neteaseProvider.ts

export const toNeteaseId = (id: MediaId): number => {
    const numericId = Number(id);
    if (!Number.isFinite(numericId)) throw new Error(`Invalid NetEase id: ${String(id)}`);
    return numericId;
};

// How many ids one `/song/detail` request of `playback.getSongDetails` carries.
export const NETEASE_SONG_DETAIL_BATCH = 50;

const mapQuality = (quality: AudioQualityPreference): string => {
    if (quality === 'standard') return 'standard';
    if (quality === 'high') return 'exhigh';
    return quality;
};

/**
 * The `level`/`bitrate` pair the listening report carries, which is NetEase's own client vocabulary
 * and therefore stays inside this adapter. Defaults match the documented ones for `/scrobble/v1`.
 */
const mapScrobbleQuality = (quality?: AudioQualityPreference): { level: string; bitrate: number } => {
    if (quality === 'standard') return { level: 'standard', bitrate: 128 };
    if (quality === 'lossless') return { level: 'lossless', bitrate: 999 };
    if (quality === 'hires') return { level: 'hires', bitrate: 1999 };
    return { level: 'exhigh', bitrate: 320 };
};

/** This provider's normalized view of a song, shared by `songMetadata` and the listening report. */
const getNeteaseSongMetadata = (song: SongResult) => createProviderSongMetadata(normalizeNeteaseSong(song));

/** One group of the style recommendation's styles (`{ categoryId, categoryName, tagVOList }`); tags without an id are left out. */
const normalizeDailyStyleGroup = (raw: any): DailyStyleGroup => ({
    id: raw?.categoryId != null ? String(raw.categoryId) : '',
    name: typeof raw?.categoryName === 'string' ? raw.categoryName : '',
    tags: (Array.isArray(raw?.tagVOList) ? raw.tagVOList : [])
        .filter((tag: any) => tag?.tagId != null)
        .map((tag: any) => ({ id: String(tag.tagId), name: typeof tag.tagName === 'string' ? tag.tagName : String(tag.tagId) })),
});

const normalizeUser = (raw: any): ProviderUser => ({
    id: raw?.userId ?? raw?.id ?? 0,
    nickname: raw?.nickname || '',
    avatarUrl: raw?.avatarUrl,
    backgroundUrl: raw?.backgroundUrl,
    vipType: raw?.vipType,
});

const normalizeArtistSummary = (raw: any): ProviderArtistSummary | null => {
    const name = String(raw?.name || '');
    if (!name) return null;
    return {
        id: raw?.id ?? 0,
        name,
    };
};

const normalizeStringList = (value: unknown): string[] => (
    Array.isArray(value)
        ? value.map(item => String(item || '')).filter(Boolean)
        : []
);

// 网易云 `/user/playlist` 给「我喜欢的音乐」的标记：`specialType: 5`（普通歌单是 0）。
const NETEASE_LIKED_PLAYLIST_SPECIAL_TYPE = 5;

/**
 * `/user/playlist` 的条目是不是这个账号自己的「我喜欢的音乐」：`specialType: 5` 且创建者就是这个账号。
 * 收藏的别人的「喜欢的音乐」也是 5，标成 isLiked 会让「从歌单移除」变成取消自己账号的喜欢，所以必须比对创建者。
 */
const isOwnNeteaseLikedPlaylist = (raw: any, userId: MediaId): boolean => {
    if (Number(raw?.specialType) !== NETEASE_LIKED_PLAYLIST_SPECIAL_TYPE) return false;
    const creatorId = raw?.creator?.userId ?? raw?.userId;
    return creatorId !== undefined && creatorId !== null && String(creatorId) === String(userId);
};

const normalizeCollection = (raw: any, type = 'playlist'): ProviderCollection => {
    const artists = (Array.isArray(raw?.artists)
        ? raw.artists
        : raw?.artist
            ? [raw.artist]
            : [])
        .map(normalizeArtistSummary)
        .filter((artist: ProviderArtistSummary | null): artist is ProviderArtistSummary => Boolean(artist));
    const aliases = normalizeStringList(raw?.alias || raw?.aliases);
    const publishedAt = Number(raw?.publishedAt ?? raw?.publishTime);
    const playCount = Number(raw?.playCount);
    const updatedAt = Number(raw?.updatedAt ?? raw?.updateTime);
    const tracksUpdatedAt = Number(raw?.tracksUpdatedAt ?? raw?.trackUpdateTime);

    return {
        providerId: 'netease',
        id: raw?.id ?? 0,
        name: raw?.name || '',
        // 网易云的专辑对象自己带一个 `type`，是它的发行类型（「专辑」「EP/Single」这类），不是集合的种类：
        // 按专辑或歌手读到的就是专辑或歌手。别的照旧取 raw.type，已经正规化过的歌单再读一遍不变。
        type: type === 'album' || type === 'artist' ? type : raw?.type || (raw?.specialType === 'cloud' ? 'cloud' : type),
        coverUrl: raw?.coverUrl || raw?.coverImgUrl || raw?.picUrl,
        description: raw?.description || raw?.briefDesc || raw?.briefDescription || raw?.copywriter,
        trackCount: raw?.trackCount ?? raw?.size,
        ...(type === 'artist' && Number(raw?.albumSize) > 0 ? { albumCount: Number(raw.albumSize) } : {}),
        creator: raw?.creator ? normalizeUser(raw.creator) : undefined,
        ...(artists.length > 0 ? { artists } : {}),
        ...(aliases.length > 0 ? { aliases } : {}),
        ...(Number.isFinite(publishedAt) && publishedAt > 0 ? { publishedAt } : {}),
        ...(typeof (raw?.publisher || raw?.company) === 'string' && (raw.publisher || raw.company)
            ? { publisher: raw.publisher || raw.company }
            : {}),
        ...(Number.isFinite(playCount) && playCount >= 0 ? { playCount } : {}),
        ...(Number.isFinite(updatedAt) && updatedAt > 0 ? { updatedAt } : {}),
        ...(Number.isFinite(tracksUpdatedAt) && tracksUpdatedAt > 0 ? { tracksUpdatedAt } : {}),
        ...(raw?.specialType === 'liked' || raw?.isLiked === true ? { isLiked: true } : {}),
    };
};

// `/user/record`'s type and the field its rows come in, a span each.
const NETEASE_LISTENING_RANK: Record<ListeningRankRange, { type: 0 | 1; rows: 'weekData' | 'allData' }> = {
    week: { type: 1, rows: 'weekData' },
    all: { type: 0, rows: 'allData' },
};
/**
 * A user's listening ranking over a span, in NetEase's order. Only the signed-in account's own is
 * read: NetEase answers -2 (无权限访问) where the asker may not see it, which for one's own ranking
 * is a request that came without the sign-in (an anonymous one is answered so). It fails like any
 * other refusal, rather than reading as a ranking with no songs.
 */
const readNeteaseListeningRank = async (userId: MediaId, range: ListeningRankRange): Promise<UnifiedSong[]> => {
    const { type, rows } = NETEASE_LISTENING_RANK[range];
    const response = await neteaseApi.getUserRecord(toNeteaseId(userId), type);
    if (isRefusedNeteaseAnswer(response)) throw neteaseAnswerError(response, 'the listening ranking');
    const list = response?.[rows];
    if (!Array.isArray(list)) {
        throw new OnlineProviderError('invalid-response', `NetEase returned no listening ranking (${rows})`, 'netease');
    }
    return list
        .filter((row: any) => row?.song && typeof row.song === 'object')
        .map((row: any) => withListenCount(normalizeNeteaseSong(row.song), row.playCount));
};

// The cookie this page keeps is the sign-in. It goes at once, and with it what an older build kept
// of the account.
const dropNeteaseSignIn = async (): Promise<void> => {
    removeProviderSessionValue('netease', 'cookie', ['netease_cookie']);
    await removeNeteaseOldAccountCache();
};

// 最近一次读登录状态时页面里存着的 cookie，没有就是 null。登录失效时只删它（signInRanOut）。
let cookieAskedWith: string | null = null;

// 扫码的请求没有得到预期的回答时，给日志和失败的那一行：返回码和后端的原话。
const describeQrResponse = (response: any): string => (
    `code ${response?.code ?? 'none'}: ${response?.message || response?.msg || 'no message'}`
);

const yesNo = (value: boolean): string => (value ? 'yes' : 'no');

// 最近一次读登录状态的结论。扫码确认之后账号没读出来时，诊断报告靠它说是哪一个接口没给登录状态。
let lastLoginStatusCheck: LoginDiagnosticLine | null = null;
const noteLoginStatusCheck = (summary: LoginDiagnosticLine): void => {
    lastLoginStatusCheck = diagnosticLine`${formatDiagnosticClock(Date.now())} ${summary}`;
};

// 只有网易云明说的才算：回答的码是 301、401、403（没有登录），或是 200（有没有人看回答里的用户）。别的回答都是这一次
// 没问到谁登录着：本地后端连不上网易云时的 502、网易云的 5xx、风控的 -462，还有没有码的 HTTP 错误（比如远程 API 前面
// 网关自己的回答）。这时抛 'unavailable' 的错（neteaseAnswerError）：accountRead.ts 只把这次读记为失败，cookie 留着。
// 当成没有人登录，会删掉一个还有效的登录。
const throwIfLoginCheckRefused = (response: any, route: string): void => {
    const code = Number(response?.code ?? response?.data?.code);
    if ([301, 401, 403].includes(code) || (code === 200 && httpErrorStatusOf(response) === undefined)) return;
    noteLoginStatusCheck(diagnosticLine`${route} code=${code} refused`);
    throw neteaseAnswerError(response, route);
};

const extractCloudLyricText = (response: any): string => (
    response?.lrc || response?.data?.lrc || response?.lyric || response?.data?.lyric || ''
);

const neteaseChorusRangesCache = new Map<string, Promise<Array<{ startTime: number; endTime: number }>>>();

const getNeteaseChorusRanges = async (songId: MediaId): Promise<Array<{ startTime: number; endTime: number }>> => {
    const parsedId = toNeteaseId(songId);
    const cacheKey = String(parsedId);
    const cached = neteaseChorusRangesCache.get(cacheKey);
    if (cached) return cached;

    if (typeof neteaseApi.getChorus !== 'function') return [];

    const request = Promise.resolve(neteaseApi.getChorus(parsedId))
        .then(parseNeteaseChorusRanges)
        .catch(error => {
            console.warn(`[NeteaseProvider] Failed to fetch chorus ranges for song ${songId}:`, error);
            return [];
        });
    neteaseChorusRangesCache.set(cacheKey, request);
    return request;
};

// Provides a small canonical fallback for isolated runtimes that do not load the legacy transport normalizer.
const normalizeNeteaseSongFallback = (raw: unknown): UnifiedSong => {
    const record = raw && typeof raw === 'object' ? raw as Record<string, any> : {};
    const base = record.simpleSong && typeof record.simpleSong === 'object' ? record.simpleSong : record;
    const rawArtists = Array.isArray(base.ar) ? base.ar : (Array.isArray(base.artists) ? base.artists : []);
    const artists = rawArtists
        .map((artist: any, index: number) => ({ id: artist?.id ?? index, name: String(artist?.name || '') }))
        .filter((artist: { id: MediaId; name: string }) => artist.name);
    const rawAlbum = base.al || base.album || {};
    const duration = Number(base.durationMs ?? base.dt ?? base.duration ?? record.durationMs ?? record.duration ?? record.songLength ?? 0);
    const cloud = Number(base.t ?? record.t) === 1 || Number(base.t ?? record.t) === 2 || record.sourceType === 'cloud';

    return {
        id: base.id ?? record.id ?? 0,
        name: String(base.name || record.songName || record.fileName || 'Unknown Song'),
        artists,
        album: {
            id: rawAlbum.id ?? 0,
            name: String(rawAlbum.name || 'Unknown Album'),
            coverUrl: rawAlbum.coverUrl || rawAlbum.picUrl || record.cover,
        },
        durationMs: Number.isFinite(duration) ? duration : 0,
        aliases: Array.isArray(base.alia) ? base.alia : (Array.isArray(base.aliases) ? base.aliases : []),
        translatedNames: Array.isArray(base.tns) ? base.tns : (Array.isArray(base.translatedNames) ? base.translatedNames : []),
        pop: typeof (base as Record<string, unknown>).pop === 'number'
            && Number.isFinite((base as Record<string, unknown>).pop)
            ? (base as Record<string, unknown>).pop as number
            : undefined,
        originCoverType: typeof (base as Record<string, unknown>).originCoverType === 'number'
            && Number.isFinite((base as Record<string, unknown>).originCoverType)
            ? (base as Record<string, unknown>).originCoverType as number
            : undefined,
        isPureMusic: Boolean(base.isPureMusic),
        sourceRef: {
            kind: 'online',
            providerId: 'netease',
            mediaId: String(base.id ?? record.id ?? 0),
            ...(cloud ? { variant: 'cloud' } : {}),
        },
    };
};

// cloudsearch 给每位歌手附上的译名（`tns`）和别名（`alias`）：Oasis 的 tns 是「绿洲乐队」，陈奕迅的
// alias 是「Eason Chan」，而别的歌词源常只认其中一种写法。名字里有非拉丁字母的歌手取第一个拉丁字母
// 的写法，否则取第一个带非拉丁字母的写法：王菲的 alias 先列旧名「王靖雯」，再列「Faye Wong」。
// 一位歌手都没有另一种写法时为空。song_detail 的歌手不带这两个字段，那里来的歌就没有。
const NON_LATIN_LETTER = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u;
const LATIN_LETTER = /\p{Script=Latin}/u;
const otherArtistNamesOf = (raw: unknown): string => {
    const record = raw && typeof raw === 'object' ? raw as Record<string, any> : {};
    const base = record.simpleSong && typeof record.simpleSong === 'object' ? record.simpleSong : record;
    const rawArtists = Array.isArray(base.ar) ? base.ar : (Array.isArray(base.artists) ? base.artists : []);
    let renamed = false;
    const names = rawArtists.map((artist: any) => {
        const name = String(artist?.name || '').trim();
        if (!name) return '';
        const wantsLatin = NON_LATIN_LETTER.test(name);
        const other = [artist?.tns, artist?.alias]
            .flatMap(list => Array.isArray(list) ? list : [])
            .map(value => String(value ?? '').trim())
            .find(value => value && value !== name && (wantsLatin
                ? LATIN_LETTER.test(value) && !NON_LATIN_LETTER.test(value)
                : NON_LATIN_LETTER.test(value)));
        if (!other) return name;
        renamed = true;
        return other;
    }).filter(Boolean);
    return renamed ? names.join(', ') : '';
};

export const normalizeNeteaseSong = (raw: unknown): UnifiedSong => {
    const normalized = typeof neteaseApi.normalizeSongResult === 'function'
        ? neteaseApi.normalizeSongResult(raw)
        : normalizeNeteaseSongFallback(raw);
    const isCloud = normalized.t === 1 || normalized.t === 2 || normalized.sourceType === 'cloud';
    // 正规化过的歌曲（缓存水合）里歌手已不带译名，另一种写法从它原来的 providerData 取回。
    const rawSourceRef = (raw as SongResult | null)?.sourceRef;
    const keptOtherArtistNames = rawSourceRef?.kind === 'online' && rawSourceRef.providerId === 'netease'
        ? rawSourceRef.providerData?.otherArtistNames
        : undefined;
    const otherArtistNames = otherArtistNamesOf(raw)
        || (typeof keptOtherArtistNames === 'string' ? keptOtherArtistNames : '');
    return {
        id: normalized.id,
        name: normalized.name,
        artists: normalized.artists,
        album: normalized.album,
        durationMs: normalized.durationMs,
        aliases: normalized.aliases || [],
        translatedNames: normalized.translatedNames || [],
        pop: normalized.pop,
        originCoverType: normalized.originCoverType,
        isPureMusic: normalized.isPureMusic,
        fee: normalized.fee,
        noCopyrightRcmd: normalized.noCopyrightRcmd,
        resourceState: normalized.resourceState,
        privilege: normalized.privilege,
        sourceRef: {
            kind: 'online',
            providerId: 'netease',
            mediaId: String(normalized.id),
            ...(isCloud ? { variant: 'cloud' } : {}),
            ...(otherArtistNames ? { providerData: { otherArtistNames } } : {}),
        },
    };
};

// 歌手的另一种写法（normalizeNeteaseSong 从 cloudsearch 的 tns / alias 里挑出存下的），和现在的
// 写法一样时不算另一个名字。
const getNeteaseAlternateArtistName = async (song: SongResult): Promise<string | null> => {
    const sourceRef = song.sourceRef?.kind === 'online' && song.sourceRef.providerId === 'netease' ? song.sourceRef : undefined;
    const other = sourceRef?.providerData?.otherArtistNames;
    if (typeof other !== 'string' || !other) return null;
    return other === song.artists.map(artist => artist.name).join(', ') ? null : other;
};

const getLyrics = async (
    song: SongResult,
    context?: { userId?: MediaId | null },
): Promise<ProviderLyricsResult> => {
    if (song.sourceRef?.kind === 'online' && song.sourceRef.variant === 'cloud' && context?.userId != null) {
        // The lyric text and the chorus ranges are independent requests: ask for both at once,
        // so a slow chorus cannot add a second wait after the lyrics. Both are bounded (the
        // lyrics limit), and a chorus that fails or times out answers [] on its own.
        const [response, chorusRanges] = await Promise.all([
            neteaseApi.getCloudLyric(toNeteaseId(context.userId), toNeteaseId(song.id)),
            getNeteaseChorusRanges(song.id),
        ]);
        const mainText = extractCloudLyricText(response);
        const processed = await processNeteaseLyrics({ type: 'netease', lrc: { lyric: mainText } });
        return {
            lyrics: processed.lyrics,
            mainText,
            wordByWordText: null,
            translationText: null,
            romanizationText: null,
            isPureMusic: processed.isPureMusic,
            chorusRanges,
        };
    }

    const [response, chorusRanges] = await Promise.all([
        neteaseApi.getLyric(toNeteaseId(song.id)),
        getNeteaseChorusRanges(song.id),
    ]);
    const processed = await processNeteaseLyrics(
        typeof neteaseApi.getProcessedLyricPayload === 'function'
            ? neteaseApi.getProcessedLyricPayload(response)
            : response,
    );
    return {
        lyrics: processed.lyrics,
        mainText: processed.mainLrc,
        wordByWordText: processed.yrcLrc,
        translationText: processed.transLrc,
        romanizationText: processed.romanizationLrc,
        isPureMusic: processed.isPureMusic,
        chorusRanges,
    };
};

// A search answer that came back empty for a request that went out without any session
// says nothing about whether anything exists: the request may have gone out unidentified
// because the anonymous registration just before it failed, and the backend may have
// refused it for want of an identity. It fails instead of answering an empty page, so the
// search shows its error and retry instead of "no results" for a query that has results.
// An answer that did carry a session and came back empty is a real empty result, and an
// answer fetchWithCreds never recorded reads as unknown, not as "no session".
const throwIfUntrustedEmptySearch = (response: unknown, items: unknown): void => {
    if (Array.isArray(items) && items.length === 0 && neteaseAnswerHadSession(response) === false) {
        throw new OnlineProviderError('unavailable', 'NetEase search answered without a session and found nothing', 'netease', { noSession: true });
    }
};

// The whole song search, first attempt plus the empty-result retries below, is capped
// at this. The accounting: the first attempt spends at most its 15 s search limit,
// the wait for a slow anonymous registration before it included; a retry with a fresh
// anonymous identity then gets at most one ordinary search limit (15 s, registration
// included); the older-route retry gets whatever of the cap is left. That is
// 15 + 15 + 10 = 40 s, and no path through the retries waits longer than the cap. The
// cap counts the requests themselves (the web build's shape): on desktop the wait for
// the local backend's port before a request is sent is not counted in it.
const NETEASE_SEARCH_TOTAL_LIMIT_MS = 40_000;
const NETEASE_SEARCH_RETRY_MIN_MS = 3_000;

// 首屏候选池：上游排序随会话而变（见 neteaseSearchRanking.ts），只拿一页 30 条重排救不回
// 被上游挤到几十名外的原唱，所以第一页先拉 100 条（cloudsearch 实测上限，200 条回空）、
// 重排后只交出调用方要的一页，剩下的留在池子里供「加载更多」按重排后的顺序切。
//
// 池子按调用方会话分开存（context.session，缺省是宿主界面自己的搜索页）：歌词匹配、
// 本地音乐、汽水页兜底等内部搜索各带自己的 session，不会把搜索页的池子顶掉。
// 只有要一页超过 10 条的搜索才放大拉池：歌词匹配那类只要 10 条以内的不放大、
// 不写池，只在拿到的这一页内重排。池子十分钟过期；过期、被新查询覆盖、或对不上
// 查询时，加载更多重新拉一池再按重排坐标切，绝不拿重排后的 offset 直接问上游
// （两个坐标系对不上，会重复和漏歌）。
const NETEASE_SEARCH_POOL_LIMIT = 100;
const NETEASE_SEARCH_POOL_TTL_MS = 10 * 60_000;
const NETEASE_SEARCH_POOL_MIN_LIMIT = 10;
const NETEASE_SEARCH_POOL_MAX_SESSIONS = 16;
type NeteaseSearchRoute = 'cloud' | 'legacy';
interface NeteaseSearchPool {
    query: string;
    items: UnifiedSong[];
    total: number;
    // 池子里的歌在上游一共占了多少条（去重前）：池子切完后从这个位置继续向上游要。
    upstreamFetched: number;
    fetchedAt: number;
    // 首池是从哪条路线来的（cloudsearch 还是旧 /search）：续页走同一条路线，
    // 两条路线的上游排序与坐标不能混着用。
    route: NeteaseSearchRoute;
    // 续池串行链：并发的加载更多排队推进，不重复问上游同一块、不重复推进坐标。
    tail: Promise<void>;
}
const neteaseSearchPools = new Map<string, NeteaseSearchPool>();
// 每个会话的搜索代次：新搜索开始时代次加一，慢的旧查询回来时对不上代次，
// 不许把新查询的池子覆盖掉（它自己那页照常交回调用方）。
const neteaseSearchGenerations = new Map<string, number>();

const searchSessionKeyOf = (context?: { session?: string }): string => context?.session ?? '';

// 推进会话代次并返回新代次；代次表同样有上限，最久没动的会话先清掉。
const bumpSearchGeneration = (sessionKey: string): number => {
    const generation = (neteaseSearchGenerations.get(sessionKey) || 0) + 1;
    neteaseSearchGenerations.delete(sessionKey);
    neteaseSearchGenerations.set(sessionKey, generation);
    while (neteaseSearchGenerations.size > NETEASE_SEARCH_POOL_MAX_SESSIONS * 4) {
        const oldest = neteaseSearchGenerations.keys().next().value;
        if (oldest === undefined || oldest === sessionKey) break;
        neteaseSearchGenerations.delete(oldest);
    }
    return generation;
};

// 同一首歌上游会给多条（不同专辑/合集重复收录，id 相同）：池子里只留重排后
// 最靠前的一条，加载更多不重复出现。upstreamFetched 仍按去重前的条数计坐标。
const dedupeSearchItems = (items: UnifiedSong[]): UnifiedSong[] => {
    const seen = new Set<string>();
    return items.filter(item => {
        // id 为 0/空的是正规化没认出的歌，不按 id 去重，免得把不同的歌并成一条。
        if (item.id === 0 || item.id === '') return true;
        const key = String(item.id);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
};

const rankedSearchItems = (query: string, response: { result?: { songs?: unknown[] } | null }): UnifiedSong[] => (
    dedupeSearchItems(rankNeteaseSearchSongs(query, response.result?.songs || []).map(normalizeNeteaseSong))
);

const storeSearchPool = (sessionKey: string, pool: NeteaseSearchPool): void => {
    neteaseSearchPools.delete(sessionKey);
    neteaseSearchPools.set(sessionKey, pool);
    // 会话数有上限：最久没动的先清掉，池子不无限攒。
    while (neteaseSearchPools.size > NETEASE_SEARCH_POOL_MAX_SESSIONS) {
        const oldest = neteaseSearchPools.keys().next().value;
        if (oldest === undefined) break;
        neteaseSearchPools.delete(oldest);
    }
};

interface SearchPageResult {
    items: UnifiedSong[];
    total: number;
    hasMore: boolean;
    nextOffset: number;
}

// 从池子里切一页（重排坐标），不够一页且上游还有没取的就按首池的路线续要一块块
// 补齐：一块全是池子里已有的歌就再要下一块（不交空页让界面空转），一块回空说明
// 上游取完了，total 收敛到池子实际条数、hasMore 关掉。total 随每块的 songCount 更新。
const serveSearchPoolPage = (
    pool: NeteaseSearchPool,
    limit: number,
    offset: number,
    signal?: AbortSignal,
): Promise<SearchPageResult> => {
    const run = async (): Promise<SearchPageResult> => {
        // 单页最多续要 8 块：上游一直给重复歌时不无限空转，交短页、hasMore 留着，
        // 下一次加载更多再接着要。
        let chunks = 0;
        while (pool.items.length < offset + limit && pool.upstreamFetched < pool.total && chunks < 8) {
            chunks += 1;
            const chunk = pool.route === 'legacy'
                ? await neteaseApi.legacySearch(pool.query, limit, pool.upstreamFetched, undefined, signal)
                : await neteaseApi.cloudSearch(pool.query, limit, pool.upstreamFetched, 1, undefined, signal);
            if (isRefusedNeteaseAnswer(chunk)) throw neteaseAnswerError(chunk, 'the search');
            const rawCount = chunk.result?.songs?.length || 0;
            const reportedTotal = Number(chunk.result?.songCount || 0);
            if (reportedTotal > 0) pool.total = reportedTotal;
            pool.upstreamFetched += rawCount;
            pool.fetchedAt = Date.now();
            if (rawCount === 0) {
                // 上游说还有、实际回空：按取完处理，不再空转续要。
                pool.total = pool.items.length;
                pool.upstreamFetched = Math.max(pool.upstreamFetched, pool.total);
                break;
            }
            const knownIds = new Set(pool.items.map(item => String(item.id)));
            for (const item of rankedSearchItems(pool.query, chunk)) {
                if (!knownIds.has(String(item.id))) {
                    knownIds.add(String(item.id));
                    pool.items.push(item);
                }
            }
        }
        const pageItems = pool.items.slice(offset, offset + limit);
        return {
            items: pageItems,
            total: Math.max(pool.total, offset + pageItems.length),
            hasMore: offset + pageItems.length < pool.items.length
                || pool.upstreamFetched < pool.total,
            nextOffset: offset + pageItems.length,
        };
    };
    const result = pool.tail.then(run, run);
    pool.tail = result.then(() => undefined, () => undefined);
    return result;
};

export const neteaseProvider: OnlineMusicProvider = {
    id: 'netease',
    displayName: 'NetEase Cloud Music',
    shortName: '网易云',
    shortNameKey: 'onlineProviderName.netease',
    mark: { letter: '云', color: '#dc2626' },
    watch: watchNeteaseLocalService,
    describeFailure: describeNeteaseFailure,
    getAvailability: () => ({ configured: true }),
    capabilities: {
        search: true,
        playback: true,
        lyrics: true,
        auth: true,
        userLibrary: true,
        playlists: true,
        albums: true,
        artists: true,
        recommendations: true,
        mutations: true,
        personalFmModes: true,
        wordByWordLyrics: true,
        userCloud: true,
        listeningRank: true,
        historyRecommendations: true,
        dailyStyleRecommendations: true,
        playlistSubscription: true,
        playlistTrackMutations: true,
        likes: true,
        userAlbums: true,
        playbackReports: true,
        explore: true,
        crossSourceAudioPriority: 1,
    },
    // Full tracks for free songs, in Folia: the audio address the backend hands out is
    // the whole song, and only a trial clip is marked `preview` at playback time. A song
    // the provider's own availability marks taken down reports 'unavailable' through the
    // shared check; a membership flag (fee 1/4/8) is the song's own attribute, not this
    // session's permission, so it never labels the row on its own — only the audio this
    // session actually got says 'premium-required' (getAudioSource notes it, the shared
    // resolver reads it back). Any other membership or region limit the runtime alone
    // can tell is not guessed here.
    playbackStatus: 'free-full',
    normalizeSong: normalizeNeteaseSong,
    normalizeUser,
    normalizeCollection,
    songMetadata: {
        getSongMetadata: getNeteaseSongMetadata,
    },
    getSongPageUrl(song) {
        return song.id ? `https://music.163.com/#/song?id=${encodeURIComponent(String(song.id))}` : null;
    },
    search: {
        async searchSongs(query, limit, offset, context) {
            const signal = context?.signal;
            const sessionKey = searchSessionKeyOf(context);
            // 首屏要一页不到 100 条才放大拉池；续页只要超过 10 条就按池子坐标切
            // （中途把 limit 改大也一样），不回落到上游坐标。
            const poolEligible = query.trim() !== '' && limit > NETEASE_SEARCH_POOL_MIN_LIMIT
                && (offset > 0 || limit < NETEASE_SEARCH_POOL_LIMIT);
            // 加载更多先切本会话首屏留下的候选池（重排后的顺序），池子不够再按首池
            // 路线续要。池子过期、被别的查询覆盖、或根本没有时，重新拉一池再按
            // 重排坐标切——绝不拿重排后的 offset 直接问上游（坐标对不上会重复漏歌）。
            // 只要 10 条以内的分页（歌词匹配之类）从不拉池，offset 本就是上游坐标，
            // 走下面直问上游的老路。
            if (offset > 0 && poolEligible) {
                const existing = neteaseSearchPools.get(sessionKey);
                if (existing && existing.query === query
                    && Date.now() - existing.fetchedAt < NETEASE_SEARCH_POOL_TTL_MS) {
                    return serveSearchPoolPage(existing, limit, offset, signal);
                }
                const route: NeteaseSearchRoute = existing?.query === query ? existing.route : 'cloud';
                neteaseSearchPools.delete(sessionKey);
                const generation = bumpSearchGeneration(sessionKey);
                const repulled = route === 'legacy'
                    ? await neteaseApi.legacySearch(query, NETEASE_SEARCH_POOL_LIMIT, 0, undefined, signal)
                    : await neteaseApi.cloudSearch(query, NETEASE_SEARCH_POOL_LIMIT, 0, 1, undefined, signal);
                if (isRefusedNeteaseAnswer(repulled)) throw neteaseAnswerError(repulled, 'the search');
                const poolItems = rankedSearchItems(query, repulled);
                if (poolItems.length === 0) {
                    // 拉池回空（大 limit 被上游拒空之类）：降级用原 limit 按上游坐标
                    // 问这一页，至少不交空页；这一路不再写池。
                    const degraded = route === 'legacy'
                        ? await neteaseApi.legacySearch(query, limit, offset, undefined, signal)
                        : await neteaseApi.cloudSearch(query, limit, offset, 1, undefined, signal);
                    if (isRefusedNeteaseAnswer(degraded)) throw neteaseAnswerError(degraded, 'the search');
                    const degradedItems = rankedSearchItems(query, degraded);
                    const degradedTotal = Number(degraded.result?.songCount || 0);
                    const rawCount = degraded.result?.songs?.length || degradedItems.length;
                    return {
                        items: degradedItems,
                        total: degradedTotal > 0
                            ? Math.max(degradedTotal, offset + rawCount)
                            : (degradedItems.length > 0 ? offset + degradedItems.length : 0),
                        hasMore: degradedItems.length > 0 && offset + rawCount < degradedTotal,
                        nextOffset: offset + rawCount,
                    };
                }
                const reportedTotal = Number(repulled.result?.songCount || 0);
                const pool: NeteaseSearchPool = {
                    query,
                    items: poolItems,
                    total: reportedTotal > 0 ? Math.max(reportedTotal, poolItems.length) : poolItems.length,
                    upstreamFetched: repulled.result?.songs?.length || poolItems.length,
                    fetchedAt: Date.now(),
                    route,
                    tail: Promise.resolve(),
                };
                // 重拉期间又有新搜索开始：这一页照常从刚拉的池子切，但不写回会话池，
                // 不覆盖新搜索的池子。
                if (neteaseSearchGenerations.get(sessionKey) === generation) {
                    storeSearchPool(sessionKey, pool);
                }
                return serveSearchPoolPage(pool, limit, offset, signal);
            }
            // 新一轮首屏搜索（要一页超过 10 条的）：先清掉本会话旧池并推进代次。
            // 搜空、报错时旧池已经清掉，加载更多不会再切到上一轮的歌；慢的旧查询
            // 晚回来时代次对不上，也写不回池子。
            let generation = neteaseSearchGenerations.get(sessionKey) || 0;
            if (offset === 0 && limit > NETEASE_SEARCH_POOL_MIN_LIMIT) {
                generation = bumpSearchGeneration(sessionKey);
                neteaseSearchPools.delete(sessionKey);
            }
            const startedAt = Date.now();
            // 第一页拉候选池重排（见 NETEASE_SEARCH_POOL_LIMIT）；要的页本来就大、或只要
            // 10 条以内（歌词匹配）时不放大请求，只在拿到的这一页内重排、不写池。
            let poolLimit = offset === 0 && poolEligible ? NETEASE_SEARCH_POOL_LIMIT : limit;
            let route: NeteaseSearchRoute = 'cloud';
            let response = await neteaseApi.cloudSearch(query, poolLimit, offset, 1, undefined, signal);
            if (isRefusedNeteaseAnswer(response)) throw neteaseAnswerError(response, 'the search');
            let items = rankedSearchItems(query, response);
            if (poolLimit > limit && items.length === 0) {
                // 大 limit 回空可能是上游对这个 limit 拒空（200 条实测回空），不等于
                // 真没结果：之后整条重试链（换身份、旧路线）都降级原 limit，
                // 不再拿 100 条去撞。回答自相矛盾（说有歌却一条不给、或没有 result）
                // 时先立刻用原 limit 问一次；songCount 0 的空回答先走下面的假空
                // 重试链，那条链的第一问就是原 limit，同样能救回 limit 拒空。
                poolLimit = limit;
                const contradictoryEmpty = typeof response.result !== 'object' || response.result === null
                    || Number(response.result.songCount || 0) > 0;
                if (contradictoryEmpty) {
                    response = await neteaseApi.cloudSearch(query, limit, offset, 1, undefined, signal);
                    if (isRefusedNeteaseAnswer(response)) throw neteaseAnswerError(response, 'the search');
                    items = rankedSearchItems(query, response);
                }
            }
            // An empty first page is not trusted on its own: the upstream sometimes
            // answers 0 songs, with a session, for a query that has hundreds
            // (2026-12-11, China Mobile 5G: "一句再见" empty after about 14 s while
            // the backend answered 352; again 2026-12-14, empty after about 15 s),
            // and the page then says "no results" for a song that exists. A later
            // page coming back empty is just the end of the list, and a blank query
            // has nothing to retry.
            //
            // The retries, in order, all inside the total cap above:
            // 1. With no sign-in stored, drop the anonymous identity, register a
            //    fresh one and ask cloudsearch again. A stale or refused anonymous
            //    identity is the suspected cause of the false empty, and both routes
            //    would carry the same identity, so this goes before the older route:
            //    asking the older route first would spend the budget re-asking with
            //    the very identity under suspicion. A stored sign-in is never
            //    dropped, and while one is stored this step is skipped entirely —
            //    the request carries the sign-in, not the anonymous identity.
            // 2. The older search route, while enough of the cap is left for it. It
            //    is a second, independent upstream path, so it still runs when the
            //    fresh identity also answered empty and time allows; when no time
            //    is left, a fresh identity answering 0 with songCount 0 is already
            //    a trusted empty (below), so nothing is lost by skipping it.
            // With too little of the cap left for any retry, the empty answer is
            // untrusted and fails as unavailable (error plus retry) instead.
            if (items.length === 0 && offset === 0 && query.trim() !== '') {
                const remainingMs = () => NETEASE_SEARCH_TOTAL_LIMIT_MS - (Date.now() - startedAt);
                // The fresh identity answered a trusted empty: 0 songs, songCount 0,
                // and the request was not sessionless. Only then may "no results" show.
                let trustedEmpty = false;
                let freshError: unknown;
                if (!neteaseApi.hasAccountSession()) {
                    if (remainingMs() < NETEASE_SEARCH_RETRY_MIN_MS) {
                        throw new OnlineProviderError('unavailable', 'NetEase search answered empty too slowly to retry', 'netease', { emptyTooSlow: true });
                    }
                    // Already aborted (this search lost a fallback race while its first
                    // ask was out): no identity churn for an answer nobody will read.
                    signal?.throwIfAborted();
                    const restoreAnonymousIdentity = neteaseApi.beginAnonymousIdentityRefresh(signal);
                    console.log('[NeteaseProvider] Search answered empty: retrying with a fresh anonymous identity');
                    try {
                        response = await neteaseApi.cloudSearch(query, poolLimit, offset, 1,
                            Math.min(NETEASE_SEARCH_REQUEST_LIMIT_MS, remainingMs()), signal);
                        if (isRefusedNeteaseAnswer(response)) throw neteaseAnswerError(response, 'the search');
                        items = rankedSearchItems(query, response);
                        trustedEmpty = items.length === 0
                            && typeof response.result === 'object' && response.result !== null
                            && Number(response.result.songCount || 0) === 0
                            && neteaseAnswerHadSession(response) !== false;
                    } catch (error) {
                        // The fresh attempt failed outright; the older route below is
                        // still worth asking while the cap allows. With no time for it,
                        // this error is the answer.
                        freshError = error;
                        items = [];
                    } finally {
                        // No fresh identity written (registration failed, answered
                        // without a cookie, or the ask failed first): the previous
                        // identity goes back, so the next search is not identity-less.
                        // A fresh one that landed is kept (the restore step checks).
                        restoreAnonymousIdentity?.();
                    }
                }
                if (items.length === 0) {
                    if (remainingMs() >= NETEASE_SEARCH_RETRY_MIN_MS) {
                        const freshResponse = response;
                        let legacyAnswered = true;
                        try {
                            signal?.throwIfAborted();
                            response = await neteaseApi.legacySearch(query, poolLimit, offset,
                                Math.min(NETEASE_SEARCH_REQUEST_LIMIT_MS, remainingMs()), signal);
                            if (isRefusedNeteaseAnswer(response)) throw neteaseAnswerError(response, 'the search');
                        } catch (error) {
                            // A trusted empty from the fresh identity stands even if
                            // this extra check fails; anything else reports the failure.
                            if (!trustedEmpty) throw error;
                            legacyAnswered = false;
                            response = freshResponse;
                            console.warn('[NeteaseProvider] Older-route check of an empty search failed; the fresh identity already answered empty:', error);
                        }
                        if (legacyAnswered) {
                            items = rankedSearchItems(query, response);
                            if (items.length > 0) route = 'legacy';
                            // Still empty, and the answer either did not carry a result
                            // object or says songs exist while listing none: that says
                            // nothing about whether songs exist (a real empty answer
                            // carries result.songCount 0, measured 2026-12-11), so it
                            // fails instead of showing "no results" — unless the fresh
                            // identity already answered a trusted empty, which stands:
                            // this extra check contradicting itself does not undo it.
                            if (items.length === 0 && !trustedEmpty && (typeof response.result !== 'object' || response.result === null
                                || Number(response.result.songCount || 0) > 0)) {
                                throw new OnlineProviderError('unavailable', 'NetEase search answered empty while reporting results', 'netease', { emptyWithCount: true });
                            }
                            if (items.length === 0 && trustedEmpty) response = freshResponse;
                        }
                    } else if (!trustedEmpty) {
                        if (freshError !== undefined) {
                            throw freshError instanceof Error
                                ? freshError
                                : new OnlineProviderError('unavailable', 'NetEase search with a fresh anonymous identity failed', 'netease', freshError);
                        }
                        throw new OnlineProviderError('unavailable', 'NetEase search answered empty too slowly to retry', 'netease', { emptyTooSlow: true });
                    }
                }
            }
            throwIfUntrustedEmptySearch(response, items);
            const rawCount = response.result?.songs?.length || items.length;
            const reportedTotal = Number(response.result?.songCount || 0);
            const total = reportedTotal > 0 ? Math.max(reportedTotal, offset + items.length) : offset + items.length;
            // 首屏余下的留在池子里供加载更多按重排顺序切（见池子注释）：池子比一页大、
            // 或这一页没装满但上游还有没取的（降级原 limit、或 100 条只回一部分）都写，
            // 续页坐标才对得上。代次对不上（慢的旧查询晚回来）不写，不覆盖新池。
            const upstreamFetched = offset + rawCount;
            if (offset === 0 && poolEligible && items.length > 0
                && (items.length > limit || upstreamFetched < total)
                && neteaseSearchGenerations.get(sessionKey) === generation) {
                storeSearchPool(sessionKey, {
                    query,
                    items,
                    total,
                    upstreamFetched,
                    fetchedAt: Date.now(),
                    route,
                    tail: Promise.resolve(),
                });
            }
            const pageItems = items.slice(0, limit);
            // 拉过池（或降级后写了池）的首屏，nextOffset 是重排坐标；直问上游的分页
            // （只要 10 条以内）nextOffset 是上游坐标，按去重前的条数推进，不重复问。
            const pooled = offset === 0 && poolEligible;
            return {
                items: pageItems,
                total,
                hasMore: pageItems.length > 0
                    && (pageItems.length < items.length || offset + rawCount < total),
                nextOffset: pooled ? pageItems.length : offset + rawCount,
            };
        },
        // 专辑和歌单的条目与 `/album`、`/playlist/detail` 读到的同一套字段（2026-10-31 实测），按同样的规则正规化。
        async searchAlbums(query, limit, offset, context) {
            const response = await neteaseApi.cloudSearch(query, limit, offset, 10, undefined, context?.signal);
            if (isRefusedNeteaseAnswer(response)) throw neteaseAnswerError(response, 'the search');
            const items = (response.result?.albums || []).map((raw: any) => normalizeCollection(raw, 'album'));
            throwIfUntrustedEmptySearch(response, items);
            const total = Number(response.result?.albumCount || items.length);
            return { items, total, hasMore: items.length > 0 && offset + items.length < total, nextOffset: offset + items.length };
        },
        async searchPlaylists(query, limit, offset, context) {
            const response = await neteaseApi.cloudSearch(query, limit, offset, 1000, undefined, context?.signal);
            if (isRefusedNeteaseAnswer(response)) throw neteaseAnswerError(response, 'the search');
            const items = (response.result?.playlists || []).map((raw: any) => normalizeCollection(raw, 'playlist'));
            throwIfUntrustedEmptySearch(response, items);
            const total = Number(response.result?.playlistCount || items.length);
            return { items, total, hasMore: items.length > 0 && offset + items.length < total, nextOffset: offset + items.length };
        },
    },
    playback: {
        async getSongDetail(id) {
            const response = await neteaseApi.getSongDetail(toNeteaseId(id));
            const raw = response?.songs?.[0];
            return raw ? normalizeNeteaseSong(raw) : null;
        },
        // `/song/detail` takes many ids at once. Asked NETEASE_SONG_DETAIL_BATCH at a time, one
        // request after another; its songs are matched to the ids by id, since it leaves out an id
        // it has no song by. An id that is no number names no NetEase song: null, without asking.
        // An answer with another code than 200 (the local backend's 502 where it cannot reach
        // NetEase, NetEase refusing or limiting the request) says nothing of which songs exist: the
        // whole call rejects, as getAudioSource does, instead of answering null for every id.
        async getSongDetails(ids) {
            const numericIds = ids.map(id => {
                const numericId = Number(id);
                return Number.isFinite(numericId) && String(id).trim() !== '' ? numericId : null;
            });
            const asked = [...new Set(numericIds.filter((id): id is number => id !== null))];
            const found = new Map<number, UnifiedSong>();
            for (let start = 0; start < asked.length; start += NETEASE_SONG_DETAIL_BATCH) {
                const response = await neteaseApi.getSongDetail(asked.slice(start, start + NETEASE_SONG_DETAIL_BATCH));
                if (isRefusedNeteaseAnswer(response)) throw neteaseAnswerError(response, 'the song details');
                for (const raw of response?.songs ?? []) {
                    const songId = Number(raw?.id);
                    if (Number.isFinite(songId)) found.set(songId, normalizeNeteaseSong(raw));
                }
            }
            return numericIds.map(id => (id === null ? null : found.get(id) ?? null));
        },
        songDetailsPerRequest: NETEASE_SONG_DETAIL_BATCH,
        async getAudioSource(song, quality) {
            const response = await neteaseApi.getSongUrl(toNeteaseId(song.id), mapQuality(quality));
            if (isRefusedNeteaseAnswer(response)) throw neteaseAnswerError(response, 'the song URL');
            const raw = response?.data?.[0];
            const rawUrl = raw?.url;
            if (!rawUrl) {
                // No address, and the item itself says this account has no right to it
                // (NO_RIGHT_CODE, neteaseFailure.ts): the whole track needs a membership or
                // a purchase for this session. Any other no-address answer says nothing
                // about permission, so nothing is noted — never guessed.
                const itemCode = (raw as { code?: unknown } | null | undefined)?.code;
                if (Number(itemCode) === NO_RIGHT_CODE) noteConfirmedPlaybackStatus(song, 'premium-required');
                throw neteaseNoUrlError(raw?.code, raw?.fee);
            }
            // 这个账号只能听一段试听（会员歌曲）：网易云给的是那一段的地址，freeTrialInfo 里是它在整首里的起止。
            // 地址照给，标成试听：播放照放并提示，缓存不收它（wholeSongCheck.ts）。
            // 整首是 null；上游的两条解锁路写成别的，那也是整首：server.js 的通用解锁写 JS 的 null，
            // module/song_url_v1.js 带 unblock=true 时写字符串 'null'。除此之外的真值形态（数字、
            // 别的字符串）不再当整首：不知道它是什么，就按试听处理——一首整首被标成试听只会
            // 多一次跨源救援，一段试听被当成整首却会静默播 30 秒。
            const trialInfo: unknown = raw?.freeTrialInfo;
            const preview = trialInfo !== 'null' && Boolean(trialInfo);
            const trackGain = toFiniteNumber(raw?.gain);
            // What this session actually got is the verdict, noted for this session only:
            // a trial clip means the whole track needs a membership or a purchase here, and
            // a whole address is the whole track here — whatever the song's membership flag
            // said. The verdict is keyed to the account signed in now (confirmedPlaybackStatus.ts):
            // a new search reads the same verdict for the same account, and the next audio answer
            // re-notes it — signing in or out starts without one.
            noteConfirmedPlaybackStatus(song, preview ? 'premium-required' : 'free-full');
            return {
                url: String(rawUrl).replace(/^http:/, 'https:'),
                fetchedAt: Date.now(),
                quality,
                ...(preview ? { preview } : {}),
                ...(trackGain === undefined ? {} : { replayGain: { trackGain } }),
            };
        },
        getAvailability(song): ProviderSongAvailability {
            return resolveNeteaseSongAvailability(song);
        },
        getPlaybackStatus() {
            // The song's `fee` is what the catalogue charges for the track (neteaseFailure.ts:
            // 1 membership, 4 purchase, 8 no whole-track right there): the song's own attribute,
            // not what this session may play. The backend hands out whole addresses for flagged
            // songs anonymously — a flagged track played whole for minutes — so the flag alone
            // never says 'premium-required' here. Only the audio answer for this session says
            // it, noted in getAudioSource above and read back by the shared resolver; without
            // one, fall back to the default, unguessed.
            return null;
        },
        async getReplacement(song): Promise<ProviderSongReplacement | null> {
            const replacement = await neteaseApi.getUnavailableSongReplacement(song);
            if (!replacement?.replacementSong) return null;
            return {
                song: normalizeNeteaseSong(replacement.replacementSong),
                label: replacement.typeDesc,
            };
        },
    },
    playbackReports: {
        // Cloud-disk tracks are excluded outright: an unmatched upload carries a cloud id that names
        // no track in the catalogue, and reporting one is reporting a play of a song that does not
        // exist. So is an id that is not a positive number.
        canReport(song) {
            const source = getPlaybackSourceRef(song);
            if (source.kind !== 'online' || source.variant === 'cloud') return false;
            return /^\d+$/.test(source.mediaId) && Number(source.mediaId) > 0;
        },
        async reportPlayback(song, report) {
            const metadata = getNeteaseSongMetadata(song);
            const { level, bitrate } = mapScrobbleQuality(report.quality);
            const response = await neteaseApi.scrobbleV1({
                id: toNeteaseId(song.id),
                time: Math.round(report.playedSeconds),
                name: song.name || undefined,
                artist: metadata.artists.map(artist => artist.name).filter(Boolean).join(', ') || undefined,
                level,
                bitrate,
                ...(report.totalSeconds ? { total: Math.round(report.totalSeconds) } : {}),
            });
            // Absence of a status code is a failure, not a success. `fetchWithCreds` does not check
            // `res.ok`, so a gateway error page or an API build without this route comes back as
            // perfectly valid JSON with no `code` at all - and defaulting that to 200 would print
            // "reported a play" for a play that no server ever accepted.
            const code = Number(response?.code);
            if (!Number.isFinite(code)) {
                throw new OnlineProviderError('unavailable', 'NetEase returned no status code for the listening report', 'netease');
            }
            if ([301, 401, 403].includes(code)) {
                throw new OnlineProviderError('auth-required', 'NetEase rejected the listening report: not signed in', 'netease');
            }
            if (code !== 200) {
                throw new OnlineProviderError('unavailable', `NetEase rejected the listening report: code ${code}`, 'netease');
            }
        },
    },
    lyrics: { getLyrics, getChorusRanges: getNeteaseChorusRanges, getAlternateArtistName: getNeteaseAlternateArtistName, prefersOwnWordByWord: true },
    auth: {
        getLoginTexts: () => ({ title: 'home.loginTitle', note: 'home.loginNote' }),
        localService: neteaseLocalService,
        async getLoginStatus() {
            cookieAskedWith = readProviderSessionValue('netease', 'cookie', ['netease_cookie']);
            const loginResponse = await neteaseApi.getLoginStatus();
            throwIfLoginCheckRefused(loginResponse, 'login/status');
            const loginProfile = loginResponse?.data?.profile;
            const loginCode = Number(loginResponse?.code ?? loginResponse?.data?.code);
            if (!loginProfile || [301, 401, 403].includes(loginCode)) {
                noteLoginStatusCheck(diagnosticLine`login/status code=${loginCode} profile=${yesNo(Boolean(loginProfile))}`);
                return null;
            }

            const accountResponse = await neteaseApi.getUserAccount();
            throwIfLoginCheckRefused(accountResponse, 'user/account');
            const accountCode = Number(accountResponse?.code ?? accountResponse?.data?.code);
            const accountProfile = accountResponse?.profile;
            const accountId = accountResponse?.account?.id ?? accountProfile?.userId;
            const loginId = loginProfile?.userId ?? loginProfile?.id;
            if (!accountProfile || [301, 401, 403].includes(accountCode) || !accountId || !loginId || String(accountId) !== String(loginId)) {
                noteLoginStatusCheck(diagnosticLine`user/account code=${accountCode} profile=${yesNo(Boolean(accountProfile))} same-user=${yesNo(Boolean(accountId && loginId && String(accountId) === String(loginId)))}`);
                return null;
            }

            // 这里不写 cookie：登录状态的回答不带 cookie（上游 login_status 的回答正文里没有），真带了也只会是
            // 那一次请求的 Set-Cookie，可能没有 MUSIC_U，会盖掉扫码时存下的登录。cookie 只在扫码确认时写（checkLogin）。
            noteLoginStatusCheck(diagnosticLine`signed in (login/status code=${loginCode}, user/account code=${accountCode})`);
            return normalizeUser({ ...loginProfile, ...accountProfile });
        },
        // The request to NetEase takes the cookie as it is when it is made (`neteaseApi.logout`),
        // and the cookie goes at once, before the first wait and whatever NetEase answers: what
        // asks whether an account is signed in (the explore page) finds none from then on.
        async logout() {
            const told = neteaseApi.logout();
            await Promise.all([dropNeteaseSignIn(), told]);
        },
        // 登录失效：读登录状态说没有人登录之后（accountRead.ts）。只删那一次问的 cookie，存着的已经换了就不删：
        // 回答还在路上时扫码登录写下的新 cookie，那个回答说的不是它，留着。
        async signInRanOut() {
            if (readProviderSessionValue('netease', 'cookie', ['netease_cookie']) === cookieAskedWith) {
                await dropNeteaseSignIn();
                return;
            }
            console.log('[NeteaseProvider] The sign-in that ran out was replaced meanwhile: the new cookie stays');
        },
        showsKeptAccountAtStart: true,
        oldKeptAccount: () => readNeteaseOldAccountCache({ user: normalizeUser, collection: normalizeCollection }),
        // 旧版本的四份缓存只交出一次：accountRead.ts 把交出的账号存成快照之后才删。留着的话，快照哪一次读不出来，它们又会被
        // 存成快照，盖掉更新的那一份；先删的话，快照没存上时账号就两处都没了。删不掉不碍事，下次启动有快照，不会再读它们。
        async forgetOldKeptAccount() {
            try {
                await removeNeteaseOldAccountCache();
                console.log('[NeteaseProvider] The account an older build kept is now the snapshot; its caches are removed');
            } catch (error) {
                console.warn('[NeteaseProvider] The caches an older build kept could not be removed:', error);
            }
        },
        // 扫码三步：要码（unikey）→ 生成二维码图片 → 检查。没拿到 key 或图片就在那一步失败：空 key 去检查只会
        // 被拒绝，空图片会让登录窗口一直转圈。失败带着网易云的回答（cause），日志里看得到它回了什么。
        async startLogin() {
            const response = await neteaseApi.getQrKey();
            const key = response?.data?.unikey;
            if (!key) throw new OnlineProviderError('invalid-response', `NetEase gave no QR key: ${describeQrResponse(response)}`, 'netease', response);
            return String(key);
        },
        async createQr(key) {
            const response = await neteaseApi.createQr(key);
            const image = String(response?.data?.qrimg || '');
            if (image) return image;
            throw new OnlineProviderError('invalid-response', `NetEase QR image request failed: ${describeQrResponse(response)}`, 'netease', response);
        },
        async checkLogin(key) {
            let response: any;
            try {
                response = await neteaseApi.checkQr(key);
            } catch (error) {
                // 本地后端没能连上网易云（它回 502）：这一次检查没拿到网易云的回答，码在网易云那边还有效，接着检查。
                if (error instanceof NeteaseLoginHttpError && error.httpStatus === 502) {
                    return {
                        state: 'error',
                        message: `HTTP 502: ${describeQrResponse(error.answer)}`,
                        failure: describeNeteaseLoginFailure('check', error) ?? undefined,
                        transient: true,
                    };
                }
                throw error;
            }
            switch (response?.code) {
                case 800: return { state: 'expired' };
                case 801: return { state: 'waiting' };
                case 802: return { state: 'scanned' };
                case 803:
                    if (typeof response?.cookie === 'string' && response.cookie) {
                        writeProviderSessionValue('netease', 'cookie', response.cookie);
                    }
                    return { state: 'confirmed' };
                // 带上原始状态码：只剩 state 的话，日志里看不出网易云回的是哪一个码（风控的 8821 等）。
                default: return { state: 'error', message: describeQrResponse(response), failure: neteaseCheckFailure(response) };
            }
        },
        describeLoginFailure: describeNeteaseLoginFailure,
        getLoginDiagnostics: () => collectNeteaseLoginDiagnostics(lastLoginStatusCheck),
        canRunLoginSelfCheck: () => canRunLoginSelfCheck(getNeteaseRemoteApiBase()),
        runLoginSelfCheck: () => runLoginSelfCheck('netease', getNeteaseRemoteApiBase()),
    },
    library: {
        async getUserPlaylists(userId, limit, offset) {
            const response = await neteaseApi.getUserPlaylists(toNeteaseId(userId), limit, offset);
            // 只有用户歌单列表知道「这是谁的歌单」，「我喜欢的音乐」在这里标 isLiked；归一化结果带着它进缓存，回灌时照样保留。
            const items = (response?.playlist || []).map((item: any) => normalizeCollection(
                isOwnNeteaseLikedPlaylist(item, userId) ? { ...item, isLiked: true } : item,
            ));
            return { items, hasMore: items.length === limit, nextOffset: offset + items.length };
        },
        async getLikedSongIds(userId) {
            const response = await neteaseApi.getLikedSongs(toNeteaseId(userId));
            // The API layer hands error bodies back instead of throwing. Answering one with an empty
            // list would tell the caller the account likes nothing.
            const code = Number(response?.code);
            if ([301, 401, 403].includes(code)) {
                throw new OnlineProviderError('auth-required', 'NetEase rejected the liked-songs request: not signed in', 'netease');
            }
            if (code !== 200 || !Array.isArray(response?.ids)) {
                throw new OnlineProviderError('unavailable', `NetEase returned no liked-songs list (code ${response?.code})`, 'netease');
            }
            // One request brings the whole list.
            return { ids: response.ids, whole: true };
        },
        // NetEase has no smaller request for the count that this adapter knows to be of the same
        // list: the count is the length of the list itself, read as above.
        async getLikedSongCount(userId) {
            return (await neteaseProvider.library!.getLikedSongIds!(userId)).ids.length;
        },
        async getUserAlbums(_userId, limit, offset) {
            const response = await neteaseApi.getFavoriteAlbums(limit, offset);
            const items = (response?.data || []).map((item: any) => normalizeCollection(item, 'album'));
            return { items, hasMore: Boolean(response?.hasMore), nextOffset: offset + items.length };
        },
        async getCloudCollection(user) {
            const response = await neteaseApi.getUserCloud(1, 0);
            const trackCount = Number(response?.count || 0);
            if (trackCount <= 0) return null;
            const firstSong = response?.songs?.[0] ? normalizeNeteaseSong(response.songs[0]) : null;
            // The entry is named in the app's language, as it is shown among the playlists.
            return normalizeCollection({
                id: -100,
                name: i18n.t('navidrome.cloudDrive'),
                description: i18n.t('navidrome.cloudDriveDesc'),
                specialType: 'cloud',
                coverImgUrl: firstSong?.album?.coverUrl || user?.avatarUrl,
                trackCount,
                creator: user,
            }, 'cloud');
        },
        async getListeningRankCollections(user) {
            const ranked = await Promise.all(LISTENING_RANK_RANGES.map(async range => ({ range, songs: await readNeteaseListeningRank(user.id, range) })));
            const entries = ranked
                .filter(({ songs }) => songs.length > 0)
                .map(({ range, songs }) => listeningRankCollection('netease', user, range, songs));
            console.info('[NeteaseProvider] Listening ranking read', { entries: entries.map(entry => `${entry.listeningRank}:${entry.trackCount}`) });
            return entries;
        },
    },
    catalog: {
        async getPlaylistTracks(id, limit, offset) {
            const response = await neteaseApi.getPlaylistTracks(toNeteaseId(id), limit, offset);
            if (isRefusedNeteaseAnswer(response)) throw neteaseAnswerError(response, 'the playlist tracks');
            const items = (response?.songs || []).map(normalizeNeteaseSong);
            return { items, hasMore: items.length === limit, nextOffset: offset + items.length };
        },
        async getCloudTracks(limit, offset) {
            const response = await neteaseApi.getUserCloud(limit, offset);
            const items = (response?.songs || []).map((item: unknown) => {
                const song = normalizeNeteaseSong(item);
                return { ...song, sourceRef: { ...song.sourceRef, variant: 'cloud' } } as UnifiedSong;
            });
            return { items, total: response?.count, hasMore: Boolean(response?.hasMore), nextOffset: offset + items.length };
        },
        async getListeningRankTracks(range, limit, offset, collection) {
            const userId = collection?.creator?.id;
            if (userId === undefined || userId === null) {
                throw new OnlineProviderError('invalid-response', 'The listening ranking entry names no user', 'netease');
            }
            return listeningRankPage(await readNeteaseListeningRank(userId, range), limit, offset);
        },
        async getAlbumDetail(id, existingCollection) {
            const response = await neteaseApi.getAlbum(toNeteaseId(id));
            // A refusing answer (the local backend's 502, NetEase's -462) says nothing of whether the album
            // is there: it fails, rather than handing back the collection asked with, which an id alone
            // makes nameless and a caller reads as no such album.
            if (isRefusedNeteaseAnswer(response)) throw neteaseAnswerError(response, 'the album detail');
            const rawAlbum = response?.album;
            if (!rawAlbum) return existingCollection || null;

            const normalized = normalizeCollection({ ...rawAlbum, id: rawAlbum.id ?? id }, 'album');
            return {
                ...normalized,
                name: normalized.name || existingCollection?.name || '',
                coverUrl: normalized.coverUrl || existingCollection?.coverUrl,
                description: normalized.description || existingCollection?.description,
                trackCount: normalized.trackCount ?? existingCollection?.trackCount,
                artists: normalized.artists?.length ? normalized.artists : existingCollection?.artists,
                aliases: normalized.aliases?.length ? normalized.aliases : existingCollection?.aliases,
                publishedAt: normalized.publishedAt ?? existingCollection?.publishedAt,
                publisher: normalized.publisher || existingCollection?.publisher,
            };
        },
        async getAlbumTracks(id) {
            const response = await neteaseApi.getAlbum(toNeteaseId(id));
            if (isRefusedNeteaseAnswer(response)) throw neteaseAnswerError(response, 'the album tracks');
            const items = (response?.songs || []).map(normalizeNeteaseSong);
            return { items, hasMore: false, nextOffset: items.length };
        },
        async getArtistSongs(id, limit, offset) {
            const response = await neteaseApi.getArtistSongs(toNeteaseId(id), limit, offset);
            const items = (response?.songs || []).map(normalizeNeteaseSong);
            // /artist/songs answers the artist's whole song count: the "all songs" page syncs up to it.
            const total = Number(response?.total);
            return {
                items,
                hasMore: Boolean(response?.more),
                nextOffset: offset + items.length,
                ...(Number.isFinite(total) && total > 0 ? { total } : {}),
            };
        },
        async getArtistAlbums(id, limit, offset) {
            const response = await neteaseApi.getArtistAlbums(toNeteaseId(id), limit, offset);
            const items = (response?.hotAlbums || []).map((item: any) => normalizeCollection(item, 'album'));
            return { items, hasMore: Boolean(response?.more), nextOffset: offset + items.length };
        },
        async getArtistDetail(id) {
            const response = await neteaseApi.getArtistDetail(toNeteaseId(id));
            // As for the album: a refusal is a failure, not "no such artist".
            if (isRefusedNeteaseAnswer(response)) throw neteaseAnswerError(response, 'the artist detail');
            const artist = response?.data?.artist;
            if (!artist) return null;
            return {
                ...normalizeCollection(artist, 'artist'),
                coverUrl: artist.cover || artist.picUrl,
                trackCount: Number(artist.musicSize || 0),
                albumCount: Number(artist.albumSize || 0),
                providerData: {
                    musicSize: Number(artist.musicSize || 0),
                    albumSize: Number(artist.albumSize || 0),
                    transNames: Array.isArray(artist.transNames) ? artist.transNames.map(String) : [],
                },
                aliases: normalizeStringList(artist.transNames),
            };
        },
        async getSubscriptionStatus(type, id) {
            const response = type === 'playlist'
                ? await neteaseApi.getPlaylistDetailDynamic(toNeteaseId(id))
                : await neteaseApi.getAlbumDetailDynamic(toNeteaseId(id));
            return type === 'playlist' ? Boolean(response?.subscribed) : Boolean(response?.isSub);
        },
    },
    recommendations: {
        async getDailySongs(refresh) {
            const response = await neteaseApi.getDailyRecommendedSongs(refresh);
            return (response?.songs || []).map(normalizeNeteaseSong);
        },
        async getPersonalFm(options) {
            // Falling back to the stored selection keeps callers that predate FM modes — the home
            // card, the radio grid, the queue refill — on whatever mode the user picked.
            const response = await neteaseApi.getPersonalFm(options ?? getPersonalFmRequestOptions());
            return (response?.data || []).map(normalizeNeteaseSong);
        },
        async getRecommendedCollections(limit) {
            const response = await neteaseApi.getPersonalizedPlaylists(limit);
            return (response?.result || []).map((item: any) => normalizeCollection(item));
        },
        async getHistoryEntries() {
            const response = await neteaseApi.getDailyRecommendationHistoryDates();
            const dates = response?.data?.dates || response?.dates || [];
            return dates.map((date: string) => ({ id: date, label: date }));
        },
        async getHistoryDates() {
            const response = await neteaseApi.getDailyRecommendationHistoryDates();
            return response?.data?.dates || response?.dates || [];
        },
        async getHistorySongs(entry) {
            const response = await neteaseApi.getDailyRecommendationHistoryDetail(
                typeof entry === 'string' ? entry : entry.id,
            );
            return (response?.data?.songs || response?.songs || []).map(normalizeNeteaseSong);
        },
        async dislikeSong(id) {
            const response = await neteaseApi.dislikeDailyRecommendedSong(toNeteaseId(id));
            return {
                replacement: response?.song ? normalizeNeteaseSong(response.song) : undefined,
                limitReached: Number(response?.code) === 432,
            };
        },
        async getDailyStyleGroups() {
            const response = await neteaseApi.getDailyStyleConfigs();
            if (isRefusedNeteaseAnswer(response)) throw neteaseAnswerError(response, 'the daily style groups');
            return (Array.isArray(response?.data?.categorys) ? response.data.categorys : [])
                .map(normalizeDailyStyleGroup)
                .filter((group: DailyStyleGroup) => group.id && group.tags.length > 0);
        },
        async getDailyStyleSongs() {
            const response = await neteaseApi.getDailyStyleSongs();
            if (isRefusedNeteaseAnswer(response)) throw neteaseAnswerError(response, 'the daily style songs');
            const picked = normalizeDailyStyleGroup(response?.data?.tags);
            return {
                songs: (response?.songs || []).map(normalizeNeteaseSong),
                selection: picked.id && picked.tags.length > 0
                    ? { groupId: picked.id, tagIds: picked.tags.map(tag => tag.id) }
                    : null,
            };
        },
        async setDailyStyle(selection) {
            const response = await neteaseApi.setDailyStyle(Number(selection.groupId), selection.tagIds.map(Number));
            if (isRefusedNeteaseAnswer(response) || response?.data?.saveSuccess === false) {
                throw neteaseAnswerError(response, 'the daily style');
            }
        },
    },
    // The explore page is in neteaseExplore.ts, which gets this file's normalizers handed in.
    explore: createNeteaseExplore({ song: normalizeNeteaseSong, collection: normalizeCollection }),
    mutations: {
        async likeSong(song, liked) {
            await neteaseApi.likeSong(toNeteaseId(typeof song === 'object' ? song.id : song), liked);
        },
        async updatePlaylistTracks(operation, playlist, tracks) {
            const playlistId = typeof playlist === 'object' ? playlist.id : playlist;
            const trackIds = tracks.map(track => typeof track === 'object' ? track.id : track);
            const response = await neteaseApi.updatePlaylistTracks(operation, toNeteaseId(playlistId), trackIds.map(toNeteaseId));
            // The API answers a refusal (a song already in the playlist, not the owner's list, signed out) with
            // HTTP 200 and NetEase's own body; a success comes wrapped as { status, body: { code } }.
            const code = Number(response?.body?.code ?? response?.code);
            if ([301, 401, 403].includes(code)) {
                throw new OnlineProviderError('auth-required', 'NetEase refused the playlist change: not signed in', 'netease');
            }
            if (code !== 200) {
                throw new OnlineProviderError('unavailable', `NetEase refused the playlist change: code ${code}`, 'netease');
            }
        },
        async subscribePlaylist(playlist, subscribed) {
            await neteaseApi.subscribePlaylist(toNeteaseId(typeof playlist === 'object' ? playlist.id : playlist), subscribed);
        },
        async subscribeAlbum(id, subscribed) { await neteaseApi.subscribeAlbum(toNeteaseId(id), subscribed); },
    },
    // The raw endpoints (Folium experimental platform.raw): the table and the request are in neteaseRaw.ts.
    raw: neteaseRaw,
};
