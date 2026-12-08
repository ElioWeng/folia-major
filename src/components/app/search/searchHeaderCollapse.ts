// src/components/app/search/searchHeaderCollapse.ts
// 搜索页矮视口（手机横屏，约 390px 高）下页眉随列表一起滚走：往上滑时
// 页眉滑出屏幕，空出来的高度让给列表，越滑露出来的歌越多。
// 收起量 = 列表滚了多少，封顶到页眉完全滑出屏幕（offsetTop + offsetHeight）：
// 页眉底边要顶到 section 顶沿才算完全收起，只封顶到 offsetHeight 会在
// 顶部留一条页眉底边（padding-top 那一段）。

/** 页眉收起量：列表滚了多少就收多少，封顶到页眉完全滑出屏幕。 */
export const getSearchHeaderCollapse = (scrollTop: number, headerTop: number, headerHeight: number): number => (
    Math.max(0, Math.min(scrollTop, headerTop + headerHeight))
);
