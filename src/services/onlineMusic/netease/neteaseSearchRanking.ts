// src/services/onlineMusic/netease/neteaseSearchRanking.ts
// 网易云 cloudsearch 的上游排序随会话而变：登录/匿名身份不同，同一查询的顺序可以完全不同
// （2026-12-17 实测：无会话探针搜「一句再见」孙燕姿《半句再见》原唱排第一；Ma 的会话里
// 首屏全是同名冷门歌、原唱不在首屏）。上游顺序不能直接当相关性用，所以首屏先拉一个较大的
// 候选池（neteaseProvider 里），再按这里的通用信号重排：标题/歌手与查询的贴合程度、
// 上游给的热度 `pop`（0–100）、原唱/翻唱标记 `originCoverType`（1 原唱、2 翻唱、0 未知，
// 2026-12-17 cloudsearch 实测字段）。不写死任何一首歌：搜错一个字时，热度高、是原唱的
// 近似标题（《半句再见》之于「一句再见」）要能压过同名但几乎没人听的歌；搜的正是冷门
// 同名歌时，标题精确匹配的大权重仍让它留在前面，只是排在原唱之后。
//
// 入参是 cloudSearch/legacySearch 交回的形态：歌曲已经过 normalizeSongResult 正规化
// （`artists`/`album`/`durationMs`/`aliases`/`translatedNames`，且保留 `pop`/
// `originCoverType` 与歌手的 `tns`/`alias`），也兼容未正规化的原始形态
// （`ar`/`al`/`dt`/`alia`/`tns`）。两种形态读同一套信号，别只认原始字段名——
// 只认原始名时生产路径上热度与别名全是空的，重排救不回原唱。

// 版本词：拉丁词按词边界匹配（Alive/Oliver 里的 live、adjust 里的 dj 不算版本），
// 中文词按子串匹配。「现场版」不在表里：中文现场版常常就是用户要的那一版，不罚。
const LATIN_VERSION_MARKERS = ['live', 'dj', 'cover', 'remix', 'karaoke'];
const CJK_VERSION_MARKERS = ['伴奏', '钢琴', '翻唱', '纯音乐', '片段'];
const LATIN_MARKER_PATTERNS = LATIN_VERSION_MARKERS.map(marker => new RegExp(`(?<![a-z])${marker}(?![a-z])`));

// 查询里写了版本词就是用户要的版本：拉丁词同样按词边界认（搜 Alive 不等于要 Live 版），
// 归一化后的查询没有空白，「半句再见live」里 live 前是汉字，边界仍成立。
const hasVersionMarker = (text: string): boolean => (
    LATIN_MARKER_PATTERNS.some(pattern => pattern.test(text))
    || CJK_VERSION_MARKERS.some(marker => text.includes(marker))
);

// 归一化：小写、去掉空白与标点，让「半句 再见」「半句再见 (Live)」这类写法可比。
const normalizeText = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');

// 标题主体：去掉括号里的版本说明（(Live)、（钢琴版）、(From "...")），只留歌名本身比对；
// 版本说明另行计罚，不让它污染标题贴合度。整个标题都在括号里时（《（半句再见）》）
// 去完就空了，那时括号里的就是歌名本身，退回完整标题，不让相关性归零。
const titleCoreOf = (name: unknown): string => {
    const text = typeof name === 'string' ? name : '';
    const core = normalizeText(text.replace(/[(（【[][^)）】\]]*[)）】\]]/g, ' '));
    return core || normalizeText(text);
};

const bigramsOf = (text: string): Set<string> => {
    const grams = new Set<string>();
    for (let index = 0; index + 1 < text.length; index += 1) grams.add(text.slice(index, index + 2));
    return grams;
};

// 二元组 Dice 相似度：一个字之差的中文歌名（「一句再见」/「半句再见」）约 0.5，
// 完全无关约 0。单字文本没有二元组，退回相等判断。
const diceSimilarity = (a: string, b: string): number => {
    if (!a || !b) return 0;
    if (a === b) return 1;
    const gramsA = bigramsOf(a);
    const gramsB = bigramsOf(b);
    if (gramsA.size === 0 || gramsB.size === 0) return 0;
    let shared = 0;
    for (const gram of gramsA) if (gramsB.has(gram)) shared += 1;
    return (2 * shared) / (gramsA.size + gramsB.size);
};

// 一段文本与查询的贴合分（0–60）：精确相等最高，包含次之，其余按相似度给。
// 包含关系按覆盖率缩放：短标题被长查询包含（搜「我爱你」撞上《爱》）只覆盖查询的
// 一小截，不能解锁满额热度去压精确同名；长标题包含短查询同理按查询占标题的比例打折。
const matchScore = (query: string, text: string, exact: number): number => {
    if (!query || !text) return 0;
    if (text === query) return exact;
    if (text.startsWith(query)) return (exact - 12) * (0.5 + 0.5 * (query.length / text.length));
    if (text.includes(query)) return (exact - 16) * (0.5 + 0.5 * (query.length / text.length));
    if (query.includes(text)) return (exact - 20) * (text.length / query.length);
    return diceSimilarity(query, text) * (exact - 24);
};

interface RawSearchArtist {
    name?: unknown;
    tns?: unknown[];
    alias?: unknown[];
}

interface RawSearchSong {
    id?: unknown;
    name?: unknown;
    ar?: Array<RawSearchArtist | undefined>;
    artists?: Array<RawSearchArtist | undefined>;
    al?: { name?: unknown };
    album?: { name?: unknown };
    alia?: unknown[];
    aliases?: unknown[];
    tns?: unknown[];
    translatedNames?: unknown[];
    pop?: unknown;
    originCoverType?: unknown;
    dt?: unknown;
    durationMs?: unknown;
    simpleSong?: RawSearchSong;
}

const artistsOf = (base: RawSearchSong): RawSearchArtist[] => (
    (Array.isArray(base.ar) ? base.ar : (Array.isArray(base.artists) ? base.artists : []))
        .filter((artist): artist is RawSearchArtist => Boolean(artist))
);

const stringList = (...lists: Array<unknown[] | undefined>): string[] => lists
    .flatMap(list => (Array.isArray(list) ? list : []))
    .map(normalizeText)
    .filter(Boolean);

interface ScoredSong {
    score: number;
    // 相关性门控（0–1）：与查询基本无关时为 0，版本/时长/同名重复等惩罚不生效，
    // 乱打查询保持上游原序，不被惩罚项无故打乱。
    penaltyGate: number;
}

const scoreSong = (query: string, raw: RawSearchSong, upstreamIndex: number, poolSize: number): ScoredSong => {
    const base = raw.simpleSong ?? raw;
    const titleFull = normalizeText(base.name);
    const titleCore = titleCoreOf(base.name);
    const rawArtists = artistsOf(base);
    const artists = rawArtists.map(artist => normalizeText(artist.name)).filter(Boolean);
    // 歌手的译名/别名（tns/alias，正规化后保留在歌手上）也算歌手命中：搜 Eason Chan 要认陈奕迅。
    const artistVariants = rawArtists.flatMap(artist => stringList(artist.tns, artist.alias));
    const album = normalizeText(base.al?.name ?? base.album?.name);
    // 别名两种形态都读：原始 `alia`/`tns` 与正规化后的 `aliases`/`translatedNames`。
    const aliases = stringList(base.alia, base.aliases, base.tns, base.translatedNames);

    // 相关性取各字段的最高分；「歌手 歌名」这类组合查询靠拼起来的文本命中。
    let relevance = matchScore(query, titleCore, 60);
    for (const artist of artists) relevance = Math.max(relevance, matchScore(query, artist, 55));
    for (const variant of artistVariants) relevance = Math.max(relevance, matchScore(query, variant, 50));
    for (const alias of aliases) relevance = Math.max(relevance, matchScore(query, alias, 44));
    const combined = titleCore + artists.join('');
    if (combined.includes(query)) relevance = Math.max(relevance, 52);
    if (titleCore && query.includes(titleCore)
        && [...artists, ...artistVariants].some(artist => query.includes(artist))) {
        relevance = Math.max(relevance, 58);
    }

    // 热度只放大已相关的结果：标题毫不相干的热门歌（歌词命中之类）不靠 pop 冲到前面，
    // 乱打字母时顺序基本保持上游原样，不假装没有结果。
    const relevanceGate = Math.min(1, relevance / 24);
    // 惩罚门控比热度门控更严：相关性很低（乱打、歌词命中）时版本/时长/括号等惩罚
    // 一律不生效，只剩上游顺序；真正相关时才全额计罚。
    const penaltyGate = Math.min(1, Math.max(0, (relevance - 6) / 12));
    const pop = Number(base.pop);
    const popScore = Number.isFinite(pop)
        ? (Math.min(100, Math.max(0, pop)) / 100) * 55 * relevanceGate
        : 0;

    let score = relevance + popScore;

    // 上游的原唱/翻唱标记：原唱加分、翻唱减分，未知（0 或缺失）不奖不罚。
    // 和热度一样受相关性门控：与查询毫不相干时，这个标记不单独改变顺序。
    // 带版本词的标题下面另有版本惩罚，原唱/翻唱标记与它是同一信号，不重复计：
    // Live 翻唱版只罚一次版本分，不再叠翻唱分。
    const versionText = (typeof base.name === 'string' ? base.name : '').toLowerCase();
    const isVersion = hasVersionMarker(versionText) && !hasVersionMarker(query);
    const originCoverType = Number(base.originCoverType);
    if (!isVersion && originCoverType === 1) score += 10 * relevanceGate;
    else if (!isVersion && originCoverType === 2) score -= 10 * relevanceGate;

    // 专辑名就是歌名本身，多半是原版收录；带括号版本说明的同名版本排在无说明的原版之后。
    if (album && album === titleCore) score += 2 * penaltyGate;
    if (titleFull !== titleCore) score -= 3 * penaltyGate;
    // Live/伴奏/DJ/钢琴/翻唱等版本：查询里没写这些词时降权，写了就是用户要的版本，不罚。
    if (isVersion) score -= 10 * penaltyGate;

    // 几十秒的片段不是一首完整的歌。
    const durationMs = Number(base.dt ?? base.durationMs);
    if (Number.isFinite(durationMs) && durationMs > 0) {
        if (durationMs < 45_000) score -= 12 * penaltyGate;
        else if (durationMs < 90_000) score -= 5 * penaltyGate;
    }

    // 上游顺序保留一点权重：信号都接近时不无故打乱上游的判断。
    score += poolSize > 1 ? 4 * (1 - upstreamIndex / (poolSize - 1)) : 4;
    return { score, penaltyGate };
};

/**
 * 把一池搜索歌曲按通用相关性重排（不改动入参数组）。入参可以是正规化后的
 * 形态（生产路径）或原始 cloudsearch 形态，信号字段两种都读。
 * 查询为空时原样返回上游顺序。
 */
export const rankNeteaseSearchSongs = <T>(query: string, songs: readonly T[]): T[] => {
    const normalizedQuery = normalizeText(query);
    if (!normalizedQuery) return [...songs];
    const scored = songs.map((song, index) => {
        const raw = (song ?? {}) as RawSearchSong;
        const base = raw.simpleSong ?? raw;
        const baseArtists = artistsOf(base);
        const { score, penaltyGate } = scoreSong(normalizedQuery, raw, index, songs.length);
        return {
            song,
            index,
            score,
            penaltyGate,
            // 同一首歌在不同专辑/合集里重复收录时上游会给多条：首屏只留最靠前的一条，
            // 其余同名同歌手的每多一条扣一次分，往后排，不占首屏。无关查询不扣（保持上游序）。
            sameSongKey: `${titleCoreOf(base.name)}|${normalizeText(baseArtists.length > 0 ? baseArtists[0].name : '')}`,
        };
    });
    const ranked: T[] = [];
    const pickedCounts = new Map<string, number>();
    while (scored.length > 0) {
        let bestAt = 0;
        let bestScore = -Infinity;
        scored.forEach((entry, at) => {
            const adjusted = entry.score - 15 * entry.penaltyGate * (pickedCounts.get(entry.sameSongKey) || 0);
            if (adjusted > bestScore) {
                bestScore = adjusted;
                bestAt = at;
            }
        });
        const [picked] = scored.splice(bestAt, 1);
        pickedCounts.set(picked.sameSongKey, (pickedCounts.get(picked.sameSongKey) || 0) + 1);
        ranked.push(picked.song);
    }
    return ranked;
};
