// src/components/app/liquidGlass/liquidGlass.ts
// 黑色 Liquid Glass 表面的类名解析：样式本身在同目录的 liquidGlass.css 里，
// 这里只做“表面 → 类名”的纯映射，方便组件复用同一个名字、也方便单测钉住它。
// 不做开关：Liquid Glass 就是默认且唯一的外观，不新增存储键。

/** Liquid Glass 表面的种类：面板、强面板、卡片、胶囊、列表行、图标按钮。 */
export type LiquidGlassSurface = 'glass' | 'glassStrong' | 'card' | 'chip' | 'row' | 'iconButton';

/** 每个表面对应的基础类名（liquidGlass.css 里定义）。 */
export const LIQUID_GLASS_SURFACE_CLASSES: Record<LiquidGlassSurface, string> = {
    glass: 'lg-glass',
    glassStrong: 'lg-glass-strong',
    card: 'lg-card',
    chip: 'lg-chip',
    row: 'lg-row',
    iconButton: 'lg-icon-btn',
};

/** 按压反馈（active 时轻微缩小）：只加在可点的行、卡片、图标按钮上。 */
export const LIQUID_GLASS_PRESS_CLASS = 'lg-press';

/** 页面/页签切换时的入场动画（240ms 淡入上浮一次；降级动效时 CSS 里直接关掉）。 */
export const LIQUID_GLASS_PAGE_ENTER_CLASS = 'lg-page-enter';

/** 触摸目标：粗指针（触屏）下最小 44px，桌面指针下不改变尺寸。 */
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
