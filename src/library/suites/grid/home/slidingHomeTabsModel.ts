// src/library/suites/grid/home/slidingHomeTabsModel.ts
// 首页顶部页签滑动选择的纯规则：胶囊中心钳制、相邻页签间的位置/宽度插值、
// 松手吸附到最近可用页签、标签被胶囊覆盖的比例，以及指针坐标换算、拖后
// click 抑制、方向键落点、速度拉伸平滑、指针 session 失效与多指处置判定、
// 触摸隐式捕获的转移处置。组件只负责测量与事件接线。

/** 一个页签在页签条内的布局几何（未缩放的布局坐标，offsetLeft/offsetWidth）。 */
export type SlidingTabGeometry = {
    left: number;
    width: number;
    disabled: boolean;
};

export const tabCenter = (geometry: SlidingTabGeometry): number => geometry.left + geometry.width / 2;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** 胶囊中心不拖出首尾页签中心之外；没有页签时原样返回。 */
export const clampPillCenter = (center: number, geometries: readonly SlidingTabGeometry[]): number => {
    if (geometries.length === 0) return center;
    return clamp(center, tabCenter(geometries[0]), tabCenter(geometries[geometries.length - 1]));
};

/**
 * 胶囊中心在 center 处时胶囊的 left/width：在相邻两个页签中心之间线性插值，
 * 拖过一个页签时胶囊随之拉伸/收缩到那个页签的宽度；两端之外钳制为端点页签几何。
 */
export const pillGeometryAt = (
    center: number,
    geometries: readonly SlidingTabGeometry[],
): { left: number; width: number } | null => {
    if (geometries.length === 0) return null;
    const clamped = clampPillCenter(center, geometries);
    for (let index = 0; index < geometries.length - 1; index += 1) {
        const from = geometries[index];
        const to = geometries[index + 1];
        const fromCenter = tabCenter(from);
        const toCenter = tabCenter(to);
        if (clamped > toCenter) continue;
        const span = toCenter - fromCenter;
        const ratio = span > 0 ? clamp((clamped - fromCenter) / span, 0, 1) : 0;
        return {
            left: from.left + (to.left - from.left) * ratio,
            width: from.width + (to.width - from.width) * ratio,
        };
    }
    const last = geometries[geometries.length - 1];
    return { left: last.left, width: last.width };
};

/**
 * 松手吸附目标：中心离胶囊中心最近的可用页签下标，disabled 跳过（拖到它上面
 * 吸到旁边最近的可用页签）；距离相等时取靠左的；没有可用页签返回 -1。
 */
export const snapTabIndexAt = (center: number, geometries: readonly SlidingTabGeometry[]): number => {
    let best = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    geometries.forEach((geometry, index) => {
        if (geometry.disabled) return;
        const distance = Math.abs(tabCenter(geometry) - center);
        if (distance < bestDistance) {
            best = index;
            bestDistance = distance;
        }
    });
    return best;
};

/** 胶囊覆盖某个页签的比例（0–1），标签文字按它渐变高亮。 */
export const pillCoverageOf = (
    pill: { left: number; width: number },
    geometry: SlidingTabGeometry,
): number => {
    if (geometry.width <= 0) return 0;
    const overlap = Math.min(pill.left + pill.width, geometry.left + geometry.width)
        - Math.max(pill.left, geometry.left);
    return clamp(overlap / geometry.width, 0, 1);
};

/**
 * 手指屏幕 x 换算成页签条内的布局 x：胶囊中心直接跟手指的绝对位置走
 * （滑到哪项哪项高亮），不按按下点的相对位移推。祖先有 scale 时除以缩放比。
 */
export const pointerLayoutX = (clientX: number, containerLeft: number, scaleRatio: number): number => (
    scaleRatio > 0 ? (clientX - containerLeft) / scaleRatio : clientX - containerLeft
);

/** 拖动结束时记下的 click 抑制：只挡结束位置附近、短时间内的那一下。 */
export type SuppressedClick = {
    until: number;
    x: number;
    y: number;
};

/**
 * 这一下 click 该不该挡：拖动松手后浏览器补发的那下 click 落在结束坐标附近；
 * 键盘合成的 click（detail 为 0、坐标 0）不挡，免得误伤回车/空格切换；
 * 抑制窗口外或离结束位置远的真实点按也不挡。
 */
export const shouldSuppressClick = (
    record: SuppressedClick | null,
    now: number,
    clientX: number,
    clientY: number,
    detail: number,
    radius = 24,
): boolean => (
    record !== null
    && detail !== 0
    && now < record.until
    && Math.hypot(clientX - record.x, clientY - record.y) <= radius
);

/**
 * 方向键/Home/End 的落点：以 baseIndex（焦点页签，无焦点时当前页签）为基准
 * 在可用页签里循环；基准不在可用列表里（当前页签不在滑动组、或基准被禁用）
 * 时右键落第一个、左键落最后一个可用页签。不是这四个键返回 undefined。
 */
export const keyboardTargetIndex = (
    enabledIndexes: readonly number[],
    baseIndex: number,
    key: string,
): number | undefined => {
    if (enabledIndexes.length === 0) return undefined;
    const current = enabledIndexes.indexOf(baseIndex);
    if (key === 'ArrowRight') {
        return current >= 0 ? enabledIndexes[(current + 1) % enabledIndexes.length] : enabledIndexes[0];
    }
    if (key === 'ArrowLeft') {
        return current >= 0
            ? enabledIndexes[(current - 1 + enabledIndexes.length) % enabledIndexes.length]
            : enabledIndexes[enabledIndexes.length - 1];
    }
    if (key === 'Home') return enabledIndexes[0];
    if (key === 'End') return enabledIndexes[enabledIndexes.length - 1];
    return undefined;
};

/**
 * 这次 move 是否说明指针其实已经松开：鼠标/笔在窗外松手时 pointerup 不送达，
 * 回窗悬停的 move 主键位为 0，靠它判定 session 失效。触摸 move 本身即接触中
 * （buttons 恒为 1），不套这个判定，免得个别实现报 0 时误杀真拖动。
 */
export const isPointerReleased = (pointerType: string, buttons: number): boolean => (
    (pointerType === 'mouse' || pointerType === 'pen') && (buttons & 1) === 0
);

/**
 * 新 pointerdown 面对已有 session 的处置：没有 session 正常开始；同 pointerId
 * 再次按下说明上一次接触早已结束（松手事件丢了），旧 session 失效、换掉；
 * 不同指针（第二根手指等）一律忽略，不接管也不替换正在进行的跟踪。
 */
export const pointerDownDisposition = (
    sessionPointerId: number | null,
    pointerId: number,
): 'start' | 'replace' | 'ignore' => {
    if (sessionPointerId === null) return 'start';
    return sessionPointerId === pointerId ? 'replace' : 'ignore';
};

/**
 * 拖动进行中到达的按钮 click 该不该挡：那是第二根手指的点按（它自己的
 * pointerdown 已被忽略，但 click 照样送达），放行会中途切页、与松手吸附打架；
 * 键盘合成 click（detail 为 0）是另一路有意输入，不挡。轻点自身的 click 在
 * pointerup 清掉 session 之后才到达，不受影响。
 */
export const isClickBlockedByDrag = (dragging: boolean, detail: number): boolean => dragging && detail !== 0;

/**
 * 速度拉伸的时间平滑：按距上次 move 的真实间隔做指数趋近，60Hz 与 120Hz
 * 的 move 频率下手感一致；间隔越长越接近目标，间隔为 0 原样返回。
 */
export const smoothScaleX = (current: number, target: number, elapsedMs: number): number => (
    current + (target - current) * (1 - Math.exp(-Math.max(elapsedMs, 0) / 50))
);

/**
 * 进入拖动时要不要把指针捕获到页签条容器：触摸按下即被浏览器隐式捕获到
 * 落点元素（标签/按钮），后续 move 照常冒泡到容器和 window，不需要转移；
 * 转移捕获会让落点元素收到 lostpointercapture 并冒泡到容器，容易被误判
 * 成浏览器收回手势、把刚开始的拖动取消（iPhone 实测胶囊不动的根因，
 * 鼠标没有隐式捕获所以桌面一直正常）。鼠标/笔没有隐式捕获，捕获到容器
 * 才能在指针移出页签条后继续收到 move。
 */
export const shouldCapturePointerOnDrag = (pointerType: string): boolean => pointerType !== 'touch';

/**
 * 容器收到 lostpointercapture 时的处置：只有容器自己丢掉它持有的捕获才
 * 按取消收尾。后代（标签/按钮）丢捕获是捕获转移（转到容器时容器此刻
 * hasPointerCapture 为真），不是丢失，一律忽略——真丢失还有 pointerup /
 * pointercancel / window 失焦兜底清 session。
 */
export const lostPointerCaptureDisposition = (
    lostFromContainer: boolean,
    containerHasCapture: boolean,
): 'cancel' | 'ignore' => (lostFromContainer && !containerHasCapture ? 'cancel' : 'ignore');

/**
 * 标签文字色随胶囊覆盖比例（weight 0–1，disabled 已在调用处封顶）渐变：
 * 胶囊是透明玻璃、底下透出页签条与页面背景，选中字不能再用不透明白胶囊
 * 时的黑字。未覆盖的基线必须与静止态未选中文字的 alpha 一致（深色白
 * 75%、日光黑 70%，见组件 inactiveText），否则一进拖动、直写色接管的
 * 那一帧，未选中文字会整体变暗跳一档；覆盖越满 alpha 越接近 1。
 */
export const slidingTabLabelColor = (isDaylight: boolean, weight: number): string => {
    const clamped = clamp(weight, 0, 1);
    const channel = isDaylight ? 0 : 255;
    const base = isDaylight ? 0.7 : 0.75;
    const alpha = base + (1 - base) * clamped;
    return `rgba(${channel}, ${channel}, ${channel}, ${alpha.toFixed(3)})`;
};

/**
 * 水滴透镜的 SVG backdrop 折射能不能启用：backdrop-filter: url() 在
 * 移动端 WebKit 上支持差（可能整块不渲染或渲染成不透明），且
 * CSS.supports 对它会报假阳性，所以双条件——CSS.supports 说支持，
 * 且 UA 是桌面 Chromium 系（Chrome/Chromium/Edge 的 token；移动端
 * 的 CriOS/EdgiOS 是 WebKit 内核，不算）。不满足就走 CSS 透明玻璃
 * + 色散细描边兜底，绝不把 url() 滤镜挂上去赌渲染。
 */
export const supportsSvgBackdropFilter = (userAgent: string, cssSupportsUrl: boolean): boolean => (
    cssSupportsUrl && /(?:Chrome|Chromium|Edg)\/\d/.test(userAgent)
);

/**
 * 径向凹凸置换贴图在归一化坐标 (nx, ny ∈ [-1, 1]) 处的 R/G 通道值
 * （0–255，128 为零位移）。凸透镜取样向中心收：位移方向指向中心、
 * 幅度随离心距平滑增大，中心不动、边缘弯折最强，透过水滴看到的
 * 底层边缘因此被放大弯曲。横向按胶囊长宽比压缩离心距，让弯折
 * 跟着胶囊的圆角端走而不是正圆。组件把这张图烘成 data URL 喂给
 * feDisplacementMap（x 通道读 R、y 通道读 G）。
 */
export const lensDisplacementChannels = (nx: number, ny: number): [number, number] => {
    const radius = Math.min(Math.hypot(nx * 0.55, ny), 1);
    const bend = 0.45 * radius * radius * (3 - 2 * radius);
    const channel = (offset: number): number => Math.round(clamp(0.5 + offset, 0, 1) * 255);
    return [channel(-nx * bend), channel(-ny * bend)];
};
