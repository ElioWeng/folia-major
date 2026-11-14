import { describe, expect, it } from 'vitest';
import { MASONRY_CARD_ASPECT_RATIOS, resolveMasonryCardAspectRatio } from '@/library/suites/masonry/masonryCardAspect';

// test/unit/library/suites/masonryCardAspect.test.ts
// 瀑布流卡片封面的高宽比：按卡片 id 哈希固定取值——同一张卡每次同一个形状，顺序变了也不 reshuffle；
// 取值只在四个值里，四个值在足够多的卡片上都会出现（列与列之间才高低错落）。

describe('masonry card aspect ratio', () => {
    it('is stable for the same card id', () => {
        for (const id of ['all-songs', 'playlist-1', 42, 'navidrome-album-xyz']) {
            expect(resolveMasonryCardAspectRatio(id)).toBe(resolveMasonryCardAspectRatio(id));
        }
    });

    it('only returns one of the four ratios, and all four show up across many cards', () => {
        const seen = new Set<string>();
        for (let i = 0; i < 200; i += 1) {
            const ratio = resolveMasonryCardAspectRatio(`card-${i}`);
            expect(MASONRY_CARD_ASPECT_RATIOS).toContain(ratio);
            seen.add(ratio);
        }
        expect([...seen].sort()).toEqual([...MASONRY_CARD_ASPECT_RATIOS].sort());
    });

    it('does not collapse to one shape for ids that only differ in a trailing number', () => {
        const ratios = new Set(Array.from({ length: 20 }, (_, i) => resolveMasonryCardAspectRatio(`album-${i}`)));
        expect(ratios.size).toBeGreaterThan(1);
    });
});
