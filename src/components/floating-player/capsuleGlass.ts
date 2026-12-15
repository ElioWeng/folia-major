import type { CSSProperties } from 'react';
import { panelEdgeColor } from '../panelTab/shell/panelTheme';

// src/components/floating-player/capsuleGlass.ts
// 进度条胶囊周围那几样浮在歌词上的东西共用的一层玻璃：换按钮的浮层、上方的浮动命令、
// 「放到进度条上？」提议条、歌曲笔记小签。现状：胶囊本体已改 bottomDock.css 的
// .dock-liquid-glass（6be1304），这里仍是 material-thick，两边不再是同一档底色/模糊；
// 边沿是播放页面板那条 1px 线，投影同一档。
// 形状（胶囊还是圆角块）各自定，这里只管表面。

/** 表面的底色和模糊：material-thick（iOS 27 Phase 2，明暗由 data-theme 定，
 * 不再按 isDaylight 分两支）。与胶囊本体的 .dock-liquid-glass 不同档，见文件头。 */
export const capsuleGlassClass = () => (
    'material-thick'
);

/** 投影和边沿：边沿画在阴影里，和播放页面板一样不占布局。文字跟歌曲主题色。 */
export const capsuleGlassStyle = (isDaylight: boolean): CSSProperties => ({
    boxShadow: `0 25px 50px -12px rgba(0, 0, 0, 0.25), 0 0 0 1px ${panelEdgeColor(isDaylight)}`,
    color: 'var(--text-primary)',
});
