import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { animate, motion, useMotionValue, useMotionValueEvent, useTransform, type AnimationPlaybackControls } from 'framer-motion';
import { useReducedMotionFor } from '../../../../hooks/useReducedMotionFor';
import type { LibraryHomeTabKey, LibraryHomeTabView } from '../../../core/home/homeModel.contract';
import {
    clampPillCenter,
    clampPillInflateForHeight,
    isClickBlockedByDrag,
    isPointerReleased,
    keyboardTargetIndex,
    lensDisplacementChannels,
    lostPointerCaptureDisposition,
    pillCoverageOf,
    pillGeometryAt,
    pointerDownDisposition,
    pointerLayoutX,
    pressDisposition,
    pressedTabIndexAt,
    pressPillHeightFor,
    shouldCapturePointerOnDrag,
    shouldSuppressClick,
    slidingTabLabelColor,
    slidingTabLabelScale,
    smoothScaleX,
    snapTabIndexAt,
    supportsSvgBackdropFilter,
    tabCenter,
    TAP_SLIDE_SPRING,
    tapPressDisposition,
    waitForSettlePosition,
    type SlidingTabGeometry,
    type SuppressedClick,
} from './slidingHomeTabsModel';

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
// 玻璃取舍：胶囊静止/拖动/吸附全程全透明（底色 alpha 近 0：日光
// 0.008、深色 0.004，不挂 backdrop blur/雾面，只留 0.5px 发丝描边、
// 细色散环与镜面高光），
// 底下页签条与背景原样透出，泡内大字不被雾面糊住。原先静止时
// 叠 DockGlassLayer 真折射，但真机实测停稳就渲染成白（拖动中 CSS 半透明
// 反而对），故标签胶囊禁用引擎折射；播放胶囊等其他调用方不受影响。
//
// 水滴透镜：按下/拖动/轻点滑动时水滴胀到屏幕上上下各溢出底槽
// 约 12px（按祖先缩放补偿：移动端 scale-90 高约 55.7px、桌面
// scale-100 高约 57.0px，见模型 pressPillHeightFor），上下大幅
// 溢出底槽边框成悬浮水滴；高度/视觉宽度直接动画、不走 scale
// 拉伸，色散环膨胀后仍恒 0.5px 视觉厚度，膨胀峰值钳在 1.08、
// 峰值屏幕溢出约 13.3px 不失控。
// （disabled 落点不膨胀、不建 session；当前页签不在滑动组时水滴只出现
// 在按下的页签上，不在假位置冒头），轻点未选中页签时膨胀着滑过去、
// 到位果冻吸附，松手低阻尼弹簧回弹收缩贴合。连续快速点时新滑动从
// 水滴当前位置带速度接管旧滑动，不卡死也不回跳起点。光学分两层——
// 底层全透明玻璃在文字之下（只留一圈减弱的发丝底环），上层
// 只有细色散环与镜面高光渐变压在文字边缘上（无 backdrop、两层
// 都 pointer-events-none，溢出部分不挡上下内容点按）。边缘只认
// 一条 0.5px 色散环为视觉边：底环同几何、alpha 压低只作静止
// 衬底，不再叠上下偏移高光线，三层复合不再显约 1px；色散只加
// 颜色浓度不加粗，静止时环淡（rimOpacity 0.15）、滑动中明显。真折射（SVG
// feDisplacementMap + 径向置换贴图，无高斯模糊分量，只弯折边缘不糊字）
// 只在检测到桌面 Chromium 支持 backdrop-filter: url() 时才挂到底层（见
// 模型 supportsSvgBackdropFilter）；iPhone Safari 等不支持的就全透明 +
// 色散描边兜底，url() 滤镜根本不挂，不白闪、不黑底、文字不消失。
// 选中文字：透明胶囊下深色用纯白、日光用纯黑（见模型 slidingTabLabelColor），
// 再加一层淡淡文字阴影，背景再花也读得清。
//
// 坐标一律用布局坐标（offsetLeft/offsetWidth，不含祖先 scale-90 的缩放），
// 手指屏幕坐标按容器 rect 与实测缩放比（rect 宽 / offsetWidth）换算回来。
// 胶囊位置/宽度/缩放走 MotionValue、标签颜色直写 DOM，拖动逐帧不进 React state。
//
// 几何快照会过期：daylight 下当前页签 font-bold 会撑宽、字体加载/窗口变化
// 也会改宽度。吸附动画停稳后重测并对齐目标页签的真实几何；动画/拖动期间
// ResizeObserver 的变化只记标记，拖动中下一次 move 重测、停稳时重测对齐。
// 容器位置平移（滚动、布局推移）不触发 ResizeObserver，所以拖动中每次
// move 都先重读容器 rect 刷新原点与缩放比再定位（先读后写，不强制重排），
// 松手吸附也用松手坐标 + 新测几何算中心，不用可能过期的胶囊中心。

// 低阻尼：松手吸附带一点过冲、缩放带果冻回弹，但不过头到胶囊飞出页签条。
const SPRING = { type: 'spring', stiffness: 460, damping: 29, mass: 0.9 } as const;
/** 膨胀/横向拉伸弹簧：阻尼 21（过冲约 9%，旧 17 时约 17%、桌面
 *  峰值溢出曾达约 14.3px），果冻感保留、峰值再由高度钳制
 *  clampPillInflateForHeight（1.08）兜底，峰值屏幕溢出约 13.3px。 */
const SCALE_SPRING = { type: 'spring', stiffness: 380, damping: 21, mass: 0.8 } as const;
/** 轻点滑动途中的慢收缩：松手时水滴还在滑，膨胀别一下收完——慢弹簧
 *  让它滑到落点附近才贴合、带一点下冲果冻（约 640ms 收完）。按住
 *  到滑动已停稳才松手、或按当前页签时仍用 SCALE_SPRING 快回弹。 */
const TAP_DEFLATE_SPRING = { type: 'spring', stiffness: 110, damping: 14, mass: 0.8, restDelta: 0.01, restSpeed: 0.05 } as const;
/** 位置动画可用的弹簧形状（拖动吸附 SPRING / 轻点滑动 TAP_SLIDE_SPRING）。 */
type PillSpring = {
    type: 'spring';
    stiffness: number;
    damping: number;
    mass: number;
    restDelta?: number;
    restSpeed?: number;
};
/** 位移小于它算轻点（原行为：按钮 click 直接切换），超过才进入拖动。 */
const DRAG_THRESHOLD_PX = 6;
/** 按住/拖动/轻点滑动时水滴的横向膨胀（视觉宽度倍率）：基础 1.18
 *  倍适度加宽，拖动中再按速度多拉伸一点（上限见 move 处理，最高
 *  约 1.24 倍）。纵向目标高度按页签条真实高度与祖先缩放算（模型
 *  pressPillHeightFor：屏幕上上下各溢出底槽约 12px）。
 *  高度/视觉宽度都直接动画几何、不走 scale，0.5px 描边不被拉厚；
 *  静止膨胀回 0、宽度回 1，收缩贴字。 */
const PRESS_SCALE_X = 1.18;
/** 手指停住多久后横向拉伸回落到基础放大（没有 move 事件也要回落）。 */
const SCALE_DECAY_DELAY_MS = 80;
/** 玻璃泡比按钮热区左右各内缩这么多（按钮 px-3 的 12px 内边距减去
 *  它，泡边离未放大文字约 11px）：泡内文字放大 1.55 倍后，二字标签
 *  单侧多出移动端约 6.6px（12px 字 ×2 ×0.55/2）、桌面约 7.7px
 *  （14px 字），仍留在泡内、离泡边约 3–4px；纵向字高放大后移动端
 *  约 18.6px/桌面约 21.7px，静止泡高 20/24 也装得下，膨胀后泡高
 *  55.7/57.0 更宽裕。四字与更长的标签
 *  （英文/越南文/Navidrome）不靠内缩硬撑：选中倍率按实测字宽
 *  封顶（见 LABEL_PILL_EDGE_GAP_PX），字边贴泡边但不越出。
 *  transform 放大不改布局、不挤邻字（放大后的字仍在自己按钮内）。
 *  几何在 measure 处统一内缩：泡位置/宽度插值、吸附中心（内缩后
 *  中心不变）、覆盖比例都按内缩后的几何走，按钮热区本身不缩。 */
const PILL_INSET_X_PX = 1;
/** 泡边离未放大文字的横向距离：按钮 px-3 内边距 12px 减胶囊内缩
 *  1px = 11px。选中字放大封顶按它算（模型 maxSlidingTabLabelScale）：
 *  四字与长标签（Playlists、Danh sách phát、Navidrome）1.55 倍
 *  单侧多出会越过泡边，按实测字宽把上限降到 1 + 2×11/字宽；
 *  中文二字上限仍高于 1.55，保持满格。改 px-3 或内缩量时同步这里。 */
const LABEL_PILL_EDGE_GAP_PX = 12 - PILL_INSET_X_PX;
/** 径向置换贴图烘成 data URL（全应用只烘一次）：128×64 够胶囊尺寸用，
 *  逐像素走模型 lensDisplacementChannels，B 通道不用、A 不透明。 */
let lensMapUrlCache: string | null = null;
const lensMapUrl = (): string => {
    if (lensMapUrlCache) return lensMapUrlCache;
    const width = 128;
    const height = 64;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return '';
    const image = context.createImageData(width, height);
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const [red, green] = lensDisplacementChannels((x / (width - 1)) * 2 - 1, (y / (height - 1)) * 2 - 1);
            const offset = (y * width + x) * 4;
            image.data[offset] = red;
            image.data[offset + 1] = green;
            image.data[offset + 2] = 128;
            image.data[offset + 3] = 255;
        }
    }
    context.putImageData(image, 0, 0);
    lensMapUrlCache = canvas.toDataURL('image/png');
    return lensMapUrlCache;
};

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
    /** 祖先缩放比（横屏 scale-90 时约 0.9），屏幕坐标除以它换布局坐标；每次 move 刷新。 */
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
    /** 正在跑的位置动画的目标几何与弹簧：click 切页后选中字加粗撑宽、
     *  目标几何变了时，effect 据此判断要不要只重定向位置动画（见
     *  retargetPositionAnimation），弹簧沿用原段（轻点慢滑/拖动吸附快滑）。 */
    const positionTargetRef = useRef<SlidingTabGeometry | null>(null);
    const positionSpringRef = useRef<PillSpring>(SPRING);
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
    /** SVG 折射的 feDisplacementMap 节点：膨胀程度直写它的 scale。 */
    const displacementRef = useRef<SVGFEDisplacementMapElement | null>(null);
    const scaleDecayControlsRef = useRef<AnimationPlaybackControls | null>(null);
    /** 按未选中页签松手、等 click 切页的安全网定时器：click 没来就把
     *  胶囊收回当前页签，不让它停在没选中的页签上假装选中。 */
    const pressRestoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const tabsRef = useRef(tabs);
    const activeKeyRef = useRef(activeKey);
    const [ready, setReady] = useState(false);
    /** 胶囊是否在拖动/吸附动画中：当前页签不在滑动组时也先显示给手指反馈。 */
    const [pillMoving, setPillMoving] = useState(false);

    const pillLeft = useMotionValue(0);
    const pillWidth = useMotionValue(0);
    /** 横向视觉宽度倍率（静止 1、按住 1.18、拖动速度拉伸更高）：只
     *  派生视觉 left/width，不改覆盖/吸附用的 pillLeft/pillWidth。 */
    const pillStretchX = useMotionValue(1);
    /** 水滴静止高与膨胀目标高（measure 按页签条真实高度与祖先缩放
     *  刷新：静止页签条高-4、膨胀到屏幕溢出约 12px）；初值移动端。 */
    const pillBaseHeight = useMotionValue(20);
    const pillPressHeight = useMotionValue(55.7);
    /** 水滴膨胀程度 0（静止贴合）–1（按住饱满溢出）：驱动水滴高度
     *  （静止高→膨胀高直接插值几何）、色散环/高光不透明度与折射
     *  强度。高度/宽度都不走 scale，0.5px 描边膨胀后不变厚。 */
    const pillInflate = useMotionValue(0);
    const pillHeight = useTransform(
        [pillInflate, pillBaseHeight, pillPressHeight],
        ([inflate, base, press]: number[]) => base + (press - base) * clampPillInflateForHeight(inflate),
    );
    /** 视觉宽度/左缘：以胶囊中心为轴按 pillStretchX 加宽，中心不动。 */
    const pillVisualWidth = useTransform(
        [pillWidth, pillStretchX],
        ([width, stretch]: number[]) => width * stretch,
    );
    const pillVisualLeft = useTransform(
        [pillLeft, pillWidth, pillStretchX],
        ([left, width, stretch]: number[]) => left - (width * (stretch - 1)) / 2,
    );
    /** 色散环不透明度：静止 0.15 若有若无（底环衬底定边），膨胀
     *  一起来就快速升到明显（0.35 处 0.75）、满膨胀 1，滑动中
     *  色散看得清、停稳不抢眼。只动画既有 opacity，不新增重绘层。 */
    const rimOpacity = useTransform(pillInflate, [0, 0.35, 1], [0.15, 0.75, 1]);
    const filterId = `folia-lens-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
    /** 真折射只在检测通过后挂（见文件头）；首帧与不支持时都是全透明
     *  兜底，检测在 effect 里做，挂上时只是底层 backdrop 换成 url()
     *  置换滤镜，描边/文字都不动，不闪。 */
    const [refraction, setRefraction] = useState(false);
    useEffect(() => {
        const cssSupportsUrl = typeof CSS !== 'undefined'
            && CSS.supports('backdrop-filter', 'url("#folia-lens")');
        if (supportsSvgBackdropFilter(navigator.userAgent, cssSupportsUrl) && lensMapUrl()) {
            setRefraction(true);
        }
    }, []);
    useMotionValueEvent(pillInflate, 'change', value => {
        displacementRef.current?.setAttribute('scale', String(0.12 + 0.28 * value));
    });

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
        // 断点、字体加载改高、lg 跨界 scale-90↔100 时膨胀目标跟着
        // 走；每次按下都 measure，跨界后第一次按下即按新缩放补偿）；
        // 测不到容器时保留上一组。rect 只在 measure 读（按下/停稳/
        // 尺寸变化），不进逐帧路径，不新增重绘。
        const container = containerRef.current;
        const containerHeight = container?.offsetHeight ?? 0;
        if (container && containerHeight > 4) {
            const rectHeight = container.getBoundingClientRect().height;
            const ancestorScale = rectHeight > 0 ? rectHeight / containerHeight : 1;
            pillBaseHeight.set(containerHeight - 4);
            pillPressHeight.set(pressPillHeightFor(containerHeight, ancestorScale));
        }
        return geometries;
    }, [pillBaseHeight, pillPressHeight]);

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
        animatingToRef.current = null;
        positionTargetRef.current = null;
        stopScaleDecay();
    }, [stopScaleDecay]);

    const clearLabelHighlight = useCallback(() => {
        labelRefs.current.forEach(label => {
            if (label) { label.style.color = ''; label.style.transform = ''; }
        });
    }, []);

    const paintLabelHighlight = useCallback((pill: { left: number; width: number }) => {
        geometriesRef.current.forEach((geometry, index) => {
            const label = labelRefs.current[index];
            if (!label) return;
            // disabled 页签不吸、也不该看起来被选中，高亮封顶。
            const weight = pillCoverageOf(pill, geometry) * (geometry.disabled ? 0.35 : 1);
            label.style.color = slidingTabLabelColor(isDaylight, weight);
            // 泡内放大感：被胶囊覆盖越多的标签文字放得越大（参考液态玻璃泡
            // 内图标文字放大、泡外正常），拖动中随覆盖比例连续变化。
            // offsetWidth 是未缩放布局宽（transform 不影响它），长标签
            // 按它封顶倍率；拖动与静止同一条公式，覆盖满格倍率一致。
            label.style.transform = `scale(${slidingTabLabelScale(weight, label.offsetWidth, LABEL_PILL_EDGE_GAP_PX)})`;
        });
    }, [isDaylight]);

    /** 静止态标签：只给当前页签写全亮 + 按实测字宽封顶的放大，其余
     *  清 inline，免得常驻 inline 色盖掉未选中标签的 hover、或当前页签
     *  离开滑动组后残留选中样（currentIndex 为 -1 时全清）。静止 layout
     *  effect 与 ResizeObserver 的非拖动/非动画分支共用：旋转跨 md 断点
     *  字号 12→14、字体加载都会改字宽，静止 effect 不重跑，只对齐胶囊
     *  不重刷倍率的话，旧封顶倍率配新字宽会让长标签越过泡边。 */
    const paintRestingLabelHighlight = useCallback((currentIndex: number) => {
        labelRefs.current.forEach((label, index) => {
            if (!label) return;
            if (index === currentIndex) {
                label.style.color = slidingTabLabelColor(isDaylight, 1);
                label.style.transform = `scale(${slidingTabLabelScale(1, label.offsetWidth, LABEL_PILL_EDGE_GAP_PX)})`;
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
        // 同步先按胶囊当前位置刷一遍标签色：新当前页签的选中字 class 已生效、
        // 胶囊还没滑到时，不闪一帧未被覆盖却全亮的选中字。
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
            // 停稳重测对齐：动画用的几何是快照，daylight 下新当前页签
            // font-bold 撑宽、或动画期间尺寸变化，都会让快照差几像素。
            pendingRemeasureRef.current = false;
            const geometries = measure();
            const alignKey = targetKey ?? activeKeyRef.current;
            const alignIndex = tabsRef.current.findIndex(tab => tab.key === alignKey);
            const aligned = alignIndex >= 0 ? geometries.at(alignIndex) : undefined;
            if (aligned) {
                pillLeft.set(aligned.left);
                pillWidth.set(aligned.width);
            }
            clearLabelHighlight();
            setPillMoving(false);
        });
    }, [clearLabelHighlight, measure, paintLabelHighlight, pillLeft, pillWidth]);

    /** 滑动途中目标几何变了（click 切页后选中字加粗撑宽，英文/越南文
     *  长标签差 1–4px）时只把位置动画重定向到新几何：带当前速度、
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
    }, [calm, paintLabelHighlight, pillInflate, pillLeft, pillStretchX, pillWidth, startPositionAnimation, stopAnimations]);

    /** 水滴果冻回弹收缩，收完再清 moving（当前页签不在滑动组时胶囊靠
     *  moving 显示，提前清会瞬间消失）。keepMoving 给 calm 模式等 click
     *  切页用：同步清 moving 会让胶囊在 click 到达前闪没一帧。slow 给
     *  轻点滑动途中松手用：膨胀慢收、滑到落点附近才贴合，不一下收完。 */
    const deflatePill = useCallback((options?: { keepMoving?: boolean; slow?: boolean }) => {
        if (calm) {
            pillStretchX.set(1);
            pillInflate.set(0);
            if (!options?.keepMoving) setPillMoving(false);
            return;
        }
        pressControlsRef.current.forEach(controls => controls.stop());
        const spring = options?.slow ? TAP_DEFLATE_SPRING : SCALE_SPRING;
        const controls = [
            animate(pillStretchX, 1, spring),
            animate(pillInflate, 0, spring),
        ];
        pressControlsRef.current = controls;
        const token = animationTokenRef.current;
        void Promise.all(controls.map(control => control.then(() => undefined))).then(() => {
            if (animationTokenRef.current !== token) return;
            if (dragRef.current || animatingToRef.current !== null || pressControlsRef.current !== controls) return;
            setPillMoving(false);
        });
    }, [calm, pillInflate, pillStretchX]);

    /** 胶囊滑到某个页签几何并收缩贴合；calm 时直接落位。默认拖动
     *  松手吸附的快弹簧，轻点收回/键盘/外部切换传 TAP_SLIDE_SPRING
     *  缓慢滑，scaleSpring 随之慢收。打断旧动画时带当前速度继续。 */
    const settlePill = useCallback((
        geometry: SlidingTabGeometry,
        targetKey: LibraryHomeTabKey | null,
        options?: { spring?: PillSpring; scaleSpring?: typeof SCALE_SPRING | typeof TAP_DEFLATE_SPRING },
    ) => {
        const velocity = { left: pillLeft.getVelocity(), width: pillWidth.getVelocity() };
        stopAnimations();
        if (calm) {
            clearLabelHighlight();
            pillLeft.set(geometry.left);
            pillWidth.set(geometry.width);
            pillStretchX.set(1);
            pillInflate.set(0);
            pendingRemeasureRef.current = false;
            setPillMoving(false);
            return;
        }
        const scaleSpring = options?.scaleSpring ?? SCALE_SPRING;
        settleScaleRef.current = [
            animate(pillStretchX, 1, scaleSpring),
            animate(pillInflate, 0, scaleSpring),
        ];
        startPositionAnimation(geometry, targetKey, options?.spring ?? SPRING, velocity);
    }, [calm, clearLabelHighlight, pillInflate, pillLeft, pillStretchX, pillWidth, startPositionAnimation, stopAnimations]);

    /** 按下预览没变成选择（取消/转竖滑/在落点外松手/click 没来）时把
     *  胶囊收回：当前页签在滑动组就以轻点慢弹簧滑回它、膨胀慢收，
     *  不在组就在落点收缩后隐藏，不停在没选中的页签上假装选中。 */
    const restorePillAfterPress = useCallback(() => {
        // 按最新 activeKey 查几何（安全网定时器触发时页签顺序可能已变）。
        const geometries = measure();
        const currentIndex = tabsRef.current.findIndex(tab => tab.key === activeKeyRef.current);
        const geometry = currentIndex >= 0 ? geometries.at(currentIndex) : undefined;
        if (geometry) {
            settlePill(geometry, activeKeyRef.current, { spring: TAP_SLIDE_SPRING, scaleSpring: TAP_DEFLATE_SPRING });
            return;
        }
        deflatePill();
    }, [deflatePill, measure, settlePill]);

    // 首帧落位与 activeKey 外部变化（轻点、Tab 循环、方向键）时滑过去；
    // 拖动吸附自己驱动的那段动画不重复驱动。页签集合/文案变化只重新测量：
    // 没在动就直接对齐当前页签，不播动画。当前页签不在滑动组时胶囊隐藏
    // （opacity 见渲染处），不假装选中第一个。
    const lastActiveKeyRef = useRef(activeKey);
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
            setReady(true);
            lastActiveKeyRef.current = activeKey;
            return;
        }
        // 按下/拖动 session 期间胶囊位置归手指与落点管，外部变化不抢；
        // 只记下最新 activeKey，松手处置按它收回或等 click 切页。
        if (dragRef.current) {
            lastActiveKeyRef.current = activeKey;
            return;
        }
        if (activeIndex < 0) {
            lastActiveKeyRef.current = activeKey;
            if (animatingToRef.current !== null) {
                stopAnimations();
                pillStretchX.set(1);
                pillInflate.set(0);
                clearLabelHighlight();
                setPillMoving(false);
            }
            pillLeft.set(geometry.left);
            pillWidth.set(geometry.width);
            return;
        }
        if (activeKey !== lastActiveKeyRef.current) {
            lastActiveKeyRef.current = activeKey;
            if (animatingToRef.current === activeKey) {
                // 轻点按下（或拖动松手）已启动滑向这个页签，不重复驱动；
                // 但那段滑动的目标是 click 前的几何快照，切页后选中字
                // 加粗撑宽、这里实测的 geometry 才是新目标，只重定向
                // 位置动画过去（不停慢收缩），停稳不再跳 1–4px。
                retargetPositionAnimation(geometry, activeKey);
                return;
            }
            // 键盘/外部切换与轻点同款慢滑动、膨胀同款慢收：打断轻点
            // 慢收缩时不让膨胀一下塌完；未膨胀时缩放本就在 1，慢收
            // 无可见变化。
            settlePill(geometry, activeKey, { spring: TAP_SLIDE_SPRING, scaleSpring: TAP_DEFLATE_SPRING });
            return;
        }
        if (animatingToRef.current === null) {
            pillLeft.set(geometry.left);
            pillWidth.set(geometry.width);
        }
    }, [activeIndex, activeKey, clearLabelHighlight, firstEnabledIndex, measure, pillInflate, pillLeft, pillStretchX, pillWidth, retargetPositionAnimation, settlePill, stopAnimations, tabs]);

    // 容器尺寸变化（窗口、字体加载、语言切换撑宽）后重新对齐；
    // 拖动/动画中只记标记，move 时或停稳后重测，不中途抢几何。
    useEffect(() => {
        const container = containerRef.current;
        if (!container || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(() => {
            if (dragRef.current || animatingToRef.current !== null) {
                pendingRemeasureRef.current = true;
                return;
            }
            const geometries = measure();
            const geometry = (activeIndex >= 0 ? geometries.at(activeIndex) : undefined) ?? geometries.at(firstEnabledIndex) ?? geometries.at(0);
            if (!geometry) return;
            pillLeft.set(geometry.left);
            pillWidth.set(geometry.width);
            // 尺寸变化可能来自字宽变化（旋转跨 md 断点字号 12→14、
            // 字体加载）：对齐胶囊后按静止逻辑重刷当前标签倍率，封顶
            // 按新字宽重算，不让旧倍率把长标签撑出泡边。
            paintRestingLabelHighlight(activeIndex);
        });
        observer.observe(container);
        return () => observer.disconnect();
    }, [activeIndex, firstEnabledIndex, measure, paintRestingLabelHighlight, pillLeft, pillWidth]);

    // 停稳时泡内选中文字保持放大：transform 全程只走直写（不挂 React
    // style/transition，免得拖动直写被重渲染抹掉或被过渡追赶滞后），
    // 静止态在这里按当前页签几何刷一遍覆盖高亮+放大。
    useLayoutEffect(() => {
        if (!ready || pillMoving) return;
        paintRestingLabelHighlight(activeIndex);
    }, [activeIndex, activeKey, paintRestingLabelHighlight, pillMoving, ready, tabs]);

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
            if (session.pressedIndex === activeIndex || expectClick) {
                // 滑动还在途中就松手：膨胀慢收，滑到落点附近才贴合；
                // 已停稳（按住到滑完）则快回弹。位置滑动本身不打断。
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
            // 后隐藏，不滑向假目标、也不瞬间消失。
            stopAnimations();
            deflatePill();
            return;
        }
        const geometry = geometries.at(targetIndex) ?? geometries.at(firstEnabledIndex) ?? geometries.at(0);
        if (!geometry) {
            stopAnimations();
            deflatePill();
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
            const target = PRESS_SCALE_X + Math.min(0.06, velocity * 0.03);
            stopScaleDecay();
            pillStretchX.set(smoothScaleX(pillStretchX.get(), target, elapsed));
            scaleDecayTimerRef.current = setTimeout(() => {
                scaleDecayTimerRef.current = null;
                if (dragRef.current !== session || !session.dragging) return;
                scaleDecayControlsRef.current = animate(pillStretchX, PRESS_SCALE_X, SCALE_SPRING);
            }, SCALE_DECAY_DELAY_MS);
        }
    }, [calm, detachWindowListeners, finishDrag, measure, paintLabelHighlight, pillInflate, pillLeft, pillStretchX, pillWidth, restorePillAfterPress, stopAnimations, stopScaleDecay]);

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
        selectByKeyboard(next);
    };

    // 底槽已改透明玻璃，未选中文字提一档 alpha 保对比（不靠加黑底槽）。
    const inactiveText = isDaylight ? 'text-black/70 hover:text-black' : 'text-white/75 hover:text-white';
    const activeText = isDaylight ? 'text-black font-bold' : 'text-white font-semibold';
    // 当前页签不在滑动组时隐藏胶囊，不假装选中；拖动/吸附中（pillMoving）
    // 照常显示，给手指反馈，停稳后若仍无当前页签再隐藏。
    const pillVisible = ready && (activeIndex >= 0 || pillMoving);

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
            {/* 真折射滤镜定义：只在检测通过（桌面 Chromium）时渲染并挂到
                底层玻璃；不支持时这里什么都不渲染，底层走 CSS 兜底。
                径向置换贴图让透过水滴的底层边缘向中心弯折放大，强度随
                膨胀程度直写 scale（静止弱、按住强），只滤胶囊自身。 */}
            {refraction && (
                <svg aria-hidden="true" className="absolute h-0 w-0" focusable="false">
                    <defs>
                        <filter id={filterId} x="-0.3" y="-1" width="1.6" height="3" primitiveUnits="objectBoundingBox" colorInterpolationFilters="sRGB">
                            {/* 无 feGaussianBlur：置换直接吃 SourceGraphic，
                                只弯折边缘，不给泡内背景加模糊分量。 */}
                            <feImage href={lensMapUrl()} x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="lens-map" />
                            <feDisplacementMap ref={displacementRef} in="SourceGraphic" in2="lens-map" scale="0.12" xChannelSelector="R" yChannelSelector="G" />
                        </filter>
                    </defs>
                </svg>
            )}
            {/* 滑动水滴底层：在文字之下，全透明（底色 alpha 近 0、无
                backdrop blur，桌面 Chromium 才挂无模糊的折射置换）+
                一圈减弱的 0.5px 发丝底环，不用粗边框、不叠上下偏移
                高光线。高度/视觉宽度直接动画几何（不用 scale），膨胀
                到屏幕溢出约 12px 时底环仍恒 0.5px；pointer-events-none，
                上下溢出部分不挡内容点按。 */}
            <motion.span
                aria-hidden="true"
                className="absolute left-0 top-1/2 rounded-full pointer-events-none"
                style={{
                    x: pillVisualLeft,
                    y: '-50%',
                    width: pillVisualWidth,
                    height: pillHeight,
                    opacity: pillVisible ? 1 : 0,
                    backgroundColor: isDaylight ? 'rgba(255, 255, 255, 0.008)' : 'rgba(255, 255, 255, 0.004)',
                    // 边缘合并：只留一圈与色散环同几何的 0.5px 发丝
                    // 底环且 alpha 压低（日光 0.06、深色 0.16），作
                    // 静止衬底；删掉上下偏移 0.5px 高光线（镜面感由
                    // 上层高光渐变承担），三层不再复合显约 1px，总
                    // 视觉边缘约 0.5px。不加外投影、不挂 backdrop blur。
                    boxShadow: isDaylight
                        ? 'inset 0 0 0 0.5px rgba(0, 0, 0, 0.06)'
                        : 'inset 0 0 0 0.5px rgba(255, 255, 255, 0.16)',
                    backdropFilter: refraction ? `url(#${filterId})` : undefined,
                }}
            />
            {/* 水滴上层：只有 0.5px 细色散环（唯一视觉边，颜色保留）
                与镜面高光渐变压在文字边缘上（无 backdrop、不挡点按），
                与底层共用同一组 transform，膨胀时一起溢出底槽；静止
                时环淡到 0.15、滑动中升到明显。 */}
            <motion.span
                aria-hidden="true"
                className="absolute left-0 top-1/2 z-20 rounded-full pointer-events-none"
                style={{
                    x: pillVisualLeft,
                    y: '-50%',
                    width: pillVisualWidth,
                    height: pillHeight,
                    opacity: pillVisible ? rimOpacity : 0,
                }}
            >
                <span
                    className="absolute inset-0 rounded-full"
                    style={{
                        // 恒 0.5px 极细环：水滴几何直接动画、不走 scale，
                        // 膨胀后环厚仍 0.5px；色散只加颜色浓度（彩虹
                        // 更明显），线条不加粗。
                        padding: '0.5px',
                        background: isDaylight
                            ? 'linear-gradient(120deg, rgba(255, 64, 96, 0.7), rgba(255, 180, 64, 0.38) 26%, rgba(255, 255, 255, 0) 46%, rgba(64, 255, 170, 0.3) 60%, rgba(64, 200, 255, 0.42) 76%, rgba(120, 90, 255, 0.7))'
                            : 'linear-gradient(120deg, rgba(255, 64, 96, 0.9), rgba(255, 180, 64, 0.5) 26%, rgba(255, 255, 255, 0) 46%, rgba(64, 255, 170, 0.4) 60%, rgba(64, 200, 255, 0.55) 76%, rgba(120, 90, 255, 0.9))',
                        WebkitMask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
                        WebkitMaskComposite: 'xor',
                        mask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
                        maskComposite: 'exclude',
                    }}
                />
                <span
                    className="absolute inset-0 rounded-full"
                    style={{
                        // 镜面高光压低 alpha：只在泡顶留一层薄亮，不在
                        // 文字上蒙雾面。
                        background: isDaylight
                            ? 'radial-gradient(ellipse 72% 58% at 30% 0%, rgba(255, 255, 255, 0.18), rgba(255, 255, 255, 0) 62%)'
                            : 'radial-gradient(ellipse 72% 58% at 30% 0%, rgba(255, 255, 255, 0.12), rgba(255, 255, 255, 0) 62%), radial-gradient(ellipse 60% 40% at 72% 108%, rgba(255, 255, 255, 0.06), rgba(255, 255, 255, 0) 65%)',
                    }}
                />
            </motion.span>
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
                                // 拖动中到达的 click 是第二根手指的点按，不处理，
                                // 免得中途切页与松手吸附打架（判定见模型）。轻点
                                // 自身的 click 在 pointerup 清掉 session 之后才
                                // 到达，不会被挡。
                                if (isClickBlockedByDrag(dragRef.current?.dragging ?? false, event.detail)) return;
                                if (shouldSuppressClick(suppressClickRef.current, performance.now(), event.clientX, event.clientY, event.detail)) return;
                                onSelect(tab.key, 'pointer');
                            }}
                            className={`relative z-10 inline-flex items-center justify-center px-3 py-1 rounded-full text-xs md:text-sm font-medium whitespace-nowrap before:absolute before:-inset-y-2 before:inset-x-0 before:content-[''] disabled:cursor-not-allowed disabled:opacity-35 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset ${isDaylight ? 'focus-visible:ring-black/40' : 'focus-visible:ring-white/70'} ${isActive ? activeText : inactiveText}`}
                        >
                            <span
                                ref={element => {
                                    labelRefs.current[index] = element;
                                }}
                                // 标签不作落点：落点统一是按钮，隐式捕获与
                                // touch-action 都落在按钮上（inline 元素不吃
                                // touch-action）。
                                className="relative pointer-events-none"
                                // 透明胶囊下给文字一层淡淡阴影兜底对比度，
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
