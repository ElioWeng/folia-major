import { describe, expect, it } from 'vitest';
import {
    clampPillCenter,
    clampPillInflateForHeight,
    DEFLATE_SPRING,
    dropletBorderRadius,
    dropletVisible,
    dropletVisualLeft,
    fadedLabelWeight,
    isClickBlockedBySession,
    isHoverSuppressedAfterTouch,
    isPointerReleased,
    keyboardTargetIndex,
    lensDisplacementChannels,
    lostPointerCaptureDisposition,
    maxSlidingTabLabelScale,
    pillCoverageOf,
    pillGeometryAt,
    platformRowLabelColor,
    pointerDownDisposition,
    pointerLayoutX,
    pressDisposition,
    pressedTabIndexAt,
    MAX_PILL_INFLATE,
    PRESS_DROPLET_RADIUS_RATIO,
    PRESS_PILL_MIN_ASPECT,
    PRESS_PILL_SCREEN_OVERFLOW_PX,
    pressPillHeightFor,
    pressPillVisualWidth,
    RESTING_DROPLET_RADIUS_RATIO,
    restingHoldIndex,
    shouldCapturePointerOnDrag,
    shouldSuppressClick,
    SCALE_SPRING,
    SELECTED_LABEL_SCALE,
    slidingTabLabelColor,
    slidingTabLabelScale,
    smoothScaleX,
    snapTabIndexAt,
    supportsSvgBackdropFilter,
    TAP_DEFLATE_SPRING,
    TAP_SLIDE_SPRING,
    TOUCH_HOVER_SUPPRESS_MS,
    tapPressDisposition,
    waitForSettlePosition,
    type SlidingTabGeometry,
} from '@/components/shared/liquidDropletModel';

// test/unit/folia-grid/slidingHomeTabs.test.ts
// 首页顶部页签滑动选择的吸附/插值规则：最近可用、disabled 跳过、边界钳制；
// 以及手指绝对位置换算、拖后 click 抑制、方向键落点、速度拉伸平滑、
// 指针 session 失效与多指处置判定、触摸隐式捕获的转移处置、轻点
// 未选中页签的滑动处置与慢弹簧轨迹。

// 五个页签，宽度不一；下标 2（探索位）不可用。
const tabs: SlidingTabGeometry[] = [
    { left: 0, width: 60, disabled: false },
    { left: 60, width: 60, disabled: false },
    { left: 120, width: 80, disabled: true },
    { left: 200, width: 60, disabled: false },
    { left: 260, width: 100, disabled: false },
];
// 中心依次为 30 / 90 / 160 / 230 / 310。

describe('clampPillCenter', () => {
    it('clamps to the first and last tab centres', () => {
        expect(clampPillCenter(-50, tabs)).toBe(30);
        expect(clampPillCenter(999, tabs)).toBe(310);
        expect(clampPillCenter(150, tabs)).toBe(150);
    });

    it('returns the centre unchanged without tabs', () => {
        expect(clampPillCenter(42, [])).toBe(42);
    });
});

describe('pillGeometryAt', () => {
    it('matches a tab exactly at its centre', () => {
        expect(pillGeometryAt(90, tabs)).toEqual({ left: 60, width: 60 });
        expect(pillGeometryAt(310, tabs)).toEqual({ left: 260, width: 100 });
    });

    it('interpolates left and width between neighbouring centres', () => {
        // 90 与 160 正中间：left 60→120、width 60→80 各走一半。
        expect(pillGeometryAt(125, tabs)).toEqual({ left: 90, width: 70 });
    });

    it('clamps beyond both ends to the end tabs', () => {
        expect(pillGeometryAt(-100, tabs)).toEqual({ left: 0, width: 60 });
        expect(pillGeometryAt(1000, tabs)).toEqual({ left: 260, width: 100 });
    });

    it('returns null without tabs and the only tab for a single tab', () => {
        expect(pillGeometryAt(10, [])).toBeNull();
        expect(pillGeometryAt(500, [tabs[0]])).toEqual({ left: 0, width: 60 });
    });
});

describe('snapTabIndexAt', () => {
    it('snaps to the nearest enabled tab', () => {
        expect(snapTabIndexAt(30, tabs)).toBe(0);
        expect(snapTabIndexAt(100, tabs)).toBe(1);
        expect(snapTabIndexAt(300, tabs)).toBe(4);
    });

    it('skips a disabled tab even when released right on it', () => {
        // 正落在 disabled 的 160 上：离 90 差 70、离 230 差 70，相等取靠左的可用页签。
        expect(snapTabIndexAt(160, tabs)).toBe(1);
        expect(snapTabIndexAt(170, tabs)).toBe(3);
        expect(snapTabIndexAt(150, tabs)).toBe(1);
    });

    it('clamps releases beyond the ends to the end tabs', () => {
        expect(snapTabIndexAt(-200, tabs)).toBe(0);
        expect(snapTabIndexAt(2000, tabs)).toBe(4);
    });

    it('returns -1 when nothing is enabled', () => {
        expect(snapTabIndexAt(0, [])).toBe(-1);
        expect(snapTabIndexAt(30, tabs.map(tab => ({ ...tab, disabled: true })))).toBe(-1);
    });
});

describe('pillCoverageOf', () => {
    it('is 1 when the pill covers the tab and 0 when it misses', () => {
        expect(pillCoverageOf({ left: 60, width: 60 }, tabs[1])).toBe(1);
        expect(pillCoverageOf({ left: 0, width: 60 }, tabs[1])).toBe(0);
    });

    it('is the overlapped share in between', () => {
        expect(pillCoverageOf({ left: 90, width: 60 }, tabs[1])).toBe(0.5);
        expect(pillCoverageOf({ left: 90, width: 70 }, tabs[2])).toBe(0.5);
    });
});

describe('pointerLayoutX', () => {
    it('maps the finger absolute position into layout coordinates', () => {
        // 容器左缘在屏幕 100、祖先 scale-90：手指在 190 处即布局 100。
        expect(pointerLayoutX(190, 100, 0.9)).toBeCloseTo(100);
        expect(pointerLayoutX(100, 100, 0.9)).toBe(0);
        expect(pointerLayoutX(55, 100, 1)).toBe(-45);
    });

    it('falls back to unscaled offset when the ratio is unusable', () => {
        expect(pointerLayoutX(190, 100, 0)).toBe(90);
    });
});

describe('shouldSuppressClick', () => {
    const record = { until: 1000, x: 200, y: 50 };

    it('suppresses the click the browser fires at the drag end', () => {
        expect(shouldSuppressClick(record, 900, 200, 50, 1)).toBe(true);
        expect(shouldSuppressClick(record, 900, 215, 60, 1)).toBe(true);
    });

    it('does not suppress a later or far-away real tap', () => {
        expect(shouldSuppressClick(record, 1000, 200, 50, 1)).toBe(false);
        expect(shouldSuppressClick(record, 900, 300, 50, 1)).toBe(false);
        expect(shouldSuppressClick(null, 900, 200, 50, 1)).toBe(false);
    });

    it('never suppresses a keyboard-synthesised click', () => {
        expect(shouldSuppressClick(record, 900, 0, 0, 0)).toBe(false);
        expect(shouldSuppressClick(record, 900, 200, 50, 0)).toBe(false);
    });
});

describe('keyboardTargetIndex', () => {
    // 可用下标跳过 disabled 的 2。
    const enabled = [0, 1, 3, 4];

    it('moves from the base tab and wraps around, skipping disabled', () => {
        expect(keyboardTargetIndex(enabled, 1, 'ArrowRight')).toBe(3);
        expect(keyboardTargetIndex(enabled, 4, 'ArrowRight')).toBe(0);
        expect(keyboardTargetIndex(enabled, 0, 'ArrowLeft')).toBe(4);
        expect(keyboardTargetIndex(enabled, 3, 'ArrowLeft')).toBe(1);
    });

    it('lands on the first or last enabled tab when the base is not in the list', () => {
        // 当前页签不在滑动组（-1）或基准被禁用（2）时左右键都可用。
        expect(keyboardTargetIndex(enabled, -1, 'ArrowRight')).toBe(0);
        expect(keyboardTargetIndex(enabled, -1, 'ArrowLeft')).toBe(4);
        expect(keyboardTargetIndex(enabled, 2, 'ArrowRight')).toBe(0);
        expect(keyboardTargetIndex(enabled, 2, 'ArrowLeft')).toBe(4);
    });

    it('handles Home and End and ignores other keys', () => {
        expect(keyboardTargetIndex(enabled, 3, 'Home')).toBe(0);
        expect(keyboardTargetIndex(enabled, 1, 'End')).toBe(4);
        expect(keyboardTargetIndex(enabled, 1, 'Tab')).toBeUndefined();
        expect(keyboardTargetIndex([], -1, 'ArrowRight')).toBeUndefined();
    });
});

describe('isPointerReleased', () => {
    it('treats a mouse or pen hover move (primary button up) as released', () => {
        // 窗外松手后回窗悬停：主键位为 0，只剩右键/中键也算已松开。
        expect(isPointerReleased('mouse', 0)).toBe(true);
        expect(isPointerReleased('mouse', 2)).toBe(true);
        expect(isPointerReleased('pen', 0)).toBe(true);
    });

    it('keeps tracking while the primary button is held', () => {
        expect(isPointerReleased('mouse', 1)).toBe(false);
        expect(isPointerReleased('mouse', 3)).toBe(false);
        expect(isPointerReleased('pen', 1)).toBe(false);
    });

    it('never applies the buttons check to touch moves', () => {
        // 触摸 move 本身即接触中（buttons 恒为 1），报 0 也不误杀真拖动。
        expect(isPointerReleased('touch', 1)).toBe(false);
        expect(isPointerReleased('touch', 0)).toBe(false);
    });
});

describe('pointerDownDisposition', () => {
    it('starts a session when none exists', () => {
        expect(pointerDownDisposition(null, 7)).toBe('start');
    });

    it('ignores a second pointer while a session exists', () => {
        expect(pointerDownDisposition(7, 8)).toBe('ignore');
    });

    it('replaces a stale session when the same pointer presses again', () => {
        // 同 pointerId 再次按下说明上次接触早已结束、松手事件丢了。
        expect(pointerDownDisposition(7, 7)).toBe('replace');
    });
});

describe('isClickBlockedBySession', () => {
    it('blocks any click while a pointer session exists, pressed or dragging', () => {
        // 第二根手指点按（按住未拖也算）与拖动中键盘 Enter/空格合成的
        // click 都中途改选，一律挡，不看 detail。
        expect(isClickBlockedBySession(true)).toBe(true);
    });

    it('lets clicks through without a session (a tap clears its session first)', () => {
        // 轻点自身 click 与无 session 时的键盘 click 照常放行。
        expect(isClickBlockedBySession(false)).toBe(false);
    });
});

describe('dropletVisible', () => {
    it('shows while moving or shrinking even before ready / without a current item', () => {
        // 无选中平台首次按住：ready 还没置真、没有当前项，落点几何已有，
        // moving 不能被 ready 否决；lit 变空后收缩没收完也不中途隐藏。
        expect(dropletVisible({ ready: false, hasCurrent: false, moving: true, shrinking: false })).toBe(true);
        expect(dropletVisible({ ready: true, hasCurrent: false, moving: false, shrinking: true })).toBe(true);
        expect(dropletVisible({ ready: false, hasCurrent: false, moving: false, shrinking: true })).toBe(true);
    });

    it('at rest needs ready and a current item, otherwise stays hidden', () => {
        expect(dropletVisible({ ready: true, hasCurrent: true, moving: false, shrinking: false })).toBe(true);
        expect(dropletVisible({ ready: false, hasCurrent: true, moving: false, shrinking: false })).toBe(false);
        expect(dropletVisible({ ready: true, hasCurrent: false, moving: false, shrinking: false })).toBe(false);
    });
});

describe('isHoverSuppressedAfterTouch', () => {
    it('suppresses compatibility hover inside the window, lets real mouse hover after', () => {
        const until = 1000 + TOUCH_HOVER_SUPPRESS_MS;
        expect(isHoverSuppressedAfterTouch(until, 1000)).toBe(true);
        expect(isHoverSuppressedAfterTouch(until, until - 1)).toBe(true);
        expect(isHoverSuppressedAfterTouch(until, until)).toBe(false);
        expect(isHoverSuppressedAfterTouch(0, 1000)).toBe(false);
    });
});

describe('DEFLATE_SPRING / TAP_DEFLATE_SPRING', () => {
    // 数值积分模拟膨胀值 1 收回 0 的轨迹（restDelta/restSpeed 与组件
    // animate 同判据），量半程、收到一成与收完时刻。
    const shrinkTimes = (spring: { stiffness: number; damping: number; mass: number; restDelta?: number; restSpeed?: number }) => {
        let value = 1;
        let velocity = 0;
        let halfMs = -1;
        let tenthMs = -1;
        const step = 0.0002;
        for (let t = 0; t < 3; t += step) {
            velocity += ((-spring.stiffness * value - spring.damping * velocity) / spring.mass) * step;
            value += velocity * step;
            if (halfMs < 0 && value <= 0.5) halfMs = t * 1000;
            if (tenthMs < 0 && value <= 0.1) tenthMs = t * 1000;
            if (Math.abs(value) <= (spring.restDelta ?? 0.01) && Math.abs(velocity) <= (spring.restSpeed ?? 0.05)) {
                return { halfMs, tenthMs, restMs: t * 1000 };
            }
        }
        return { halfMs, tenthMs, restMs: 3000 };
    };

    it('deflates markedly softer than the inflate spring, without dragging', () => {
        const inflate = shrinkTimes(SCALE_SPRING);
        const deflate = shrinkTimes(DEFLATE_SPRING);
        // 膨胀弹簧参数不变；收缩刚度明显更低、阻尼在柔和区间。
        expect(SCALE_SPRING.stiffness).toBe(380);
        expect(DEFLATE_SPRING.stiffness).toBeGreaterThanOrEqual(140);
        expect(DEFLATE_SPRING.stiffness).toBeLessThanOrEqual(180);
        expect(DEFLATE_SPRING.damping).toBeGreaterThanOrEqual(20);
        expect(DEFLATE_SPRING.damping).toBeLessThanOrEqual(24);
        // 半程与收到一成约为旧收缩的两倍多，不一下缩没；总收完
        // 约半秒，不拖沓。
        expect(deflate.halfMs).toBeGreaterThan(inflate.halfMs * 1.8);
        expect(deflate.tenthMs).toBeGreaterThan(inflate.tenthMs * 1.8);
        expect(deflate.restMs).toBeGreaterThan(400);
        expect(deflate.restMs).toBeLessThan(700);
    });

    it('tap deflate keeps the longest tail, so tap-slide still settles last', () => {
        const deflate = shrinkTimes(DEFLATE_SPRING);
        const tap = shrinkTimes(TAP_DEFLATE_SPRING);
        expect(tap.restMs).toBeGreaterThan(deflate.restMs);
        expect(tap.restMs).toBeLessThan(800);
    });
});

describe('smoothScaleX', () => {
    it('approaches the target by elapsed time, not by event count', () => {
        expect(smoothScaleX(1.06, 1.12, 0)).toBe(1.06);
        const short = smoothScaleX(1.06, 1.12, 8);
        const long = smoothScaleX(1.06, 1.12, 50);
        expect(short).toBeGreaterThan(1.06);
        expect(long).toBeGreaterThan(short);
        expect(long).toBeLessThan(1.12);
        expect(smoothScaleX(1.06, 1.12, 5000)).toBeCloseTo(1.12);
    });

    it('also relaxes back down toward a lower target', () => {
        const next = smoothScaleX(1.12, 1.06, 50);
        expect(next).toBeLessThan(1.12);
        expect(next).toBeGreaterThan(1.06);
    });
});

describe('shouldCapturePointerOnDrag', () => {
    it('does not transfer capture for touch: implicit capture already targets the pressed tab', () => {
        // 触摸按下即被浏览器隐式捕获到落点元素（标签/按钮），move 照常冒泡到
        // 容器。阈值时再 setPointerCapture 到容器是转移捕获：落点元素会收到
        // lostpointercapture 并冒泡到容器，误判取消会把刚开始的拖动杀掉
        // （iPhone 实测胶囊不动，鼠标无隐式捕获所以桌面正常）。
        expect(shouldCapturePointerOnDrag('touch')).toBe(false);
    });

    it('captures for mouse and pen, which have no implicit capture', () => {
        expect(shouldCapturePointerOnDrag('mouse')).toBe(true);
        expect(shouldCapturePointerOnDrag('pen')).toBe(true);
    });
});

describe('lostPointerCaptureDisposition', () => {
    it('ignores a transfer: a descendant lost capture while the container now holds it', () => {
        // 捕获从标签/按钮转到容器时，lostpointercapture 的 target 是后代、
        // 冒泡到容器，且此刻容器 hasPointerCapture 为真——这不是丢失。
        expect(lostPointerCaptureDisposition(false, true)).toBe('ignore');
    });

    it('ignores a descendant loss even without container capture (up/cancel/blur still guard)', () => {
        expect(lostPointerCaptureDisposition(false, false)).toBe('ignore');
    });

    it('cancels only when the container itself lost the capture it held', () => {
        expect(lostPointerCaptureDisposition(true, false)).toBe('cancel');
        // 容器仍持有捕获时报的 lost 不是真丢失，不取消。
        expect(lostPointerCaptureDisposition(true, true)).toBe('ignore');
    });
});

describe('slidingTabLabelColor', () => {
    // 基线与静止态未选中文字 alpha 一致（深色 75% / 日光 70%），进拖动
    // 直写色接管时未选中文字不变暗跳变。
    it('dark: fades white 75% to pure white as the clear pill covers the label', () => {
        expect(slidingTabLabelColor(false, 0)).toBe('rgba(255, 255, 255, 0.750)');
        expect(slidingTabLabelColor(false, 1)).toBe('rgba(255, 255, 255, 1.000)');
        expect(slidingTabLabelColor(false, 0.5)).toBe('rgba(255, 255, 255, 0.875)');
    });

    it('daylight: fades black 70% to pure black', () => {
        expect(slidingTabLabelColor(true, 0)).toBe('rgba(0, 0, 0, 0.700)');
        expect(slidingTabLabelColor(true, 1)).toBe('rgba(0, 0, 0, 1.000)');
        expect(slidingTabLabelColor(true, 0.5)).toBe('rgba(0, 0, 0, 0.850)');
    });

    it('clamps out-of-range coverage instead of overshooting alpha', () => {
        expect(slidingTabLabelColor(false, 2)).toBe('rgba(255, 255, 255, 1.000)');
        expect(slidingTabLabelColor(true, -1)).toBe('rgba(0, 0, 0, 0.700)');
    });
});

describe('pressedTabIndexAt / pressDisposition', () => {
    // 胶囊几何内缩 4px：按钮热区 = 几何左右各加回 4。
    it('finds the pressed tab by button hot zone, -1 outside the strip', () => {
        expect(pressedTabIndexAt(30, tabs, 4)).toBe(0);
        expect(pressedTabIndexAt(-3, tabs, 4)).toBe(0);
        expect(pressedTabIndexAt(90, tabs, 4)).toBe(1);
        expect(pressedTabIndexAt(359, tabs, 4)).toBe(4);
        expect(pressedTabIndexAt(-10, tabs, 4)).toBe(-1);
        expect(pressedTabIndexAt(400, tabs, 4)).toBe(-1);
        expect(pressedTabIndexAt(30, [], 4)).toBe(-1);
    });

    it('inflates only on an enabled tab: disabled and outside presses are ignored', () => {
        // 下标 2 是 disabled：按下不膨胀、不建 session。
        expect(pressDisposition(2, tabs)).toBe('ignore');
        expect(pressDisposition(-1, tabs)).toBe('ignore');
        expect(pressDisposition(99, tabs)).toBe('ignore');
        expect(pressDisposition(0, tabs)).toBe('inflate');
        expect(pressDisposition(4, tabs)).toBe('inflate');
    });
});

describe('slidingTabLabelScale', () => {
    it('selected label is 1.55x, scaling continuously with pill coverage', () => {
        expect(SELECTED_LABEL_SCALE).toBe(1.55);
        expect(slidingTabLabelScale(0)).toBe(1);
        expect(slidingTabLabelScale(0.5)).toBeCloseTo(1.275);
        expect(slidingTabLabelScale(1)).toBeCloseTo(1.55);
        // 覆盖比例越界钳制，不放大过头。
        expect(slidingTabLabelScale(2)).toBeCloseTo(1.55);
        expect(slidingTabLabelScale(-1)).toBe(1);
    });

    it('caps long labels by measured width so the scaled text never crosses the pill edge', () => {
        // 泡边离未放大文字 11px：上限 = min(1.55, 1 + 22/字宽)。
        // 中文二字（移动端 24 / 桌面 28）上限高于 1.55，保持满格；
        // 四字（48/56）上限约 1.458/1.393，略降但不越泡边。
        for (const width of [24, 28]) {
            expect(maxSlidingTabLabelScale(width, 11)).toBe(SELECTED_LABEL_SCALE);
            expect(slidingTabLabelScale(1, width, 11)).toBeCloseTo(1.55);
        }
        expect(maxSlidingTabLabelScale(48, 11)).toBeCloseTo(1 + 22 / 48);
        expect(maxSlidingTabLabelScale(56, 11)).toBeCloseTo(1 + 22 / 56);
        // 长标签（en Playlists、vi Danh sách phát、Navidrome 量级）
        // 自动略降：64→1.34375、80→1.275、110→1.2。
        expect(maxSlidingTabLabelScale(64, 11)).toBeCloseTo(1.34375);
        expect(maxSlidingTabLabelScale(80, 11)).toBeCloseTo(1.275);
        expect(maxSlidingTabLabelScale(110, 11)).toBeCloseTo(1.2);
        // 任意字宽放大后单侧多出都不超过泡边距离 11px；被封顶的
        // 长标签正好贴边（多出 = 11），不越出水滴。
        for (const width of [20, 40, 63, 64, 80, 100, 140, 200]) {
            const excess = width * (maxSlidingTabLabelScale(width, 11) - 1) / 2;
            expect(excess).toBeLessThanOrEqual(11 + 1e-9);
            if (width > 22 / 0.55) expect(excess).toBeCloseTo(11);
        }
    });

    it('drag coverage interpolates toward the capped scale, disabled cap unchanged', () => {
        // 拖动连续与静止一致：覆盖 0→1 线性走到封顶倍率，静止
        // （weight=1）就是封顶值；disabled 封顶 weight 0.35 照旧
        // 只走到封顶增量的 35%。
        expect(slidingTabLabelScale(0, 80, 11)).toBe(1);
        expect(slidingTabLabelScale(0.5, 80, 11)).toBeCloseTo(1.1375);
        expect(slidingTabLabelScale(1, 80, 11)).toBeCloseTo(maxSlidingTabLabelScale(80, 11));
        expect(slidingTabLabelScale(0.35, 80, 11)).toBeCloseTo(1 + 0.275 * 0.35);
        expect(slidingTabLabelScale(2, 80, 11)).toBeCloseTo(1.275);
    });

    it('falls back to full scale when the label width is unmeasured', () => {
        expect(maxSlidingTabLabelScale(0, 11)).toBe(SELECTED_LABEL_SCALE);
        expect(maxSlidingTabLabelScale(Number.NaN, 11)).toBe(SELECTED_LABEL_SCALE);
        expect(slidingTabLabelScale(1)).toBeCloseTo(1.55);
        // 泡边距离为 0 时不放大，字边不越泡边。
        expect(maxSlidingTabLabelScale(80, 0)).toBe(1);
    });

    it('two-char label at 1.55x and capped four-char label stay inside the pill', () => {
        // 按钮 px-3：泡边离未放大文字 12-1=11px（PILL_INSET_X_PX=1）。
        // 二字满格 1.55 倍单侧多出：移动端 12px 字 24*0.55/2=6.6、桌面
        // 14px 字 28*0.55/2=7.7，都小于 11；字高放大后 18.6/21.7 小于泡高
        // 20/24。四字按封顶倍率（48→约1.458、56→约1.393）单侧多出
        // 正好 11 贴泡边不越出，放大后字宽一半 35/39 小于按钮半宽
        // 36/40 不挤邻字，字高约 17.5/19.5 小于泡高。
        for (const [fontPx, pillHeight] of [[12, 20], [14, 24]] as const) {
            const twoCharWidth = fontPx * 2;
            expect(twoCharWidth * (SELECTED_LABEL_SCALE - 1) / 2).toBeLessThan(11);
            expect(fontPx * SELECTED_LABEL_SCALE).toBeLessThan(pillHeight);
            const fourCharWidth = fontPx * 4;
            const capped = maxSlidingTabLabelScale(fourCharWidth, 11);
            expect(capped).toBeLessThan(SELECTED_LABEL_SCALE);
            expect(fourCharWidth * (capped - 1) / 2).toBeCloseTo(11);
            expect(fourCharWidth * capped / 2).toBeLessThan(fourCharWidth / 2 + 12);
            expect(fontPx * capped).toBeLessThan(pillHeight);
        }
    });
});

describe('pressPillHeightFor', () => {
    it('mobile scale-90: droplet about 55.7, screen overflow 12px per side', () => {
        // 页签条高 24、祖先 scale-90：底槽 29，布局溢出 12/0.9≈13.3，
        // 高 29+26.7≈55.7，屏幕溢出 13.3*0.9=12.0（旧固定 1.7 倍
        // 屏幕溢出仅约 9.1，低于 10–14 目标）。
        expect(PRESS_PILL_SCREEN_OVERFLOW_PX).toBe(12);
        const height = pressPillHeightFor(24, 0.9);
        expect(height).toBeCloseTo(55.67, 1);
        expect(((height - 29) / 2) * 0.9).toBeCloseTo(12);
    });

    it('desktop scale-100: droplet 57.0, screen overflow 12px per side', () => {
        const height = pressPillHeightFor(28, 1);
        expect(height).toBeCloseTo(57.0);
        expect((height - 33) / 2).toBeCloseTo(12);
        // md–lg 页签条 28 但仍 scale-90：高约 59.7，屏幕溢出同为 12。
        const mid = pressPillHeightFor(28, 0.9);
        expect(mid).toBeCloseTo(59.67, 1);
        expect(((mid - 33) / 2) * 0.9).toBeCloseTo(12);
    });

    it('peak inflate clamped at 1.08: peak screen overflow about 13.3px', () => {
        expect(MAX_PILL_INFLATE).toBe(1.08);
        expect(clampPillInflateForHeight(1.17)).toBe(1.08);
        expect(clampPillInflateForHeight(0.5)).toBe(0.5);
        // 收缩下冲不钳，保留果冻回弹。
        expect(clampPillInflateForHeight(-0.09)).toBe(-0.09);
        // 峰值高 = 静止高 + (膨胀高-静止高)*1.08，屏幕溢出约 13.3，
        // 略超稳态 12 但远离旧桌面峰值约 14.3。
        for (const [container, scale, base, slot] of [[24, 0.9, 20, 29], [28, 1, 24, 33]] as const) {
            const press = pressPillHeightFor(container, scale);
            const peak = base + (press - base) * clampPillInflateForHeight(1.17);
            expect(((peak - slot) / 2) * scale).toBeCloseTo(13.3, 0);
            expect(((peak - slot) / 2) * scale).toBeLessThan(14);
        }
    });

    it('falls back to the mobile height and sanitizes ancestor scale', () => {
        expect(pressPillHeightFor(0)).toBe(55.7);
        expect(pressPillHeightFor(Number.NaN)).toBe(55.7);
        // 缩放测不到/非法按 1；异常小缩放钳到 0.5，高度不推飞。
        expect(pressPillHeightFor(28, Number.NaN)).toBeCloseTo(57.0);
        expect(pressPillHeightFor(28, 0)).toBeCloseTo(57.0);
        expect(pressPillHeightFor(28, 0.1)).toBeCloseTo(33 + 48);
    });
});

describe('pressPillVisualWidth / dropletBorderRadius（横胶囊水滴）', () => {
    it('膨胀宽高比不低于 1.6：顶部二字页签不再宽高相等成正圆', () => {
        expect(PRESS_PILL_MIN_ASPECT).toBeGreaterThanOrEqual(1.6);
        // 移动端二字页签静止宽 46（字 24 + px-3 内边距 24 - 内缩 2）、
        // 膨胀高约 55.7；桌面静止宽 50、膨胀高 57.0。旧 1.18 倍只有
        // 约 54/59 宽、与高几乎相等；新膨胀宽约 91.9/94.1。
        for (const [baseWidth, container, scale] of [[46, 24, 0.9], [50, 28, 1]] as const) {
            const pressHeight = pressPillHeightFor(container, scale);
            const width = pressPillVisualWidth(baseWidth, pressHeight, 1, 1.18);
            expect(width / pressHeight).toBeGreaterThanOrEqual(1.6);
            expect(width).toBeCloseTo(pressHeight * PRESS_PILL_MIN_ASPECT);
            // 上下溢出仍约 12px（高度公式未动）：宽只横向撑。
            expect(((pressHeight - (container + 5)) / 2) * scale).toBeCloseTo(12);
        }
        expect(pressPillVisualWidth(46, pressPillHeightFor(24, 0.9), 1, 1.18)).toBeCloseTo(91.9, 0);
        expect(pressPillVisualWidth(50, pressPillHeightFor(28, 1), 1, 1.18)).toBeCloseTo(94.1, 0);
    });

    it('平台行：典型宽按 1.18 倍、短名由宽高比撑宽、长名不额外撑', () => {
        // 平台行高 36、膨胀高 65。典型静止宽约 91：1.18 倍约 107.4，
        // 已达宽高比约 1.65，不被宽高比再撑宽。
        const pressHeight = pressPillHeightFor(36, 1);
        expect(pressHeight).toBeCloseTo(65);
        expect(pressPillVisualWidth(91, pressHeight, 1, 1.18)).toBeCloseTo(91 * 1.18);
        expect(pressPillVisualWidth(91, pressHeight, 1, 1.18) / pressHeight).toBeGreaterThanOrEqual(1.6);
        // 短名静止宽约 70：1.18 倍只有 82.6（比约 1.27、偏圆），
        // 由宽高比撑到约 107.3。
        expect(pressPillVisualWidth(70, pressHeight, 1, 1.18)).toBeCloseTo(65 * PRESS_PILL_MIN_ASPECT);
        // 长名静止宽 166（上限 168 - 内缩 2）：仍是 1.18 倍约 195.9，
        // 与旧几何同量，横滚左裁切留白的旧账不被撑破。
        expect(pressPillVisualWidth(166, pressHeight, 1, 1.18)).toBeCloseTo(166 * 1.18);
    });

    it('静止恰贴字宽、中间连续插值、峰值过冲宽高比仍不低于 1.6', () => {
        const pressHeight = pressPillHeightFor(24, 0.9);
        // 静止（inflate 0、stretch 1）宽度原样，不撑宽盖邻字。
        expect(pressPillVisualWidth(46, pressHeight, 0, 1)).toBe(46);
        const mid = pressPillVisualWidth(46, pressHeight, 0.5, 1.09);
        expect(mid).toBeGreaterThan(46);
        expect(mid).toBeLessThan(pressPillVisualWidth(46, pressHeight, 1, 1.18));
        // 膨胀弹簧过冲（inflate 冲到 1.17）与高度同钳 1.08：峰值宽
        // 约 95.6、峰值高约 58.6，比仍约 1.63，不回正圆。
        const peakWidth = pressPillVisualWidth(46, pressHeight, 1.17, 1.18);
        const peakHeight = 20 + (pressHeight - 20) * clampPillInflateForHeight(1.17);
        expect(peakWidth / peakHeight).toBeGreaterThanOrEqual(1.6);
        // 收缩下冲宽度同步略小于静止宽（果冻贴合），不塌没。
        const undershoot = pressPillVisualWidth(46, pressHeight, -0.03, 1);
        expect(undershoot).toBeLessThan(46);
        expect(undershoot).toBeGreaterThan(43);
    });

    it('拖动速度拉伸只多加静止宽的至多 6%，不按膨胀增量放大盖邻字', () => {
        const pressHeight = pressPillHeightFor(24, 0.9);
        const steady = pressPillVisualWidth(46, pressHeight, 1, 1.18);
        // 速度封顶 stretch 1.24：多加 46*0.06=2.76，与旧几何同量。
        expect(pressPillVisualWidth(46, pressHeight, 1, 1.24)).toBeCloseTo(steady + 46 * 0.06);
        // 异常大 stretch 也封顶在 6%。
        expect(pressPillVisualWidth(46, pressHeight, 1, 2)).toBeCloseTo(steady + 46 * 0.06);
        // 膨胀高非法时回落 1.18 倍；静止宽非法/不为正返回 0
        // （不按膨胀高凭空撑出一颗），与左缘回落契约一致。
        expect(pressPillVisualWidth(46, Number.NaN, 1, 1.18)).toBeCloseTo(46 * 1.18);
        expect(pressPillVisualWidth(Number.NaN, pressHeight, 1, 1.18)).toBe(0);
        expect(pressPillVisualWidth(0, pressHeight, 1, 1.18)).toBe(0);
        expect(pressPillVisualWidth(-10, pressHeight, 1, 1.18)).toBe(0);
    });

    it('顶部中心不变式：视觉加宽左右各分一半，中心与覆盖几何同心', () => {
        // 移动端二字页签静止 left 10、宽 46，膨胀视觉宽约 91.9：
        // 左缘左移 (91.9-46)/2，视觉中心恒为 10+23=33。
        const pressHeight = pressPillHeightFor(24, 0.9);
        for (const inflate of [0, 0.25, 0.5, 1, 1.08]) {
            const visualWidth = pressPillVisualWidth(46, pressHeight, inflate, 1.18);
            const visualLeft = dropletVisualLeft(10, 46, visualWidth);
            expect(visualLeft + visualWidth / 2).toBeCloseTo(33);
        }
        // 桌面宽标签、平台长名同理；静止视觉宽=静止宽时左缘原样。
        expect(dropletVisualLeft(100, 50, pressPillVisualWidth(50, 57, 1, 1.18))
            + pressPillVisualWidth(50, 57, 1, 1.18) / 2).toBeCloseTo(125);
        expect(dropletVisualLeft(10, 46, 46)).toBe(10);
        // 非法输入回落有限左缘，不产出 NaN 把水滴画没。
        expect(dropletVisualLeft(10, Number.NaN, 0)).toBe(10);
        expect(dropletVisualLeft(10, 46, Number.NaN)).toBe(10);
        expect(dropletVisualLeft(Number.NaN, 46, 91.9)).toBe(0);
    });

    it('中间膨胀宽高比仍横向：inflate 0.5 时宽高同步插值、不回近圆', () => {
        // 移动端二字：高 20→55.7、宽 46→91.9 同按 inflate 插值，
        // 中间态约 68.9×37.8、宽高比约 1.82；桌面约 72.0×40.5、
        // 比约 1.78。全程（0.25/0.5/0.75）都不低于 1.6。
        for (const [baseWidth, baseHeight, container, scale] of [[46, 20, 24, 0.9], [50, 24, 28, 1]] as const) {
            const pressHeight = pressPillHeightFor(container, scale);
            for (const inflate of [0.25, 0.5, 0.75, 1]) {
                const width = pressPillVisualWidth(baseWidth, pressHeight, inflate, 1.18);
                const height = baseHeight + (pressHeight - baseHeight) * inflate;
                expect(width / height).toBeGreaterThanOrEqual(1.6);
            }
        }
        const midWidth = pressPillVisualWidth(46, pressPillHeightFor(24, 0.9), 0.5, 1.18);
        const midHeight = 20 + (pressPillHeightFor(24, 0.9) - 20) * 0.5;
        expect(midWidth).toBeCloseTo(68.9, 0);
        expect(midHeight).toBeCloseTo(37.8, 0);
        expect(midWidth / midHeight).toBeCloseTo(1.82, 1);
    });

    it('圆角明显小于半高：静止 0.36 高、膨胀 0.30 高，不用全圆角', () => {
        expect(RESTING_DROPLET_RADIUS_RATIO).toBeLessThan(0.5);
        expect(PRESS_DROPLET_RADIUS_RATIO).toBeLessThan(RESTING_DROPLET_RADIUS_RATIO);
        expect(PRESS_DROPLET_RADIUS_RATIO).toBeLessThanOrEqual(0.32);
        // 顶部静止高 20/24 圆角约 7.2/8.6，膨胀高约 55.7/57.0
        // 圆角约 16.7/17.1（半高约 27.9/28.5）；平台行静止高 32
        // 圆角约 11.5，膨胀高 65 圆角 19.5（半高 32.5）。
        expect(dropletBorderRadius(20, 0)).toBeCloseTo(7.2);
        expect(dropletBorderRadius(24, 0)).toBeCloseTo(8.64);
        expect(dropletBorderRadius(pressPillHeightFor(24, 0.9), 1)).toBeCloseTo(16.7, 0);
        expect(dropletBorderRadius(57, 1)).toBeCloseTo(17.1);
        expect(dropletBorderRadius(32, 0)).toBeCloseTo(11.52);
        expect(dropletBorderRadius(65, 1)).toBeCloseTo(19.5);
        for (const [height, inflate] of [[20, 0], [55.7, 1], [32, 0], [65, 1]] as const) {
            expect(dropletBorderRadius(height, inflate)).toBeLessThan(height / 2);
            expect(dropletBorderRadius(height, inflate)).toBeLessThanOrEqual(height * 0.36);
        }
        // 同高下膨胀越满比例越小；inflate 越界钳端点；非法高回 0。
        expect(dropletBorderRadius(56, 1)).toBeLessThan(dropletBorderRadius(56, 0));
        expect(dropletBorderRadius(56, 2)).toBeCloseTo(dropletBorderRadius(56, 1));
        expect(dropletBorderRadius(56, -1)).toBeCloseTo(dropletBorderRadius(56, 0));
        expect(dropletBorderRadius(Number.NaN, 1)).toBe(0);
    });
});

describe('waitForSettlePosition', () => {
    it('resolves on position/width alone even if stopped scale animations never resolve', async () => {
        // 回归：吸附中按下膨胀 stop 掉吸附缩放，被 stop 的动画 Promise
        // 永不 resolve；完成判定若等它，animatingTo/moving 永远清不掉。
        const neverResolves = new Promise<never>(() => undefined);
        await expect(waitForSettlePosition({
            positionControls: [Promise.resolve(), Promise.resolve()],
            scaleControls: [neverResolves, neverResolves, neverResolves],
        })).resolves.toBeUndefined();
    });
});

describe('tapPressDisposition / TAP_SLIDE_SPRING', () => {
    it('slides from the current tab when tapping an unselected tab', () => {
        // 当前页签在组、水滴已落位、落点中心离水滴中心远：滑过去，
        // 不在按下瞬间跳到落点。
        expect(tapPressDisposition({ activeIndex: 0, placed: true, pillCenter: 30, pressedCenter: 90 })).toBe('slide');
        expect(tapPressDisposition({ activeIndex: 4, placed: true, pillCenter: 310, pressedCenter: 30 })).toBe('slide');
    });

    it('inflates in place on the tab the pill already sits on', () => {
        expect(tapPressDisposition({ activeIndex: 1, placed: true, pillCenter: 90, pressedCenter: 90 })).toBe('in-place');
        expect(tapPressDisposition({ activeIndex: 1, placed: true, pillCenter: 90.5, pressedCenter: 90 })).toBe('in-place');
    });

    it('appears at the pressed tab without fake travel when no real start exists', () => {
        // 当前页签不在滑动组或水滴未首帧落位：没有真实起点，原地出现。
        expect(tapPressDisposition({ activeIndex: -1, placed: true, pillCenter: 30, pressedCenter: 230 })).toBe('in-place');
        expect(tapPressDisposition({ activeIndex: 0, placed: false, pillCenter: 0, pressedCenter: 230 })).toBe('in-place');
    });

    it('rapid taps interrupt from wherever the pill currently is', () => {
        // 滑向下标 3 的半路（中心约 130）又点下标 0 / 下标 4：处置仍是
        // 滑动，组件从当前中心带速度接管，不回跳起点、不卡死。
        expect(tapPressDisposition({ activeIndex: 3, placed: true, pillCenter: 130, pressedCenter: 30 })).toBe('slide');
        expect(tapPressDisposition({ activeIndex: 3, placed: true, pillCenter: 130, pressedCenter: 310 })).toBe('slide');
        // 按的正是当前页签但水滴还在半路：也滑过去，不瞬移。
        expect(tapPressDisposition({ activeIndex: 0, placed: true, pillCenter: 130, pressedCenter: 30 })).toBe('slide');
    });

    it('spring travels slowly and visibly, then jelly-adsorbs within about 450-600ms', () => {
        // 按欠阻尼弹簧解析解模拟相邻页签 60px 的滑动轨迹（与组件
        // animate 同一组参数）：不是瞬间到位，也不是拖泥带水。
        const { stiffness, damping, mass, restDelta } = TAP_SLIDE_SPRING;
        const omega = Math.sqrt(stiffness / mass);
        const zeta = damping / (2 * Math.sqrt(stiffness * mass));
        const omegaD = omega * Math.sqrt(1 - zeta * zeta);
        const progress = (t: number): number => 1
            - Math.exp(-zeta * omega * t)
            * (Math.cos(omegaD * t) + (zeta * omega / omegaD) * Math.sin(omegaD * t));
        // 100ms 只走约四成（肉眼看得清在移动）、200ms 约八成、
        // 300ms 基本到位；总时长（误差最后一次超过 restDelta）
        // 落在约 450–600ms。
        expect(progress(0.1)).toBeGreaterThan(0.3);
        expect(progress(0.1)).toBeLessThan(0.55);
        expect(progress(0.2)).toBeGreaterThan(0.75);
        expect(progress(0.2)).toBeLessThan(0.9);
        expect(progress(0.3)).toBeGreaterThan(0.97);
        let lastOutsideMs = 0;
        let peak = 0;
        for (let ms = 0; ms <= 1500; ms += 1) {
            const value = progress(ms / 1000);
            peak = Math.max(peak, value);
            if (Math.abs(1 - value) * 60 > restDelta) lastOutsideMs = ms;
        }
        expect(lastOutsideMs).toBeGreaterThanOrEqual(450);
        expect(lastOutsideMs).toBeLessThanOrEqual(600);
        // 到位带一点果冻过冲（约 2.8%），但不过头飞出页签。
        expect(peak).toBeGreaterThan(1.01);
        expect(peak).toBeLessThan(1.05);
    });
});

describe('supportsSvgBackdropFilter', () => {
    const desktopChrome = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
    const iphoneSafari = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    const iphoneChrome = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0.0.0 Mobile/15E148 Safari/604.1';

    it('enables refraction only on desktop Chromium with CSS support', () => {
        expect(supportsSvgBackdropFilter(desktopChrome, true)).toBe(true);
        expect(supportsSvgBackdropFilter(desktopChrome, false)).toBe(false);
    });

    it('never enables it on mobile WebKit, even if CSS.supports claims yes', () => {
        expect(supportsSvgBackdropFilter(iphoneSafari, true)).toBe(false);
        expect(supportsSvgBackdropFilter(iphoneChrome, true)).toBe(false);
    });

    it('enables it on desktop Edge and Linux Chromium', () => {
        const windowsEdge = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0';
        const linuxChromium = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chromium/140.0.0.0 Safari/537.36';
        expect(supportsSvgBackdropFilter(windowsEdge, true)).toBe(true);
        expect(supportsSvgBackdropFilter(linuxChromium, true)).toBe(true);
    });

    it('never enables it on Android / Samsung / Opera / WebView despite the Chrome token', () => {
        const androidChrome = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
        const androidTabletChrome = 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
        const samsung = 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/140.0.0.0 Mobile Safari/537.36';
        const operaDesktop = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 OPR/114.0.0.0';
        const operaMobile = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36 OPR/84.0.0.0';
        const androidWebView = 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36';
        for (const ua of [androidChrome, androidTabletChrome, samsung, operaDesktop, operaMobile, androidWebView]) {
            expect(supportsSvgBackdropFilter(ua, true)).toBe(false);
        }
    });
});

describe('标签强调随覆盖连续（字闪回归）', () => {
    // 水滴滑过标签时字色/放大都只能随覆盖微小变化（字重恒定单层、
    // 不参与强调，见模型注释）：任一输出
    // 在覆盖跨阈值时整档跳变，肉眼就是滑到哪个字哪个字闪一下。
    // 逐 0.001 步进扫满程，断言相邻输出差有界（无台阶）、单调。
    const STEP = 0.001;

    it('字色 alpha 与放大倍率随覆盖无跳变', () => {
        // 满格端点：全亮色 + 封顶放大（字宽 24 上限高于 1.55，满格），
        // 停稳同步刷的静止态与动画最后一帧同值、不回落。
        expect(slidingTabLabelColor(false, 1)).toBe('rgba(255, 255, 255, 1.000)');
        expect(slidingTabLabelColor(true, 1)).toBe('rgba(0, 0, 0, 1.000)');
        expect(slidingTabLabelScale(1, 24, 11)).toBe(SELECTED_LABEL_SCALE);
        expect(slidingTabLabelScale(0, 24, 11)).toBe(1);
        const alphaOf = (color: string): number => Number(color.match(/, ([\d.]+)\)$/)?.[1]);
        for (const isDaylight of [true, false]) {
            let previousAlpha = alphaOf(slidingTabLabelColor(isDaylight, 0));
            let previousScale = slidingTabLabelScale(0, 56, 11);
            for (let weight = STEP; weight <= 1; weight += STEP) {
                const alpha = alphaOf(slidingTabLabelColor(isDaylight, weight));
                const scale = slidingTabLabelScale(weight, 56, 11);
                expect(alpha).toBeGreaterThanOrEqual(previousAlpha);
                // alpha 写三位小数：步进真差至多 0.0003，取整后至多一档 0.001。
                expect(alpha - previousAlpha).toBeLessThanOrEqual(0.0011);
                expect(scale).toBeGreaterThanOrEqual(previousScale);
                expect(scale - previousScale).toBeLessThanOrEqual(0.001);
                previousAlpha = alpha;
                previousScale = scale;
            }
        }
    });

    it('安全网期间静止保持落点满格，不回落旧页签（restingHoldIndex）', () => {
        // click 没来：胶囊停在落点 3、active 还是 1，静止重刷刷 3，
        // 不把落点字清回基线、旧字刷满格一帧。
        expect(restingHoldIndex(1, 3)).toBe(3);
        // click 真到达：落点即当前页签，按当前刷（同值、无跳变）。
        expect(restingHoldIndex(3, 3)).toBe(3);
        // 没有安全网 / 落点移出页签组：按当前页签刷。
        expect(restingHoldIndex(1, -1)).toBe(1);
        // 当前页签不在组、安全网落点在组：保持落点。
        expect(restingHoldIndex(-1, 2)).toBe(2);
        expect(restingHoldIndex(-1, -1)).toBe(-1);
    });

    it('无吸附收缩标签淡出权重连续落到基线（fadedLabelWeight）', () => {
        // 端点：淡出开始与覆盖权重同值，收完恰为 0（基线色/1 倍，
        // 清 inline 无台阶）；越界钳制。
        expect(fadedLabelWeight(1, 1)).toBe(1);
        expect(fadedLabelWeight(1, 0)).toBe(0);
        expect(fadedLabelWeight(0.4, 0.5)).toBeCloseTo(0.2);
        expect(fadedLabelWeight(2, 2)).toBe(1);
        expect(fadedLabelWeight(-1, 0.5)).toBe(0);
        expect(fadedLabelWeight(0.8, -1)).toBe(0);
        // 因子逐 0.001 步进落下时，字色 alpha 与放大相邻差有界：
        // 收缩全程无一帧台阶，终点与基线同值。
        const alphaOf = (color: string): number => Number(color.match(/, ([\d.]+)\)$/)?.[1]);
        let previousAlpha = alphaOf(slidingTabLabelColor(false, fadedLabelWeight(1, 1)));
        let previousScale = slidingTabLabelScale(fadedLabelWeight(1, 1), 24, 11);
        for (let fade = 1 - STEP; fade >= 0; fade -= STEP) {
            const weight = fadedLabelWeight(1, fade);
            const alpha = alphaOf(slidingTabLabelColor(false, weight));
            const scale = slidingTabLabelScale(weight, 24, 11);
            expect(alpha).toBeLessThanOrEqual(previousAlpha);
            expect(previousAlpha - alpha).toBeLessThanOrEqual(0.0011);
            expect(scale).toBeLessThanOrEqual(previousScale);
            expect(previousScale - scale).toBeLessThanOrEqual(0.001);
            previousAlpha = alpha;
            previousScale = scale;
        }
        expect(slidingTabLabelColor(false, fadedLabelWeight(1, 0)))
            .toBe(slidingTabLabelColor(false, 0));
        expect(slidingTabLabelScale(fadedLabelWeight(1, 0), 24, 11)).toBe(1);
    });

    it('平台行颜色 color-mix 百分比随覆盖无跳变、端点对齐 t2/t1', () => {
        expect(platformRowLabelColor(0)).toBe('color-mix(in srgb, var(--st-t1) 0.0%, var(--st-t2))');
        expect(platformRowLabelColor(1)).toBe('color-mix(in srgb, var(--st-t1) 100.0%, var(--st-t2))');
        expect(platformRowLabelColor(-1)).toBe(platformRowLabelColor(0));
        expect(platformRowLabelColor(2)).toBe(platformRowLabelColor(1));
        const percentOf = (color: string): number => Number(color.match(/ ([\d.]+)%/)?.[1]);
        let previous = percentOf(platformRowLabelColor(0));
        for (let weight = STEP; weight <= 1; weight += STEP) {
            const current = percentOf(platformRowLabelColor(weight));
            expect(current).toBeGreaterThanOrEqual(previous);
            // 步进 0.001 → 百分比至多变 0.1（一位小数取整再加一档）。
            expect(current - previous).toBeLessThanOrEqual(0.2);
            previous = current;
        }
    });
});

describe('lensDisplacementChannels', () => {
    it('is zero displacement (128) at the centre', () => {
        expect(lensDisplacementChannels(0, 0)).toEqual([128, 128]);
    });

    it('bends sampling toward the centre, strongest at the rim', () => {
        const [rightR] = lensDisplacementChannels(1, 0);
        const [leftR] = lensDisplacementChannels(-1, 0);
        const [, bottomG] = lensDisplacementChannels(0, 1);
        const [, topG] = lensDisplacementChannels(0, -1);
        expect(rightR).toBeLessThan(128);
        expect(leftR).toBeGreaterThan(128);
        expect(bottomG).toBeLessThan(128);
        expect(topG).toBeGreaterThan(128);
        // 纵向边缘弯折强于横向端部（横向按胶囊长宽比压缩离心距）。
        expect(128 - bottomG).toBeGreaterThan(128 - rightR);
    });

    it('stays in byte range at the corners', () => {
        for (const [nx, ny] of [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
            const [red, green] = lensDisplacementChannels(nx, ny);
            expect(red).toBeGreaterThanOrEqual(0);
            expect(red).toBeLessThanOrEqual(255);
            expect(green).toBeGreaterThanOrEqual(0);
            expect(green).toBeLessThanOrEqual(255);
        }
    });
});
