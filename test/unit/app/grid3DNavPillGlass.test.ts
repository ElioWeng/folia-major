import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// test/unit/app/grid3DNavPillGlass.test.ts
// 首页顶部标签栏的透明玻璃：底槽与「最近播放」不要黑底（真机反馈底槽
// 太黑、最近播放比底槽更黑），走极低 alpha 白 + 高光描边透出背景；
// 胶囊边框贴紧文字（内边距收紧、玻璃泡几何内缩），热区靠伪元素保留。

const readSource = (relative: string): string =>
    readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const GRID3D = readSource('../../../src/library/suites/grid/home/Grid3D.tsx');
const SLIDING_TABS = readSource('../../../src/library/suites/grid/home/SlidingHomeTabs.tsx');

describe('顶部标签栏透明玻璃', () => {
    it('底槽是极低 alpha 白玻璃，没有黑底', () => {
        expect(GRID3D).toContain('bg-white/[0.07] border-[0.5px] border-white/[0.18]');
        expect(GRID3D).toContain('bg-white/[0.20] border-[0.5px] border-black/[0.08]');
        expect(GRID3D).not.toContain('bg-black/40');
        expect(GRID3D).not.toContain('bg-black/[0.08]');
        expect(GRID3D).toContain('backdrop-blur-xl backdrop-saturate-150');
    });

    it('最近播放同套透明玻璃，不用 lg-chip 的主题底色混色', () => {
        expect(GRID3D).toContain('bg-white/[0.09] border-[0.5px] border-white/[0.24] hover:bg-white/[0.16]');
        expect(GRID3D).toContain('bg-white/[0.30] border-[0.5px] border-black/[0.10] hover:bg-white/[0.45]');
        expect(GRID3D).not.toContain("liquidGlassClass('chip')");
    });

    it('未选中文字提 alpha 保对比，底槽带继承的文字阴影', () => {
        expect(GRID3D).toContain('text-white/75 hover:text-white');
        expect(SLIDING_TABS).toContain('text-white/75 hover:text-white');
        expect(GRID3D).toContain("textShadow: isDaylight ? '0 1px 2px rgba(255, 255, 255, 0.45)' : '0 1px 3px rgba(0, 0, 0, 0.45)'");
    });

    it('胶囊贴紧文字：内边距与底槽收紧，热区靠伪元素纵向扩', () => {
        expect(SLIDING_TABS).toContain('px-3 py-1 rounded-full');
        expect(GRID3D).toContain('p-0.5 rounded-full');
        expect(GRID3D).not.toContain('px-4 py-1.5');
        expect(SLIDING_TABS).not.toContain('px-4 py-1.5');
        expect(GRID3D).toContain("before:-inset-y-2 before:inset-x-0 before:content-['']");
        expect(SLIDING_TABS).toContain("before:-inset-y-2 before:inset-x-0 before:content-['']");
    });

    it('玻璃泡几何在 measure 处内缩，吸附与覆盖按内缩几何走', () => {
        expect(SLIDING_TABS).toContain('const PILL_INSET_X_PX = 1;');
        expect(SLIDING_TABS).toContain('left: (button?.offsetLeft ?? 0) + PILL_INSET_X_PX');
        expect(SLIDING_TABS).toContain('width: Math.max((button?.offsetWidth ?? 0) - PILL_INSET_X_PX * 2, 0)');
        expect(SLIDING_TABS).toContain('inset-y-[2px]');
    });

    it('描边全是发丝线：底槽/最近播放 0.5px，水滴不用粗边框', () => {
        expect(GRID3D).not.toContain('bg-white/[0.07] border border');
        expect(GRID3D).not.toContain('bg-white/[0.09] border border');
        expect(GRID3D).not.toContain('bg-white/[0.20] border border');
        expect(GRID3D).not.toContain('bg-white/[0.30] border border');
        expect(SLIDING_TABS).toContain('inset 0 0 0 0.5px');
        expect(SLIDING_TABS).not.toContain('border: isDaylight');
    });

    it('水滴按下膨胀溢出底槽，容器与底槽都不裁剪', () => {
        // 纵向倍率按页签条真实高度算（移动端 1.75、桌面 1.625，上下
        // 各溢出底槽约 3px，几何断言在 slidingHomeTabs 模型测试里）。
        expect(SLIDING_TABS).toContain('pressScaleYFor(container.offsetHeight)');
        expect(SLIDING_TABS).not.toContain('PRESS_SCALE_Y = 1.42');
        expect(SLIDING_TABS).toContain('overflow-visible');
        expect(GRID3D).toContain('relative z-20 overflow-visible');
    });

    it('吸附中按下不卡住：按下同步作废吸附，完成只等位置/宽度', () => {
        expect(SLIDING_TABS).toContain('waitForSettlePosition(');
        expect(SLIDING_TABS).toContain('inflatePill(pressedGeometry, pressScaleY, pressedKey)');
        // inflate 先 stopAnimations（清 animatingToRef、作废旧吸附回调）。
        const inflateBody = SLIDING_TABS.slice(SLIDING_TABS.indexOf('const inflatePill'));
        expect(inflateBody.indexOf('stopAnimations();')).toBeLessThan(inflateBody.indexOf('animate(pillScaleY'));
    });

    it('轻点未选中页签水滴缓慢滑过去：按下不瞬移落点，打断带速度继续', () => {
        // 滑动分支走位置动画（慢弹簧），只有原地膨胀分支直写落点几何；
        // 打断旧滑动前先捕获当前速度，连续快速点从半路继续。
        const inflateBody = SLIDING_TABS.slice(
            SLIDING_TABS.indexOf('const inflatePill'),
            SLIDING_TABS.indexOf('const deflatePill'),
        );
        expect(inflateBody).toContain("disposition === 'slide'");
        expect(inflateBody).toContain('startPositionAnimation(geometry, pressedKey, TAP_SLIDE_SPRING, velocity)');
        expect(inflateBody.indexOf('pillLeft.getVelocity()'))
            .toBeLessThan(inflateBody.indexOf('stopAnimations();'));
        // click 切页后 effect 见 animatingTo 已是目标，不重复驱动滑动，
        // 只把位置动画重定向到加粗后的新几何（见下一条）；
        // 键盘/外部切换走同一慢弹簧、膨胀同款慢收（打断轻点慢收缩
        // 时不一下塌完），拖动吸附仍是默认快弹簧。
        expect(SLIDING_TABS).toContain('retargetPositionAnimation(geometry, activeKey);');
        expect(SLIDING_TABS).toContain('settlePill(geometry, activeKey, { spring: TAP_SLIDE_SPRING, scaleSpring: TAP_DEFLATE_SPRING })');
        expect(SLIDING_TABS).toContain('settlePill(geometry, targetKey);');
    });

    it('轻点滑动目标是 click 前快照：切页加粗撑宽后只重定向位置，不停慢收缩', () => {
        // 按下启动的滑动瞄的是未加粗几何；click 切页后选中字加粗撑宽
        // （英文/越南文差 1–4px），不重定向的话停稳重测对齐瞬间跳。
        // 重定向只停旧位置/宽度动画、递增 token 作废其完成回调，带
        // 当前速度沿用原段弹簧继续滑；绝不走 stopAnimations，那会
        // 连带停掉松手后的慢收缩、膨胀悬空。
        const retargetBody = SLIDING_TABS.slice(
            SLIDING_TABS.indexOf('const retargetPositionAnimation'),
            SLIDING_TABS.indexOf('const inflatePill'),
        );
        expect(retargetBody).toContain('settlePositionRef.current.forEach(controls => controls.stop());');
        expect(retargetBody).toContain('animationTokenRef.current += 1;');
        expect(retargetBody).toContain('startPositionAnimation(geometry, targetKey, positionSpringRef.current, velocity)');
        expect(retargetBody).not.toContain('stopAnimations();');
        expect(retargetBody).not.toContain('pressControlsRef');
        expect(retargetBody).not.toContain('settleScaleRef');
        // 打断前先捕获当前速度、目标没变就不重启原段。
        expect(retargetBody.indexOf('pillLeft.getVelocity()'))
            .toBeLessThan(retargetBody.indexOf('animationTokenRef.current += 1;'));
        expect(retargetBody).toContain('Math.abs(target.left - geometry.left) < 0.5');
        // 位置动画启动时记下目标几何与弹簧，重定向与停稳都据此判断。
        expect(SLIDING_TABS).toContain('positionTargetRef.current = geometry;');
        expect(SLIDING_TABS).toContain('positionSpringRef.current = spring;');
    });

    it('按下看落点：disabled 不膨胀不建 session，水滴落在按下的页签', () => {
        expect(SLIDING_TABS).toContain("pressDisposition(pressedIndex, geometries) === 'ignore'");
        expect(SLIDING_TABS).toContain('data-sliding-tab-index={index}');
        expect(SLIDING_TABS).toContain('restorePillAfterPress');
    });

    it('色散环按下厚度不超过约 1px', () => {
        expect(SLIDING_TABS).toContain("padding: '0.5px'");
        expect(SLIDING_TABS).not.toContain("padding: '1px'");
    });

    it('滑动水滴全透明：底色 alpha 近 0、无 backdrop blur/雾面，只留发丝边与色散高光', () => {
        expect(SLIDING_TABS).toContain("backgroundColor: isDaylight ? 'rgba(255, 255, 255, 0.02)' : 'rgba(255, 255, 255, 0.01)'");
        expect(SLIDING_TABS).not.toContain('blur(6px)');
        expect(SLIDING_TABS).not.toContain('saturate(1.6)');
        expect(SLIDING_TABS).not.toContain('WebkitBackdropFilter');
        // 发丝描边与细色散环保留，镜面高光压低不蒙雾。
        expect(SLIDING_TABS).toContain('inset 0 0 0 0.5px');
        expect(SLIDING_TABS).toContain("padding: '0.5px'");
        expect(SLIDING_TABS).not.toContain('rgba(255, 255, 255, 0.55), rgba(255, 255, 255, 0) 62%');
    });

    it('长标签选中倍率按实测字宽封顶：拖动与静止两处都走封顶公式，无裸调用绕过', () => {
        // 泡边离字 = px-3 的 12px 减胶囊内缩 1px；改内边距/内缩时
        // 这条与组件常量一起改，免得封顶几何悄悄漂移。
        expect(SLIDING_TABS).toContain('const LABEL_PILL_EDGE_GAP_PX = 12 - PILL_INSET_X_PX;');
        expect(SLIDING_TABS).toContain('px-3 py-1 rounded-full');
        // 拖动直写与静止共用函数两处都传实测字宽 + 泡边距离。
        const capped = SLIDING_TABS.match(/slidingTabLabelScale\((?:weight|1), label\.offsetWidth, LABEL_PILL_EDGE_GAP_PX\)/g) ?? [];
        expect(capped).toHaveLength(2);
        // 没有不带字宽的裸调用（那会绕过封顶、长标签溢出泡边）。
        expect(SLIDING_TABS).not.toContain('slidingTabLabelScale(weight)');
        expect(SLIDING_TABS).not.toContain('slidingTabLabelScale(1)');
    });

    it('静止倍率随尺寸重测：ResizeObserver 非拖动/非动画分支对齐胶囊后重刷', () => {
        // 旋转跨 md 断点字号 12→14、字体加载都会改字宽，静止 layout
        // effect 不重跑；RO 只对齐胶囊不重刷倍率的话，旧封顶倍率配新
        // 字宽会让长标签越过泡边（审查实测约 1.83px）。
        const roStart = SLIDING_TABS.indexOf('new ResizeObserver');
        const roBody = SLIDING_TABS.slice(roStart, SLIDING_TABS.indexOf('observer.observe(container);', roStart));
        // 拖动/动画中只记标记，不中途抢几何与标签。
        expect(roBody).toContain('if (dragRef.current || animatingToRef.current !== null)');
        expect(roBody).toContain('pendingRemeasureRef.current = true;');
        // 非拖动/非动画分支：先对齐胶囊，再按静止逻辑重刷当前标签。
        expect(roBody.indexOf('pillWidth.set(geometry.width);'))
            .toBeLessThan(roBody.indexOf('paintRestingLabelHighlight(activeIndex);'));
        // 静止 layout effect 与 RO 共用同一函数，不各写一份倍率逻辑。
        const calls = SLIDING_TABS.match(/paintRestingLabelHighlight\(activeIndex\);/g) ?? [];
        expect(calls).toHaveLength(2);
    });

    it('真折射渐进增强：检测通过才挂 url() 置换，无高斯模糊分量不糊字', () => {
        expect(SLIDING_TABS).toContain('supportsSvgBackdropFilter(navigator.userAgent, cssSupportsUrl)');
        expect(SLIDING_TABS).toContain('<feDisplacementMap');
        expect(SLIDING_TABS).toContain('in="SourceGraphic"');
        expect(SLIDING_TABS).not.toContain('<feGaussianBlur');
        expect(SLIDING_TABS).toContain('backdropFilter: refraction ? `url(#${filterId})` : undefined');
        // 标签胶囊仍禁用真折射引擎，不重新挂 DockGlassLayer。
        expect(SLIDING_TABS).not.toContain('<DockGlassLayer');
    });
});
