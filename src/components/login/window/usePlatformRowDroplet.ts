import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { animate, useMotionValue, useTransform, type AnimationPlaybackControls } from 'framer-motion';
import { useKitReducedMotion } from '../../modal/settings/kit/motion';
import {
    clampPillCenter,
    DEFLATE_SPRING,
    DRAG_THRESHOLD_PX,
    dropletVisible,
    dropletVisualLeft,
    edgeAutoScrollVelocity,
    isClickBlockedBySession,
    isHoverSuppressedAfterTouch,
    isPointerReleased,
    lostPointerCaptureDisposition,
    pillCoverageOf,
    pillGeometryAt,
    platformRowChosenFloorAt,
    platformRowColorWeight,
    platformRowDepartingColorWeight,
    platformDropletVisualHeight,
    platformDropletVisualWidth,
    platformRowLabelColor,
    PLATFORM_ROW_CHOSEN_COLOR_FLOOR,
    PLATFORM_ROW_CHOSEN_FLOOR_FADE_MS,
    pointerDownDisposition,
    PILL_EDGE_GAP_PX,
    PILL_INSET_X_PX,
    PILL_SNAP_SPRING,
    pointerLayoutX,
    PRESS_SCALE_X,
    pressDisposition,
    pressedTabIndexAt,
    pressPillHeightFor,
    SCALE_DECAY_DELAY_MS,
    SCALE_SPRING,
    shouldCapturePointerOnDrag,
    shouldSuppressClick,
    slidingTabLabelScale,
    smoothScaleX,
    snapTabIndexAt,
    tabCenter,
    TAP_DEFLATE_SPRING,
    TAP_SLIDE_SPRING,
    TOUCH_HOVER_SUPPRESS_MS,
    tapPressDisposition,
    waitForSettlePosition,
    type PillSpring,
    type SlidingTabGeometry,
    type SuppressedClick,
} from '../../shared/liquidDropletModel';

// src/components/login/window/usePlatformRowDroplet.ts
// 登录窗口横排平台行的液态玻璃水滴控制器：与首页顶部页签同一套视觉
// （共用 LiquidDroplet + liquidDropletModel 纯规则），交互语义按平台行
// 自己的来——水滴落在高亮的平台上（指针/键盘指着的，没有指着就是
// 选中的），悬停与方向键只移水滴不选平台，轻点未选中平台水滴以慢
// 弹簧滑过去、click 照常选中，按住横拖跟手、松手吸附最近可用平台并
// 选中，off 平台不膨胀不吸附。横向手势归拖动选择（touch-action:
// pan-y，竖滑仍滚窗口），横滚靠拖到边缘自动滚动、桌面滚轮与键盘/
// 选中滚入（后三者在 PlatformColumn）。坐标用底槽内的布局坐标，
// 手指屏幕坐标按底槽 rect 与实测缩放比换算；位置/宽度/缩放走
// MotionValue、内容放大直写 DOM，拖动逐帧不进 React state。

/** 一行在列表内容里的位置和大小，带小数。不用 offset*：它们取整，各行平分列高时最后一行取整后的底边
 * 可能比列表多 1px，高亮块就把列表撑出滚动条；滚动条让行变窄、溢出消失，再量又变回去，
 * 来回不停到 React 报更新层数超限（#913）。getBoundingClientRect 带着祖先的缩放（窗口打开时的动画），
 * 所以用行的布局高度把缩放除掉。行没排版（display: none、jsdom）时布局高度是 auto，就不除。 */
export const measureRowBox = (list: HTMLElement, row: HTMLElement): { x: number; y: number; w: number; h: number } => {
    const listRect = list.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const height = parseFloat(getComputedStyle(row).height);
    const scale = height > 0 && rowRect.height > 0 ? rowRect.height / height : 1;
    return {
        x: (rowRect.left - listRect.left) / scale - list.clientLeft + list.scrollLeft,
        y: (rowRect.top - listRect.top) / scale - list.clientTop + list.scrollTop,
        w: rowRect.width / scale,
        h: rowRect.height / scale,
    };
};

// 弹簧与尺寸常量与顶部页签共用模型里的一份（PILL_SNAP_SPRING 吸附、
// SCALE_SPRING 膨胀/拉伸、DEFLATE_SPRING 松手慢收缩、TAP_DEFLATE_SPRING
// 轻点滑动途中慢收缩），不在这里再抄一份。

export type PlatformRowDropletItem = {
    id: string;
    /** off 平台：不膨胀、不吸附、不选中。 */
    disabled: boolean;
};

type PlatformRowDropletArgs = {
    /** 横排时才工作；竖列保持原高亮块，这个控制器不接管。 */
    active: boolean;
    items: readonly PlatformRowDropletItem[];
    /** 高亮的平台（pointed ?? chosen）：水滴静止落在这里。 */
    litId: string | null;
    chosenId: string | null;
    onChooseIndex: (index: number) => void;
    setPointedId: (id: string | null) => void;
    /** 横滚容器（边缘自动滚动滚它）。 */
    listRef: RefObject<HTMLDivElement | null>;
    /** 透明玻璃底槽：水滴坐标的原点，指针事件挂在它上面。 */
    troughRef: RefObject<HTMLDivElement | null>;
    itemElement: (id: string) => HTMLElement | null;
};

type DragSession = {
    pointerId: number;
    /** 触摸松手后要抑制兼容 mouseenter 改 pointed（见 finishDrag）。 */
    pointerType: string;
    startClientX: number;
    startClientY: number;
    /** 底槽 rect 左缘（屏幕坐标）；每次 move 刷新（横滚会平移底槽）。 */
    troughLeft: number;
    scaleRatio: number;
    dragging: boolean;
    pressedIndex: number;
    pressedId: string;
    lastClientX: number;
    lastClientY: number;
    lastTime: number;
};

export const usePlatformRowDroplet = ({ active, items, litId, chosenId, onChooseIndex, setPointedId, listRef, troughRef, itemElement }: PlatformRowDropletArgs) => {
    // 登录窗已有的 reduced 机制（kit 的 uiMicroMotion 面）：直接落位、不膨胀。
    const calm = useKitReducedMotion();
    const contentRefs = useRef<(HTMLElement | null)[]>([]);
    const geometriesRef = useRef<SlidingTabGeometry[]>([]);
    const dragRef = useRef<DragSession | null>(null);
    const positionControlsRef = useRef<AnimationPlaybackControls[]>([]);
    const scaleControlsRef = useRef<AnimationPlaybackControls[]>([]);
    const animationTokenRef = useRef(0);
    /** 正在滑向的平台：lit 随之变化时 effect 不重复驱动同一段动画。 */
    const animatingToRef = useRef<string | null>(null);
    const suppressClickRef = useRef<SuppressedClick | null>(null);
    const placedRef = useRef(false);
    const pendingRemeasureRef = useRef(false);
    const detachWindowRef = useRef<(() => void) | null>(null);
    const handledMoveRef = useRef<PointerEvent | null>(null);
    const scaleDecayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const scaleDecayControlsRef = useRef<AnimationPlaybackControls | null>(null);
    const pressRestoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const edgeScrollFrameRef = useRef<number | null>(null);
    /** lit 这次变化的来路：悬停/键盘快滑，外部改选中慢滑（同顶部）。
     *  标记只活一拍：noteLitCause 后若 lit 没变（指着的本来就是它），
     *  定时器把它清回 external，不让残留标记把下一次外部改选中误判
     *  成悬停快滑。 */
    const litCauseRef = useRef<'hover' | 'keyboard' | 'external'>('external');
    const litCauseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const prevLitIdRef = useRef<string | null>(null);
    /** 触摸 session 正常结束的时刻 + 抑制窗口：兼容 mouseenter 在窗口
     *  内不改 pointed（判定见模型 isHoverSuppressedAfterTouch）。 */
    const hoverSuppressUntilRef = useRef(0);
    /** chosen 颜色下限的过渡：按平台 id 记翻转帧的旧值、目标与起点，
     *  当前值由模型 platformRowChosenFloorAt 按时刻算（没有记录的
     *  平台：chosen 是满下限、其余 0，首帧与切回横排直接稳态）。
     *  下限随身份一帧翻档会在点选帧跳色，过渡的道理见模型注释。 */
    const chosenFloorRef = useRef(new Map<string, { from: number; to: number; start: number }>());
    const chosenFloorFrameRef = useRef<number | null>(null);
    const prevChosenIdRef = useRef<string | null>(chosenId);
    /** 最近一次内容绘制的形态：下限过渡逐帧按它重绘（水滴停稳、
     *  没有覆盖动画在跑时也要把下限的涨落画出来）；clear 是切竖列
     *  时的全清，重绘仍全清、不把下限带进竖列。 */
    const lastPaintRef = useRef<
        | { kind: 'coverage'; pill: { left: number; width: number } }
        | { kind: 'resting'; index: number }
        | { kind: 'clear' }
    >({ kind: 'clear' });
    /** 最近一次实际画到各行的颜色/放大权重，按平台 id 记（过滤让
     *  行下标移位时也不串行）：lit 变空时 departing 淡出从这里
     *  快照出发，不从过期形态（resting 旧行/coverage 旧位置）
     *  重绘满格。 */
    const lastWeightsRef = useRef(new Map<string, { color: number; scale: number }>());
    /** lit 变空后的内容淡出：快照权重 + 起点，260ms 内颜色与
     *  放大同步落到下限/0 并清 inline（见模型
     *  platformRowDepartingColorWeight）。淡出期间水滴可能还在
     *  滑动/收缩，覆盖绘制与下限 tick 都改走淡出重绘，不把旧行
     *  盖回满格；lit 重新出现或按下后包络只作衰减下限。 */
    const departingRef = useRef<{
        start: number;
        weights: Map<string, { color: number; scale: number }>;
        /** true：lit 还空着，绘制只走淡出；false：lit 已回来/已按下，
         *  淡出包络只作衰减下限与覆盖取大，不闪回满格。 */
        fadingOnly: boolean;
    } | null>(null);
    const [ready, setReadyRaw] = useState(false);
    const readyRef = useRef(false);
    const setReady = useCallback((value: boolean) => {
        readyRef.current = value;
        setReadyRaw(value);
    }, []);
    const [moving, setMovingRaw] = useState(false);
    /** 收缩动画在跑：位置先停稳/lit 先变空时靠它把水滴留到收缩收完
     *  再隐藏（可见性判定见模型 dropletVisible），不中途消失。 */
    const [shrinking, setShrinkingRaw] = useState(false);
    // moving/shrinking 的 ref 镜像：lit 变空的 layout effect 要同步读
    // 当前值决定藏不藏，又不能把 state 放进 deps（effect 重跑会抢几何）。
    const movingRef = useRef(false);
    const shrinkingRef = useRef(false);
    const setMoving = useCallback((value: boolean) => {
        movingRef.current = value;
        setMovingRaw(value);
    }, []);
    const setShrinking = useCallback((value: boolean) => {
        shrinkingRef.current = value;
        setShrinkingRaw(value);
    }, []);

    const pillLeft = useMotionValue(0);
    const pillWidth = useMotionValue(0);
    const pillStretchX = useMotionValue(1);
    /** 水滴膨胀目标高（measure 按行高与祖先缩放刷新：膨胀到上下
     *  各溢出底槽约 12px）；初值行高 36 时的数。静止高不再恒为
     *  行高-4，按模型 platformDropletVisualHeight 由胶囊宽派生
     *  （放大后内容高 + 上下各 7px 边距，不贴图标/名字）。 */
    const pillPressHeight = useMotionValue(65);
    const pillInflate = useMotionValue(0);
    /** 视觉高/宽/左缘：平台行水滴比放大后的图标+名字宽松一圈
     *  （静止左右各留 12px、上下各留 7px，膨胀左右至少 14px 且
     *  宽高比仍不低于 1.65，见模型 platformDropletVisualWidth/
     *  Height，边距按放大后的视觉内容算）；以胶囊中心为轴加宽、
     *  中心不动，覆盖/吸附/内容放大仍按 pillLeft/pillWidth 原
     *  几何，不被视觉尺寸污染。顶部页签保持贴字、不吃这圈边距。 */
    const pillHeight = useTransform(
        [pillWidth, pillPressHeight, pillInflate],
        ([width, pressHeight, inflate]: number[]) => platformDropletVisualHeight(width, pressHeight, inflate),
    );
    const pillVisualWidth = useTransform(
        [pillWidth, pillStretchX, pillPressHeight, pillInflate],
        ([width, stretch, pressHeight, inflate]: number[]) => platformDropletVisualWidth(width, pressHeight, inflate, stretch),
    );
    const pillVisualLeft = useTransform(
        [pillLeft, pillWidth, pillVisualWidth],
        ([left, width, visualWidth]: number[]) => dropletVisualLeft(left, width, visualWidth),
    );

    const activeRef = useRef(active);
    const itemsRef = useRef(items);
    const litIdRef = useRef(litId);
    const chosenIdRef = useRef(chosenId);
    const onChooseIndexRef = useRef(onChooseIndex);
    const setPointedIdRef = useRef(setPointedId);
    const itemElementRef = useRef(itemElement);
    useLayoutEffect(() => {
        activeRef.current = active;
        itemsRef.current = items;
        litIdRef.current = litId;
        chosenIdRef.current = chosenId;
        onChooseIndexRef.current = onChooseIndex;
        setPointedIdRef.current = setPointedId;
        itemElementRef.current = itemElement;
    });

    const measure = useCallback((): SlidingTabGeometry[] => {
        const trough = troughRef.current;
        let itemHeight = 0;
        const geometries = itemsRef.current.map(item => {
            const element = itemElementRef.current(item.id);
            const box = trough && element ? measureRowBox(trough, element) : null;
            if (box && box.h > itemHeight) itemHeight = box.h;
            return {
                left: (box?.x ?? 0) + PILL_INSET_X_PX,
                width: Math.max((box?.w ?? 0) - PILL_INSET_X_PX * 2, 0),
                disabled: item.disabled,
            };
        });
        geometriesRef.current = geometries;
        // 底槽高 = 行高 + 5（p-0.5 上下 4px + 0.5px 边框上下 1px），
        // pressPillHeightFor 按行高反推膨胀高，屏幕上上下各溢出底槽
        // 约 12px（祖先缩放补偿同顶部）。
        if (trough && itemHeight > 4) {
            const rectHeight = trough.getBoundingClientRect().height;
            const ancestorScale = trough.offsetHeight > 0 && rectHeight > 0 ? rectHeight / trough.offsetHeight : 1;
            pillPressHeight.set(pressPillHeightFor(itemHeight, ancestorScale));
        }
        return geometries;
    }, [pillPressHeight, troughRef]);

    const stopScaleDecay = useCallback(() => {
        if (scaleDecayTimerRef.current !== null) {
            clearTimeout(scaleDecayTimerRef.current);
            scaleDecayTimerRef.current = null;
        }
        scaleDecayControlsRef.current?.stop();
        scaleDecayControlsRef.current = null;
    }, []);

    const stopEdgeScroll = useCallback(() => {
        if (edgeScrollFrameRef.current !== null) {
            cancelAnimationFrame(edgeScrollFrameRef.current);
            edgeScrollFrameRef.current = null;
        }
    }, []);

    const detachWindowListeners = useCallback(() => {
        detachWindowRef.current?.();
        detachWindowRef.current = null;
    }, []);

    const resetLitCause = useCallback(() => {
        if (litCauseTimerRef.current !== null) {
            clearTimeout(litCauseTimerRef.current);
            litCauseTimerRef.current = null;
        }
        litCauseRef.current = 'external';
    }, []);

    const stopAnimations = useCallback(() => {
        animationTokenRef.current += 1;
        positionControlsRef.current.forEach(controls => controls.stop());
        positionControlsRef.current = [];
        scaleControlsRef.current.forEach(controls => controls.stop());
        scaleControlsRef.current = [];
        animatingToRef.current = null;
        setShrinking(false);
        stopScaleDecay();
    }, [setShrinking, stopScaleDecay]);

    /** 某平台此刻的 chosen 颜色下限：过渡中按时刻算，稳态 chosen
     *  满下限、其余 0。 */
    const chosenFloorAt = useCallback((id: string, now: number): number => {
        const transition = chosenFloorRef.current.get(id);
        if (transition) return platformRowChosenFloorAt(transition.from, transition.to, now - transition.start);
        return id === chosenIdRef.current ? PLATFORM_ROW_CHOSEN_COLOR_FLOOR : 0;
    }, []);

    /** departing 淡出包络在某行的当前颜色/放大权重（快照 smoothstep
     *  衰减到 0）；没有淡出或已淡完返回 null。lit 回来后覆盖绘制
     *  与它取大：旧行从淡到一半的权重继续落，不被水滴覆盖一帧
     *  盖回满格再落。 */
    const departingEnvelope = useCallback((id: string | undefined, now: number): { color: number; scale: number } | null => {
        const departing = departingRef.current;
        if (!departing || !id) return null;
        const elapsed = now - departing.start;
        if (elapsed >= PLATFORM_ROW_CHOSEN_FLOOR_FADE_MS) return null;
        const snapshot = departing.weights.get(id);
        if (!snapshot) return null;
        return {
            color: platformRowDepartingColorWeight(snapshot.color, 0, elapsed),
            scale: platformRowChosenFloorAt(snapshot.scale, 0, elapsed),
        };
    }, []);

    /** 静止态内容：高亮平台满格色 + 封顶放大；chosen 不在高亮处
     *  时只写下限色、不放大（下限过渡中写当前值，旧 chosen 的
     *  下限淡出也走这里）；其余清 inline 回到行基线色。index 为
     *  -1 时没有高亮平台，下限照写；clearAll 只给切竖列用，连
     *  下限一并清掉，竖列靠 bright + 色条标记 chosen。departing
     *  包络未淡完时与静止权重取大，滑动先停稳也不闪。 */
    const paintResting = useCallback((index: number, clearAll = false) => {
        if (clearAll) departingRef.current = null;
        else if (index >= 0 && departingRef.current) departingRef.current.fadingOnly = false;
        lastPaintRef.current = clearAll ? { kind: 'clear' } : { kind: 'resting', index };
        const now = performance.now();
        contentRefs.current.forEach((content, at) => {
            if (!content) return;
            const id = itemsRef.current[at]?.id;
            const floor = !clearAll && at !== index && id ? chosenFloorAt(id, now) : 0;
            const envelope = clearAll ? null : departingEnvelope(id, now);
            const color = Math.max(at === index ? 1 : floor, envelope?.color ?? 0);
            const scale = Math.max(at === index ? 1 : 0, envelope?.scale ?? 0);
            content.style.color = color > 0 ? platformRowLabelColor(color) : '';
            content.style.transform = scale > 0
                ? `scale(${slidingTabLabelScale(scale, content.offsetWidth, PILL_EDGE_GAP_PX)})`
                : '';
            if (id) lastWeightsRef.current.set(id, { color, scale });
        });
    }, [chosenFloorAt, departingEnvelope]);

    /** lit 变空后的内容淡出重绘：颜色从快照权重淡到当前下限、
     *  放大从快照覆盖权重淡到 0（260ms 同步，见模型
     *  platformRowDepartingColorWeight），到点清 inline。lastPaint
     *  同步改 resting(-1)：下限 tick 与滑动/收缩收尾再重绘也只
     *  写下限，不按过期形态把旧行盖回满格。淡完仍留 departing
     *  守门（fadingOnly），滑动逐帧覆盖绘制不能把满格盖回来，
     *  直到 lit 回来或按下。 */
    const paintDeparting = useCallback(() => {
        const departing = departingRef.current;
        if (!departing) return;
        const now = performance.now();
        const elapsed = now - departing.start;
        if (elapsed >= PLATFORM_ROW_CHOSEN_FLOOR_FADE_MS) {
            paintResting(-1);
            return;
        }
        lastPaintRef.current = { kind: 'resting', index: -1 };
        contentRefs.current.forEach((content, at) => {
            if (!content) return;
            const id = itemsRef.current[at]?.id;
            const snapshot = id ? departing.weights.get(id) : undefined;
            const floor = id ? chosenFloorAt(id, now) : 0;
            const color = platformRowDepartingColorWeight(snapshot?.color ?? 0, floor, elapsed);
            const scale = platformRowChosenFloorAt(snapshot?.scale ?? 0, 0, elapsed);
            content.style.color = color > 0 ? platformRowLabelColor(color) : '';
            content.style.transform = scale > 0
                ? `scale(${slidingTabLabelScale(scale, content.offsetWidth, PILL_EDGE_GAP_PX)})`
                : '';
            if (id) lastWeightsRef.current.set(id, { color, scale });
        });
    }, [chosenFloorAt, paintResting]);

    /** 内容（图标+名字整体）放大与名字色随水滴覆盖比例连续变化；
     *  off 平台覆盖封顶，不该看起来被选中。放大只走 transform、
     *  不改布局不挤邻行，且只跟覆盖：chosen 不在水滴底下时不靠
     *  放大标记。颜色直写内容层（名字继承），权重取覆盖与 chosen
     *  下限的大者（platformRowColorWeight）：水滴指向他行时 chosen
     *  色只降到下限、不与普通行无异；不靠 bright class 在
     *  lit/chosen 翻转时整档跳色闪字（见模型 platformRowLabelColor）。
     *  lit 还空着的 departing 期间，滑动逐帧覆盖绘制改走淡出：
     *  水滴还压在旧行上也不能把满格色与放大盖回来；lit 回来后
     *  覆盖与淡出包络取大，旧行继续落、不闪回。 */
    const paintCoverage = useCallback((pill: { left: number; width: number }) => {
        if (departingRef.current?.fadingOnly) {
            paintDeparting();
            return;
        }
        lastPaintRef.current = { kind: 'coverage', pill: { ...pill } };
        const now = performance.now();
        geometriesRef.current.forEach((geometry, index) => {
            const content = contentRefs.current[index];
            if (!content) return;
            const weight = pillCoverageOf(pill, geometry) * (geometry.disabled ? 0.35 : 1);
            const id = itemsRef.current[index]?.id;
            const floor = id ? chosenFloorAt(id, now) : 0;
            const envelope = departingEnvelope(id, now);
            const color = Math.max(platformRowColorWeight(weight, floor), envelope?.color ?? 0);
            const scale = Math.max(weight, envelope?.scale ?? 0);
            content.style.color = platformRowLabelColor(color);
            content.style.transform = `scale(${slidingTabLabelScale(scale, content.offsetWidth, PILL_EDGE_GAP_PX)})`;
            if (id) lastWeightsRef.current.set(id, { color, scale });
        });
    }, [chosenFloorAt, departingEnvelope, paintDeparting]);

    /** 按最近一次绘制形态重绘：下限过渡逐帧靠它把涨落画出来，
     *  水滴停稳、拖动按住不动时没有覆盖动画替它重绘。lit 还空着
     *  的 departing 优先按淡出重绘，不按过期形态写满格；lit 已
     *  回来则按覆盖/静止形态重绘，包络在里面取大。 */
    const repaintLastPaint = useCallback(() => {
        if (departingRef.current?.fadingOnly) {
            paintDeparting();
            return;
        }
        const last = lastPaintRef.current;
        if (last.kind === 'coverage') paintCoverage(last.pill);
        else if (last.kind === 'resting') paintResting(last.index);
        else paintResting(-1, true);
    }, [paintCoverage, paintDeparting, paintResting]);

    const chosenFloorTickRef = useRef<() => void>(() => { });
    const scheduleChosenFloorFrame = useCallback(() => {
        if (chosenFloorFrameRef.current !== null) return;
        chosenFloorFrameRef.current = requestAnimationFrame(() => chosenFloorTickRef.current());
    }, []);
    useLayoutEffect(() => {
        chosenFloorTickRef.current = () => {
            chosenFloorFrameRef.current = null;
            repaintLastPaint();
            const now = performance.now();
            const departing = departingRef.current;
            const fading = [...chosenFloorRef.current.values()]
                .some(entry => entry.from !== entry.to && now - entry.start < PLATFORM_ROW_CHOSEN_FLOOR_FADE_MS)
                || (departing !== null && now - departing.start < PLATFORM_ROW_CHOSEN_FLOOR_FADE_MS);
            if (fading) scheduleChosenFloorFrame();
        };
    });

    /** lit 变空：内容从当前实际权重 departing 淡出（快照按 id，
     *  过滤移位不串行），水滴滑动/收缩照常收尾但不再盖回满格。
     *  reduced-motion 直接清到稳态下限，不淡。 */
    const beginDeparting = useCallback(() => {
        if (calm) {
            departingRef.current = null;
            paintResting(-1);
            return;
        }
        const weights = new Map<string, { color: number; scale: number }>();
        itemsRef.current.forEach(item => {
            const weight = lastWeightsRef.current.get(item.id);
            if (weight) weights.set(item.id, weight);
        });
        departingRef.current = {
            start: performance.now(),
            weights,
            fadingOnly: true,
        };
        paintDeparting();
        scheduleChosenFloorFrame();
    }, [calm, paintDeparting, paintResting, scheduleChosenFloorFrame]);

    // chosen 身份翻转：新旧两行的下限都从翻转帧的当前值过渡到新
    // 目标，不一帧翻档（道理见模型 platformRowChosenFloorAt）。
    // 本 effect 声明在主对齐 effect 之前：翻转帧主 effect 的滑动/
    // 静止绘制读到的已是过渡起点值，与翻转前一帧同色。竖列与
    // reduced-motion 直接稳态（竖列 bright 标记、calm 直接落位），
    // 并按最近形态重绘把稳态写上。
    useLayoutEffect(() => {
        const previous = prevChosenIdRef.current;
        prevChosenIdRef.current = chosenId;
        if (!active || calm) {
            if (chosenFloorFrameRef.current !== null) cancelAnimationFrame(chosenFloorFrameRef.current);
            chosenFloorFrameRef.current = null;
            chosenFloorRef.current.clear();
            // 竖列/reduced-motion 直接稳态：departing 淡出作废，
            // lastPaint 落 resting(-1) 后重绘只写稳态下限（切竖列
            // 随后主 effect 全清，不把下限带进竖列）。
            if (departingRef.current) {
                departingRef.current = null;
                lastPaintRef.current = { kind: 'resting', index: -1 };
            }
            repaintLastPaint();
            return;
        }
        if (previous === chosenId) return;
        const now = performance.now();
        // 起点按翻转前的身份算：chosenIdRef 已是新值，无过渡记录时
        // 稳态下限属于 previous（chosen 从无到有/从有到无也一样，
        // 不能让新 chosen 一帧垫满下限、旧 chosen 一帧撤光）。
        const starts = [previous, chosenId]
            .filter((id): id is string => id !== null)
            .map(id => {
                const entry = chosenFloorRef.current.get(id);
                const from = entry
                    ? platformRowChosenFloorAt(entry.from, entry.to, now - entry.start)
                    : id === previous ? PLATFORM_ROW_CHOSEN_COLOR_FLOOR : 0;
                return { id, from };
            });
        starts.forEach(({ id, from }) => {
            chosenFloorRef.current.set(id, {
                from,
                to: id === chosenId ? PLATFORM_ROW_CHOSEN_COLOR_FLOOR : 0,
                start: now,
            });
        });
        scheduleChosenFloorFrame();
    }, [active, calm, chosenId, repaintLastPaint, scheduleChosenFloorFrame]);

    /** 水滴位置/宽度弹簧滑到某个平台几何（悬停、键盘、轻点、吸附、
     *  收回共用）：从当前位置带速度出发，连续快速点/移从半路继续。
     *  调用前须已 stopAnimations 作废旧动画。停稳后重测对齐。 */
    const slideTo = useCallback((
        geometry: SlidingTabGeometry,
        targetId: string | null,
        spring: PillSpring,
        velocity: { left: number; width: number },
    ) => {
        paintCoverage({ left: pillLeft.get(), width: pillWidth.get() });
        const token = animationTokenRef.current;
        animatingToRef.current = targetId;
        setMoving(true);
        const positionControls = [
            animate(pillLeft, geometry.left, { ...spring, velocity: velocity.left, onUpdate: () => paintCoverage({ left: pillLeft.get(), width: pillWidth.get() }) }),
            animate(pillWidth, geometry.width, { ...spring, velocity: velocity.width }),
        ];
        positionControlsRef.current = positionControls;
        // 完成只等位置/宽度：按下会接管并 stop 掉缩放动画，被 stop 的
        // Promise 永不 resolve，等它会让 animatingTo/moving 永远清不掉
        // （见模型 waitForSettlePosition）。
        void waitForSettlePosition({
            positionControls: positionControls.map(control => control.then(() => undefined)),
            scaleControls: [],
        }).then(() => {
            if (animationTokenRef.current !== token) return;
            positionControlsRef.current = [];
            animatingToRef.current = null;
            // 按下 session 还在（膨胀归 session 管）时不抢位置/moving，
            // 松手处置会收尾；这里只清滑动标记防卡住。
            if (dragRef.current) return;
            pendingRemeasureRef.current = false;
            const geometries = measure();
            const alignId = targetId ?? litIdRef.current;
            const alignIndex = itemsRef.current.findIndex(item => item.id === alignId);
            const aligned = alignIndex >= 0 ? geometries.at(alignIndex) : undefined;
            if (aligned) {
                pillLeft.set(aligned.left);
                pillWidth.set(aligned.width);
            }
            // lit 途中变空（chosen 被清/改选到被过滤的平台）：收尾
            // 按当前 lit 重绘，不按滑动目标写满格——目标行只剩
            // departing 淡出/下限，淡完清 inline。
            if (litIdRef.current === null) {
                if (departingRef.current?.fadingOnly) {
                    paintDeparting();
                    scheduleChosenFloorFrame();
                } else {
                    paintResting(-1);
                }
            } else {
                paintResting(alignIndex);
            }
            setMoving(false);
        });
    }, [measure, paintCoverage, paintDeparting, paintResting, pillLeft, pillWidth, scheduleChosenFloorFrame, setMoving]);

    /** 按下膨胀成水滴：轻点未高亮平台时膨胀着从当前位置以慢弹簧滑
     *  过去（click 选中后 lit 变化，effect 见 animatingTo 已是目标、
     *  不重复驱动），按的就是水滴所在平台时原地膨胀，还没落位/没有
     *  高亮时只在落点出现（判定见模型 tapPressDisposition）。
     *  reduced-motion 直接落位、不膨胀。 */
    const inflatePill = useCallback((geometry: SlidingTabGeometry, pressedId: string) => {
        const velocity = { left: pillLeft.getVelocity(), width: pillWidth.getVelocity() };
        const disposition = tapPressDisposition({
            activeIndex: itemsRef.current.findIndex(item => item.id === litIdRef.current),
            placed: placedRef.current,
            pillCenter: pillLeft.get() + pillWidth.get() / 2,
            pressedCenter: tabCenter(geometry),
        });
        stopAnimations();
        // 按下是新的指向：departing 不再只走淡出，覆盖绘制恢复
        // 跟手指，旧行包络作衰减下限继续落、不闪回满格。
        if (departingRef.current) departingRef.current.fadingOnly = false;
        setMoving(true);
        if (calm) {
            pillLeft.set(geometry.left);
            pillWidth.set(geometry.width);
            paintCoverage(geometry);
            pillStretchX.set(1);
            pillInflate.set(0);
            return;
        }
        if (disposition === 'slide') {
            slideTo(geometry, pressedId, TAP_SLIDE_SPRING, velocity);
        } else {
            pillLeft.set(geometry.left);
            pillWidth.set(geometry.width);
            paintCoverage(geometry);
        }
        scaleControlsRef.current = [
            animate(pillStretchX, PRESS_SCALE_X, SCALE_SPRING),
            animate(pillInflate, 1, SCALE_SPRING),
        ];
    }, [calm, paintCoverage, pillInflate, pillLeft, pillStretchX, pillWidth, setMoving, slideTo, stopAnimations]);

    /** 水滴柔和收缩贴合，收完再清 moving/shrinking。slow 给轻点滑动
     *  途中松手用（TAP_DEFLATE_SPRING 尾巴更长）；其余松手走
     *  DEFLATE_SPRING 慢收，不再用膨胀弹簧一下缩没。 */
    const deflatePill = useCallback((options?: { keepMoving?: boolean; slow?: boolean }) => {
        if (calm) {
            pillStretchX.set(1);
            pillInflate.set(0);
            setShrinking(false);
            if (!options?.keepMoving) setMoving(false);
            return;
        }
        scaleControlsRef.current.forEach(controls => controls.stop());
        const spring = options?.slow ? TAP_DEFLATE_SPRING : DEFLATE_SPRING;
        const controls = [
            animate(pillStretchX, 1, spring),
            animate(pillInflate, 0, spring),
        ];
        scaleControlsRef.current = controls;
        setShrinking(true);
        // 完成只认 controls 身份不认 token：位置重定向会递增 token 却不
        // 停收缩，认 token 会让 shrinking 永远清不掉；被 stop 的 controls
        // 已被新数组替换，身份对不上也不会误清。
        void Promise.all(controls.map(control => control.then(() => undefined))).then(() => {
            if (scaleControlsRef.current !== controls) return;
            setShrinking(false);
            // 收缩收尾不只清状态：lit 变空的 departing 淡出若还没
            // 落完，按淡出重绘并续帧到清 inline，不留满格残留。
            if (departingRef.current?.fadingOnly) {
                paintDeparting();
                scheduleChosenFloorFrame();
            }
            if (dragRef.current || animatingToRef.current !== null) return;
            setMoving(false);
        });
    }, [calm, paintDeparting, pillInflate, pillStretchX, scheduleChosenFloorFrame, setMoving, setShrinking]);

    /** 水滴滑到某个平台几何并收缩贴合；calm 时直接落位。 */
    const settlePill = useCallback((
        geometry: SlidingTabGeometry,
        targetId: string | null,
        options?: { spring?: PillSpring; scaleSpring?: PillSpring },
    ) => {
        const velocity = { left: pillLeft.getVelocity(), width: pillWidth.getVelocity() };
        stopAnimations();
        // 有目标的 settle 是 lit 回来/吸附：departing 包络只作衰减
        // 下限与覆盖取大，不再只走淡出。
        if (departingRef.current) departingRef.current.fadingOnly = false;
        if (calm) {
            pillLeft.set(geometry.left);
            pillWidth.set(geometry.width);
            pillStretchX.set(1);
            pillInflate.set(0);
            pendingRemeasureRef.current = false;
            paintResting(itemsRef.current.findIndex(item => item.id === targetId));
            setMoving(false);
            return;
        }
        const scaleSpring = options?.scaleSpring ?? DEFLATE_SPRING;
        const controls = [
            animate(pillStretchX, 1, scaleSpring),
            animate(pillInflate, 0, scaleSpring),
        ];
        scaleControlsRef.current = controls;
        setShrinking(true);
        // 完成只认 controls 身份不认 token：位置重定向会递增 token 却不
        // 停收缩，认 token 会让 shrinking 永远清不掉；被 stop 的 controls
        // 已被新数组替换，身份对不上也不会误清。
        void Promise.all(controls.map(control => control.then(() => undefined))).then(() => {
            if (scaleControlsRef.current !== controls) return;
            setShrinking(false);
            if (departingRef.current?.fadingOnly) {
                paintDeparting();
                scheduleChosenFloorFrame();
            }
        });
        slideTo(geometry, targetId, options?.spring ?? PILL_SNAP_SPRING, velocity);
    }, [calm, paintDeparting, paintResting, pillInflate, pillLeft, pillStretchX, pillWidth, scheduleChosenFloorFrame, setMoving, setShrinking, slideTo, stopAnimations]);

    /** 按下预览没变成选择时把水滴收回：取消/转竖滑收回高亮平台
     *  （悬停语义不变），click 没来的安全网收回选中平台并清掉可能
     *  残留的 pointed，不停在没选中的平台上假装选中。没有可收回的
     *  平台就在落点收缩后隐藏。 */
    const restoreAfterPress = useCallback((target: 'lit' | 'chosen') => {
        if (target === 'chosen') setPointedIdRef.current(null);
        const geometries = measure();
        const targetId = target === 'chosen' ? chosenIdRef.current : litIdRef.current;
        const targetIndex = itemsRef.current.findIndex(item => item.id === targetId);
        const geometry = targetIndex >= 0 ? geometries.at(targetIndex) : undefined;
        if (geometry) {
            settlePill(geometry, targetId, { spring: TAP_SLIDE_SPRING, scaleSpring: TAP_DEFLATE_SPRING });
            return;
        }
        stopAnimations();
        // 没有可收回的平台（lit/chosen 已空或被过滤）：内容
        // departing 淡出清 inline，不停在按下预览的满格上。
        beginDeparting();
        deflatePill();
    }, [beginDeparting, deflatePill, measure, settlePill, stopAnimations]);

    // 首帧落位、lit 变化（悬停/键盘/选中/搜索过滤）与几何变化时对齐；
    // 按下/拖动 session 期间水滴归手指与落点管，外部变化不抢。
    useLayoutEffect(() => {
        if (!active) {
            // 横排切竖列：正在按住/拖动也一律取消——清 session、动画、
            // 安全网与边缘滚动帧，水滴收起；松手事件之后到达时
            // session 已没了，不会吸附选中第一个可用平台。没什么可
            // 取消时直接返回：items 每帧是新数组、effect 每帧跑，
            // 无条件 setState 会自己触发自己。
            if (!placedRef.current && !readyRef.current && !dragRef.current
                && animatingToRef.current === null && !movingRef.current && !shrinkingRef.current
                && pressRestoreTimerRef.current === null && edgeScrollFrameRef.current === null) {
                prevLitIdRef.current = litId;
                departingRef.current = null;
                lastPaintRef.current = { kind: 'clear' };
                return;
            }
            placedRef.current = false;
            prevLitIdRef.current = litId;
            resetLitCause();
            dragRef.current = null;
            detachWindowListeners();
            stopEdgeScroll();
            if (pressRestoreTimerRef.current !== null) clearTimeout(pressRestoreTimerRef.current);
            pressRestoreTimerRef.current = null;
            hoverSuppressUntilRef.current = 0;
            stopAnimations();
            pillStretchX.set(1);
            pillInflate.set(0);
            paintResting(-1, true);
            setMoving(false);
            setReady(false);
            return;
        }
        const geometries = measure();
        const litIndex = items.findIndex(item => item.id === litId);
        const geometry = litIndex >= 0 ? geometries.at(litIndex) : undefined;
        if (!placedRef.current) {
            prevLitIdRef.current = litId;
            if (geometry) {
                placedRef.current = true;
                pillLeft.set(geometry.left);
                pillWidth.set(geometry.width);
                setReady(true);
                paintResting(litIndex);
            }
            return;
        }
        if (dragRef.current) {
            prevLitIdRef.current = litId;
            resetLitCause();
            return;
        }
        if (litId !== prevLitIdRef.current) {
            const cause = litCauseRef.current;
            resetLitCause();
            prevLitIdRef.current = litId;
            if (!geometry) {
                if (litId === null && (movingRef.current || shrinkingRef.current)) {
                    // lit 变空（chosen 有→无、改选到被过滤的平台）但
                    // 收缩/滑动没收完：水滴在原地收完再隐藏（可见性
                    // 靠 moving/shrinking），不中途消失；内容同步
                    // departing 淡出，lastPaint 落 resting(-1)，下限
                    // tick/滑动逐帧/收尾都不再按过期形态写满格，
                    // 旧行颜色与放大 260ms 落下并清 inline。
                    beginDeparting();
                    return;
                }
                // 高亮平台被搜索过滤掉（或 lit 静止变空）：水滴藏
                // 起来，下次出现直接落位，不从旧位置滑过来冒头；
                // 还在的旧行内容 departing 淡出清 inline。
                stopAnimations();
                pillStretchX.set(1);
                pillInflate.set(0);
                beginDeparting();
                placedRef.current = false;
                setMoving(false);
                return;
            }
            // lit 回来：departing 包络只作衰减下限与覆盖取大。
            if (departingRef.current) departingRef.current.fadingOnly = false;
            // 轻点按下已启动滑向这个平台，不重复驱动；停稳对齐真实几何。
            if (animatingToRef.current === litId) return;
            if (cause === 'hover' || cause === 'keyboard') {
                settlePill(geometry, litId, { spring: PILL_SNAP_SPRING, scaleSpring: DEFLATE_SPRING });
            } else {
                settlePill(geometry, litId, { spring: TAP_SLIDE_SPRING, scaleSpring: TAP_DEFLATE_SPRING });
            }
            return;
        }
        // lit 没变、几何变了（过滤、语言、头像出现）：没在滑就直接对齐，
        // 内容放大按新实测宽重刷封顶。
        if (animatingToRef.current === null && geometry) {
            pillLeft.set(geometry.left);
            pillWidth.set(geometry.width);
            paintResting(litIndex);
        }
    }, [active, beginDeparting, detachWindowListeners, items, litId, measure, paintResting, pillInflate, pillLeft, pillStretchX, pillWidth, resetLitCause, setMoving, setReady, settlePill, stopAnimations, stopEdgeScroll]);

    // 底槽尺寸变化（窗口变宽窄、字体加载）后重新对齐；拖动/动画中
    // 只记标记，move 时或停稳后重测，不中途抢几何。
    useEffect(() => {
        const trough = troughRef.current;
        if (!active || !trough || typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(() => {
            if (dragRef.current || animatingToRef.current !== null) {
                pendingRemeasureRef.current = true;
                return;
            }
            const geometries = measure();
            const litIndex = itemsRef.current.findIndex(item => item.id === litIdRef.current);
            const geometry = litIndex >= 0 ? geometries.at(litIndex) : undefined;
            if (!geometry) return;
            pillLeft.set(geometry.left);
            pillWidth.set(geometry.width);
            paintResting(litIndex);
        });
        observer.observe(trough);
        return () => observer.disconnect();
    }, [active, measure, paintResting, pillLeft, pillWidth, troughRef]);

    useEffect(() => () => {
        animationTokenRef.current += 1;
        positionControlsRef.current.forEach(controls => controls.stop());
        scaleControlsRef.current.forEach(controls => controls.stop());
        if (pressRestoreTimerRef.current !== null) clearTimeout(pressRestoreTimerRef.current);
        pressRestoreTimerRef.current = null;
        if (litCauseTimerRef.current !== null) clearTimeout(litCauseTimerRef.current);
        litCauseTimerRef.current = null;
        stopScaleDecay();
        stopEdgeScroll();
        if (chosenFloorFrameRef.current !== null) cancelAnimationFrame(chosenFloorFrameRef.current);
        chosenFloorFrameRef.current = null;
        detachWindowRef.current?.();
        detachWindowRef.current = null;
        dragRef.current = null;
    }, [stopEdgeScroll, stopScaleDecay]);

    /** 事件落点是哪个平台：读行上的下标标记；不在任何行上返回 -1。 */
    const indexFromTarget = useCallback((target: EventTarget | null): number => {
        const element = target instanceof Element ? target.closest('[data-row-index]') : null;
        const raw = element?.getAttribute('data-row-index');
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
        stopEdgeScroll();
        if (!activeRef.current) {
            // 已切竖列（active 变假的取消还没跑到这里就先松手）：只收尾，
            // 绝不吸附/onChoose，免得选中第一个可用平台。
            if (pressRestoreTimerRef.current !== null) clearTimeout(pressRestoreTimerRef.current);
            pressRestoreTimerRef.current = null;
            stopAnimations();
            pillStretchX.set(1);
            pillInflate.set(0);
            setMoving(false);
            return;
        }
        if (!cancelled && session.dragging && session.pointerType === 'touch') {
            // 触摸拖动松手后浏览器补发兼容 mouseenter：短窗口内抑制它
            // 改 pointed，水滴停在吸附选中的平台上（判定见模型）。轻点
            // 不抑制：兼容 mouseenter 把 pointed 对齐到点选的平台，
            // lit 随之跟上，正是需要的。
            hoverSuppressUntilRef.current = performance.now() + TOUCH_HOVER_SUPPRESS_MS;
        }
        if (!session.dragging) {
            // 没进拖动就松手：按选中平台原地回弹；按未选中平台且在它
            // 上面松手，click 随后选中，水滴按下时启动的慢滑动继续滑
            // 向落点、膨胀慢收，并挂安全网（click 没来就收回选中平台）；
            // 取消或落点外松手收回高亮平台。
            const expectClick = !cancelled && options?.releaseIndex === session.pressedIndex;
            if (session.pressedId === chosenIdRef.current || expectClick) {
                deflatePill({
                    keepMoving: expectClick && session.pressedId !== chosenIdRef.current,
                    slow: animatingToRef.current !== null,
                });
                if (expectClick && session.pressedId !== chosenIdRef.current) {
                    const pressedId = session.pressedId;
                    const chosenAtRelease = chosenIdRef.current;
                    if (pressRestoreTimerRef.current !== null) clearTimeout(pressRestoreTimerRef.current);
                    // 安全网：400ms 后 click 还没选中就收回；慢滑动本身
                    // 约 490–550ms，未停稳时先等它滑完再判定（每 200ms
                    // 复查，最多约 3 秒），不能因为动画在跑就放弃收回。
                    let checksLeft = 15;
                    const checkPressRestore = () => {
                        pressRestoreTimerRef.current = null;
                        if (dragRef.current) return;
                        if (chosenIdRef.current !== chosenAtRelease) return;
                        if (chosenIdRef.current === pressedId) return;
                        if (animatingToRef.current !== null && checksLeft > 0) {
                            checksLeft -= 1;
                            pressRestoreTimerRef.current = setTimeout(checkPressRestore, 200);
                            return;
                        }
                        restoreAfterPress('chosen');
                    };
                    pressRestoreTimerRef.current = setTimeout(checkPressRestore, 400);
                }
            } else {
                restoreAfterPress('lit');
            }
            return;
        }
        // 拖动松手后浏览器补发的那下 click 只挡结束位置附近、350ms 内的；
        // 键盘合成 click 与稍后的真实点按不误伤（判定见模型）。
        if (options?.suppressClick !== false) {
            suppressClickRef.current = { until: performance.now() + 350, x: clientX, y: clientY };
        }
        pendingRemeasureRef.current = false;
        const geometries = measure();
        // 吸附中心用松手坐标 + 新测几何算（横滚后底槽已平移）；取消
        // 不算吸附，吸回高亮平台、不选中。
        const litIndex = itemsRef.current.findIndex(item => item.id === litIdRef.current);
        let snapIndex = litIndex;
        if (!cancelled) {
            const trough = troughRef.current;
            let troughLeft = session.troughLeft;
            let scaleRatio = session.scaleRatio;
            if (trough) {
                const rect = trough.getBoundingClientRect();
                const measuredRatio = trough.offsetWidth > 0 ? rect.width / trough.offsetWidth : 1;
                scaleRatio = measuredRatio > 0 ? measuredRatio : 1;
                // 几何是底槽 padding box 坐标，原点要加上边框宽。
                troughLeft = rect.left + trough.clientLeft * scaleRatio;
            }
            const center = clampPillCenter(pointerLayoutX(clientX, troughLeft, scaleRatio), geometries);
            snapIndex = snapTabIndexAt(center, geometries);
        }
        const targetIndex = snapIndex >= 0 ? snapIndex : litIndex;
        const geometry = targetIndex >= 0 ? geometries.at(targetIndex) : undefined;
        const target = targetIndex >= 0 ? itemsRef.current.at(targetIndex) : undefined;
        if (!geometry || !target) {
            stopAnimations();
            beginDeparting();
            deflatePill();
            return;
        }
        settlePill(geometry, target.id);
        if (!cancelled) {
            // 吸附到哪就指着哪：pointed 跟上，lit 与选中一致，不靠
            // mouseenter 补；选中的没变就不重复触发 onChoose。
            setPointedIdRef.current(target.id);
            if (target.id !== chosenIdRef.current && !target.disabled) {
                onChooseIndexRef.current(targetIndex);
            }
        }
    }, [beginDeparting, deflatePill, detachWindowListeners, measure, pillInflate, pillStretchX, restoreAfterPress, setMoving, settlePill, stopAnimations, stopEdgeScroll, troughRef]);

    /** 拖动中手指贴近横滚容器边缘：自动滚动把后面的平台滚进来，
     *  水滴中心仍跟手指绝对位置（底槽随滚动平移，每帧重读 rect）。
     *  滚到头或手指离开边缘区就停；move 事件会按需重启。 */
    const updateEdgeScroll = useCallback((session: DragSession) => {
        const list = listRef.current;
        if (!list) return;
        const rect = list.getBoundingClientRect();
        if (edgeAutoScrollVelocity(session.lastClientX, rect.left, rect.right) === 0) {
            stopEdgeScroll();
            return;
        }
        if (edgeScrollFrameRef.current !== null) return;
        let lastTime = performance.now();
        const step = (now: number) => {
            edgeScrollFrameRef.current = null;
            if (dragRef.current !== session || !session.dragging) return;
            const elapsed = Math.min(now - lastTime, 50);
            lastTime = now;
            const view = list.getBoundingClientRect();
            const velocity = edgeAutoScrollVelocity(session.lastClientX, view.left, view.right);
            if (velocity === 0) return;
            const room = list.scrollWidth - list.clientWidth;
            const next = Math.min(Math.max(list.scrollLeft + (velocity * elapsed) / 1000, 0), Math.max(room, 0));
            if (next === list.scrollLeft) return;
            list.scrollLeft = next;
            const trough = troughRef.current;
            if (trough) {
                const troughRect = trough.getBoundingClientRect();
                const scaleRatio = trough.offsetWidth > 0 ? troughRect.width / trough.offsetWidth : 1;
                session.scaleRatio = scaleRatio > 0 ? scaleRatio : 1;
                session.troughLeft = troughRect.left + trough.clientLeft * session.scaleRatio;
            }
            const center = clampPillCenter(
                pointerLayoutX(session.lastClientX, session.troughLeft, session.scaleRatio),
                geometriesRef.current,
            );
            const pill = pillGeometryAt(center, geometriesRef.current);
            if (pill) {
                pillLeft.set(pill.left);
                pillWidth.set(pill.width);
                paintCoverage(pill);
            }
            edgeScrollFrameRef.current = requestAnimationFrame(step);
        };
        edgeScrollFrameRef.current = requestAnimationFrame(step);
    }, [listRef, paintCoverage, pillLeft, pillWidth, stopEdgeScroll, troughRef]);

    const handlePointerMove = useCallback((event: PointerEvent) => {
        if (handledMoveRef.current === event) return;
        handledMoveRef.current = event;
        const session = dragRef.current;
        if (!session || session.pointerId !== event.pointerId) return;
        // 鼠标/笔窗外松手后回窗悬停：主键位为 0 判定 session 失效，
        // 按取消收尾（判定见模型）；触摸不套此判定。
        if (isPointerReleased(event.pointerType, event.buttons)) {
            finishDrag(event.pointerId, true, event.clientX, event.clientY, { suppressClick: false });
            return;
        }
        // 先读后写：每次 move 重读底槽 rect（横滚/布局推移不触发
        // ResizeObserver），待重测几何也读完，再写 MotionValue。
        const trough = troughRef.current;
        if (trough) {
            const rect = trough.getBoundingClientRect();
            const scaleRatio = trough.offsetWidth > 0 ? rect.width / trough.offsetWidth : 1;
            session.scaleRatio = scaleRatio > 0 ? scaleRatio : 1;
            session.troughLeft = rect.left + trough.clientLeft * session.scaleRatio;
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
            // 先纵向动：是滚窗口（touch-action: pan-y 也会接管并
            // pointercancel），放弃跟踪、水滴收回高亮平台。
            if (Math.abs(deltaY) > Math.abs(deltaX) && Math.abs(deltaY) > DRAG_THRESHOLD_PX) {
                dragRef.current = null;
                detachWindowListeners();
                restoreAfterPress('lit');
                return;
            }
            if (Math.abs(deltaX) < DRAG_THRESHOLD_PX) return;
            session.dragging = true;
            stopAnimations();
            setMoving(true);
            // 鼠标/笔捕获到底槽；触摸不转移隐式捕获（判定见模型，
            // 转移会误杀拖动）。捕获失败靠 window 兜底收尾。
            if (shouldCapturePointerOnDrag(event.pointerType)) {
                try {
                    troughRef.current?.setPointerCapture(event.pointerId);
                } catch {
                    // 忽略：window pointerup/pointercancel 兜底。
                }
            }
            if (!calm) {
                // stopAnimations 刚停了按下膨胀，这里续上；横向拉伸
                // 在 move 里按速度直写。
                scaleControlsRef.current = [animate(pillInflate, 1, SCALE_SPRING)];
            }
        }
        // 中心 = 手指绝对位置（钳制首尾平台中心之间）：滑到哪项哪项
        // 内容放大，off 平台覆盖封顶、不吸附。
        const center = clampPillCenter(
            pointerLayoutX(event.clientX, session.troughLeft, session.scaleRatio),
            geometriesRef.current,
        );
        const pill = pillGeometryAt(center, geometriesRef.current);
        if (!pill) return;
        pillLeft.set(pill.left);
        pillWidth.set(pill.width);
        paintCoverage(pill);
        updateEdgeScroll(session);
        if (!calm) {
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
    }, [calm, detachWindowListeners, finishDrag, measure, paintCoverage, pillInflate, pillLeft, pillStretchX, pillWidth, restoreAfterPress, setMoving, stopAnimations, stopScaleDecay, troughRef, updateEdgeScroll]);

    // window 兜底监听 session 期间常驻：捕获前移出、捕获失败、失焦
    // 都能清 session、水滴恢复。
    const moveHandlerRef = useRef(handlePointerMove);
    const finishHandlerRef = useRef(finishDrag);
    useLayoutEffect(() => {
        moveHandlerRef.current = handlePointerMove;
        finishHandlerRef.current = finishDrag;
    });

    const attachWindowListeners = useCallback(() => {
        detachWindowListeners();
        const onMove = (event: PointerEvent) => moveHandlerRef.current(event);
        const onUp = (event: PointerEvent) => finishHandlerRef.current(event.pointerId, false, event.clientX, event.clientY, { releaseIndex: indexFromTarget(event.target) });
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
    }, [detachWindowListeners, indexFromTarget]);

    const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        if (!active) return;
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        // 第二根手指不接管；同 pointerId 再按下说明旧 session 已失效，
        // 按取消收尾后换掉（判定见模型）。
        const disposition = pointerDownDisposition(dragRef.current?.pointerId ?? null, event.pointerId);
        if (disposition === 'ignore') return;
        if (disposition === 'replace' && dragRef.current) {
            const stale = dragRef.current;
            finishDrag(stale.pointerId, true, stale.lastClientX, stale.lastClientY, { suppressClick: false });
        }
        const trough = troughRef.current;
        if (!trough) return;
        const geometries = measure();
        pendingRemeasureRef.current = false;
        const rect = trough.getBoundingClientRect();
        const scaleRatio = trough.offsetWidth > 0 ? rect.width / trough.offsetWidth : 1;
        const troughLeft = rect.left + trough.clientLeft * (scaleRatio > 0 ? scaleRatio : 1);
        const targetIndex = indexFromTarget(event.target);
        const pressedIndex = targetIndex >= 0
            ? targetIndex
            : pressedTabIndexAt(
                pointerLayoutX(event.clientX, troughLeft, scaleRatio > 0 ? scaleRatio : 1),
                geometries,
                PILL_INSET_X_PX,
            );
        // off 平台、底槽缝隙：不膨胀、不建 session（tooltip/点击语义
        // 不受影响，判定见模型 pressDisposition）。
        if (pressDisposition(pressedIndex, geometries) === 'ignore') return;
        const pressedGeometry = geometries.at(pressedIndex);
        const pressed = itemsRef.current.at(pressedIndex);
        if (!pressedGeometry || !pressed) return;
        if (pressRestoreTimerRef.current !== null) clearTimeout(pressRestoreTimerRef.current);
        pressRestoreTimerRef.current = null;
        dragRef.current = {
            pointerId: event.pointerId,
            pointerType: event.pointerType,
            startClientX: event.clientX,
            startClientY: event.clientY,
            troughLeft,
            scaleRatio: scaleRatio > 0 ? scaleRatio : 1,
            dragging: false,
            pressedIndex,
            pressedId: pressed.id,
            lastClientX: event.clientX,
            lastClientY: event.clientY,
            lastTime: event.timeStamp,
        };
        attachWindowListeners();
        inflatePill(pressedGeometry, pressed.id);
    };

    const onLostPointerCapture = (event: React.PointerEvent<HTMLDivElement>) => {
        const session = dragRef.current;
        if (!session || session.pointerId !== event.pointerId) return;
        // 后代丢捕获是转移、不是丢失，忽略；只有底槽自己丢掉持有的
        // 捕获才按取消收尾（判定见模型）。
        const trough = troughRef.current;
        const disposition = lostPointerCaptureDisposition(
            event.target === trough,
            trough?.hasPointerCapture(event.pointerId) ?? false,
        );
        if (disposition === 'ignore') return;
        finishDrag(event.pointerId, true, event.clientX, event.clientY);
    };

    return {
        /** 喂给共用 LiquidDroplet 的几何与可见性。 */
        droplet: {
            left: pillVisualLeft,
            width: pillVisualWidth,
            height: pillHeight,
            inflate: pillInflate,
            visible: dropletVisible({ ready, hasCurrent: litId !== null, moving, shrinking }),
        },
        /** 行内内容（图标+名字）的 ref 回调：放大直写在它上面。 */
        contentRef: (index: number, element: HTMLElement | null) => {
            contentRefs.current[index] = element;
        },
        /** 挂在底槽上的指针处理（行事件冒泡到这里）。 */
        troughHandlers: {
            onPointerDown,
            onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => handlePointerMove(event.nativeEvent),
            onPointerUp: (event: React.PointerEvent<HTMLDivElement>) => finishDrag(event.pointerId, false, event.clientX, event.clientY, { releaseIndex: indexFromTarget(event.target) }),
            onPointerCancel: (event: React.PointerEvent<HTMLDivElement>) => finishDrag(event.pointerId, true, event.clientX, event.clientY),
            onLostPointerCapture,
        },
        /** 行 click 该不该挡：session 在时第二指点按/键盘 click、拖后补发 click。 */
        shouldBlockClick: (event: { detail: number; clientX: number; clientY: number }): boolean => (
            isClickBlockedBySession(dragRef.current !== null)
            || shouldSuppressClick(suppressClickRef.current, performance.now(), event.clientX, event.clientY, event.detail)
        ),
        /** 拖动进行中：悬停不再改 pointed，免得与手指位置打架。 */
        isDragging: (): boolean => dragRef.current?.dragging ?? false,
        /** 有指针 session（按住未拖也算）：键盘改选在此期间一律挡。 */
        hasSession: (): boolean => dragRef.current !== null,
        /** 触摸松手后的兼容 hover 窗口内：不改 pointed。 */
        shouldSuppressHover: (): boolean => isHoverSuppressedAfterTouch(hoverSuppressUntilRef.current, performance.now()),
        /** lit 变化前标来路，决定水滴快滑还是慢滑；lit 没变则一拍后自清。 */
        noteLitCause: (cause: 'hover' | 'keyboard') => {
            litCauseRef.current = cause;
            if (litCauseTimerRef.current !== null) clearTimeout(litCauseTimerRef.current);
            litCauseTimerRef.current = setTimeout(() => {
                litCauseTimerRef.current = null;
                litCauseRef.current = 'external';
            }, 0);
        },
    };
};
