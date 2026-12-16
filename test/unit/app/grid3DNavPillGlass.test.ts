import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// test/unit/app/grid3DNavPillGlass.test.ts
// 首页顶部标签栏的全透明玻璃：水滴/底槽/「最近播放」底色 alpha 近 0、
// 无 backdrop 雾面，只留恒 0.5px 极细发丝边与色散环；水滴滑动中胀到
// 屏幕溢出约 12px 上下大幅溢出（按祖先缩放补偿、几何直接动画、
// 不走 scale 拉厚描边，峰值钳 1.08），
// 溢出层 pointer-events-none 不挡上下内容。胶囊贴紧文字、热区靠伪元素。

const readSource = (relative: string): string =>
    readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const GRID3D = readSource('../../../src/library/suites/grid/home/Grid3D.tsx');
const SLIDING_TABS = readSource('../../../src/library/suites/grid/home/SlidingHomeTabs.tsx');
// 水滴视觉层已抽到共用 LiquidDroplet（与登录窗口横排平台行同一套），
// 视觉断言改指新文件，内容不弱化。
const DROPLET = readSource('../../../src/components/shared/LiquidDroplet.tsx');
// 弹簧与尺寸常量收在共用模型（与登录窗口横排平台行同一份），常量
// 断言改指模型文件，组件只断言引用。
const MODEL = readSource('../../../src/components/shared/liquidDropletModel.ts');

describe('顶部标签栏透明玻璃', () => {
    it('底槽底色 alpha 近 0 全透明，没有黑底/灰底/雾面', () => {
        expect(GRID3D).toContain('bg-white/[0.01] border-[0.5px] border-white/[0.14]');
        expect(GRID3D).toContain('bg-white/[0.02] border-[0.5px] border-black/[0.08]');
        expect(GRID3D).not.toContain('bg-black/40');
        expect(GRID3D).not.toContain('bg-white/[0.07]');
        expect(GRID3D).not.toContain('bg-white/[0.20]');
        // 底槽不挂 backdrop blur/saturate 雾面。
        expect(GRID3D).not.toContain('${navPillBg} backdrop-blur');
        expect(GRID3D).not.toContain('backdrop-saturate-150');
    });

    it('最近播放同套全透明（alpha 近 0、无雾面），不用 lg-chip 主题混色', () => {
        expect(GRID3D).toContain('bg-white/[0.015] border-[0.5px] border-white/[0.18] hover:bg-white/[0.05]');
        expect(GRID3D).toContain('bg-white/[0.03] border-[0.5px] border-black/[0.10] hover:bg-white/[0.08]');
        const recentLine = GRID3D.split('\n').find(line => line.includes('${navRecentPillBg}')) ?? '';
        expect(recentLine).not.toContain('backdrop-blur');
        expect(GRID3D).not.toContain("liquidGlassClass('chip')");
    });

    it('未选中文字提 alpha 保对比，底槽带继承的文字阴影', () => {
        expect(GRID3D).toContain('text-white/75 hover:text-white');
        expect(SLIDING_TABS).toContain('text-white/75 hover:text-white');
        expect(GRID3D).toContain("textShadow: isDaylight ? '0 1px 2px rgba(255, 255, 255, 0.55)' : '0 1px 3px rgba(0, 0, 0, 0.5)'");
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
        expect(MODEL).toContain('export const PILL_INSET_X_PX = 1;');
        expect(SLIDING_TABS).toContain('left: (button?.offsetLeft ?? 0) + PILL_INSET_X_PX');
        expect(SLIDING_TABS).toContain('width: Math.max((button?.offsetWidth ?? 0) - PILL_INSET_X_PX * 2, 0)');
        // 静止高 = 页签条高-4（上下各内缩 2px），measure 处刷新。
        expect(SLIDING_TABS).toContain('pillBaseHeight.set(containerHeight - 4);');
    });

    it('描边全是发丝线：底槽/最近播放 0.5px，水滴不用粗边框', () => {
        expect(GRID3D).not.toContain('bg-white/[0.07] border border');
        expect(GRID3D).not.toContain('bg-white/[0.09] border border');
        expect(GRID3D).not.toContain('bg-white/[0.20] border border');
        expect(GRID3D).not.toContain('bg-white/[0.30] border border');
        expect(DROPLET).toContain('inset 0 0 0 0.5px');
        expect(DROPLET).not.toContain('border: isDaylight');
    });

    it('水滴胀到屏幕溢出约 12px 大幅溢出，几何直动不走 scale，溢出不挡点按', () => {
        // 目标高按页签条真实高度与祖先缩放算（移动端 scale-90 高
        // 约 55.7、桌面 scale-100 高 57.0，屏幕溢出同约 12px，几何
        // 断言在 slidingHomeTabs 模型测试里）；measure 刷新膨胀目标。
        expect(SLIDING_TABS).toContain('pillPressHeight.set(pressPillHeightFor(containerHeight, ancestorScale));');
        expect(SLIDING_TABS).toContain('const ancestorScale = rectHeight > 0 ? rectHeight / containerHeight : 1;');
        // 膨胀峰值钳 1.08（阻尼 21 过冲约 9% 再兜底），峰值屏幕
        // 溢出约 13.3px，不再冲到旧桌面约 14.3px。
        expect(SLIDING_TABS).toContain('clampPillInflateForHeight(inflate)');
        expect(MODEL).toContain('damping: 21');
        expect(MODEL).toContain('export const PRESS_SCALE_X = 1.18;');
        // 高度/视觉宽度直接动画几何：两层共用 pillHeight/pillVisual*，
        // 不挂 scaleX/scaleY，0.5px 描边膨胀后不被拉厚。
        expect(SLIDING_TABS).not.toContain('scaleX:');
        expect(SLIDING_TABS).not.toContain('scaleY:');
        expect(DROPLET).not.toContain('scaleX:');
        expect(DROPLET).not.toContain('scaleY:');
        // 顶部把 pillHeight/pillVisualWidth 喂给共用层，两层共用同一组几何。
        expect(SLIDING_TABS).toContain('height={pillHeight}');
        expect(SLIDING_TABS).toContain('width={pillVisualWidth}');
        expect(DROPLET.match(/^\s+height,$/gm) ?? []).toHaveLength(2);
        expect(DROPLET.match(/^\s+width,$/gm) ?? []).toHaveLength(2);
        // 两层都 pointer-events-none：上下溢出部分不挡内容点击。
        expect(DROPLET.match(/top-1\/2 (?:z-20 )?pointer-events-none/g) ?? []).toHaveLength(2);
        // 横胶囊形状：膨胀宽走模型 pressPillVisualWidth（宽高比
        // 不低于 1.65，几何断言在 slidingHomeTabs 模型测试里），
        // 圆角走 dropletBorderRadius（静止 0.36 高、膨胀 0.30 高、
        // 明显小于半高），水滴层不再用 rounded-full 全圆角；两层
        // 与色散环/高光共用同一 borderRadius，端部曲率一致。
        expect(SLIDING_TABS).toContain('pressPillVisualWidth(width, pressHeight, inflate, stretch)');
        expect(MODEL).toContain('export const PRESS_PILL_MIN_ASPECT = 1.65;');
        expect(DROPLET).toContain('dropletBorderRadius(currentHeight, currentInflate)');
        expect(DROPLET).not.toContain('rounded-full');
        expect(DROPLET.match(/^\s+borderRadius,$/gm) ?? []).toHaveLength(4);
        expect(SLIDING_TABS).toContain('overflow-visible');
        expect(GRID3D).toContain('relative z-20 overflow-visible');
    });

    it('吸附中按下不卡住：按下同步作废吸附，完成只等位置/宽度', () => {
        expect(SLIDING_TABS).toContain('waitForSettlePosition(');
        expect(SLIDING_TABS).toContain('inflatePill(pressedGeometry, pressedKey)');
        // inflate 先 stopAnimations（清 animatingToRef、作废旧吸附回调）。
        const inflateBody = SLIDING_TABS.slice(SLIDING_TABS.indexOf('const inflatePill'));
        expect(inflateBody.indexOf('stopAnimations();')).toBeLessThan(inflateBody.indexOf('animate(pillInflate, 1'));
        // 膨胀走 pillInflate 驱动高度几何，横向走视觉宽度倍率。
        expect(inflateBody).toContain('animate(pillStretchX, PRESS_SCALE_X, SCALE_SPRING)');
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
        // 松手收缩走独立慢弹簧，不再用膨胀弹簧一下缩没；膨胀仍走
        // SCALE_SPRING（上一条 inflateBody 已断言）。
        expect(SLIDING_TABS).toContain('const spring = options?.slow ? TAP_DEFLATE_SPRING : DEFLATE_SPRING;');
        expect(SLIDING_TABS).toContain('const scaleSpring = options?.scaleSpring ?? DEFLATE_SPRING;');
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

    it('边缘极细发丝：只认一条 0.5px 色散环，底环减弱、不叠偏移高光线', () => {
        expect(DROPLET).toContain("padding: '0.5px'");
        expect(DROPLET).not.toContain("padding: '1px'");
        // 三层合并：删上下偏移高光线，底环同几何 alpha 压低作衬底，
        // 总视觉边缘约 0.5px，不再复合显约 1px。
        expect(DROPLET).not.toContain('inset 0 0.5px 0');
        expect(DROPLET).not.toContain('inset 0 -0.5px 0');
        expect(DROPLET).toContain('inset 0 0 0 0.5px rgba(0, 0, 0, 0.06)');
        expect(DROPLET).toContain('inset 0 0 0 0.5px rgba(255, 255, 255, 0.16)');
        // 静止色散环淡（0.15）、滑动中明显（0.35 处 0.75、满格 1）。
        expect(DROPLET).toContain('useTransform(inflate, [0, 0.35, 1], [0.15, 0.75, 1])');
        // 只钉底槽/最近播放的定义行（文件里别的控件高光不在此列）。
        const navLines = GRID3D.split('\n').filter(line => line.includes('bg-white/[0.0'));
        expect(navLines.length).toBeGreaterThanOrEqual(4);
        for (const line of navLines) {
            expect(line).not.toContain('inset_0_1px_0');
            expect(line).toContain('inset_0_0.5px_0');
        }
        // 色散颜色明显（深色红/紫 0.9、青 0.55），线条仍 0.5px。
        expect(DROPLET).toContain('rgba(255, 64, 96, 0.9)');
        expect(DROPLET).toContain('rgba(120, 90, 255, 0.9)');
        expect(DROPLET).toContain('rgba(64, 200, 255, 0.55)');
    });

    it('滑动水滴全透明：底色 alpha 近 0、无 backdrop blur/雾面，只留发丝边与色散高光', () => {
        expect(DROPLET).toContain("backgroundColor: isDaylight ? 'rgba(255, 255, 255, 0.008)' : 'rgba(255, 255, 255, 0.004)'");
        expect(DROPLET).not.toContain('blur(6px)');
        expect(DROPLET).not.toContain('saturate(1.6)');
        expect(DROPLET).not.toContain('WebkitBackdropFilter');
        expect(SLIDING_TABS).not.toContain('blur(6px)');
        // 发丝描边与细色散环保留，镜面高光压低不蒙雾。
        expect(DROPLET).toContain('inset 0 0 0 0.5px');
        expect(DROPLET).toContain("padding: '0.5px'");
        expect(DROPLET).not.toContain('rgba(255, 255, 255, 0.55), rgba(255, 255, 255, 0) 62%');
    });

    it('长标签选中倍率按实测字宽封顶：拖动与静止两处都走封顶公式，无裸调用绕过', () => {
        // 泡边离字 = px-3 的 12px 减胶囊内缩 1px；改内边距/内缩时
        // 这条与组件常量一起改，免得封顶几何悄悄漂移。
        expect(MODEL).toContain('export const PILL_EDGE_GAP_PX = 12 - PILL_INSET_X_PX;');
        expect(SLIDING_TABS).toContain('px-3 py-1 rounded-full');
        // 拖动直写与静止共用函数两处都传实测字宽 + 泡边距离。
        const capped = SLIDING_TABS.match(/slidingTabLabelScale\((?:weight|1), label\.offsetWidth, PILL_EDGE_GAP_PX\)/g) ?? [];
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
        // 拖动/动画/标签淡出中只记标记，不中途抢几何与标签。
        expect(roBody).toContain('if (dragRef.current || animatingToRef.current !== null || labelFadingRef.current)');
        expect(roBody).toContain('pendingRemeasureRef.current = true;');
        // 非拖动/非动画分支：先对齐胶囊，再按静止逻辑重刷保持下标
        // （安全网期间是落点、平时是当前页签，见 restingHoldIndex）。
        expect(roBody).toContain('const holdIndex = restingHoldIndex(activeIndex, awaitingIndex);');
        expect(roBody.indexOf('pillWidth.set(geometry.width);'))
            .toBeLessThan(roBody.indexOf('paintRestingLabelHighlight(holdIndex);'));
        // 静止 layout effect 与 RO 共用保持下标、首帧落位刷当前页签，
        // 三处共用同一函数，不各写一份倍率逻辑。
        const holdCalls = SLIDING_TABS.match(/paintRestingLabelHighlight\(holdIndex\);/g) ?? [];
        expect(holdCalls).toHaveLength(2);
        const activeCalls = SLIDING_TABS.match(/paintRestingLabelHighlight\(activeIndex\);/g) ?? [];
        expect(activeCalls).toHaveLength(1);
    });

    it('字重恒定单层：无双层交叉淡化，选中只靠字色与放大随覆盖连续变', () => {
        // 按钮 class 恒定基线色/字重，activeKey 翻转无一帧跳变。
        expect(SLIDING_TABS).not.toContain('isActive ? activeText');
        expect(SLIDING_TABS).toContain('font-medium whitespace-nowrap');
        // 双层淡化已删：无加粗层叠放、无两层 refs、无淡化模型函数
        // （中段重影发软）；标签只渲染一份文字。
        expect(SLIDING_TABS).not.toContain('absolute left-1/2 top-0 -translate-x-1/2');
        expect(SLIDING_TABS).not.toContain('baseLabelRefs');
        expect(SLIDING_TABS).not.toContain('boldLabelRefs');
        expect(SLIDING_TABS).not.toContain('paintLabelWeight');
        expect(MODEL).not.toContain('slidingTabLabelBoldOpacity');
        // 字色与放大仍随覆盖直写（连续性数值断言在 slidingHomeTabs 单测）。
        expect(SLIDING_TABS).toContain('label.style.color = slidingTabLabelColor(isDaylight, weight);');
        expect(SLIDING_TABS).toContain('label.style.color = slidingTabLabelColor(isDaylight, 1);');
    });

    it('停稳收尾同步落定最终样式，不先清 inline 等重渲染恢复闪一帧', () => {
        // 真机逐帧：停稳后约 0.2–0.3s 选中字一帧变小变暗。根因是
        // 位置动画完成回调先 clearLabelHighlight 同步清 DOM、再
        // setPillMoving(false) 排队渲染，浏览器先画清掉的基线一帧。
        expect(SLIDING_TABS).not.toContain('clearLabelHighlight');
        const settleStart = SLIDING_TABS.indexOf('void waitForSettlePosition({');
        const settleBody = SLIDING_TABS.slice(settleStart, SLIDING_TABS.indexOf('const retargetPositionAnimation', settleStart));
        // 完成回调里先同步刷静止满格、再清 moving，同帧落定；
        // 回调内没有任何清 inline 的写法。
        expect(settleBody.indexOf('paintRestingLabelHighlight(alignIndex);')).toBeGreaterThan(-1);
        expect(settleBody.indexOf('paintRestingLabelHighlight(alignIndex);'))
            .toBeLessThan(settleBody.indexOf('setPillMoving(false);'));
        expect(settleBody).not.toContain("style.color = ''");
        expect(settleBody).not.toContain("style.transform = ''");
        // calm 直接落位与当前页签离开滑动组同样同步刷静止态。
        expect(SLIDING_TABS).toContain('paintRestingLabelHighlight(-1);');
        expect(SLIDING_TABS).toContain('tabsRef.current.findIndex(tab => tab.key === (targetKey ?? activeKeyRef.current))');
    });

    it('安全网期间静止保持落点满格，无吸附收缩标签同步淡出（字闪二轮回归）', () => {
        // 问题一：轻点未选中松手等 click，滑动先停稳、click 没来时
        // 静止 effect 按旧 activeIndex 重刷，落点字一帧回落、旧字
        // 满格。松手起记 awaiting 落点，静止 effect 按
        // restingHoldIndex 保持落点；动画/收缩在跑时不抢覆盖绘制。
        expect(SLIDING_TABS).toContain('awaitingClickKeyRef.current = tabs.at(session.pressedIndex)?.key ?? null;');
        const restingStart = SLIDING_TABS.indexOf('// 停稳时泡内选中文字保持放大');
        const restingBody = SLIDING_TABS.slice(restingStart, SLIDING_TABS.indexOf('useEffect(() => () => {', restingStart));
        expect(restingBody).toContain('animatingToRef.current !== null');
        expect(restingBody).toContain('labelFadingRef.current');
        expect(restingBody).toContain('const holdIndex = restingHoldIndex(activeIndex, awaitingIndex);');
        expect(restingBody).toContain('paintRestingLabelHighlight(holdIndex);');
        expect(restingBody).not.toContain('paintRestingLabelHighlight(activeIndex);');
        // 保持的清除点：新位置动画（滑回/click 重定向/切页）、收回、
        // 新按下都清，滑回/切页由覆盖绘制连续过渡、不靠保持跳变。
        const clearCount = SLIDING_TABS.match(/awaitingClickKeyRef\.current = null;/g) ?? [];
        expect(clearCount.length).toBeGreaterThanOrEqual(4);
        // 问题二：当前页签不在组、按下预览取消/拖动取消无吸附时，
        // 收缩完成回调只清状态、静止 effect 一帧清字。改为标签随
        // 收缩同弹簧淡出（fadedLabelWeight），收完同帧刷静止全清
        // 再清 moving；calm 同步全清即时落定。
        const deflateStart = SLIDING_TABS.indexOf('const deflatePill = useCallback');
        const deflateBody = SLIDING_TABS.slice(deflateStart, SLIDING_TABS.indexOf('const settlePill = useCallback', deflateStart));
        expect(deflateBody).toContain('fadeLabelsToBaseline?: boolean;');
        expect(deflateBody).toContain('animate(labelFadeRef.current, 0, {');
        expect(deflateBody).toContain('onUpdate: (fade: number) => paintLabelHighlight(fadePill, fade),');
        expect(deflateBody.indexOf('paintRestingLabelHighlight(-1);'))
            .toBeLessThan(deflateBody.lastIndexOf('setPillMoving(false);'));
        expect(SLIDING_TABS).toContain('const weight = fadedLabelWeight(');
        // 三条无吸附路径都走淡出：组外收回、拖动无吸附目标、几何缺失。
        const fadeCalls = SLIDING_TABS.match(/deflatePill\(\{ fadeLabelsToBaseline: true \}\);/g) ?? [];
        expect(fadeCalls).toHaveLength(3);
    });

    it('calm 安全网期间外部/键盘切第三页签：落位前清保持，胶囊与满格同落第三页', () => {
        // 场景：calm 下轻点未选中页签 B 松手等 click（awaiting=B、
        // 胶囊停 B、静止保持 B 满格），click 到达前外部/键盘把
        // activeKey 切到第三页签 C。activeKey effect 走 settlePill
        // 落 C；非 calm 由 startPositionAnimation 清 awaiting，
        // calm 直接落位若不清，setPillMoving(false) 后的静止
        // effect 按 restingHoldIndex(C, B)=B 把满格刷回 B，胶囊在
        // C、满格字在 B，页签集合/尺寸变化还会把胶囊对齐回 B。
        // 故 calm 分支须在落位（写几何/刷静止/清 moving）之前
        // 先清 awaiting，之后 awaitingIndex=-1、保持下标即 C。
        expect(SLIDING_TABS).toContain('settlePill(geometry, activeKey, { spring: TAP_SLIDE_SPRING, scaleSpring: TAP_DEFLATE_SPRING })');
        const settleStart = SLIDING_TABS.indexOf('const settlePill = useCallback');
        const settleBody = SLIDING_TABS.slice(settleStart, SLIDING_TABS.indexOf('const restorePillAfterPress', settleStart));
        const calmStart = settleBody.indexOf('if (calm) {');
        const calmBody = settleBody.slice(calmStart, settleBody.indexOf('return;', calmStart));
        expect(calmBody).toContain('awaitingClickKeyRef.current = null;');
        expect(calmBody.indexOf('awaitingClickKeyRef.current = null;'))
            .toBeLessThan(calmBody.indexOf('pillLeft.set(geometry.left);'));
        expect(calmBody.indexOf('awaitingClickKeyRef.current = null;'))
            .toBeLessThan(calmBody.indexOf('paintRestingLabelHighlight('));
        expect(calmBody.indexOf('awaitingClickKeyRef.current = null;'))
            .toBeLessThan(calmBody.indexOf('setPillMoving(false);'));
    });

    it('真折射渐进增强：检测通过才挂 url() 置换，无高斯模糊分量不糊字', () => {
        expect(DROPLET).toContain('supportsSvgBackdropFilter(navigator.userAgent, cssSupportsUrl)');
        expect(DROPLET).toContain('<feDisplacementMap');
        expect(DROPLET).toContain('in="SourceGraphic"');
        expect(DROPLET).not.toContain('<feGaussianBlur');
        expect(DROPLET).toContain('backdropFilter: refraction ? `url(#${filterId})` : undefined');
        // 标签胶囊仍禁用真折射引擎，不重新挂 DockGlassLayer。
        expect(SLIDING_TABS).not.toContain('<DockGlassLayer');
    });
});
