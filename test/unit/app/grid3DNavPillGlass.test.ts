import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// test/unit/app/grid3DNavPillGlass.test.ts
// 首页顶部标签栏的液态玻璃：水滴/底槽/「最近播放」全透明（底色
// alpha 近 0、底槽带镜面高光渐变与色散细边）、无 backdrop 雾面，
// 只留恒 0.5px 极细发丝边与色散环；水滴缩小（滑动中胀到屏幕
// 溢出约 6px，几何直接动画、不走 scale 拉厚描边，峰值钳 1.08），
// 静止/膨胀都留边距不贴字，溢出层 pointer-events-none 不挡上下
// 内容。顶部列表整体放大（底槽 p-1、按钮 text-sm/md:text-base
// py-1.5），圆形水滴轮廓，热区靠伪元素纵向扩；整排自然宽超
// 可用宽时自适应缩放兜底入屏（不超不缩）；按压/拖动整排底槽
// 连同所有页签一起放大 1.06（中心锚定、与自适应缩小相乘、
// 松手柔和缩回，键盘/外部/reduced-motion 不放大）。

const readSource = (relative: string): string =>
    readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const GRID3D = readSource('../../../src/library/suites/grid/home/Grid3D.tsx');
const SLIDING_TABS = readSource('../../../src/library/suites/grid/home/SlidingHomeTabs.tsx');
// 水滴视觉层在共用 LiquidDroplet，视觉断言指它，内容不弱化。
const DROPLET = readSource('../../../src/components/shared/LiquidDroplet.tsx');
// 弹簧与尺寸常量收在模型文件，常量断言指模型，组件只断言引用。
const MODEL = readSource('../../../src/components/shared/liquidDropletModel.ts');

describe('顶部标签栏透明玻璃', () => {
    it('底槽液态玻璃全透明：高光渐变 alpha 近 0 + 0.5px 色散细边，没有黑底/灰底/雾面', () => {
        // 日光/深色两套：渐变底色最高 alpha 0.08/0.05（左上镜面
        // 高光斜扫、其余近乎无色），0.5px 发丝描边，上高光/下紫
        // 光/左右红青色散全是 inset 0.5px 细线不加粗。
        expect(GRID3D).toContain('bg-[linear-gradient(120deg,rgba(255,255,255,0.08),rgba(255,255,255,0.01)_42%,rgba(255,255,255,0.04)_78%,rgba(255,255,255,0.005))] border-[0.5px] border-black/[0.10]');
        expect(GRID3D).toContain('bg-[linear-gradient(120deg,rgba(255,255,255,0.05),rgba(255,255,255,0.005)_42%,rgba(255,255,255,0.025)_78%,rgba(255,255,255,0.002))] border-[0.5px] border-white/[0.18]');
        expect(GRID3D).toContain('inset_0_0.5px_0_rgba(255,255,255,0.55)');
        expect(GRID3D).toContain('inset_0_-0.5px_0_rgba(120,90,255,0.12)');
        expect(GRID3D).toContain('inset_0.5px_0_0_rgba(255,64,96,0.10)');
        expect(GRID3D).toContain('inset_-0.5px_0_0_rgba(64,200,255,0.12)');
        expect(GRID3D).toContain('inset_0_0.5px_0_rgba(255,255,255,0.28)');
        expect(GRID3D).toContain('inset_0_-0.5px_0_rgba(120,90,255,0.18)');
        expect(GRID3D).toContain('inset_0.5px_0_0_rgba(255,64,96,0.14)');
        expect(GRID3D).toContain('inset_-0.5px_0_0_rgba(64,200,255,0.16)');
        // 不停稳变白：底槽没有高 alpha 白底。
        expect(GRID3D).not.toContain('bg-white/[0.20] border-[0.5px]');
        expect(GRID3D).not.toContain('bg-white/40 border-[0.5px]');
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

    it('顶部列表整体放大：底槽去缩放 p-1，按钮字号内边距放大，热区靠伪元素纵向扩', () => {
        // 页签 / extraTabs / Stage / 最近播放同一套放大尺寸；
        // 移动端 px-2.5（390px 屏估算基线约 348px、加 Lattice
        // 约 32px 合约 380px，可用宽约 382px 都不缩；px-3 加
        // Lattice 约 408px、px-3.5 基线约 396px 都更宽，估算见
        // Grid3D 底槽注释），md 起 px-4。超可用宽的组合由自适应
        // 缩放兜底（下一条）。
        expect(SLIDING_TABS).toContain('px-2.5 md:px-4 py-1.5 rounded-full text-sm md:text-base');
        expect(GRID3D).toContain('p-1 rounded-full');
        expect(GRID3D).not.toContain('scale-90');
        expect(GRID3D).not.toContain('p-0.5 rounded-full');
        expect(GRID3D.match(/px-2\.5 md:px-4 py-1\.5 rounded-full text-sm md:text-base/g) ?? []).toHaveLength(3);
        // Lattice 图标放大到 16、内边距同步（比文字按钮窄一档）。
        expect(GRID3D).toContain('px-2 md:px-3.5 py-1.5 rounded-full text-sm md:text-base');
        expect(GRID3D).toContain('<PanelsTopLeft size={16}');
        expect(GRID3D).not.toContain('text-xs md:text-sm');
        expect(SLIDING_TABS).not.toContain('text-xs md:text-sm');
        expect(GRID3D).toContain("before:-inset-y-2 before:inset-x-0 before:content-['']");
        expect(SLIDING_TABS).toContain("before:-inset-y-2 before:inset-x-0 before:content-['']");
    });

    it('整排自适应缩放兜底：不超可用宽不缩，超出等比缩小居中入屏', () => {
        // 倍率公式在模型（数值断言在 slidingHomeTabs 单测：
        // 390px 屏基线 348 与加 Lattice 380/可用约 382 都不缩，
        // Stage/Navidrome 组合与 375px 屏加 Lattice（可用约
        // 367、约缩 0.966）缩小到刚好入屏，桌面 448 不误缩）。
        expect(MODEL).toContain('export const fitScaleForAvailableWidth');
        expect(GRID3D).toContain('fitScaleForAvailableWidth(naturalWidth, availableWidth)');
        // 自然宽 offsetWidth（不受 transform 影响、shrink-0 防
        // flex 压窄），可用宽父容器 clientWidth 两侧各留 4px。
        expect(GRID3D).toContain('const naturalWidth = tray.offsetWidth;');
        expect(GRID3D).toContain('const availableWidth = wrap.clientWidth - 8;');
        expect(GRID3D).toContain('shrink-0 pointer-events-auto');
        // 只观察父容器 wrap 的 ResizeObserver（窗口/断点变化改
        // 可用宽）；底槽本身不进 RO：Lattice 标签悬停/聚焦展开
        // 是纯 CSS，展开瞬时宽若触发测量会被算成溢出、整排先
        // 缩小。按钮增减改自然宽经 React 渲染，由每次渲染后的
        // layout effect 测量（无依赖数组），首帧也不闪溢出；
        // 纯 CSS 悬停展开不触发渲染、也就不触发测量，展开略超
        // 可用宽可接受，展开上限收至 max-w-24 减小展开量
        // （中文四字约 64px 完整显示）。
        expect(GRID3D).toContain('new ResizeObserver(measureNavTrayScale)');
        expect(GRID3D).toContain('observer.observe(navTrayWrapRef.current)');
        expect(GRID3D).not.toContain('observer.observe(navTrayRef.current)');
        expect(GRID3D).toContain('return () => observer.disconnect();');
        expect(GRID3D).toContain('useLayoutEffect(() => {\n        measureNavTrayScale();\n    });');
        expect(GRID3D).toContain('group-hover:max-w-24');
        expect(GRID3D).toContain('group-focus-visible:max-w-24');
        expect(GRID3D).not.toContain('max-w-28');
        // 倍率不走 useState（RO 窗口拖动逐帧触发会让整个
        // Grid3D 逐帧重渲染）：ref 记上次自适应倍率、变化
        // >0.001 才经 writeNavTrayTransform 直写底槽 DOM
        // style.transform（自适应缩小 × 按压放大合成一条，合成
        // 约 1 时模型返回空串清掉）；React style 只留
        // transformOrigin: center（整排放大中心锚定），不覆盖
        // 直写值。
        expect(GRID3D).not.toContain('useState(1)');
        expect(GRID3D).not.toContain('setNavTrayScale');
        expect(GRID3D).toContain('const navTrayScaleRef = useRef(1);');
        expect(GRID3D).toContain('Math.abs(nextScale - navTrayScaleRef.current) > 0.001');
        expect(GRID3D).toContain('tray.style.transform = navTrayCombinedTransform(navTrayScaleRef.current, navTrayPressScale.get());');
        expect(MODEL).toContain('export const navTrayCombinedTransform');
        expect(GRID3D).not.toContain('transform: navTrayScale');
        expect(GRID3D).toContain("transformOrigin: 'center'");
        // 搜索聚焦展开宽分档：lg 窄段（1024px 时底槽右缘约
        // 736px、缩放封顶约 748px）只展开 w-60，左缘 752px 在
        // 底槽右缘之外，不被盖左段；xl 起才展开 w-72。
        expect(GRID3D).toContain('lg:w-56 transition-all focus-within:lg:w-60 focus-within:xl:w-72');
        expect(GRID3D).not.toContain('focus-within:lg:w-72');
        // 测量父容器对称负边距扩宽：移动端 -mx-4 扩进头部 p-4、
        // 父宽约等于屏宽（可用宽约屏宽-8，390px 屏约 382px，
        // 加 Lattice 不再整排缩约 0.921 抵消放大）；lg 中心列
        // 封顶约 405px 窄于桌面自然宽 448，lg:-mx-20 在 lg 起
        // 覆盖 -mx-4（替换、不是相加成 -mx-24）扩进两侧空档，
        // 常见桌面宽不误缩。扩出的透明父容器不挡两侧点按，
        // 底槽自己接（上一条 shrink-0 pointer-events-auto）。
        expect(GRID3D).toContain('-mx-4 lg:-mx-20 pointer-events-none');
        expect(GRID3D).not.toContain('lg:-mx-24');
        // 水滴坐标仍按实测祖先缩放比换算，缩小后落点/溢出不变。
        expect(SLIDING_TABS).toContain('const ancestorScale = rectHeight > 0 ? rectHeight / containerHeight : 1;');
        expect(SLIDING_TABS).toContain('pointerLayoutX(event.clientX, session.containerLeft, session.scaleRatio)');
    });

    it('玻璃泡几何在 measure 处内缩，吸附与覆盖按内缩几何走', () => {
        expect(MODEL).toContain('export const PILL_INSET_X_PX = 1;');
        expect(SLIDING_TABS).toContain('left: (button?.offsetLeft ?? 0) + PILL_INSET_X_PX');
        expect(SLIDING_TABS).toContain('width: Math.max((button?.offsetWidth ?? 0) - PILL_INSET_X_PX * 2, 0)');
        // 静止高 = 页签条高+6（上下留边距不贴字、仍收在底槽
        // 内），measure 处经模型 restingPillHeightFor 刷新；
        // 初值移动端静止 38 / 膨胀 53.3。
        expect(SLIDING_TABS).toContain('pillBaseHeight.set(restingPillHeightFor(containerHeight));');
        expect(MODEL).toContain('export const restingPillHeightFor');
        expect(SLIDING_TABS).toContain('const pillBaseHeight = useMotionValue(38);');
        expect(SLIDING_TABS).toContain('const pillPressHeight = useMotionValue(53.3);');
    });

    it('描边全是发丝线：底槽/最近播放 0.5px，水滴不用粗边框', () => {
        expect(GRID3D).not.toContain('bg-white/[0.07] border border');
        expect(GRID3D).not.toContain('bg-white/[0.09] border border');
        expect(GRID3D).not.toContain('bg-white/[0.20] border border');
        expect(GRID3D).not.toContain('bg-white/[0.30] border border');
        expect(DROPLET).toContain('inset 0 0 0 0.5px');
        expect(DROPLET).not.toContain('border: isDaylight');
    });

    it('水滴缩小：胀到屏幕溢出约 6px，几何直动不走 scale，溢出不挡点按', () => {
        // 目标高按页签条真实高度与祖先缩放算（布局高移动端约
        // 53.3、md 起约 57.3，公式预除整排按压放大 1.06，稳态
        // 屏幕溢出同约 6px，旧 66/70/12px 的一半溢出；
        // 几何与边距断言在 slidingHomeTabs 模型测试里）；
        // measure 刷新膨胀目标。
        expect(SLIDING_TABS).toContain('pillPressHeight.set(pressPillHeightFor(containerHeight, ancestorScale));');
        expect(SLIDING_TABS).toContain('const ancestorScale = rectHeight > 0 ? rectHeight / containerHeight : 1;');
        // 膨胀峰值钳 1.08（阻尼 21 过冲约 9% 再兜底），峰值屏幕
        // 溢出约 6.6px。静止宽 ×1.13 留边距、膨胀 ×1.16 更大。
        expect(SLIDING_TABS).toContain('clampPillInflateForHeight(inflate)');
        expect(MODEL).toContain('damping: 21');
        expect(MODEL).toContain('export const RESTING_PILL_SCALE_X = 1.13;');
        expect(MODEL).toContain('export const PRESS_SCALE_X = 1.16;');
        expect(MODEL).toContain('export const PRESS_PILL_SCREEN_OVERFLOW_PX = 6;');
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
        expect(DROPLET.match(/top-1\/2 (?:z-20 )?pointer-events-none/g) ?? []).toHaveLength(3);
        // 圆形水滴形状：视觉宽走模型 pressPillVisualWidth（静止
        // 几何宽 ×1.13、膨胀 ×1.16 + 速度拉伸封顶 4%，几何与
        // 边距断言在 slidingHomeTabs
        // 模型测试里），不再按宽高比撑宽；轮廓 border-radius
        // 9999px（rounded-full 等价）；两层与色散环/高光共用同
        // 一 borderRadius，曲率一致。
        expect(SLIDING_TABS).toContain('pressPillVisualWidth(width, inflate, stretch)');
        expect(MODEL).not.toContain('PRESS_PILL_MIN_ASPECT');
        expect(DROPLET).toContain("const borderRadius = '9999px';");
        expect(DROPLET).not.toContain("const borderRadius = '50%';");
        expect(DROPLET).not.toContain('dropletBorderRadius');
        expect(DROPLET.match(/^\s+borderRadius,$/gm) ?? []).toHaveLength(7);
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
        // 只钉底槽/最近播放的定义行（文件里别的控件高光不在此列）：
        // 底槽是高光渐变行、最近播放是 bg-white 近 0 alpha 行。
        const navLines = GRID3D.split('\n').filter(line => line.includes('bg-white/[0.0') || line.includes('bg-[linear-gradient(120deg,rgba(255,255,255,0.0'));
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

    it('滑动水滴磨砂透镜：轻磨砂随膨胀、底色近透明，只留发丝边与色散高光', () => {
        // 04 磨砂透镜：滤镜固定一档、强度靠 opacity 随 inflate，
        // 只滤水滴之下的背景；渐变峰值 alpha ≤0.12 仍近透明。
        expect(DROPLET).toContain("'blur(2.5px) saturate(1.5) brightness(1.06)'");
        expect(DROPLET).toContain('const frostOpacity = useTransform(inflate, [0, 1], [0.4, 1]);');
        expect(DROPLET).toContain('rgba(247, 255, 255, 0.12)');
        expect(DROPLET).toContain('WebkitBackdropFilter: !visible || refraction ? undefined');
        // 跟随光带与内侧高光弧在，静止收、膨胀显。
        expect(DROPLET).toContain('haloOpacity');
        expect(DROPLET).toContain("borderTopColor: isDaylight ? 'rgba(255, 255, 255, 0.65)'");
        expect(SLIDING_TABS).not.toContain('blur(6px)');
        // 发丝描边与细色散环保留，镜面高光压低不蒙雾。
        expect(DROPLET).toContain('inset 0 0 0 0.5px');
        expect(DROPLET).toContain("padding: '0.5px'");
        expect(DROPLET).not.toContain('rgba(255, 255, 255, 0.55), rgba(255, 255, 255, 0) 62%');
    });

    it('长标签选中倍率按实测字宽封顶：拖动与静止两处都走封顶公式，无裸调用绕过', () => {
        // 泡边离字（移动端）= px-2.5 的 10px 减胶囊内缩 1px，
        // md 起 px-4 实际 15px、常量取小更保守；改内边距/内缩
        // 时这条与组件常量一起改，免得封顶几何悄悄漂移。
        expect(MODEL).toContain('export const PILL_EDGE_GAP_PX = 10 - PILL_INSET_X_PX;');
        expect(SLIDING_TABS).toContain('px-2.5 md:px-4 py-1.5 rounded-full');
        // 拖动直写与静止共用函数两处都传实测字宽 + 泡边距离。
        const capped = SLIDING_TABS.match(/slidingTabLabelScale\((?:weight|1), label\.offsetWidth, PILL_EDGE_GAP_PX\)/g) ?? [];
        expect(capped).toHaveLength(2);
        // 没有不带字宽的裸调用（那会绕过封顶、长标签溢出泡边）。
        expect(SLIDING_TABS).not.toContain('slidingTabLabelScale(weight)');
        expect(SLIDING_TABS).not.toContain('slidingTabLabelScale(1)');
    });

    it('静止倍率随尺寸重测：ResizeObserver 非拖动/非动画分支对齐胶囊后重刷', () => {
        // 旋转跨 md 断点字号 14→16、字体加载都会改字宽，静止 layout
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

    it('整排按压放大：底槽连同所有页签 1.06 中心锚定，松手柔和缩回，键盘/外部/reduced-motion 不放大', () => {
        // 倍率与目标判定在模型（数值断言在 slidingHomeTabs 单测：
        // 按住 1.06、未按压/calm 恒 1、与自适应缩小相乘）。
        expect(MODEL).toContain('export const NAV_TRAY_PRESS_SCALE = 1.06;');
        expect(MODEL).toContain('export const navTrayPressScaleTarget');
        // 按压挂在底槽本身：底槽内任意处（页签、extraTabs /
        // Stage / Lattice / 最近播放、底槽留白）按下都整排放大，
        // 不是只放大页签条。
        expect(GRID3D).toContain('onPointerDown={handleNavTrayPointerDown}');
        const handlerStart = GRID3D.indexOf('const handleNavTrayPointerDown');
        const handlerBody = GRID3D.slice(handlerStart, GRID3D.indexOf('const measureNavTrayScale', handlerStart));
        // reduced-motion 与鼠标非左键不放大；第二根手指不接管。
        expect(handlerBody).toContain('if (navTrayCalm) return;');
        expect(handlerBody).toContain("event.pointerType === 'mouse' && event.button !== 0");
        expect(handlerBody).toContain('navTrayPressPointerRef.current !== event.pointerId');
        // 松手/取消/失焦 window 兜底缩回（拖出底槽、竖滑接管、
        // 失焦不卡放大态），卸载解监听停动画。
        expect(handlerBody).toContain("window.addEventListener('pointerup', onUp);");
        expect(handlerBody).toContain("window.addEventListener('pointercancel', onCancel);");
        expect(handlerBody).toContain("window.addEventListener('blur', onBlur);");
        // 鼠标/笔窗外松手 pointerup 不送达：回窗 move 主键位为 0
        // 靠 isPointerReleased 判定收尾缩回，不卡 1.06（触摸不套
        // 此判定，判定数值在 slidingHomeTabs 模型测试里）。
        expect(handlerBody).toContain("window.addEventListener('pointermove', onMove);");
        expect(handlerBody).toContain('isPointerReleased(moveEvent.pointerType, moveEvent.buttons)');
        expect(handlerBody).toContain("window.removeEventListener('pointermove', onMove);");
        // 鼠标/笔按下捕获到按下按钮本身：中心锚定放大后贴边按下
        // 松手点落到按钮外，捕获保 up/click 回按钮；触摸隐式捕
        // 获不转移（判定在模型），进入页签拖动后容器照常接管。
        expect(handlerBody).toContain('shouldCapturePointerOnPress(event.pointerType)');
        expect(handlerBody).toContain("event.target.closest<HTMLButtonElement>('button')");
        expect(handlerBody).toContain('pressedButton.setPointerCapture(event.pointerId);');
        expect(GRID3D).toContain('onClickCapture={handleNavTrayClickCapture}');
        // 捕获 click 守卫：拖出按下命中矩形松手的 click 挡掉保
        // 拖离取消，矩形内贴边 click 放行；按住期间（until 为
        // Infinity）键盘/第二指针 click 不清守卫，只有原指针松
        // 手后有限窗口的 click 才消费（判定数值在模型测试）。
        expect(handlerBody).toContain('capturedPressClickDisposition(');
        expect(handlerBody).toContain("if (disposition === 'keep-guard') return;");
        expect(handlerBody).toContain('event.stopPropagation();');
        expect(handlerBody).toContain('animateNavTrayPress(true);');
        expect(handlerBody).toContain('animateNavTrayPress(false);');
        // 放大走膨胀弹簧、缩回走柔和收缩弹簧（与水滴同节奏，
        // 轻点慢滑松手同样缩回、滑动继续）；倍率走 MotionValue
        // 直写 DOM，不逐帧 setState。
        expect(GRID3D).toContain('navTrayPressScaleTarget(pressed, navTrayCalm)');
        expect(GRID3D).toContain('...(pressed ? SCALE_SPRING : DEFLATE_SPRING),');
        // restDelta 收紧到 0.0005：倍率全程只走 0.06，默认 0.01
        // 阈值会停在约 1.01 不清 transform。
        expect(GRID3D).toContain('restDelta: 0.0005,');
        expect(GRID3D).toContain('onUpdate: writeNavTrayTransform,');
        expect(GRID3D).toContain('const navTrayPressScale = useMotionValue(1);');
        expect(GRID3D).not.toContain('setNavTrayPressScale');
        // calm 读 uiMicroMotion 面（与页签水滴同一面）；键盘/外部
        // 切换没有指针按压，不经这条路径放大。
        expect(GRID3D).toContain("useReducedMotionFor('uiMicroMotion')");
        // 中心锚定：transformOrigin center（上一条已断言），放大
        // 不跳位；合成 transform 与自适应缩小相乘（上一条）。
        expect(GRID3D).toContain("transformOrigin: 'center'");
    });

    it('真折射渐进增强：检测通过才挂 url() 置换，无高斯模糊分量不糊字', () => {
        expect(DROPLET).toContain('supportsSvgBackdropFilter(navigator.userAgent, cssSupportsUrl)');
        expect(DROPLET).toContain('<feDisplacementMap');
        expect(DROPLET).toContain('in="SourceGraphic"');
        expect(DROPLET).not.toContain('<feGaussianBlur');
        expect(DROPLET).toContain('backdropFilter: !visible ? undefined : refraction ? `url(#${filterId})`');
        // 标签胶囊仍禁用真折射引擎，不重新挂 DockGlassLayer。
        expect(SLIDING_TABS).not.toContain('<DockGlassLayer');
    });
});
