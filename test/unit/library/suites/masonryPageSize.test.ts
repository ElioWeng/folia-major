import { describe, expect, it } from 'vitest';
import { MASONRY_ESTIMATED_CARD_HEIGHT_PX, resolveMasonryPageSize } from '@/library/suites/masonry/masonryPageSize';

// test/unit/library/suites/masonryPageSize.test.ts
// 瀑布流翻页步长（2026-11-14 审查低-3）：一页约等于一屏高度里同一列的卡片数。
// 旧公式 floor(height / 240) - 1 在商只有 2–3 时把一页砍成半页（560 高度只移 1 张）。
describe('resolveMasonryPageSize', () => {
    it('estimates the card height from the four aspect ratios plus the title block', () => {
        expect(MASONRY_ESTIMATED_CARD_HEIGHT_PX).toBe(340);
    });

    it.each([
        [560, 2],
        [700, 2],
        [900, 3],
        [1000, 3],
        [100, 1],
        [0, 1],
    ])('regionHeight=%s → %s cards per page', (regionHeight, expected) => {
        expect(resolveMasonryPageSize(regionHeight)).toBe(expected);
    });
});
