import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { animate, useMotionValue, useTransform, type AnimationPlaybackControls } from 'framer-motion';
import { useReducedMotionFor } from '../../../../hooks/useReducedMotionFor';
import { TwinIslandNav } from '../../../../components/shared/TwinIslandNav';
import type { LibraryHomeTabKey, LibraryHomeTabView } from '../../../core/home/homeModel.contract';
import {
    clampPillCenter,
    islandHeightFor,
    clampPillInflateForHeight,
    DEFLATE_SPRING,
    DRAG_THRESHOLD_PX,
    dropletVisible,
    dropletVisualLeft,
    fadedLabelWeight,
    isClickBlockedBySession,
    isPointerReleased,
    keyboardTargetIndex,
    lostPointerCaptureDisposition,
    pillCoverageOf,
    pillGeometryAt,
    pointerDownDisposition,
    PILL_EDGE_GAP_PX,
    PILL_INSET_X_PX,
    PILL_SNAP_SPRING,
    restingHoldIndex,
    restingPillHeightFor,
    pointerLayoutX,
    PRESS_SCALE_X,
    pressDisposition,
    pressedTabIndexAt,
    pressPillHeightFor,
    pressPillVisualWidth,
    SCALE_DECAY_DELAY_MS,
    SCALE_SPRING,
    shouldCapturePointerOnDrag,
    shouldSuppressClick,
    slidingTabLabelColor,
    slidingTabLabelScale,
    smoothScaleX,
    snapTabIndexAt,
    tabCenter,
    TAP_DEFLATE_SPRING,
    TAP_SLIDE_SPRING,
    tapPressDisposition,
    waitForSettlePosition,
    type PillSpring,
    type SlidingTabGeometry,
    type SuppressedClick,
} from '../../../../components/shared/liquidDropletModel';

// src/library/suites/grid/home/SlidingHomeTabs.tsx
// 首页顶部一级页签（歌单/推荐/探索/专辑/本地…）的滑动选择：按住横向拖动时透明
// 玻璃胶囊跟随手指连续移动（位置/宽度在相邻页签间插值、略放大拉伸），标签文字
// 随胶囊覆盖比例渐变高亮，松手弹簧吸附到最近可用页签并切换；轻点未选中
// 页签时页面照常由 click 切换，水滴则从当前页签以慢弹簧滑到落点（膨胀-
// 滑动-吸附果冻，约 450–600ms），不瞬间跳过去。extraTabs / Stage /
// Lattice / 最近播放不是页签，不进这个滑动组。
//
// 胶囊中心跟手指的绝对位置走（滑到哪项哪项高亮），不按按下点的相对位移推：
// 抓胶囊边缘拖、或吸附动画中途抓住，越过阈值接管时中心落到手指处，不回跳；
// 轻点按下先启动滑动，越过拖动阈值则停掉滑动、改跟手指，拖动行为不变。
//
// 视觉是 09 双岛开合（借夏夏动效库第 37 期 09 款时序，MIT）：
// 选中项独立蓝色实心圆钮凸出底座上下，底座被圆钮劈成左右两段、
// 各自圆角收口、与圆钮留恒定缝宽，圆钮横滑时两岛开合重组（视觉
// 层 TwinIslandNav，几何模型 twinIslandWidths）。04 磨砂透镜的
// 磨砂层/光带/高光弧/折射已全删，无 backdrop-filter。配色日光
// 白岛+蓝钮（参考款），深色深蓝灰岛+蓝钮；选中字纯白压蓝钮、
// 未选中日光黑 70% / 深色白 75% 压岛面（见模型
// slidingTabLabelColor），字重恒定单层，选中强调靠字色与放大随
// 圆钮覆盖比例连续变（放大满格 1.55 倍），布局宽恒定。
//
// 圆钮静止高页签条高+14（移动端约 52×46、桌面约 70×50 的近圆
// 胶囊装二字标签），双岛高页签条高+4，静止上下各凸出岛面 5px；
// 按下/拖动/轻点滑动时胀到屏幕上上下各溢出底槽约 6px（布局高
// 移动端约 55.3px、md 起约 59.3px，高度公式预除整排按压放大
// 1.06，见模型 pressPillHeightFor），膨胀宽几何宽 ×1.16。高度/
// 视觉宽度直接动画、不走 scale，膨胀峰值钳在 1.08。整排底槽按压
// 放大在 Grid3D（中心锚定 1.06，与自适应缩小相乘），这里的坐标
// 换算按实测祖先缩放比走、含按压放大，手指落点不变。（disabled
// 落点不膨胀、不建 session；当前页签不在滑动组时圆钮只出现在
// 按下的页签上、静止时双岛合并成一整段，不在假位置冒头；显隐
// 由 TwinIslandNav 交叉淡化不硬切，外部切回组内先把圆钮定位到
// 目标页签再显形、不在错误页签冒头），轻点
// 未选中页签时膨胀着滑过去、到位果冻吸附，松手低阻尼弹簧回弹
// 收缩贴合。连续快速点时新滑动从圆钮当前位置带速度接管旧滑动，
// 不卡死也不回跳起点。各层 pointer-events-none，凸出部分不挡
// 上下内容点按。
//
// 坐标一律用布局坐标（offsetLeft/offsetWidth，不含祖先缩放），
// 手指屏幕坐标按容器 rect 与实测缩放比（rect 宽 / offsetWidth）换算回来。
// 胶囊位置/宽度/缩放走 MotionValue、标签颜色直写 DOM，拖动逐帧不进 React state。
//
// 几何快照会过期：字体加载/窗口变化/语言切换会改宽度（字重恒定
// 单层、不撑宽）。吸附动画停稳后重测并对齐目标页签的真实几何；动画/拖动期间
// ResizeObserver 的变化只记标记，拖动中下一次 move 重测、停稳时重测对齐。
// 容器位置平移（滚动、布局推移）不触发 ResizeObserver，所以拖动中每次
// move 都先重读容器 rect 刷新原点与缩放比再定位（先读后写，不强制重排），
// 松手吸附也用松手坐标 + 新测几何算中心，不用可能过期的胶囊中心。

// 弹簧与尺寸常量用模型里的一份（PILL_SNAP_SPRING
// 吸附、SCALE_SPRING 膨胀/拉伸、DEFLATE_SPRING 松手慢收缩、
// TAP_DEFLATE_SPRING 轻点滑动途中慢收缩、PILL_INSET_X_PX 内缩、
// PILL_EDGE_GAP_PX 泡边离字距离），不在这里再抄一份。泡内文字放大
// 1.55 倍后二字标签单侧多出移动端约 7.7px、桌面约 8.8px，静止
// 圆圈（几何宽 ×1.13）离字边移动端约 4.3px、桌面约 10.2px，
// 膨胀（×1.16）约 5.0/11.2px，都不贴字；四字与更长的标签按
// 实测字宽封顶（PILL_EDGE_GAP_PX，按几何宽算），多出的视觉宽
// 全留作边距。transform 放大不改布局、不挤邻字。

type SlidingHomeTabsProps = {
    tabs: readonly LibraryHomeTabView[];
    activeKey: LibraryHomeTabKey;
    isDaylight: boolean;
    /** pointer：轻点/拖动吸附（宿主切页后把焦点交回海报轨道，原语义）；
     *  keyboard：方向键切换，焦点留在页签上继续走。 */
    onSelect: (key: LibraryHomeTabKey, source: 'pointer' | 'keyboard') => void;
};

type DragSession = {
    pointerId: number;
    startClientX: number;
    startClientY: number;
    /** 容器 rect 左缘（屏幕坐标），手指绝对位置换布局坐标的原点；每次 move 刷新。 */
    containerLeft: number;
    /** 祖先缩放比（顶部底槽自适应缩放兜底时小于 1、平时为 1），屏幕坐标除以它换布局坐标；每次 move 刷新。 */
    scaleRatio: number;
    dragging: boolean;
    /** 按下的页签下标（可用页签才建 session）：水滴落点与松手处置都看它。 */
    pressedIndex: number;
    lastClientX: number;
    lastClientY: number;
    lastTime: number;
};

export const SlidingHomeTabs: React.FC<SlidingHomeTabsProps> = ({ tabs, activeKey, isDaylight, onSelect }) => {
    const calm = useReducedMotionFor('uiMicroMotion');
    const containerRef = useRef<HTMLDivElement>(null);
    const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);
    const labelRefs = useRef<(HTMLSpanElement | null)[]>([]);
    const geometriesRef = useRef<SlidingTabGeometry[]>([]);
    const dragRef = useRef<DragSession | null>(null);
    /** 吸附的位置/宽度动画与缩放动画分开记：完成判定只等位置（见模型
     *  waitForSettlePosition），按下接管 stop 掉缩放也不会卡住收尾。 */
    const settlePositionRef = useRef<AnimationPlaybackControls[]>([]);
    const settleScaleRef = useRef<AnimationPlaybackControls[]>([]);
    /** 拖动中的纵向膨胀/光学强度动画（横向拉伸直写，见 move 处理）。 */
    const dragScaleRef = useRef<AnimationPlaybackControls[]>([]);
    const animationTokenRef = useRef(0);
    /** 正在吸附/滑向的页签：activeKey 随之变化时 effect 不再重复驱动同一段动画。 */
    const animatingToRef = useRef<LibraryHomeTabKey | null>(null);
    /** 正在跑的位置动画的目标几何与弹簧：click 切页后实测目标几何
     *  与快照不一致时，effect 据此判断要不要只重定向位置动画（见
     *  retargetPositionAnimation），弹簧沿用原段（轻点慢滑/拖动吸附快滑）。 */
    const positionTargetRef = useRef<SlidingTabGeometry | null>(null);
    const positionSpringRef = useRef<PillSpring>(PILL_SNAP_SPRING);
    const suppressClickRef = useRef<SuppressedClick | null>(null);
    const placedRef = useRef(false);
    /** 拖动/动画期间容器尺寸变了：记标记，move 时或停稳后重测，不中途抢几何。 */
    const pendingRemeasureRef = useRef(false);
    /** session 期间挂在 window 上的兜底监听的解除函数；session 结束/卸载时调用。 */
    const detachWindowRef = useRef<(() => void) | null>(null);
    /** 同一个原生 move 事件会先到容器再冒泡到 window 兜底，记下已处理的那一个。 */
    const handledMoveRef = useRef<PointerEvent | null>(null);
    const scaleDecayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    /** 按下膨胀的动画（与吸附动画分开记：按下不打断正在滑的吸附位置）。 */
    const pressControlsRef = useRef<AnimationPlaybackControls[]>([]);
    const scaleDecayControlsRef = useRef<AnimationPlaybackControls | null>(null);
    /** 按未选中页签松手、等 click 切页的安全网定时器：click 没来就把
     *  胶囊收回当前页签，不让它停在没选中的页签上假装选中。 */
    const pressRestoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    /** 安全网期间等 click 的落点页签：胶囊已停在落点、落点字满格，
     *  但 activeKey 还没切过来时，静止重刷按它保持满格（见模型
     *  restingHoldIndex），不按旧 activeIndex 一帧回落。click 到达、
     *  安全网滑回/淡出、新按下、新位置动画或 calm 直接落位接管时清掉。 */
    const awaitingClickKeyRef = useRef<LibraryHomeTabKey | null>(null);
    /** 无吸附收缩的标签淡出因子当前值（1 未淡、0 已落基线）：收缩
     *  中途被打断再淡出时从当前值接着淡，不跳回满格；正常覆盖/
     *  静止满格绘制把它复位到 1，静止全清复位到 0。 */
    const labelFadeRef = useRef(1);
    /** 标签淡出动画在跑：静止重刷/尺寸重对齐不中途清字抢绘制。 */
    const labelFadingRef = useRef(false);
    const tabsRef = useRef(tabs);
    const activeKeyRef = useRef(activeKey);
    const [ready, setReady] = useState(false);
    /** 胶囊是否在拖动/吸附动画中：当前页签不在滑动组时也先显示给手指反馈。 */
    const [pillMoving, setPillMoving] = useState(false);
    /** 收缩动画在跑：位置先停稳/当前页签先离开滑动组时靠它把水滴留到
     *  收缩收完再隐藏（可见性判定见模型 dropletVisible）。 */
    const [shrinking, setShrinking] = useState(false);

    const pillLeft = useMotionValue(0);
    const pillWidth = useMotionValue(0);
    /** 横向拉伸量（静止 1、按住 1.16、拖动速度拉伸更高）：与膨胀
     *  程度一起经模型 pressPillVisualWidth 派生视觉 left/width，
     *  不改覆盖/吸附用的 pillLeft/pillWidth。 */
    const pillStretchX = useMotionValue(1);
    /** 水滴静止高与膨胀目标高（measure 按页签条真实高度与祖先缩放
     *  刷新：静止页签条高+14 凸出岛面、膨胀到屏幕溢出约 6px）；
     *  初值移动端。 */
    const pillBaseHeight = useMotionValue(46);
    const pillPressHeight = useMotionValue(55.3);
    /** 页签组总宽与双岛高（measure 刷新）：双岛外侧端按总宽收口、
     *  岛高比圆钮静止高矮 10px，圆钮上下凸出。初值移动端。 */
    const navTotalWidth = useMotionValue(0);
    const islandHeight = useMotionValue(36);
    /** 水滴膨胀程度 0（静止留边距）–1（按住饱满溢出）：驱动水滴高度
     *  （静止凸出高→膨胀高直接插值几何）。高度/宽度都不走
     *  scale。 */
    const pillInflate = useMotionValue(0);
    const pillHeight = useTransform(
        [pillInflate, pillBaseHeight, pillPressHeight],
        ([inflate, base, press]: number[]) => base + (press - base) * clampPillInflateForHeight(inflate),
    );
    /** 视觉宽度/左缘：膨胀宽按模型 pressPillVisualWidth 算（圆形
     *  水滴，静止几何宽 ×1.13、膨胀 ×1.16，速度拉伸只多加
     *  几何宽的至多 4%），以
     *  胶囊中心为轴加宽、中心不动；覆盖/吸附仍按 pillLeft/
     *  pillWidth 原几何。 */
    const pillVisualWidth = useTransform(
        [pillWidth, pillStretchX, pillInflate],
        ([width, stretch, inflate]: number[]) => pressPillVisualWidth(width, inflate, stretch),
    );
    const pillVisualLeft = useTransform(
        [pillLeft, pillWidth, pillVisualWidth],
        ([left, width, visualWidth]: number[]) => dropletVisualLeft(left, width, visualWidth),
    );
    const activeIndex = tabs.findIndex(tab => tab.key === activeKey);
    const firstEnabledIndex = tabs.findIndex(tab => !tab.disabledReason);
    const tabbableIndex = activeIndex >= 0 && !tabs[activeIndex].disabledReason ? activeIndex : firstEnabledIndex;

    const measure = useCallback((): SlidingTabGeometry[] => {
        const geometries = tabsRef.current.map((tab, index) => {
            const button = buttonRefs.current[index];
            return {
                left: (button?.offsetLeft ?? 0) + PILL_INSET_X_PX,
                width: Math.max((button?.offsetWidth ?? 0) - PILL_INSET_X_PX * 2, 0),
                disabled: Boolean(tab.disabledReason),
            };
        });
        geometriesRef.current = geometries;
        // 水滴静止/膨胀高度随页签条真实高度与祖先缩放刷新（旋转跨
        // 断点、字体加载改高时膨胀目标跟着
        // 走；每次按下都 measure，跨界后第一次按下即按新缩放补偿）；
        // 按下时 measure 在 pointerdown 冒泡到页签条时跑、底槽按压
        // 放大还没启动，ancestorScale 只含自适应缩小，膨胀高公式
        // 预除按压放大 1.06，稳态屏幕溢出正好约 6px（见模型
        // pressPillHeightFor）。测不到容器时保留上一组。rect 只在
        // measure 读（按下/停稳/尺寸变化），不进逐帧路径。
        const container = containerRef.current;
        const containerHeight = container?.offsetHeight ?? 0;
        if (container && containerHeight > 4) {
            const rectHeight = container.getBoundingClientRect().height;
            const ancestorScale = rectHeight > 0 ? rectHeight / containerHeight : 1;
            pillBaseHeight.set(restingPillHeightFor(containerHeight));
            pillPressHeight.set(pressPillHeightFor(containerHeight, ancestorScale));
            navTotalWidth.set(container.offsetWidth);
            islandHeight.set(islandHeightFor(containerHeight));
        }
        return geometries;
    }, [islandHeight, navTotalWidth, pillBaseHeight, pillPressHeight]);

    const stopScaleDecay = useCallback(() => {
        if (scaleDecayTimerRef.current !== null) {
            clearTimeout(scaleDecayTimerRef.current);
            scaleDecayTimerRef.current = null;
        }
        scaleDecayControlsRef.current?.stop();
        scaleDecayControlsRef.current = null;
    }, []);

    const stopAnimations = useCallback(() => {
        animationTokenRef.current += 1;
        settlePositionRef.current.forEach(controls => controls.stop());
        settlePositionRef.current = [];
        settleScaleRef.current.forEach(controls => controls.stop());
        settleScaleRef.current = [];
        dragScaleRef.current.forEach(controls => controls.stop());
        dragScaleRef.current = [];
        pressControlsRef.current.forEach(controls => controls.stop());
        pressControlsRef.current = [];
        labelFadingRef.current = false;
        animatingToRef.current = null;
        positionTargetRef.current = null;
        setShrinking(false);
        stopScaleDecay();
    }, [setShrinking, stopScaleDecay]);

    /** 按胶囊覆盖比例刷每个标签的字色与放大（字重恒定单层，不刷）：
     *  覆盖微小变化时两样都只微小变化，无台阶。 */
    const paintLabelHighlight = useCallback((pill: { left: number; width: number }, fade = 1) => {
        labelFadeRef.current = Math.min(1, Math.max(0, fade));
        geometriesRef.current.forEach((geometry, index) => {
            const label = labelRefs.current[index];
            if (!label) return;
            // disabled 页签不吸、也不该看起来被选中，高亮封顶。fade
            // 只给无吸附收缩的 departing 淡出用（见模型
            // fadedLabelWeight），其余覆盖绘制恒为 1。
            const weight = fadedLabelWeight(
                pillCoverageOf(pill, geometry) * (geometry.disabled ? 0.35 : 1),
                fade,
            );
            label.style.color = slidingTabLabelColor(isDaylight, weight);
            // 泡内放大感：被胶囊覆盖越多的标签文字放得越大（参考液态玻璃泡
            // 内图标文字放大、泡外正常），拖动中随覆盖比例连续变化。
            // offsetWidth 是未缩放布局宽（transform 不影响它），长标签
            // 按它封顶倍率；拖动与静止同一条公式，覆盖满格倍率一致。
            label.style.transform = `scale(${slidingTabLabelScale(weight, label.offsetWidth, PILL_EDGE_GAP_PX)})`;
        });
    }, [isDaylight]);

    /** 静止态标签：只给当前页签写全亮 + 按实测字宽封顶的放大，其余
     *  清 inline，免得常驻 inline 色盖掉未选中标签的 hover、或当前页签
     *  离开滑动组后残留选中样（currentIndex 为 -1 时全清）。静止 layout
     *  effect、ResizeObserver 的非拖动/非动画分支与动画停稳收尾共用：
     *  停稳收尾必须同步调用它把最终样式同帧落定（见
     *  startPositionAnimation 完成回调），不能先清 inline 再等
     *  setPillMoving(false) 的重渲染恢复——清掉的 DOM 会先被浏览器
     *  画一帧，选中字一帧变小变暗（真机逐帧实测的停稳闪字）。旋转跨
     *  md 断点字号 14→16、字体加载都会改字宽，静止 effect 不重跑，
     *  只对齐胶囊不重刷倍率的话，旧封顶倍率配新字宽会让长标签越过泡边。 */
    const paintRestingLabelHighlight = useCallback((currentIndex: number) => {
        labelFadingRef.current = false;
        labelFadeRef.current = currentIndex >= 0 ? 1 : 0;
        labelRefs.current.forEach((label, index) => {
            if (!label) return;
            if (index === currentIndex) {
                label.style.color = slidingTabLabelColor(isDaylight, 1);
                label.style.transform = `scale(${slidingTabLabelScale(1, label.offsetWidth, PILL_EDGE_GAP_PX)})`;
            } else {
                label.style.color = '';
                label.style.transform = '';
            }
        });
    }, [isDaylight]);

    /** 胶囊位置/宽度弹簧滑到某个页签几何（拖动吸附、轻点滑动、键盘/
     *  外部切换、取消收回共用）：从当前位置出发，velocity 是打断旧
     *  动画时水滴的当前速度，连续快速点/快速方向键从半路带速度
     *  继续，不回跳起点。调用前须已 stopAnimations 作废旧动画。
     *  停稳后重测对齐真实几何。 */
    const startPositionAnimation = useCallback((
        geometry: SlidingTabGeometry,
        targetKey: LibraryHomeTabKey | null,
        spring: PillSpring,
        velocity: { left: number; width: number },
    ) => {
        // 新位置动画接管（安全网滑回、click 到达重定向、外部切页、
        // 拖动吸附）：安全网的静止保持到此为止，之后标签只按覆盖
        // 连续过渡、停稳按目标落定，不再保持落点满格。
        awaitingClickKeyRef.current = null;
        // 同步先按胶囊当前位置刷一遍标签色/放大：胶囊还没滑到
        // 新当前页签时，它的字只按实际覆盖显形，不闪一帧全亮选中字。
        paintLabelHighlight({ left: pillLeft.get(), width: pillWidth.get() });
        const token = animationTokenRef.current;
        animatingToRef.current = targetKey;
        positionTargetRef.current = geometry;
        positionSpringRef.current = spring;
        setPillMoving(true);
        const positionControls = [
            animate(pillLeft, geometry.left, { ...spring, velocity: velocity.left, onUpdate: () => paintLabelHighlight({ left: pillLeft.get(), width: pillWidth.get() }) }),
            animate(pillWidth, geometry.width, { ...spring, velocity: velocity.width }),
        ];
        settlePositionRef.current = positionControls;
        // 完成只等位置/宽度：按下会接管并 stop 掉缩放动画，被 stop 的
        // Promise 永不 resolve，等它会让 animatingTo/moving 永远清不掉
        // （见模型 waitForSettlePosition）。
        void waitForSettlePosition({
            positionControls: positionControls.map(control => control.then(() => undefined)),
            // 缩放动画故意不等（见上），传空表占位。
            scaleControls: [],
        }).then(() => {
            if (animationTokenRef.current !== token) return;
            settlePositionRef.current = [];
            animatingToRef.current = null;
            positionTargetRef.current = null;
            // 按下 session 还在（水滴膨胀由 session 管）时不抢位置/标签/
            // moving，松手处置会收尾；这里只清滑动标记防卡住。
            if (dragRef.current) return;
            // 停稳重测对齐：动画用的几何是快照，动画期间尺寸变化
            // （字体加载/语言切换）会让快照差几像素。
            pendingRemeasureRef.current = false;
            const geometries = measure();
            const alignKey = targetKey ?? activeKeyRef.current;
            const alignIndex = tabsRef.current.findIndex(tab => tab.key === alignKey);
            const aligned = alignIndex >= 0 ? geometries.at(alignIndex) : undefined;
            if (aligned) {
                pillLeft.set(aligned.left);
                pillWidth.set(aligned.width);
            }
            // 最终样式与动画最后一帧同帧落定：同步按静止态刷满格
            // （与覆盖满格的最后一帧同值），再清 moving。绝不先清
            // inline 等重渲染的静止 effect 恢复——本回调在 Promise
            // 微任务里同步改 DOM、setPillMoving 只排队 React 渲染，
            // 浏览器可能先把清掉的基线小字暗色画一帧，下一帧渲染
            // 恢复满格，就是真机停稳后约 0.2–0.3s 的一帧闪字。
            paintRestingLabelHighlight(alignIndex);
            setPillMoving(false);
        });
    }, [measure, paintLabelHighlight, paintRestingLabelHighlight, pillLeft, pillWidth, setPillMoving]);

    /** 滑动途中目标几何变了（字体加载/语言切换改宽，长标签差
     *  1–4px）时只把位置动画重定向到新几何：带当前速度、
     *  沿用原段弹簧继续滑，停稳对齐不再瞬间跳。绝不走 stopAnimations
     *  ——那会连带停掉松手后的慢收缩（pressControls/settleScale），
     *  膨胀悬空不收。这里只停旧位置/宽度动画并递增 token 作废其
     *  完成回调（旧段若已 resolve、回调排队中，也不会抢先对齐跳位）；
     *  token 递增同样作废慢收缩的完成回调，但新位置动画停稳时会清
     *  moving，不悬空。目标没变（差半像素内）就不重启，原段滑完。 */
    const retargetPositionAnimation = useCallback((geometry: SlidingTabGeometry, targetKey: LibraryHomeTabKey) => {
        const target = positionTargetRef.current;
        if (target
            && Math.abs(target.left - geometry.left) < 0.5
            && Math.abs(target.width - geometry.width) < 0.5) return;
        const velocity = { left: pillLeft.getVelocity(), width: pillWidth.getVelocity() };
        animationTokenRef.current += 1;
        settlePositionRef.current.forEach(controls => controls.stop());
        settlePositionRef.current = [];
        startPositionAnimation(geometry, targetKey, positionSpringRef.current, velocity);
    }, [pillLeft, pillWidth, startPositionAnimation]);

    /** 按下膨胀成水滴：先同步作废正在滑的动画（stopAnimations 递增
     *  token 并清 animatingToRef，旧动画的完成回调作废、缩放被 stop
     *  也不会让完成判定悬空卡住）。轻点未选中页签时水滴不跳到落点，
     *  而是膨胀着从当前页签（或快速连点时的半路位置，带当前速度）
     *  以 TAP_SLIDE_SPRING 缓慢滑过去，click 切页后 activeKey 变化
     *  时 effect 见 animatingTo 已是目标、不重复驱动这段滑动。按的
     *  就是水滴所在页签时原地膨胀；当前页签不在滑动组时只在落点
     *  出现膨胀，不从假位置滑过来（判定见模型 tapPressDisposition）。
     *  reduced-motion 直接落位、不膨胀。 */
    const inflatePill = useCallback((geometry: SlidingTabGeometry, pressedKey: LibraryHomeTabKey) => {
        const velocity = { left: pillLeft.getVelocity(), width: pillWidth.getVelocity() };
        const disposition = tapPressDisposition({
            activeIndex: tabsRef.current.findIndex(tab => tab.key === activeKeyRef.current),
            placed: placedRef.current,
            pillCenter: pillLeft.get() + pillWidth.get() / 2,
            pressedCenter: tabCenter(geometry),
        });
        stopAnimations();
        setPillMoving(true);
        if (calm) {
            pillLeft.set(geometry.left);
            pillWidth.set(geometry.width);
            paintLabelHighlight(geometry);
            pillStretchX.set(1);
            pillInflate.set(0);
            return;
        }
        if (disposition === 'slide') {
            startPositionAnimation(geometry, pressedKey, TAP_SLIDE_SPRING, velocity);
        } else {
            pillLeft.set(geometry.left);
            pillWidth.set(geometry.width);
            paintLabelHighlight(geometry);
        }
        pressControlsRef.current = [
            animate(pillStretchX, PRESS_SCALE_X, SCALE_SPRING),
            animate(pillInflate, 1, SCALE_SPRING),
        ];
    }, [calm, paintLabelHighlight, pillInflate, pillLeft, pillStretchX, pillWidth, setPillMoving, startPositionAnimation, stopAnimations]);

    /** 水滴柔和收缩贴合，收完再清 moving/shrinking（当前页签不在滑动
     *  组时胶囊靠 moving/shrinking 显示，提前清会瞬间消失）。keepMoving
     *  给 calm 模式等 click 切页用：同步清 moving 会让胶囊在 click 到达
     *  前闪没一帧。slow 给轻点滑动途中松手用（TAP_DEFLATE_SPRING 尾巴
     *  更长）；其余松手走 DEFLATE_SPRING 慢收，不一下缩没。 */
    const deflatePill = useCallback((options?: {
        keepMoving?: boolean;
        slow?: boolean;
        /** 无吸附收缩（当前页签不在滑动组）：标签随收缩同步淡出到
         *  基线，收完同帧落定静止全清，不瞬间变小变暗。 */
        fadeLabelsToBaseline?: boolean;
    }) => {
        if (calm) {
            labelFadingRef.current = false;
            pillStretchX.set(1);
            pillInflate.set(0);
            // calm 即时落定可保留，但仍同步刷静止全清再清 moving，
            // 与非 calm 收尾同一顺序，不靠重渲染恢复。
            if (options?.fadeLabelsToBaseline) paintRestingLabelHighlight(-1);
            setShrinking(false);
            if (!options?.keepMoving) setPillMoving(false);
            return;
        }
        pressControlsRef.current.forEach(controls => controls.stop());
        // 非淡出收缩替换掉正在跑的淡出时一并清淡出标记，免得静止
        // 重刷被残留标记永久挡住；淡出分支下面重新置 true。
        if (!options?.fadeLabelsToBaseline) labelFadingRef.current = false;
        const spring = options?.slow ? TAP_DEFLATE_SPRING : DEFLATE_SPRING;
        const controls = [
            animate(pillStretchX, 1, spring),
            animate(pillInflate, 0, spring),
        ];
        if (options?.fadeLabelsToBaseline) {
            // 标签 departing 淡出与收缩同弹簧、同 controls 数组：
            // 从当前淡出因子（被打断再淡时不跳回满格）连续落到 0，
            // 权重按收缩开始时胶囊几何的覆盖算（无吸附、胶囊不动）。
            // 新按下/拖动/滑动 stopAnimations 会连它一起停，覆盖
            // 绘制接管；完成判定等它一起收完才清 moving。
            const fadePill = { left: pillLeft.get(), width: pillWidth.get() };
            labelFadingRef.current = true;
            controls.push(animate(labelFadeRef.current, 0, {
                ...spring,
                onUpdate: (fade: number) => paintLabelHighlight(fadePill, fade),
            }));
        }
        pressControlsRef.current = controls;
        setShrinking(true);
        // 完成只认 controls 身份不认 token：位置重定向会递增 token 却不
        // 停收缩，认 token 会让 shrinking 永远清不掉；被 stop 的 controls
        // 已被新数组替换，身份对不上也不会误清。
        void Promise.all(controls.map(control => control.then(() => undefined))).then(() => {
            if (pressControlsRef.current !== controls) return;
            // 淡出已连续落到基线（权重 0 与基线同值）：同步刷静止
            // 全清再清状态，静止 effect 之后重刷的也是同一全清，
            // 没有一帧台阶。位置动画还在跑时不抢标签（覆盖绘制
            // 管），只清 shrinking。
            if (options?.fadeLabelsToBaseline && !dragRef.current && animatingToRef.current === null) {
                paintRestingLabelHighlight(-1);
            }
            setShrinking(false);
            if (dragRef.current || animatingToRef.current !== null) return;
            setPillMoving(false);
        });
    }, [calm, paintLabelHighlight, paintRestingLabelHighlight, pillInflate, pillLeft, pillStretchX, pillWidth, setPillMoving, setShrinking]);

    /** 胶囊滑到某个页签几何并收缩贴合；calm 时直接落位。默认拖动
     *  松手吸附的快弹簧，轻点收回/键盘/外部切换传 TAP_SLIDE_SPRING
     *  缓慢滑，scaleSpring 随之慢收。打断旧动画时带当前速度继续。 */
    const settlePill = useCallback((
        geometry: SlidingTabGeometry,
        targetKey: LibraryHomeTabKey | null,
        options?: { spring?: PillSpring; scaleSpring?: PillSpring },
    ) => {
        const velocity = { left: pillLeft.getVelocity(), width: pillWidth.getVelocity() };
        stopAnimations();
        if (calm) {
            // calm 直接落位接管（外部/键盘切到第三页签、拖动吸附、
            // 安全网滑回）：落位前先清安全网保持，与非 calm 由
            // startPositionAnimation 清同一语义。不清的话落位后
            // 静止 effect 按 restingHoldIndex 把满格刷回旧落点，
            // 胶囊与满格字落点不一致，尺寸/页签变化还会把胶囊
            // 对齐回旧落点。
            awaitingClickKeyRef.current = null;
            pillLeft.set(geometry.left);
            pillWidth.set(geometry.width);
            pillStretchX.set(1);
            pillInflate.set(0);
            pendingRemeasureRef.current = false;
            // calm 直接落位也同步刷静止态最终样式，不先清 inline
            // 等重渲染恢复（同 startPositionAnimation 停稳收尾）。
            paintRestingLabelHighlight(
                tabsRef.current.findIndex(tab => tab.key === (targetKey ?? activeKeyRef.current)),
            );
            setPillMoving(false);
            return;
        }
        const scaleSpring = options?.scaleSpring ?? DEFLATE_SPRING;
        const controls = [
            animate(pillStretchX, 1, scaleSpring),
            animate(pillInflate, 0, scaleSpring),
        ];
        settleScaleRef.current = controls;
        setShrinking(true);
        // 完成只认 controls 身份不认 token：位置重定向会递增 token 却不
        // 停收缩，认 token 会让 shrinking 永远清不掉；被 stop 的 controls
        // 已被新数组替换，身份对不上也不会误清。
        void Promise.all(controls.map(control => control.then(() => undefined))).then(() => {
            if (settleScaleRef.current !== controls) return;
            setShrinking(false);
        });
        startPositionAnimation(geometry, targetKey, options?.spring ?? PILL_SNAP_SPRING, velocity);
    }, [calm, paintRestingLabelHighlight, pillInflate, pillLeft, pillStretchX, pillWidth, setPillMoving, setShrinking, startPositionAnimation, stopAnimations]);

    /** 按下预览没变成选择（取消/转竖滑/在落点外松手/click 没来）时把
     *  胶囊收回：当前页签在滑动组就以轻点慢弹簧滑回它、膨胀慢收，
     *  不在组就在落点收缩后隐藏，不停在没选中的页签上假装选中。 */
    const restorePillAfterPress = useCallback(() => {
        // 收回开始即结束安全网保持：滑回由覆盖绘制连续过渡，组外
        // 收缩由标签淡出接管，都不再保持落点满格。
        awaitingClickKeyRef.current = null;
        // 按最新 activeKey 查几何（安全网定时器触发时页签顺序可能已变）。
        const geometries = measure();
        const currentIndex = tabsRef.current.findIndex(tab => tab.key === activeKeyRef.current);
        const geometry = currentIndex >= 0 ? geometries.at(currentIndex) : undefined;
        if (geometry) {
            settlePill(geometry, activeKeyRef.current, { spring: TAP_SLIDE_SPRING, scaleSpring: TAP_DEFLATE_SPRING });
            return;
        }
        // 当前页签不在滑动组、无处滑回：先停掉可能还在跑的位置
        // 动画（安全网等满仍未停稳时），免得覆盖绘制与淡出抢标签、
        // 停稳收尾又按落点刷满格；再原地收缩，标签同步淡出到
        // 基线，不等收缩收完被静止态一帧清掉。
        stopAnimations();
        deflatePill({ fadeLabelsToBaseline: true });
    }, [deflatePill, measure, settlePill, stopAnimations]);

    // 首帧落位与 activeKey 外部变化（轻点、Tab 循环、方向键）时滑过去；
    // 拖动吸附自己驱动的那段动画不重复驱动。页签集合/文案变化只重新测量：
    // 没在动就直接对齐当前页签，不播动画。当前页签不在滑动组时胶囊隐藏
    // （opacity 见渲染处），不假装选中第一个。
    const lastActiveKeyRef = useRef(activeKey);
    /** 上一刻当前页签是否在滑动组外：外部从组外切回组内时圆钮没有
     *  真实起点（几何停在离开时的旧页签或兜底页签），须先定位到
     *  目标页签再显形淡入，不能先在错误页签冒头再滑过去。 */
    const wasOutsideRef = useRef(activeIndex < 0);
    useLayoutEffect(() => {
        tabsRef.current = tabs;
        activeKeyRef.current = activeKey;
    });
    useLayoutEffect(() => {
        const geometries = measure();
        const geometry = (activeIndex >= 0 ? geometries.at(activeIndex) : undefined) ?? geometries.at(firstEnabledIndex) ?? geometries.at(0);
        if (!geometry) return;
        if (!placedRef.current) {
            placedRef.current = true;
            pillLeft.set(geometry.left);
            pillWidth.set(geometry.width);
            // 首帧同步刷静止态：不靠 setReady 重渲染后的静止 effect
            // 恢复，免得挂载先画一帧基线小字暗色再跳满格。
            paintRestingLabelHighlight(activeIndex);
            setReady(true);
            lastActiveKeyRef.current = activeKey;
            wasOutsideRef.current = activeIndex < 0;
            return;
        }
        // 按下/拖动 session 期间胶囊位置归手指与落点管，外部变化不抢；
        // 只记下最新 activeKey，松手处置按它收回或等 click 切页。
        if (dragRef.current) {
            lastActiveKeyRef.current = activeKey;
            wasOutsideRef.current = activeIndex < 0;
            return;
        }
        if (activeIndex < 0) {
            lastActiveKeyRef.current = activeKey;
            wasOutsideRef.current = true;
            // 安全网等 click 期间当前页签离开滑动组：保持作废，
            // 与滑动中离开同款同步清到无选中静止态，不残留落点满格
            // 等安全网再处理。
            const wasAwaitingClick = awaitingClickKeyRef.current !== null;
            awaitingClickKeyRef.current = null;
            if (animatingToRef.current !== null || wasAwaitingClick) {
                stopAnimations();
                pillStretchX.set(1);
                pillInflate.set(0);
                // 当前页签离开滑动组：同步清到无选中静止态，与
                // setPillMoving(false) 同帧落定，不留一帧中间样。
                paintRestingLabelHighlight(-1);
                setPillMoving(false);
            }
            // 几何不跳到兜底页签：圆钮在离开时的位置交叉淡出、
            // 双岛原地合并（TwinIslandNav 淡化），跳几何会在淡出
            // 途中瞬移到错误页签。切回组内时先定位再显形（见下）。
            return;
        }
        if (activeKey !== lastActiveKeyRef.current) {
            lastActiveKeyRef.current = activeKey;
            const enteringFromOutside = wasOutsideRef.current;
            wasOutsideRef.current = false;
            if (animatingToRef.current === activeKey) {
                // 轻点按下（或拖动松手）已启动滑向这个页签，不重复驱动；
                // 但那段滑动的目标是 click 前的几何快照，这里实测的
                // geometry 才是新目标，只重定向位置动画过去（不停慢
                // 收缩），停稳不再跳 1–4px。
                retargetPositionAnimation(geometry, activeKey);
                return;
            }
            if (enteringFromOutside
                && Math.abs(pillLeft.get() + pillWidth.get() / 2 - tabCenter(geometry)) > 1) {
                // 外部/键盘从组外切回且圆钮不在目标上：几何停在旧
                // 位置、没有真实起点，先在绘制前同步定位到目标页签
                // 并落定静止样式，显形淡入只发生在目标页签上，不先
                // 在错误页签冒头再滑过去。收缩淡出途中切回也一并
                // 停掉接管。圆钮已在目标上（组外按下预览点选、或
                // 离开又切回同一页签）不走这里，落到下面正常
                // settle，慢收缩/淡入节奏不被掐断。
                stopAnimations();
                awaitingClickKeyRef.current = null;
                pillLeft.set(geometry.left);
                pillWidth.set(geometry.width);
                pillStretchX.set(1);
                pillInflate.set(0);
                pendingRemeasureRef.current = false;
                paintRestingLabelHighlight(activeIndex);
                setPillMoving(false);
                return;
            }
            // 键盘/外部切换与轻点同款慢滑动、膨胀同款慢收：打断轻点
            // 慢收缩时不让膨胀一下塌完；未膨胀时缩放本就在 1，慢收
            // 无可见变化。
            settlePill(geometry, activeKey, { spring: TAP_SLIDE_SPRING, scaleSpring: TAP_DEFLATE_SPRING });
            return;
        }
        // activeKey 没变但已在组内（页签集合变化重新进组等）：
        // 不是外部切入，清掉组外标记，免得下一次组内切换误走
        // 先定位分支丢了滑动。
        wasOutsideRef.current = false;
        if (animatingToRef.current === null && !labelFadingRef.current) {
            // 安全网期间页签集合变化：胶囊保持在落点几何，不瞬间
            // 跳回旧当前页签（标签保持落点满格，见 restingHoldIndex）；
            // 落点已被移出组时 awaitingIndex 为 -1、回落当前页签，
            // 静止 effect 同帧清掉保持。
            const awaitingIndex = awaitingClickKeyRef.current === null
                ? -1
                : tabs.findIndex(tab => tab.key === awaitingClickKeyRef.current);
            const holdGeometry = awaitingIndex >= 0 && awaitingIndex !== activeIndex
                ? geometries.at(awaitingIndex)
                : undefined;
            const alignGeometry = holdGeometry ?? geometry;
            pillLeft.set(alignGeometry.left);
            pillWidth.set(alignGeometry.width);
        }
    }, [activeIndex, activeKey, firstEnabledIndex, measure, paintRestingLabelHighlight, pillInflate, pillLeft, pillStretchX, pillWidth, retargetPositionAnimation, setPillMoving, settlePill, stopAnimations, tabs]);

    // 容器尺寸变化（窗口、字体加载、语言切换撑宽）后重新对齐；
    // 拖动/动画中只记标记，move 时或停稳后重测，不中途抢几何。
    useEffect(() => {
        const container = containerRef.current;
        if (!container || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(() => {
            if (dragRef.current || animatingToRef.current !== null || labelFadingRef.current) {
                pendingRemeasureRef.current = true;
                return;
            }
            const geometries = measure();
            // 安全网期间尺寸变化也对齐/重刷落点保持，不按旧
            // activeIndex 把胶囊与满格字一帧跳回去。
            const awaitingIndex = awaitingClickKeyRef.current === null
                ? -1
                : tabsRef.current.findIndex(tab => tab.key === awaitingClickKeyRef.current);
            const holdIndex = restingHoldIndex(activeIndex, awaitingIndex);
            const geometry = (holdIndex >= 0 ? geometries.at(holdIndex) : undefined) ?? geometries.at(firstEnabledIndex) ?? geometries.at(0);
            if (!geometry) return;
            pillLeft.set(geometry.left);
            pillWidth.set(geometry.width);
            // 尺寸变化可能来自字宽变化（旋转跨 md 断点字号 14→16、
            // 字体加载）：对齐胶囊后按静止逻辑重刷当前标签倍率，封顶
            // 按新字宽重算，不让旧倍率把长标签撑出泡边。
            paintRestingLabelHighlight(holdIndex);
        });
        observer.observe(container);
        return () => observer.disconnect();
    }, [activeIndex, firstEnabledIndex, measure, paintRestingLabelHighlight, pillLeft, pillWidth]);

    // 停稳时泡内选中文字保持放大：transform 全程只走直写（不挂 React
    // style/transition，免得拖动直写被重渲染抹掉或被过渡追赶滞后），
    // 静止态在这里按当前页签几何刷一遍覆盖高亮+放大。
    useLayoutEffect(() => {
        // 位置动画/收缩淡出在跑时标签归覆盖/淡出绘制管：pillMoving
        // 是上一渲染的值，外部切页同一提交里它还是 false，只看它会
        // 在滑动开始同帧按新 activeIndex 刷满格、下一帧覆盖绘制又
        // 落回去，一帧跳变。收缩结束（shrinking 翻 false）重跑本
        // effect 落定最终静止态。
        if (!ready || pillMoving || shrinking || animatingToRef.current !== null || labelFadingRef.current) return;
        // 安全网期间保持落点满格（见模型 restingHoldIndex）：click
        // 没来、滑动已停稳时不按旧 activeIndex 回落；click 到达
        // （落点即当前）或落点移出组时清保持、按当前页签刷。
        const awaitingIndex = awaitingClickKeyRef.current === null
            ? -1
            : tabs.findIndex(tab => tab.key === awaitingClickKeyRef.current);
        const holdIndex = restingHoldIndex(activeIndex, awaitingIndex);
        if (awaitingClickKeyRef.current !== null && holdIndex === activeIndex) {
            awaitingClickKeyRef.current = null;
        }
        paintRestingLabelHighlight(holdIndex);
    }, [activeIndex, activeKey, paintRestingLabelHighlight, pillMoving, ready, shrinking, tabs]);

    useEffect(() => () => {
        animationTokenRef.current += 1;
        settlePositionRef.current.forEach(controls => controls.stop());
        settleScaleRef.current.forEach(controls => controls.stop());
        dragScaleRef.current.forEach(controls => controls.stop());
        pressControlsRef.current.forEach(controls => controls.stop());
        if (pressRestoreTimerRef.current !== null) clearTimeout(pressRestoreTimerRef.current);
        pressRestoreTimerRef.current = null;
        stopScaleDecay();
        detachWindowRef.current?.();
        detachWindowRef.current = null;
        dragRef.current = null;
    }, [stopScaleDecay]);

    const detachWindowListeners = useCallback(() => {
        detachWindowRef.current?.();
        detachWindowRef.current = null;
    }, []);

    /** 事件落点是哪个页签：读外层标记（disabled 按钮 pointer-events-none，
     *  落点是它的外层 span，标记在外层上）；不在任何页签上返回 -1。 */
    const tabIndexFromTarget = useCallback((target: EventTarget | null): number => {
        const element = target instanceof Element ? target.closest('[data-sliding-tab-index]') : null;
        const raw = element?.getAttribute('data-sliding-tab-index');
        const index = raw === null || raw === undefined ? -1 : Number(raw);
        return Number.isInteger(index) ? index : -1;
    }, []);

    const finishDrag = useCallback((
        pointerId: number,
        cancelled: boolean,
        clientX: number,
        clientY: number,
        options?: { suppressClick?: boolean; releaseIndex?: number },
    ) => {
        const session = dragRef.current;
        if (!session || session.pointerId !== pointerId) return;
        dragRef.current = null;
        detachWindowListeners();
        if (!session.dragging) {
            // 没进拖动就松手，按落点与松手位置处置：
            // - 按的是当前页签：原地回弹收缩。
            // - 按未选中页签且在它上面松手：click 随后到达切页，水滴
            //   按下时已启动的慢滑动继续滑向落点、膨胀慢收贴合；再挂
            //   安全网，click 若被抑制/没来，等滑动停稳后把胶囊收回
            //   当前页签，不假装选中。
            // - 取消、或在落点外松手（没有 click）：滑回当前页签，
            //   当前页签不在组则在落点收缩隐藏。
            const expectClick = !cancelled && options?.releaseIndex === session.pressedIndex;
            if (expectClick && session.pressedIndex !== activeIndex) {
                // 安全网保持从松手起算：滑动/收缩先停稳、click 还没
                // 来时，静止重刷保持落点满格，不一帧回落旧页签满格
                // （见模型 restingHoldIndex）。click 到达、安全网
                // 收回或新按下时清掉。
                awaitingClickKeyRef.current = tabs.at(session.pressedIndex)?.key ?? null;
            }
            if (session.pressedIndex === activeIndex || expectClick) {
                // 滑动还在途中就松手：膨胀慢收（TAP_DEFLATE 尾巴更长），
                // 滑到落点附近才贴合；已停稳（按住到滑完）走 DEFLATE
                // 柔和收缩。位置滑动本身不打断。
                deflatePill({
                    keepMoving: expectClick && session.pressedIndex !== activeIndex,
                    slow: animatingToRef.current !== null,
                });
                if (expectClick && session.pressedIndex !== activeIndex) {
                    const pressedKey = tabs.at(session.pressedIndex)?.key;
                    const activeKeyAtRelease = activeKey;
                    if (pressRestoreTimerRef.current !== null) clearTimeout(pressRestoreTimerRef.current);
                    // 安全网：400ms 后 click 还没切页就收回；但慢滑动
                    // 本身约 450–600ms，滑动未停稳时先等它滑完再判定
                    // （每 200ms 复查，最多等约 3 秒），不能因为动画
                    // 还在跑就放弃收回、让水滴停在未选中页签上。
                    let checksLeft = 15;
                    const checkPressRestore = () => {
                        pressRestoreTimerRef.current = null;
                        if (dragRef.current) return;
                        if (activeKeyRef.current !== activeKeyAtRelease) return;
                        if (pressedKey !== undefined && activeKeyRef.current === pressedKey) return;
                        if (animatingToRef.current !== null && checksLeft > 0) {
                            checksLeft -= 1;
                            pressRestoreTimerRef.current = setTimeout(checkPressRestore, 200);
                            return;
                        }
                        restorePillAfterPress();
                    };
                    pressRestoreTimerRef.current = setTimeout(checkPressRestore, 400);
                }
            } else {
                restorePillAfterPress();
            }
            return;
        }
        // 拖动松手后浏览器补发的那下 click 只挡结束位置附近、350ms 内的；
        // 键盘合成 click 与稍后的真实点按不误伤（判定见模型）。窗外松手
        // 判定/失效替换这类收尾后面没有补发 click，不记抑制，免得误挡
        // 紧接着的真实点按。
        if (options?.suppressClick !== false) {
            suppressClickRef.current = { until: performance.now() + 350, x: clientX, y: clientY };
        }
        // 松手时重测一遍再吸附：拖动期间尺寸变化的标记在这里一并消化。
        pendingRemeasureRef.current = false;
        const geometries = measure();
        // 吸附中心用松手坐标 + 新测几何算，不用胶囊旧中心：拖动中容器
        // 平移/缩放后旧中心已过期。取消（pointercancel/失焦/窗外松手
        // 判定/失效替换）不算吸附，一律吸回当前页签、不切换。
        let snapIndex = activeIndex;
        if (!cancelled) {
            const container = containerRef.current;
            let containerLeft = session.containerLeft;
            let scaleRatio = session.scaleRatio;
            if (container) {
                const rect = container.getBoundingClientRect();
                containerLeft = rect.left;
                const measuredRatio = container.offsetWidth > 0 ? rect.width / container.offsetWidth : 1;
                scaleRatio = measuredRatio > 0 ? measuredRatio : 1;
            }
            const center = clampPillCenter(pointerLayoutX(clientX, containerLeft, scaleRatio), geometries);
            snapIndex = snapTabIndexAt(center, geometries);
        }
        const targetIndex = snapIndex >= 0 ? snapIndex : activeIndex;
        if (targetIndex < 0) {
            // 当前页签不在滑动组、又没吸到任何页签：胶囊在手指处收缩
            // 后隐藏，不滑向假目标、也不瞬间消失；标签随收缩同步
            // 淡出到基线，不等收完一帧清字。
            stopAnimations();
            deflatePill({ fadeLabelsToBaseline: true });
            return;
        }
        const geometry = geometries.at(targetIndex) ?? geometries.at(firstEnabledIndex) ?? geometries.at(0);
        if (!geometry) {
            stopAnimations();
            deflatePill({ fadeLabelsToBaseline: true });
            return;
        }
        const targetKey = tabs.at(targetIndex)?.key ?? null;
        settlePill(geometry, targetKey);
        if (!cancelled && targetKey && targetKey !== activeKey && !tabs.at(targetIndex)?.disabledReason) {
            onSelect(targetKey, 'pointer');
        }
    }, [activeIndex, activeKey, deflatePill, detachWindowListeners, firstEnabledIndex, measure, onSelect, restorePillAfterPress, settlePill, stopAnimations, tabs]);

    const handlePointerMove = useCallback((event: PointerEvent) => {
        if (handledMoveRef.current === event) return;
        handledMoveRef.current = event;
        const session = dragRef.current;
        if (!session || session.pointerId !== event.pointerId) return;
        // 鼠标/笔在窗外松手时 pointerup 不送达：回窗悬停 move 的主键位
        // 为 0，据此判定 session 失效并按取消收尾（不吸附切换、胶囊回
        // 当前页签、胶囊恢复），不让悬停误入或续上拖动。触摸 move 本身
        // 即接触中，不套此判定（判定见模型）。
        if (isPointerReleased(event.pointerType, event.buttons)) {
            finishDrag(event.pointerId, true, event.clientX, event.clientY, { suppressClick: false });
            return;
        }
        // 先读后写：每次 move 先重读容器 rect 刷新原点与缩放比（位置平移
        // 不触发 ResizeObserver，缓存原点会让胶囊偏离手指），待重测的页签
        // 几何也在这里读完，之后才写 MotionValue/标签色，不在写后读、
        // 避免强制重排。rect 读取本身不贵，指针按下期间每 move 一次可接受。
        const container = containerRef.current;
        if (container) {
            const rect = container.getBoundingClientRect();
            session.containerLeft = rect.left;
            const scaleRatio = container.offsetWidth > 0 ? rect.width / container.offsetWidth : 1;
            session.scaleRatio = scaleRatio > 0 ? scaleRatio : 1;
        }
        if (pendingRemeasureRef.current) {
            pendingRemeasureRef.current = false;
            measure();
        }
        const deltaX = event.clientX - session.startClientX;
        const deltaY = event.clientY - session.startClientY;
        const previousClientX = session.lastClientX;
        const previousTime = session.lastTime;
        session.lastClientX = event.clientX;
        session.lastClientY = event.clientY;
        session.lastTime = event.timeStamp;
        if (!session.dragging) {
            // 先纵向动：是滚页面（touch-action: pan-y 也会接管并 pointercancel），放弃跟踪。
            if (Math.abs(deltaY) > Math.abs(deltaX) && Math.abs(deltaY) > DRAG_THRESHOLD_PX) {
                dragRef.current = null;
                detachWindowListeners();
                // 转竖滑放弃：落点预览收回当前页签（不在组则收缩隐藏）。
                restorePillAfterPress();
                return;
            }
            if (Math.abs(deltaX) < DRAG_THRESHOLD_PX) return;
            session.dragging = true;
            stopAnimations();
            setPillMoving(true);
            // 鼠标/笔捕获到容器，后续 move/up 都回到容器；轻点不捕获，按钮
            // click 照常触发。触摸不转移捕获：按下即隐式捕获到落点按钮，
            // move 照常冒泡，转移反而触发落点的 lostpointercapture 冒泡
            // 误杀拖动（判定见模型）。捕获失败（指针已失效等）不致命：
            // window 兜底监听还在，session 必清。
            if (shouldCapturePointerOnDrag(event.pointerType)) {
                try {
                    containerRef.current?.setPointerCapture(event.pointerId);
                } catch {
                    // 忽略：靠 window pointerup/pointercancel 兜底收尾。
                }
            }
            if (!calm) {
                // 按下已膨胀；stopAnimations 刚停了按下动画，这里续上
                // 膨胀（高度/光学强度）。横向拉伸在 move 里按速度直写。
                dragScaleRef.current = [
                    animate(pillInflate, 1, SCALE_SPRING),
                ];
            }
        }
        // 中心 = 手指当前绝对位置（钳制在首尾页签中心之间）：滑到哪项哪项高亮；
        // 吸附动画中途抓住也以手指为准，不按旧位置的相对位移回跳。
        const center = clampPillCenter(
            pointerLayoutX(event.clientX, session.containerLeft, session.scaleRatio),
            geometriesRef.current,
        );
        const pill = pillGeometryAt(center, geometriesRef.current);
        if (!pill) return;
        pillLeft.set(pill.left);
        pillWidth.set(pill.width);
        paintLabelHighlight(pill);
        if (!calm) {
            // 速度拉伸：滑得越快胶囊横向越长（形变感），按真实间隔平滑；
            // 手指停住没有 move 时，定时把拉伸回落到基础放大。
            const elapsed = Math.max(event.timeStamp - previousTime, 1);
            const velocity = Math.abs(event.clientX - previousClientX) / session.scaleRatio / elapsed;
            const target = PRESS_SCALE_X + Math.min(0.04, velocity * 0.03);
            stopScaleDecay();
            pillStretchX.set(smoothScaleX(pillStretchX.get(), target, elapsed));
            scaleDecayTimerRef.current = setTimeout(() => {
                scaleDecayTimerRef.current = null;
                if (dragRef.current !== session || !session.dragging) return;
                scaleDecayControlsRef.current = animate(pillStretchX, PRESS_SCALE_X, SCALE_SPRING);
            }, SCALE_DECAY_DELAY_MS);
        }
    }, [calm, detachWindowListeners, finishDrag, measure, paintLabelHighlight, pillInflate, pillLeft, pillStretchX, pillWidth, restorePillAfterPress, setPillMoving, stopAnimations, stopScaleDecay]);

    // window 兜底监听在 session 期间常驻：捕获前指针移出容器松手、捕获失败、
    // 窗口失焦，都能把 session 清掉、胶囊恢复，不泄漏到下一次按下。
    const moveHandlerRef = useRef(handlePointerMove);
    const finishHandlerRef = useRef(finishDrag);
    useLayoutEffect(() => {
        moveHandlerRef.current = handlePointerMove;
        finishHandlerRef.current = finishDrag;
    });

    const attachWindowListeners = useCallback(() => {
        detachWindowListeners();
        const onMove = (event: PointerEvent) => moveHandlerRef.current(event);
        const onUp = (event: PointerEvent) => finishHandlerRef.current(event.pointerId, false, event.clientX, event.clientY, { releaseIndex: tabIndexFromTarget(event.target) });
        const onCancel = (event: PointerEvent) => finishHandlerRef.current(event.pointerId, true, event.clientX, event.clientY);
        const onBlur = () => {
            const session = dragRef.current;
            if (session) finishHandlerRef.current(session.pointerId, true, session.lastClientX, session.lastClientY);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onCancel);
        window.addEventListener('blur', onBlur);
        detachWindowRef.current = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            window.removeEventListener('pointercancel', onCancel);
            window.removeEventListener('blur', onBlur);
        };
    }, [detachWindowListeners, tabIndexFromTarget]);

    const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        // 已有 session（无论是否已进入拖动）时第二根手指不接管也不替换；
        // 同 pointerId 再次按下说明上次接触早已结束、松手事件丢了，旧
        // session 已失效：按取消收尾后换掉（拖动中被换时胶囊回当前页签、
        // 胶囊恢复），不让失效 session 堵住这次按下（判定见模型）。
        const disposition = pointerDownDisposition(dragRef.current?.pointerId ?? null, event.pointerId);
        if (disposition === 'ignore') return;
        if (disposition === 'replace' && dragRef.current) {
            const stale = dragRef.current;
            finishDrag(stale.pointerId, true, stale.lastClientX, stale.lastClientY, { suppressClick: false });
        }
        const container = containerRef.current;
        if (!container) return;
        const geometries = measure();
        pendingRemeasureRef.current = false;
        const rect = container.getBoundingClientRect();
        const scaleRatio = container.offsetWidth > 0 ? rect.width / container.offsetWidth : 1;
        // 落点先看事件目标的页签标记，落在页签元素外（缝隙/胶囊上）时
        // 按手指布局 x 兜底判定。disabled 或页签外：不膨胀、不建
        // session，直接忽略这次按下（判定见模型 pressDisposition）。
        const targetIndex = tabIndexFromTarget(event.target);
        const pressedIndex = targetIndex >= 0
            ? targetIndex
            : pressedTabIndexAt(
                pointerLayoutX(event.clientX, rect.left, scaleRatio > 0 ? scaleRatio : 1),
                geometries,
                PILL_INSET_X_PX,
            );
        if (pressDisposition(pressedIndex, geometries) === 'ignore') return;
        const pressedGeometry = geometries.at(pressedIndex);
        const pressedKey = tabs.at(pressedIndex)?.key;
        if (!pressedGeometry || !pressedKey) return;
        if (pressRestoreTimerRef.current !== null) clearTimeout(pressRestoreTimerRef.current);
        pressRestoreTimerRef.current = null;
        awaitingClickKeyRef.current = null;
        dragRef.current = {
            pointerId: event.pointerId,
            startClientX: event.clientX,
            startClientY: event.clientY,
            containerLeft: rect.left,
            scaleRatio: scaleRatio > 0 ? scaleRatio : 1,
            dragging: false,
            pressedIndex,
            lastClientX: event.clientX,
            lastClientY: event.clientY,
            lastTime: event.timeStamp,
        };
        attachWindowListeners();
        inflatePill(pressedGeometry, pressedKey);
    };

    const handleLostPointerCapture = (event: React.PointerEvent<HTMLDivElement>) => {
        const session = dragRef.current;
        if (!session || session.pointerId !== event.pointerId) return;
        // 正常松手后也会触发：那时 session 已清、这里直接返回。后代（按钮）
        // 丢捕获是捕获转移、冒泡到这里的，不是丢失，忽略（判定见模型）；
        // 只有容器自己丢掉持有的捕获、且 up/cancel 没来时，才按取消收尾，
        // 胶囊与 session 必清。
        const container = containerRef.current;
        const disposition = lostPointerCaptureDisposition(
            event.target === container,
            container?.hasPointerCapture(event.pointerId) ?? false,
        );
        if (disposition === 'ignore') return;
        finishDrag(event.pointerId, true, event.clientX, event.clientY);
    };

    const selectByKeyboard = (index: number) => {
        const tab = tabs.at(index);
        if (!tab || tab.disabledReason) return;
        onSelect(tab.key, 'keyboard');
        requestAnimationFrame(() => {
            buttonRefs.current[index]?.focus({ preventScroll: true });
        });
    };

    const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
        // 带 alt/ctrl/meta 的方向键是系统/浏览器快捷键，不接管。
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const enabledIndexes = tabs.flatMap((tab, index) => (tab.disabledReason ? [] : [index]));
        // 以焦点页签为基准走（点过哪个从哪个走），没有焦点页签时用当前页签；
        // 当前页签不在滑动组时左右键落首/尾可用页签（判定见模型）。
        const focusedIndex = buttonRefs.current.findIndex(button => button !== null && button === document.activeElement);
        const baseIndex = focusedIndex >= 0 ? focusedIndex : activeIndex;
        const next = keyboardTargetIndex(enabledIndexes, baseIndex, event.key);
        if (next === undefined) return;
        event.preventDefault();
        // 指针 session 在（按住/拖动中）方向键不中途改选，与松手吸附打架。
        if (dragRef.current) return;
        selectByKeyboard(next);
    };

    // 未选中文字压岛面（日光白岛黑字、深色深岛白字），alpha 保对比。
    // 按钮字色/字重 class 全程恒定、不随选中切换：选中强调（全亮色、
    // 放大）全由覆盖比例直写单层标签，字重恒为 font-medium，
    // activeKey 一翻不再有一帧 font-bold/全亮色跳变闪字，也没有
    // 双层交叉淡化的中段重影。静止当前页签由 paintResting 刷满格，
    // 未选中清 inline 回到这里的基线色（hover 提亮照常）。
    const inactiveText = isDaylight ? 'text-black/70 hover:text-black' : 'text-white/75 hover:text-white';
    // 当前页签不在滑动组时隐藏胶囊，不假装选中；拖动/吸附中（pillMoving）
    // 照常显示，给手指反馈，停稳后若仍无当前页签再隐藏。
    // 首帧落位前（ready 未置真）有当前项就先按显形渲染：layout
    // effect 在绘制前已把几何定位到当前页签，第一帧就是对的位置，
    // 不让显隐淡化在页面载入时把圆钮从透明淡入一遍。
    const pillVisible = dropletVisible({ ready, hasCurrent: activeIndex >= 0, moving: pillMoving, shrinking })
        || (!ready && activeIndex >= 0);

    return (
        <div
            ref={containerRef}
            role="tablist"
            className="relative z-30 inline-flex items-center select-none overflow-visible [-webkit-touch-callout:none]"
            style={{ touchAction: 'pan-y' }}
            onPointerDown={handlePointerDown}
            onPointerMove={event => handlePointerMove(event.nativeEvent)}
            onPointerUp={event => finishDrag(event.pointerId, false, event.clientX, event.clientY, { releaseIndex: tabIndexFromTarget(event.target) })}
            onPointerCancel={event => finishDrag(event.pointerId, true, event.clientX, event.clientY)}
            onLostPointerCapture={handleLostPointerCapture}
            onKeyDown={handleKeyDown}
        >
            {/* 双岛开合视觉层（左右双岛 + 蓝圆钮）抽在共用
                TwinIslandNav；这里只喂圆钮几何、页签组总宽与岛高，
                页签按钮 z-10 排在本层之上，选中字压在蓝钮上。 */}
            <TwinIslandNav
                isDaylight={isDaylight}
                left={pillVisualLeft}
                width={pillVisualWidth}
                height={pillHeight}
                totalWidth={navTotalWidth}
                islandHeight={islandHeight}
                visible={pillVisible}
                calm={calm}
            />
            {tabs.map((tab, index) => {
                const isActive = tab.key === activeKey;
                return (
                    <span key={tab.key} title={tab.disabledReason || tab.label} className="inline-flex" data-sliding-tab-index={index}>
                        <button
                            ref={element => {
                                buttonRefs.current[index] = element;
                            }}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            aria-label={tab.disabledReason || tab.label}
                            disabled={Boolean(tab.disabledReason)}
                            tabIndex={index === tabbableIndex ? 0 : -1}
                            // touch-action 写在落点按钮本身（不只靠容器祖先交集）：
                            // 横滑归拖动、竖滑仍滚页面，Safari 对子元素单独判定
                            // 时也不会把横滑当滚动接管发 pointercancel。
                            style={{ touchAction: 'pan-y' }}
                            onClick={event => {
                                // session 在时到达的 click 是第二根手指的点按
                                // 或键盘 Enter/空格，不处理，免得中途切页与
                                // 松手吸附打架（判定见模型）。轻点自身的
                                // click 在 pointerup 清掉 session 之后才到达，
                                // 不会被挡；无 session 时键盘 click 照常。
                                if (isClickBlockedBySession(dragRef.current !== null)) return;
                                if (shouldSuppressClick(suppressClickRef.current, performance.now(), event.clientX, event.clientY, event.detail)) return;
                                onSelect(tab.key, 'pointer');
                            }}
                            className={`relative z-10 inline-flex items-center justify-center px-2.5 md:px-4 py-1.5 rounded-full text-sm md:text-base font-medium whitespace-nowrap before:absolute before:-inset-y-2 before:inset-x-0 before:content-[''] disabled:cursor-not-allowed disabled:opacity-35 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset ${isDaylight ? 'focus-visible:ring-black/40' : 'focus-visible:ring-white/70'} ${inactiveText}`}
                        >
                            <span
                                ref={element => {
                                    labelRefs.current[index] = element;
                                }}
                                // 标签不作落点：落点统一是按钮，隐式捕获与
                                // touch-action 都落在按钮上（inline 元素不吃
                                // touch-action）。
                                className="relative inline-block pointer-events-none"
                                // 蓝钮/岛面上给文字一层淡淡阴影兜底对比度，
                                // 背景透过来再花也读得清（选中/未选中都适用）。
                                style={{ textShadow: isDaylight ? '0 1px 2px rgba(255, 255, 255, 0.55)' : '0 1px 3px rgba(0, 0, 0, 0.55)' }}
                            >
                                {tab.label}
                            </span>
                        </button>
                    </span>
                );
            })}
        </div>
    );
};

export default SlidingHomeTabs;
