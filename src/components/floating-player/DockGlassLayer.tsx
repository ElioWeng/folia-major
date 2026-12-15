import { Suspense, lazy, useMemo } from 'react';
import type { GlassOptics } from '../liquid-glass/glass-layer';

// src/components/floating-player/DockGlassLayer.tsx
// Liquid Glass 真折射引擎的接入层。注意：当前没有调用方——顶部标签胶囊真机
// 停稳发白（1992a64），底部 dock（播放胶囊/快捷行/面板按钮）随后一并改用
// bottomDock.css 的 .dock-liquid-glass CSS 透明玻璃。文件保留作回滚/再评估，
// 重新挂引擎前先在真机验证不发白。引擎文件在 src/components/liquid-glass/，原样复制自
// bilalgursen/liquid-glass（MIT，许可证在该目录 LICENSE），只通过 props 定制。
// 宿主保留原来的 CSS 玻璃（material-thick 等）：WebGL2 不可用时引擎不接管，
// 宿主外观不变；第一帧玻璃画好后引擎才让宿主放下自己的底色/边框/投影。
// reduced-motion 只冻结引擎的弹簧（swell/pull 本就关着），玻璃照常渲染。
// swell/pull 都关：宿主的拖动、展开、悬停逻辑照旧，玻璃不跟指针拉扯。
// live 关：不逐帧重绘背景，宿主后面的内容动时折射画面靠滚动/尺寸变化刷新，
// 先保 iPhone 流畅，真机实测后再决定要不要开。
// slack 给快照四周留 32px 余量：宿主入场/悬停的 transform 位移在余量内
// 读的是同一张快照的正确偏移，不会折射错位画面，停稳后引擎自己重拍。
// 引擎懒加载：不进首屏 bootstrap 包，加载到之前宿主就是原来的 CSS 玻璃；
// chunk 加载失败（重新部署、网络抖动）就永久保持 CSS 玻璃，不白屏。

const GlassLayer = lazy(() => import('../liquid-glass/glass-layer')
    .then(module => ({ default: module.GlassLayer }))
    .catch(() => ({ default: () => <></> })));

const DOCK_GLASS_OPTICS = { saturation: 1.5 };

type DockGlassLayerProps = {
    disabled?: boolean;
    /**
     * tint 覆盖比例（0 = 全透明、1 = 实色，引擎默认 0.6）。宿主想要
     * iOS 式透明折射时传小值；不传保持试点原样。当前没有调用方传它。
     */
    tint?: number;
    /** 霜化模糊 px（默认 3）。 */
    blur?: number;
    /** 额外光学微调（高光描边、折射强度等），与试点默认饱和度合并。 */
    optics?: GlassOptics;
};

/** 玻璃层（当前无调用方，见文件头）：重新挂时放宿主的第一个子节点，宿主加 data-glass-host。 */
export const DockGlassLayer = ({ disabled = false, tint, blur = 3, optics }: DockGlassLayerProps) => {
    // optics 身份必须稳定：引擎 useEffect 依赖它变化就 wake 重绘，
    // 每渲染新建合并对象会让调用方跟着逐帧重绘（原先播放胶囊/快捷行/面板按钮
    // 都挂过，现在已改 CSS 玻璃）。没传 optics 直接用模块常量，传了才合并并记住。
    const mergedOptics = useMemo(
        () => (optics ? { ...DOCK_GLASS_OPTICS, ...optics } : DOCK_GLASS_OPTICS),
        [optics],
    );
    return (
        <Suspense fallback={null}>
            <GlassLayer
                material="clear"
                tint={tint}
                blur={blur}
                swell={false}
                pull={false}
                live={false}
                disabled={disabled}
                slack={{ x: 32, y: 32 }}
                optics={mergedOptics}
            />
        </Suspense>
    );
};
