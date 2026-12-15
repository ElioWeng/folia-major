// src/library/suites/grid/home/slidingHomeTabsModel.ts
// 首页顶部页签滑动选择的纯规则：胶囊中心钳制、相邻页签间的位置/宽度插值、
// 松手吸附到最近可用页签、轻点未选中页签的滑动弹簧与按下处置、
// 标签被胶囊覆盖的比例，以及指针坐标换算、拖后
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

/** 泡内选中文字的放大倍率（静止与拖动覆盖满格时）：明显大一圈。 */
export const SELECTED_LABEL_SCALE = 1.55;

/**
 * 某个标签选中放大的倍率上限，按实测字宽封顶：放大后单侧多出的
 * 字宽 = 字宽 × (倍率 - 1) / 2，不得超过泡边离未放大文字的距离
 * edgeGapPx（组件里按钮 px-3 的 12px 内边距减胶囊内缩 1px =
 * 11px），即倍率 ≤ 1 + 2 × edgeGapPx / 字宽，再与
 * SELECTED_LABEL_SCALE（1.55）取小。中文二字（移动端约 24px、桌面约
 * 28px）算出的上限高于 1.55，保持满格；四字（约 48/56px）上限
 * 约 1.46/1.39、略低于满格，Playlists、Danh sách phát、
 * Navidrome 这类长标签上限更低——都自动降到放大后的字边正好
 * 贴到泡边不越出（字宽是 advance 宽，字形墨迹还窄一线）。
 * 字宽测不到（0/非有限）时回落满格倍率，不把字缩没。
 */
export const maxSlidingTabLabelScale = (labelWidthPx: number, edgeGapPx: number): number => {
    if (!Number.isFinite(labelWidthPx) || labelWidthPx <= 0) return SELECTED_LABEL_SCALE;
    const gap = Number.isFinite(edgeGapPx) ? Math.max(edgeGapPx, 0) : 0;
    return Math.min(SELECTED_LABEL_SCALE, 1 + (2 * gap) / labelWidthPx);
};

/**
 * 标签文字放大随胶囊覆盖比例（weight 0–1，disabled 已在调用处封顶）
 * 连续变化：未覆盖 1 倍、覆盖满该标签的封顶倍率（见
 * maxSlidingTabLabelScale，labelWidthPx 为实测未缩放字宽、
 * edgeGapPx 为泡边离字距离）。拖动与静止共用这一条，覆盖满格时
 * 两边倍率一致；只走 transform，不改布局、不挤邻字。
 */
export const slidingTabLabelScale = (weight: number, labelWidthPx = 0, edgeGapPx = 11): number => (
    1 + (maxSlidingTabLabelScale(labelWidthPx, edgeGapPx) - 1) * clamp(weight, 0, 1)
);

/**
 * 按下落点在哪个页签上：layoutX 落进页签按钮热区（胶囊几何左右各加回
 * 内缩量）才算按下那个页签，落在页签条外/缝隙返回 -1。组件优先用事件
 * 落点的 data 标记定页签（disabled 按钮 pointer-events-none、落点是它
 * 的外层），这个几何判定只作落点不在任何页签元素上时的兜底。
 */
export const pressedTabIndexAt = (
    layoutX: number,
    geometries: readonly SlidingTabGeometry[],
    pillInsetXPx: number,
): number => geometries.findIndex(geometry => (
    layoutX >= geometry.left - pillInsetXPx
    && layoutX < geometry.left + geometry.width + pillInsetXPx
));

/**
 * 按下要不要膨胀水滴：只有落点是可用页签才膨胀并建拖动 session。
 * disabled 页签、页签条外一律忽略——不膨胀、不建 session，免得在
 * 点不动的页签上冒出水滴、或当前页签不在滑动组时在假位置显示水滴。
 */
export const pressDisposition = (
    pressedIndex: number,
    geometries: readonly SlidingTabGeometry[],
): 'inflate' | 'ignore' => (
    pressedIndex >= 0 && geometries[pressedIndex] && !geometries[pressedIndex].disabled
        ? 'inflate'
        : 'ignore'
);

/**
 * 轻点未选中页签时水滴滑过去的弹簧：比拖动松手吸附（组件 SPRING）
 * 明显慢，肉眼看得清它从当前页签移动到落点，而不是按下瞬间跳到
 * 落点。相邻页签（中心距约 48–60px）总时长约 490–550ms：100ms
 * 走约四成、200ms 约八成、300ms 到位带约 2.8% 过冲果冻吸附，
 * restDelta/restSpeed 让尾巴在半像素内收掉、不拖长。连续快速点
 * 时新动画从水滴当前位置（带当前速度）接管，参数不随距离变，
 * 跨多个页签也只是略久一点，不卡死。
 */
export const TAP_SLIDE_SPRING = {
    type: 'spring',
    stiffness: 155,
    damping: 18.7,
    mass: 1,
    restDelta: 0.75,
    restSpeed: 12,
} as const;

/**
 * 按下时水滴是滑向落点还是原地膨胀：
 * - 当前页签在滑动组、水滴已落位、且水滴中心离落点中心超过
 *   1px（轻点未选中页签，或吸附中途按下别处）：从当前位置弹簧
 *   滑过去（'slide'），连续快速点也走这条、从半路继续。
 * - 按的就是水滴所在页签（中心基本重合）：原地膨胀（'in-place'）。
 * - 当前页签不在滑动组或水滴还没首帧落位：水滴没有真实起点，
 *   直接在落点出现膨胀，不从假位置滑过来冒头。
 */
export const tapPressDisposition = ({ activeIndex, placed, pillCenter, pressedCenter }: {
    activeIndex: number;
    placed: boolean;
    pillCenter: number;
    pressedCenter: number;
}): 'slide' | 'in-place' => (
    placed && activeIndex >= 0 && Math.abs(pressedCenter - pillCenter) > 1
        ? 'slide'
        : 'in-place'
);

/**
 * 按下/拖动/轻点滑动中水滴的目标高度：按屏幕上上下各溢出底槽
 * PRESS_PILL_SCREEN_OVERFLOW_PX（12px）反推，不再用固定倍率——
 * 祖先 scale-90（lg 以下）会把布局溢出再乘 0.9，固定 1.7 倍时
 * 移动端屏幕溢出只有约 9.1px，低于 10–14px 目标；只抬倍率又会
 * 让桌面（scale-100）溢出过头。底槽高 = 页签条高 + 5（底槽 p-0.5
 * 上下共 4px + 0.5px 边框上下共 1px），布局溢出 = 12 / 祖先缩放，
 * 目标高 = 底槽高 + 2 × 布局溢出：移动端页签条 24、缩放 0.9 →
 * 55.7（底槽 29 的约 1.92 倍，屏幕溢出 12.0）；桌面页签条 28、
 * 缩放 1 → 57.0（底槽 33 的约 1.73 倍，屏幕溢出 12.0）；md–lg
 * 页签条 28、缩放 0.9 → 59.7，屏幕溢出同为 12.0。组件直接动画
 * 水滴的高度/视觉宽度到这个目标、不走 scale 拉伸，0.5px 色散环
 * 膨胀后仍是 0.5px 视觉厚度，不被倍率放大变厚。缩放测不到/不
 * 合法时按 1 处理并钳在 0.5–2，免得异常缩放把高度推飞；测不到
 * 页签条高度时按移动端 55.7。
 */
export const PRESS_PILL_SCREEN_OVERFLOW_PX = 12;
export const pressPillHeightFor = (containerHeight: number, ancestorScale = 1): number => {
    if (!Number.isFinite(containerHeight) || containerHeight <= 4) return 55.7;
    const scale = Number.isFinite(ancestorScale) && ancestorScale > 0
        ? clamp(ancestorScale, 0.5, 2)
        : 1;
    return containerHeight + 5 + (2 * PRESS_PILL_SCREEN_OVERFLOW_PX) / scale;
};

/**
 * 水滴高度用的膨胀程度钳制：膨胀弹簧（组件 SCALE_SPRING，阻尼
 * 已抬到过冲约 9%）带速度接管时仍可能冲过 1，高度只认到
 * MAX_PILL_INFLATE（1.08），峰值屏幕溢出约 13.3px（移动端高约
 * 58.5、桌面约 59.6），果冻略超稳态 12px 但不失控（旧弹簧过冲
 * 约 17%，桌面峰值溢出曾达约 14.3px）。只钳高度这一路：色散环
 * 不透明度与折射强度仍吃原始膨胀值，峰值时照常满格；收缩下冲
 * （负值）不钳，保留贴合时的果冻回弹。
 */
export const MAX_PILL_INFLATE = 1.08;
export const clampPillInflateForHeight = (inflate: number): number => Math.min(inflate, MAX_PILL_INFLATE);

/**
 * 吸附动画的完成只等位置/宽度，不等缩放：按下膨胀会 stop 掉吸附的
 * 缩放动画（同一批 MotionValue 被新动画接管），被 stop 的动画
 * Promise 永不 resolve，若完成判定等它，animatingTo/moving 就永远
 * 清不掉、胶囊卡住。缩放只是果冻回弹，位置停稳即算吸附完成。
 */
export const waitForSettlePosition = ({ positionControls }: {
    positionControls: readonly PromiseLike<unknown>[];
    // 缩放动画故意不等：被按下接管 stop 后它的 Promise 永不 resolve。
    scaleControls: readonly PromiseLike<unknown>[];
}): Promise<void> => Promise.all(positionControls).then(() => undefined);

/**
 * 水滴透镜的 SVG backdrop 折射能不能启用：backdrop-filter: url() 在
 * 移动端支持差（可能整块不渲染或渲染成不透明），且 CSS.supports
 * 对它会报假阳性，所以只认桌面 Chromium——CSS.supports 说支持，
 * UA 有 Chrome/Chromium/Edge token 且是桌面系统（Windows/Mac/
 * Linux 桌面/CrOS），并显式排除 Android、Mobile、SamsungBrowser、
 * OPR/Opera、WebView（; wv)）与 iOS 浏览器（CriOS/EdgiOS/FxiOS/
 * iPhone/iPad/iPod，WebKit 内核）。Android/Samsung 的 UA 里也有
 * Chrome token，只看 token 会误挂。不满足就走 CSS 透明玻璃 +
 * 色散细描边兜底（iPhone 走这条），绝不把 url() 滤镜挂上去赌渲染。
 */
export const supportsSvgBackdropFilter = (userAgent: string, cssSupportsUrl: boolean): boolean => (
    cssSupportsUrl
    && /(?:Chrome|Chromium|Edg)\/\d/.test(userAgent)
    && /(?:Windows NT|Macintosh|X11|CrOS)/.test(userAgent)
    && !/(?:Android|Mobile|SamsungBrowser|OPR\/|Opera|; wv\)|WebView|CriOS|EdgiOS|FxiOS|iPhone|iPad|iPod)/i.test(userAgent)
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
