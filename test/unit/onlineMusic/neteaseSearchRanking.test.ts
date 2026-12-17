import { describe, expect, it } from 'vitest';
import { rankNeteaseSearchSongs } from '@/services/onlineMusic/netease/neteaseSearchRanking';

// test/unit/onlineMusic/neteaseSearchRanking.test.ts
// 字段形态取自 2026-12-17 cloudsearch 实测（pop 热度、originCoverType 原唱/翻唱标记）。

interface RawSong {
    id: number;
    name: string;
    ar: Array<{ name: string }>;
    al: { name: string };
    pop?: number;
    originCoverType?: number;
    dt: number;
}

const rawSong = (partial: Partial<RawSong> & Pick<RawSong, 'id' | 'name'>): RawSong => ({
    ar: [{ name: '佚名' }],
    al: { name: partial.name },
    dt: 240_000,
    ...partial,
});

const namesOf = (songs: RawSong[]): string[] => songs.map(song => `${song.name}/${song.ar[0]?.name}`);

describe('rankNeteaseSearchSongs', () => {
    // Ma 2026-12-17 的会话：搜「一句再见」首屏是同名冷门歌，原唱被上游挤出首屏。
    it('puts the well-known original ahead of obscure exact-title songs', () => {
        const pool = [
            rawSong({ id: 1, name: '一句再见', ar: [{ name: '倪宁宇' }], pop: 10, originCoverType: 2 }),
            rawSong({ id: 2, name: '一句再见', ar: [{ name: '白序野' }], pop: 5, originCoverType: 0 }),
            rawSong({ id: 3, name: '欠一句再见', ar: [{ name: '宋舒荣' }], pop: 5, originCoverType: 0 }),
            rawSong({ id: 4, name: '好好过', ar: [{ name: '连诗雅' }], pop: 100, originCoverType: 1 }),
            ...Array.from({ length: 55 }, (_, index) => rawSong({
                id: 100 + index, name: '半句再见', ar: [{ name: `翻唱者${index}` }], pop: 10, originCoverType: 2,
            })),
            rawSong({
                id: 548556869, name: '半句再见', ar: [{ name: '孙燕姿' }],
                al: { name: '半句再见' }, pop: 100, originCoverType: 1, dt: 242_490,
            }),
        ];
        const ranked = rankNeteaseSearchSongs('一句再见', pool);
        expect(ranked[0].id).toBe(548556869);
        // 同名冷门歌仍在首屏内，只是排在原唱之后；标题毫不相干的热门歌不靠热度冲前面。
        expect(namesOf(ranked.slice(0, 5))).toContain('一句再见/倪宁宇');
        expect(ranked.findIndex(song => song.name === '好好过')).toBeGreaterThan(4);
    });

    it('keeps an exact popular title first and versions behind the plain original', () => {
        const ranked = rankNeteaseSearchSongs('半句再见', [
            rawSong({ id: 1, name: '半句再见 (Live版)', ar: [{ name: '戴佩妮' }, { name: '汪苏泷' }], pop: 90, originCoverType: 2 }),
            rawSong({ id: 2, name: '半句再见（钢琴版）', ar: [{ name: '孔三朶' }], pop: 80, originCoverType: 0 }),
            rawSong({ id: 3, name: '半句再见', ar: [{ name: '孙燕姿' }], pop: 100, originCoverType: 1 }),
            rawSong({ id: 4, name: '半句再见 (From "At Café 6" / Main Theme Song)', ar: [{ name: '孙燕姿' }], al: { name: '没有声嘶力竭的情歌' }, pop: 100, originCoverType: 1 }),
        ]);
        expect(ranked.map(song => song.id)).toEqual([3, 4, 1, 2]);
    });

    it('ranks an artist search by popularity among that artist', () => {
        const ranked = rankNeteaseSearchSongs('孙燕姿', [
            rawSong({ id: 1, name: '冷门歌', ar: [{ name: '孙燕姿' }], pop: 20, originCoverType: 1 }),
            rawSong({ id: 2, name: '孙燕姿', ar: [{ name: '路人' }], pop: 5, originCoverType: 0 }),
            rawSong({ id: 3, name: '遇见', ar: [{ name: '孙燕姿' }], pop: 100, originCoverType: 1 }),
        ]);
        expect(ranked.map(song => song.id)).toEqual([3, 1, 2]);
    });

    it('honours an artist-plus-title query', () => {
        const ranked = rankNeteaseSearchSongs('孙燕姿 半句再见', [
            rawSong({ id: 1, name: '半句再见', ar: [{ name: '大碗小面' }], pop: 60, originCoverType: 0 }),
            rawSong({ id: 2, name: '半句再见', ar: [{ name: '孙燕姿' }], pop: 100, originCoverType: 1 }),
        ]);
        expect(ranked[0].id).toBe(2);
    });

    it('does not turn a gibberish query into an empty or popularity-sorted list', () => {
        const pool = [
            rawSong({ id: 1, name: '甲歌', pop: 5 }),
            rawSong({ id: 2, name: '乙歌', pop: 100, originCoverType: 1 }),
            rawSong({ id: 3, name: '丙歌', pop: 50 }),
        ];
        expect(rankNeteaseSearchSongs('zzzqqqxxyywwvvuu', pool).map(song => song.id)).toEqual([1, 2, 3]);
        expect(rankNeteaseSearchSongs('', pool).map(song => song.id)).toEqual([1, 2, 3]);
    });

    // 短标题被长查询包含只覆盖一截：搜「我爱你」，热门《爱》不能靠满额热度
    // 压过精确同名的冷门歌；「歌手 歌名」组合查询里原唱仍排第一。
    it('scales substring matches by coverage so a short hot title does not win', () => {
        const ranked = rankNeteaseSearchSongs('我爱你', [
            rawSong({ id: 1, name: '爱', ar: [{ name: '热门歌手' }], pop: 100, originCoverType: 1 }),
            rawSong({ id: 2, name: '我爱你', ar: [{ name: '冷门歌手' }], pop: 10, originCoverType: 2 }),
        ]);
        expect(ranked.map(song => song.id)).toEqual([2, 1]);

        const combined = rankNeteaseSearchSongs('孙燕姿半句再见', [
            rawSong({ id: 1, name: '半句再见', ar: [{ name: '大碗小面' }], pop: 60, originCoverType: 0 }),
            rawSong({ id: 2, name: '半句再见', ar: [{ name: '孙燕姿' }], pop: 100, originCoverType: 1 }),
            rawSong({ id: 3, name: '再见', ar: [{ name: '热门歌手' }], pop: 100, originCoverType: 1 }),
        ]);
        expect(combined[0].id).toBe(2);
    });

    // 乱打查询：版本/时长/同名重复惩罚与热度都不生效，保持上游原序。
    it('does not let penalties or popularity reorder an unrelated query', () => {
        const pool = [
            rawSong({ id: 1, name: '甲歌 (Live)', pop: 100, originCoverType: 1, dt: 30_000 }),
            rawSong({ id: 2, name: '甲歌 (Live)', pop: 100, originCoverType: 1, dt: 30_000 }),
            rawSong({ id: 3, name: '乙歌', pop: 0, originCoverType: 0 }),
        ];
        expect(rankNeteaseSearchSongs('zzzqqqxxyywwvvuu', pool).map(song => song.id)).toEqual([1, 2, 3]);
    });

    // 版本词按词边界认：Alive/Adjust 不是 Live/DJ 版；整个标题在括号里不归零；
    // 中文现场版不罚（只排在无说明原版之后、Live 版之前）。
    it('matches version markers on word boundaries and keeps bracketed titles', () => {
        const alive = rankNeteaseSearchSongs('alive', [
            rawSong({ id: 1, name: 'Alive (Remix)', pop: 50 }),
            rawSong({ id: 2, name: 'Alive', pop: 32 }),
        ]);
        expect(alive[0].id).toBe(2);
        const adjust = rankNeteaseSearchSongs('adjust', [
            rawSong({ id: 1, name: 'Adjust (DJ版)', pop: 50 }),
            rawSong({ id: 2, name: 'Adjust', pop: 32 }),
        ]);
        expect(adjust[0].id).toBe(2);

        const bracketed = rankNeteaseSearchSongs('半句再见', [
            rawSong({ id: 1, name: '无关的歌', pop: 100, originCoverType: 1 }),
            rawSong({ id: 2, name: '（半句再见）', ar: [{ name: '孙燕姿' }], pop: 100, originCoverType: 1 }),
        ]);
        expect(bracketed[0].id).toBe(2);

        const liveVersions = rankNeteaseSearchSongs('半句再见', [
            rawSong({ id: 1, name: '半句再见 (Live版)', ar: [{ name: '孙燕姿' }], pop: 100, originCoverType: 1 }),
            rawSong({ id: 2, name: '半句再见（现场版）', ar: [{ name: '孙燕姿' }], pop: 100, originCoverType: 1 }),
            rawSong({ id: 3, name: '半句再见', ar: [{ name: '孙燕姿' }], pop: 100, originCoverType: 1 }),
        ]);
        expect(liveVersions.map(song => song.id)).toEqual([3, 2, 1]);
    });

    // 生产形态：cloudSearch 交回的已是正规化歌曲（artists/album/durationMs/
    // aliases/translatedNames + 保留的 pop/originCoverType/歌手 alias），
    // 重排必须读这套字段，不能只认原始 ar/al/alia。
    it('reads ranking signals from the normalized production shape', () => {
        const normalized = (partial: Record<string, unknown>) => ({
            artists: [{ id: 1, name: '佚名' }],
            album: { id: 1, name: '专辑' },
            durationMs: 240_000,
            aliases: [],
            translatedNames: [],
            ...partial,
        }) as any;
        const byAlias = rankNeteaseSearchSongs('半句再见', [
            normalized({ id: 1, name: '无关的歌', pop: 100, originCoverType: 1 }),
            normalized({
                id: 2, name: 'At Café 6 Theme', aliases: ['半句再见'],
                artists: [{ id: 2, name: '孙燕姿' }], pop: 100, originCoverType: 1,
            }),
        ]);
        expect(byAlias[0].id).toBe(2);

        const byArtistVariant = rankNeteaseSearchSongs('Eason Chan', [
            normalized({ id: 1, name: '热门歌', artists: [{ id: 1, name: '路人' }], pop: 100, originCoverType: 1 }),
            normalized({
                id: 2, name: '十年', artists: [{ id: 2, name: '陈奕迅', alias: ['Eason Chan'] }],
                pop: 100, originCoverType: 1,
            }),
        ]);
        expect(byArtistVariant[0].id).toBe(2);
    });

    it('leaves the input array untouched', () => {
        const pool = [
            rawSong({ id: 1, name: '一句再见', pop: 5 }),
            rawSong({ id: 1, name: '一句再见', pop: 5 }),
            rawSong({ id: 2, name: '半句再见', ar: [{ name: '孙燕姿' }], pop: 100, originCoverType: 1 }),
        ];
        const ranked = rankNeteaseSearchSongs('一句再见', pool);
        expect(ranked.map(song => song.id)).toEqual([2, 1, 1]);
        expect(pool.map(song => song.id)).toEqual([1, 1, 2]);
    });
});
