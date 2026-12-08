import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { getSearchHeaderCollapse } from '@/components/app/search/searchHeaderCollapse';

// test/unit/app/searchHeaderCollapse.test.ts
// 矮视口（手机横屏，约 390px 高）下搜索页的页眉随列表一起滚走：往上滑
// 时页眉滑出屏幕，空出来的高度让给列表。收起量 = 列表滚了多少，封顶
// 到页眉完全滑出（offsetTop + offsetHeight）。

describe('getSearchHeaderCollapse', () => {
    it('没滚时不收起', () => {
        expect(getSearchHeaderCollapse(0, 8, 111)).toBe(0);
    });

    it('滚多少收多少', () => {
        expect(getSearchHeaderCollapse(50, 8, 111)).toBe(50);
    });

    it('封顶到页眉完全滑出（offsetTop + offsetHeight），不多收', () => {
        expect(getSearchHeaderCollapse(200, 8, 111)).toBe(119);
        expect(getSearchHeaderCollapse(119, 8, 111)).toBe(119);
    });

    it('iOS 回弹时的负滚动位置不收起', () => {
        expect(getSearchHeaderCollapse(-30, 8, 111)).toBe(0);
    });

    it('页眉还没量出高度时不收起', () => {
        expect(getSearchHeaderCollapse(100, 0, 0)).toBe(0);
    });
});

describe('search.css 里页眉滚走的规则', () => {
    it('真读 search.css：矮视口媒体查询里有 transform + 负 margin-bottom 两条收起规则', () => {
        const cssPath = fileURLToPath(new URL('../../../src/components/app/search/search.css', import.meta.url));
        // 先去注释：注释里会逐字提到这条规则，带注释匹配会命中注释而不是规则本身。
        const css = readFileSync(cssPath, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        const mediaAt = css.indexOf('@media (max-height: 500px)');
        expect(mediaAt).toBeGreaterThanOrEqual(0);
        const transformAt = css.indexOf('transform: translateY(calc(-1 * var(--search-header-collapse, 0px)))', mediaAt);
        const marginAt = css.indexOf('margin-bottom: calc(-1 * var(--search-header-collapse, 0px))', mediaAt);
        expect(transformAt).toBeGreaterThan(mediaAt);
        expect(marginAt).toBeGreaterThan(mediaAt);
    });
});
