// src/library/suites/masonry/masonryPageSize.ts
// 瀑布流 PgDn / PgUp 的步长：焦点按 DOM 顺序走，CSS columns 里就是同一列自上而下，
// 所以一页约等于一屏高度里同一列能放下的卡片数。卡片高随列宽变（断点 2–5 列），取中间估算：
// 四档高宽比的平均高宽比约 1.08（见 masonryCardAspect.ts），典型列宽约 240px 时封面约 260px，
// 再加标题区约 72px 与卡片间距 12px，约 340px。不必精确——PgDn 只需约一屏；
// 但不能像以前那样用 240 做除数再固定减 1：商只有 2–3 时，减 1 会把一页砍成半页
// （560 高度时只移 1 张），所以用四舍五入、不减。

export const MASONRY_ESTIMATED_CARD_HEIGHT_PX = 340;

export const resolveMasonryPageSize = (regionHeight: number): number => (
    Math.max(1, Math.round(regionHeight / MASONRY_ESTIMATED_CARD_HEIGHT_PX))
);
