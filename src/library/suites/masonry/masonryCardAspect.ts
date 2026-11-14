// src/library/suites/masonry/masonryCardAspect.ts
// 瀑布流卡片封面的高宽比：按卡片 id 哈希固定取四个值之一，同一张卡每次渲染同一个形状，
// 列表顺序变了也不会 reshuffle；四个值里三个偏竖、一个偏横，列与列之间自然高低错落。

export const MASONRY_CARD_ASPECT_RATIOS: readonly string[] = ['3 / 4', '1 / 1', '4 / 5', '4 / 3'];

export const resolveMasonryCardAspectRatio = (id: string | number): string => {
    const text = String(id);
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i += 1) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return MASONRY_CARD_ASPECT_RATIOS[(hash >>> 0) % MASONRY_CARD_ASPECT_RATIOS.length] ?? '1 / 1';
};
