import { Suspense, lazy } from 'react';

// src/components/floating-player/DockGlassLayer.tsx
// Liquid Glass 试点（2026-12-12，Ma 确认复制）：播放胶囊、胶囊快捷行、面板 dock 按钮
// 共用的玻璃材质层。引擎文件在 src/components/liquid-glass/，原样复制自
// bilalgursen/liquid-glass（MIT，许可证在该目录 LICENSE），只通过 props 定制。
// 宿主保留原来的 CSS 玻璃（material-thick 等）：WebGL2 不可用时引擎不接管，
// 宿主外观不变；第一帧玻璃画好后引擎才让宿主放下自己的底色/边框/投影。
// reduced-motion 只冻结引擎的弹簧（swell/pull 本就关着），玻璃照常渲染。
// swell/pull 都关：胶囊和 dock 按钮的拖动、展开、悬停逻辑照旧，玻璃不跟指针拉扯。
// live 关：不逐帧重绘背景，歌词在玻璃后面动时折射画面靠滚动/尺寸变化刷新，
// 先保 iPhone 流畅，Ma 实测后再决定要不要开。
// slack 给快照四周留 32px 余量：宿主入场/悬停的 transform 位移在余量内
// 读的是同一张快照的正确偏移，不会折射错位画面，停稳后引擎自己重拍。
// 引擎懒加载：不进首屏 bootstrap 包，加载到之前宿主就是原来的 CSS 玻璃；
// chunk 加载失败（重新部署、网络抖动）就永久保持 CSS 玻璃，不白屏。

const GlassLayer = lazy(() => import('../liquid-glass/glass-layer')
    .then(module => ({ default: module.GlassLayer }))
    .catch(() => ({ default: () => <></> })));

const DOCK_GLASS_OPTICS = { saturation: 1.5 };

/** 试点玻璃层：放宿主的第一个子节点，宿主加 data-glass-host。 */
export const DockGlassLayer = ({ disabled = false }: { disabled?: boolean }) => (
    <Suspense fallback={null}>
        <GlassLayer
            material="clear"
            blur={3}
            swell={false}
            pull={false}
            live={false}
            disabled={disabled}
            slack={{ x: 32, y: 32 }}
            optics={DOCK_GLASS_OPTICS}
        />
    </Suspense>
);
