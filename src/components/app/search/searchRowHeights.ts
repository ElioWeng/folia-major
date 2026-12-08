// src/components/app/search/searchRowHeights.ts
// 搜索结果列表的行高按视口高度分两档。矮视口（手机横屏，约 390px 高）
// 下收紧，让列表一次露出三行以上；竖屏保持原样。
// 500px 这条线和 search.css 里同一条 (max-height: 500px) 的收紧规则
// 是同一条线，改一边要改另一边。

/** 矮视口的分界线：和 search.css 里的媒体查询是同一条。 */
export const SHORT_VIEWPORT_QUERY = '(max-height: 500px)';

/** 行高按视口高度分两档：矮视口收紧，竖屏保持原样。 */
export const getSearchRowHeights = (isShortViewport: boolean): { song: number; collection: number } => (
    isShortViewport ? { song: 64, collection: 72 } : { song: 76, collection: 84 }
);
