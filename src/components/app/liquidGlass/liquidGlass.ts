// src/components/app/liquidGlass/liquidGlass.ts
// 黑色 Liquid Glass 表面的类名解析：样式本身在同目录的 liquidGlass.css 里，
// 这里只做“表面 → 类名”的纯映射，方便组件复用同一个名字、也方便单测钉住它。
// 不做开关：Liquid Glass 就是默认且唯一的外观，不新增存储键。
// 只有真正被套用的表面才进这个表（glass/card 曾只定义不用，已删掉；要用时
// 再把表面与 CSS 规则一起加回来，不要只加一边）。

/** Liquid Glass 表面的种类：强面板、胶囊、列表行、图标按钮。 */
export type LiquidGlassSurface = 'glassStrong' | 'chip' | 'row' | 'iconButton';

/** 每个表面对应的基础类名（liquidGlass.css 里定义）。 */
export const LIQUID_GLASS_SURFACE_CLASSES: Record<LiquidGlassSurface, string> = {
    glassStrong: 'lg-glass-strong',
    chip: 'lg-chip',
    row: 'lg-row',
    iconButton: 'lg-icon-btn',
};

/** 强玻璃面（弹窗、设置窗、曲库工作窗）：类名单一事实源，调用处不要手写字符串。 */
export const LIQUID_GLASS_GLASS_STRONG_CLASS = 'lg-glass-strong';

/** 搜索页安全区内边距：类名单一事实源，调用处不要手写字符串。 */
export const LIQUID_GLASS_SAFE_TOP_PAD_CLASS = 'lg-safe-top-pad';
export const LIQUID_GLASS_SAFE_BOTTOM_PAD_CLASS = 'lg-safe-bottom-pad';

/** 按压反馈（active 时轻微缩小）：只加在可点的行、卡片、图标按钮上。 */
export const LIQUID_GLASS_PRESS_CLASS = 'lg-press';

/** 页面/页签切换时的入场动画（240ms 淡入上浮一次；降级动效时 CSS 里直接关掉）。 */
export const LIQUID_GLASS_PAGE_ENTER_CLASS = 'lg-page-enter';

/**
 * 触摸目标：粗指针（触屏）下最小 44px，桌面指针下不改变尺寸。
 * 只加在布局能吃下 44px 的独立控件上（页签、翻页按钮等）；不要加在行内 28px
 * 小图标按钮上——min-height/min-width 会把按钮和整行都撑大（行本身才是触摸目标）。
 */
export const LIQUID_GLASS_TOUCH_CLASS = 'lg-touch';

/** 播放器胶囊的安全区：底部抬起 env(safe-area-inset-bottom)，桌面为 0。 */
export const LIQUID_GLASS_PLAYER_BAR_CLASS = 'lg-player-bar';

/**
 * 解析一个表面的类名。`press` 为 true 时追加按压反馈；不需要时不加，
 * 避免给整行列表、整张卡片都挂上 active 缩放。
 */
export const liquidGlassClass = (surface: LiquidGlassSurface, options?: { press?: boolean }): string => {
    const base = LIQUID_GLASS_SURFACE_CLASSES[surface];
    return options?.press ? `${base} ${LIQUID_GLASS_PRESS_CLASS}` : base;
};
