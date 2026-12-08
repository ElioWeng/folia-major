import { describe, expect, it } from 'vitest';
import { SHORT_VIEWPORT_QUERY, getSearchRowHeights } from '@/components/app/search/searchRowHeights';

// test/unit/app/searchRowHeights.test.ts
// 矮视口（手机横屏，约 390px 高）下搜索结果列表的行高收一档，让列表
// 一次露出三行以上；竖屏保持原样。500px 这条线要和 search.css 里的
// (max-height: 500px) 收紧规则保持同一条。

describe('getSearchRowHeights', () => {
    it('矮视口收紧：单曲 64、集合 72', () => {
        expect(getSearchRowHeights(true)).toEqual({ song: 64, collection: 72 });
    });

    it('竖屏保持原样：单曲 76、集合 84', () => {
        expect(getSearchRowHeights(false)).toEqual({ song: 76, collection: 84 });
    });

    it('矮视口的行高比竖屏小，但封面还放得下（单曲封面 48、集合封面 58）', () => {
        const short = getSearchRowHeights(true);
        expect(short.song).toBeGreaterThan(48);
        expect(short.collection).toBeGreaterThan(58);
    });
});

describe('SHORT_VIEWPORT_QUERY', () => {
    it('和 search.css 里的媒体查询是同一条 (max-height: 500px)', () => {
        expect(SHORT_VIEWPORT_QUERY).toBe('(max-height: 500px)');
    });
});
