import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SHORT_VIEWPORT_QUERY, getSearchRowHeights } from '@/components/app/search/searchRowHeights';

// test/unit/app/searchRowHeights.test.ts
// 矮视口（手机横屏，约 390px 高）下搜索结果列表的行高收一档，让列表
// 一次露出多行；竖屏保持原样。500px 这条线要和 search.css 里的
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

    it('真读 search.css：只改一边时这里失败，行高档位和页眉收紧规则不同步', () => {
        const cssPath = fileURLToPath(new URL('../../../src/components/app/search/search.css', import.meta.url));
        const css = readFileSync(cssPath, 'utf8');
        const matches = Array.from(css.matchAll(/@media\s*\(max-height:\s*(\d+)px\)/g));
        expect(matches).toHaveLength(1);
        expect(`(max-height: ${matches[0][1]}px)`).toBe(SHORT_VIEWPORT_QUERY);
    });

    it('真读 search.css：底部净空封顶值是 72px，class 挂钩和 CSS 封顶值连起来验', () => {
        const cssPath = fileURLToPath(new URL('../../../src/components/app/search/search.css', import.meta.url));
        // 先去注释：注释里会逐字提到这条规则，带注释匹配会命中注释而不是规则本身。
        const css = readFileSync(cssPath, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        const match = css.match(/\.search-bottom-clearance\s*\{[^}]*max-height:\s*(\d+)px/);
        expect(match).not.toBeNull();
        expect(match![1]).toBe('72');
    });
});
