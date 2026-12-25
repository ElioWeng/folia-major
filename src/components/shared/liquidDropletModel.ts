// src/components/shared/liquidDropletModel.ts
// 首页顶部页签双岛开合（09）滑动选择的纯规则：胶囊中心钳制、相邻项
// 间的位置/宽度插值、松手吸附到最近可用项、轻点未选中项的滑动弹
// 簧与按下处置、内容被胶囊覆盖的比例，以及指针坐标换算、拖后
// click 抑制、方向键落点、速度拉伸平滑、指针 session 失效与多指
// 处置判定、触摸隐式捕获的转移处置、圆钮可见性、整排按压
// 放大与自适应缩小的合成。选中项是独立蓝色圆钮（近圆胶囊，
// 组件 border-radius: 9999px），凸出左右双岛底座上下；视觉宽由
// pressPillVisualWidth 按几何宽的倍率算（静止留边距、膨胀更大），
// 双岛几何由 twinIslandWidths 按圆钮位置劈分。
// 弹簧与尺寸常量也住这里。
// 组件只负责测量与事件接线。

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

/**
 * 整排自适应缩放兜底的倍率：自然宽（offsetWidth，不受 transform
 * 影响）不超过可用宽时恒为 1、保持放大效果；超出时按
 * 可用宽 / 自然宽等比缩小到刚好入屏，永不放大。顶部底槽用它
 * 兜 Stage / Navidrome 页签 / extraTabs 出现、或 375px 屏加
 * Lattice 时自然宽超过可用宽被裁边的组合（移动端测量父容器
 * 扩进头部内边距，可用宽约屏宽-8：390px 屏约 382px、375px
 * 屏约 367px；基线自然宽约 344px、加 Lattice 约 378px，
 * 390px 屏都不缩，估算见 Grid3D 底槽注释）。
 * 自然宽或可用宽测不到（非有限 / 不为正）时回落 1，不把整排
 * 缩没；调用方 transform-origin center，缩小后仍居中。
 */
export const fitScaleForAvailableWidth = (naturalWidth: number, availableWidth: number): number => (
    Number.isFinite(naturalWidth) && naturalWidth > 0
        && Number.isFinite(availableWidth) && availableWidth > 0
        ? Math.min(1, availableWidth / naturalWidth)
        : 1
);

/** 按压/拖动顶部导航时整个底槽（连同所有页签与非页签按钮）的
 *  放大倍率：1.06 在 1.04–1.08 量级中段，整排肉眼明显胀起又不
 *  漫出屏幕太多；中心锚定（调用方 transform-origin: center），
 *  与自适应缩小倍率相乘叠加。键盘/外部切换不按压、不放大；
 *  reduced-motion（calm）不放大。松手沿用 DEFLATE_SPRING 柔和
 *  缩回，轻点慢滑同样先放大、松手缩回、滑动继续。 */
export const NAV_TRAY_PRESS_SCALE = 1.06;

/** 整排放大的目标倍率：只有指针按住（pressed）且非 calm 才放大，
 *  其余（松手、键盘、外部切换、reduced-motion）恒为 1。 */
export const navTrayPressScaleTarget = (pressed: boolean, calm: boolean): number => (
    pressed && !calm ? NAV_TRAY_PRESS_SCALE : 1
);

/**
 * 底槽 transform 的合成：自适应缩小倍率 × 按压放大倍率，一条
 * scale 直写 DOM（不逐帧 setState）。合成约 1 时返回空串清掉
 * transform，保持原样；任一倍率非法（非有限/不为正）按 1 处理，
 * 不把整排缩没或推飞。
 */
export const navTrayCombinedTransform = (fitScale: number, pressScale: number): string => {
    const fit = Number.isFinite(fitScale) && fitScale > 0 ? fitScale : 1;
    const press = Number.isFinite(pressScale) && pressScale > 0 ? pressScale : 1;
    const combined = fit * press;
    return Math.abs(combined - 1) < 0.0005 ? '' : `scale(${combined})`;
};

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
 * 指针 session 还在时到达的 click 该不该挡：一律挡。按住未拖时第二根
 * 手指的点按（它自己的 pointerdown 已被忽略，但 click 照样送达）放行
 * 会中途改选、与松手处置打架；拖动中键盘 Enter/空格合成的 click
 * （detail 为 0）同样是中途改选。轻点自身的 click 在 pointerup 清掉
 * session 之后才到达，不受影响；没有 session 时键盘 click 照常放行。
 */
export const isClickBlockedBySession = (sessionActive: boolean): boolean => sessionActive;

/**
 * 水滴该不该显示：静止时要有首帧落位（ready）且有当前项才显示，不假装
 * 选中；但按下/拖动/滑动中（moving）落点几何已经有了，即使还没有
 * 当前项、ready 还没置真（无选中平台首次按住）也要显示给手指反馈，
 * 不能让 ready 把 moving 否决掉。收缩中（shrinking）同理：位置先停稳、
 * lit 先变空时，水滴把收缩收完再隐藏，不中途一下消失。
 */
export const dropletVisible = ({ ready, hasCurrent, moving, shrinking }: {
    ready: boolean;
    hasCurrent: boolean;
    moving: boolean;
    shrinking: boolean;
}): boolean => moving || shrinking || (ready && hasCurrent);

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
 * 按下时要不要把指针捕获到按下按钮本身（整排按压放大专用）：底槽
 * 中心锚定放大 1.06 后，偏离中心的按钮内侧边缘会朝中心反方向移
 * 开，贴着内侧边缘按下、指针不动，松手时指针已落在放大后的按钮
 * 外，pointerup/click 落到共同祖先、按钮收不到 click。鼠标/笔没
 * 有隐式捕获，按下即捕获到按钮，up/click 必回按钮；进入页签拖动
 * 后容器再接管捕获（shouldCapturePointerOnDrag），拖动逻辑不变。
 * 触摸按下已被浏览器隐式捕获到落点元素、click 本就回落点，不转
 * 移捕获，免得落点 lostpointercapture 冒泡误杀拖动（见上）。
 */
export const shouldCapturePointerOnPress = (pointerType: string): boolean => pointerType !== 'touch';

/** 按下捕获时记下的按钮命中矩形（按下瞬间屏幕坐标，已含伪元素
 *  热区扩张）与守卫有效期：按住期间 until 为 Infinity（守卫还
 *  在等原指针松手），原指针 pointerup 后改成有限的短窗口截止
 *  时刻，紧跟的那下 click 按它判定并消费守卫。 */
export type CapturedPressClick = {
    left: number;
    top: number;
    right: number;
    bottom: number;
    until: number;
};

/**
 * 捕获带来的 click 该不该挡：捕获保证按下按钮收到 up/click，但也
 * 让「按下后拖远松手取消」失效——指针拖到按钮外老远松手，click
 * 照样回按钮。松手点还在按下命中矩形内（含边界贴边按下、放大后
 * 落到按钮外的那一下）放行；拖出矩形才松手的 click 挡掉，恢复
 * 无捕获时的拖离取消。键盘合成 click（detail 为 0）不挡；守卫窗
 * 口外的真实点按不挡。只对原指针松手后的有限窗口成立：按住期
 * 间 until 为 Infinity，那时到达的 click 不是原指针松手的那下，
 * 一律不按矩形挡（守卫的去留见 capturedPressClickDisposition）。
 */
export const shouldSuppressCapturedPressClick = (
    record: CapturedPressClick | null,
    now: number,
    clientX: number,
    clientY: number,
    detail: number,
): boolean => (
    record !== null
    && detail !== 0
    && Number.isFinite(record.until)
    && now < record.until
    && (clientX < record.left || clientX > record.right
        || clientY < record.top || clientY > record.bottom)
);

/**
 * 一下 click 面对捕获守卫的处置。按住期间（until 为 Infinity）
 * 到达的任何 click——键盘合成 click（detail 为 0）、第二根手指
 * 的点按（它自己的 pointerdown 已被忽略、click 照样送达）——都
 * 不是原指针松手的那下：放行且不清守卫，否则原指针随后拖出矩
 * 形松手的 click 没了守卫、拖离取消失效。只有原指针 pointerup
 * 把 until 改成有限窗口后到达的 click 才消费守卫（判定完即清，
 * 不留到下一次点按）：落在按下按钮上且拖出矩形的挡掉，其余
 * （矩形内贴边、键盘、窗口外、别的按钮）放行。没有守卫时放行。
 */
export const capturedPressClickDisposition = (
    record: CapturedPressClick | null,
    now: number,
    clientX: number,
    clientY: number,
    detail: number,
    sameButton: boolean,
): 'allow' | 'keep-guard' | 'allow-and-consume' | 'suppress-and-consume' => {
    if (record === null) return 'allow';
    if (!Number.isFinite(record.until)) return 'keep-guard';
    return sameButton && shouldSuppressCapturedPressClick(record, now, clientX, clientY, detail)
        ? 'suppress-and-consume'
        : 'allow-and-consume';
};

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
 * 字重不参与选中强调：顶部页签恒定字重单层，只让
 * 颜色与放大随覆盖连续变。切 font-bold class 一帧跳变还撑宽布局；
 * 直接动画 font-weight 数值，中文静态字重（PingFang 只有离散档）
 * 会被浏览器就近取档、覆盖过阈值整档跳；常规/加粗双层交叉淡化
 * 中段两层字形错位重影发软。放大满格 1.55 倍 + 全亮色已足够区分
 * 选中态，不再叠字重。
 */
/**
 * 标签文字色随圆钮覆盖比例（weight 0–1，disabled 已在调用处封顶）渐变：
 * 09 双岛开合的选中项是蓝色实心圆钮，选中字两套主题都用纯白才读得清；
 * 未覆盖的基线与静止态未选中文字一致（深色白 75% 在深色岛上、日光黑
 * 70% 在白岛上，见组件 inactiveText），否则一进拖动、直写色接管的那
 * 一帧，未选中文字会整体跳一档。日光下通道不随覆盖线性走：线性
 * 中段是中灰，压蓝钮/白岛对比度只有约 1.2–3.1、两边都读不清。
 * 改 smoothstep 非线性曲线，覆盖 0.84 前保持近黑（黑压蓝钮对比
 * 约 3.9、压白岛更高，alpha 随覆盖线性提到近满），0.84–0.94
 * 快速转白，接近满格时字已是白压蓝钮（对比约 5.2），中灰只在
 * 约 0.87–0.90 的窄覆盖带短暂经过。深色下通道恒白、只提 alpha。
 */
export const slidingTabLabelColor = (isDaylight: boolean, weight: number): string => {
    const clamped = clamp(weight, 0, 1);
    const daylightStep = clamp((clamped - 0.84) / 0.1, 0, 1);
    const daylightBlend = daylightStep * daylightStep * (3 - 2 * daylightStep);
    const channel = isDaylight ? Math.round(255 * daylightBlend) : 255;
    const base = isDaylight ? 0.7 : 0.75;
    const alpha = base + (1 - base) * clamped;
    return `rgba(${channel}, ${channel}, ${channel}, ${alpha.toFixed(3)})`;
};

/** 泡内选中文字的放大倍率（静止与拖动覆盖满格时）：明显大一圈。 */
export const SELECTED_LABEL_SCALE = 1.55;

/**
 * 某个标签选中放大的倍率上限，按实测字宽封顶：放大后单侧多出的
 * 字宽 = 字宽 × (倍率 - 1) / 2，不得超过泡边离未放大文字的距离
 * edgeGapPx（移动端按钮 px-2.5 的 10px 内边距减胶囊内缩 1px =
 * 9px；md 起 px-4 实际 15px，常量按移动端取小、桌面只更保守），
 * 即倍率 ≤ 1 + 2 × edgeGapPx / 字宽，再与
 * SELECTED_LABEL_SCALE（1.55）取小。中文二字（移动端约 28px、桌面约
 * 32px）算出的上限高于 1.55，保持满格；四字（约 56/64px）上限
 * 约 1.32/1.28、略低于满格，Playlists、Danh sách phát、
 * Navidrome 这类长标签上限更低——都自动降到放大后的字边不超过几何宽；视觉圆圈静止再宽
 * 13%（RESTING_PILL_SCALE_X），字边离圆圈边仍留数 px 边距
 * 不贴字（字宽是 advance 宽，字形墨迹还窄一线）。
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
export const slidingTabLabelScale = (weight: number, labelWidthPx = 0, edgeGapPx = 9): number => (
    1 + (maxSlidingTabLabelScale(labelWidthPx, edgeGapPx) - 1) * clamp(weight, 0, 1)
);

/**
 * 静止态该刷满格的标签下标：轻点未选中页签松手、等 click 切页的
 * 安全网期间，胶囊已停在落点、落点字已满格，但 activeIndex 还是
 * 旧页签——静止重刷按 activeIndex 写会把落点字一帧清回基线、旧字
 * 一帧满格，安全网滑回时再跳一次。安全网期间（awaitingIndex 是
 * 落点下标、且与 activeIndex 不同）静止态保持落点满格；click 真
 * 到达（两者相同）、落点被移出页签组（awaitingIndex 为 -1）或没有
 * 安全网时才按 activeIndex 刷。滑回/切页的连续过渡由位置动画的
 * 覆盖绘制接管，不靠静止重刷跳变。
 */
export const restingHoldIndex = (activeIndex: number, awaitingIndex: number): number => (
    awaitingIndex >= 0 && awaitingIndex !== activeIndex ? awaitingIndex : activeIndex
);

/**
 * 无吸附收缩（当前页签不在滑动组、按下预览取消/拖动取消）时标签
 * 的 departing 权重：覆盖权重乘淡出因子（1→0 与收缩同弹簧），
 * 字色与放大随收缩同步连续落到基线。不能等收缩收完再由静止态
 * 一帧清 inline——满格大字会瞬间变小变暗。因子与覆盖都钳在
 * 0–1，终点权重恰为 0，与基线色/1 倍放大同值，清 inline 无台阶。
 */
export const fadedLabelWeight = (weight: number, fade: number): number => (
    clamp(weight, 0, 1) * clamp(fade, 0, 1)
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

/** 位置/宽度动画可用的弹簧形状（吸附 PILL_SNAP_SPRING / 轻点滑动
 *  TAP_SLIDE_SPRING），两处控制器共用。 */
export type PillSpring = {
    type: 'spring';
    stiffness: number;
    damping: number;
    mass: number;
    restDelta?: number;
    restSpeed?: number;
};

/** 松手吸附/悬停快滑：低阻尼带一点过冲，位置停稳快。滑动速度不随
 *  收缩放慢而变（见 DEFLATE_SPRING）。 */
export const PILL_SNAP_SPRING = { type: 'spring', stiffness: 460, damping: 29, mass: 0.9 } as const;

/** 膨胀/横向拉伸弹簧：阻尼 21（过冲约 9%，旧 17 时约 17%、桌面
 *  峰值溢出曾达约 14.3px），果冻感保留、峰值再由高度钳制
 *  clampPillInflateForHeight（1.08）兜底，峰值屏幕溢出约 6.4px。
 *  只管膨胀、拉伸与拉伸回落；收缩走 DEFLATE_SPRING，两边速度分开。 */
export const SCALE_SPRING = { type: 'spring', stiffness: 380, damping: 21, mass: 0.8 } as const;

/** 松手/停稳后的收缩弹簧：明显比膨胀软——半程约 120ms、收到一成
 *  约 260ms、约 490ms 收完（旧 SCALE_SPRING 收缩半程约 55ms、到一成
 *  约 110ms，一下缩没），近临界阻尼只留极轻下冲果冻，不拖沓。
 *  膨胀与滑动弹簧不变，只是收的时候慢慢贴回去。 */
export const DEFLATE_SPRING = { type: 'spring', stiffness: 145, damping: 20, mass: 0.8, restDelta: 0.01, restSpeed: 0.05 } as const;

/** 轻点滑动途中的慢收缩：松手时水滴还在滑，膨胀别一下收完——慢弹簧
 *  让它滑到落点附近才贴合、带一点下冲果冻（半程约 125ms 与
 *  DEFLATE_SPRING 同速，尾巴约 660ms 更长、下冲约 3%）。已是慢收，
 *  不再放慢，免得轻点后水滴拖沓半天不贴合。 */
export const TAP_DEFLATE_SPRING = { type: 'spring', stiffness: 110, damping: 14, mass: 0.8, restDelta: 0.01, restSpeed: 0.05 } as const;

/** 位移小于它算轻点（click 直接选中），超过才进入拖动。 */
export const DRAG_THRESHOLD_PX = 6;

/** 静止时水滴视觉宽与覆盖几何宽的倍率：圆圈不贴字——静止就比
 *  几何宽（按钮宽-2）宽 13%，移动端二字页签 46→约 52.0，离
 *  未放大字边约 12px（平台水滴留边量级）、离 1.55 倍选中字边
 *  约 4.3px；桌面 62→约 70.1，离选中字边约 10.2px。覆盖/吸附
 *  仍按几何宽走，视觉加宽左右各分一半、中心不变。 */
export const RESTING_PILL_SCALE_X = 1.13;

/** 按住/拖动/轻点滑动时水滴的横向膨胀（视觉宽度倍率）：膨胀宽
 *  是几何宽的 1.16 倍（移动端二字约 53.4×55.3、桌面约 71.9×59.3，
 *  都比旧 54×66 / 73×70 小），离选中字边比静止更大（移动端约
 *  5.0px、桌面约 11.2px）；拖动中再按速度多拉伸一点（最高约
 *  1.20 倍），见 pressPillVisualWidth。 */
export const PRESS_SCALE_X = 1.16;

/** 手指停住多久后横向拉伸回落到基础放大（没有 move 事件也要回落）。 */
export const SCALE_DECAY_DELAY_MS = 80;

/** 玻璃泡比按钮/行热区左右各内缩这么多（移动端热区 px-2.5 的 10px
 *  内边距减去它，泡边离未放大内容约 9px；md 起 px-4 为 15px）。
 *  几何在 measure 处统一内缩：泡位置/宽度插值、吸附中心（内缩后
 *  中心不变）、覆盖比例都按内缩后的几何走，热区本身不缩。改按钮
 *  内边距或内缩量时同步这里。 */
export const PILL_INSET_X_PX = 1;

/** 泡边离未放大内容的横向距离（移动端）：px-2.5 内边距 10px 减
 *  胶囊内缩 1px。移动端不用 px-3.5 甚至 px-3：5 个二字页签 +
 *  最近播放按 text-sm 估算，px-2.5 基线约 344px、加 Lattice
 *  （按钮约 28px + 间隔 6px）约 378px，390px 屏可用约 382px
 *  （测量父容器扩进头部内边距）都不缩（估算见 Grid3D 底槽
 *  注释）；Stage / Navidrome 页签 / extraTabs 再叠加或
 *  375px 屏加 Lattice（可用约 367px）时自然宽超过可用宽，
 *  由整排自适应缩放兜底
 *  （fitScaleForAvailableWidth）等比缩小入屏，不靠再压内边距。
 *  md 起 px-4 实际距离 15px，这里按移动端取小、桌面
 *  封顶只更保守。内容放大封顶按它算（maxSlidingTabLabelScale）：
 *  长标签 1.55 倍单侧多出会越过泡边，按实测内容宽把上限降到
 *  1 + 2×9/内容宽；二字短标签上限仍高于 1.55，保持满格。 */
export const PILL_EDGE_GAP_PX = 10 - PILL_INSET_X_PX;

/**
 * 轻点未选中页签时水滴滑过去的弹簧：比拖动松手吸附（PILL_SNAP_SPRING）
 * 明显慢，肉眼看得清它从当前页签移动到落点，而不是按下瞬间跳到
 * 落点。相邻页签（中心距约 48–64px）总时长约 490–550ms：100ms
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
 * 静止时蓝色圆钮的高度：页签条高 + 14（移动端 32→46、md 起
 * 36→50）。双岛底座高 = 页签条高 + 4（见 islandHeightFor，移动
 * 端 36、桌面 40），圆钮静止就上下各凸出底座 5px（09 双岛开合
 * 的标志：选中钮比底座高、凸出栏外），也略凸出整排底槽
 * （44/48，行高由岛高/岛外胶囊 h-9/md:h-10 决定、底槽
 * py-1 上下共 8px）各约 1px。离选中字形（字号×1.55：移动端约 21.7、
 * 桌面约 24.8）上下各留约 12px，不贴字。测不到页签条高度时
 * 按移动端 46。
 */
export const restingPillHeightFor = (containerHeight: number): number => (
    Number.isFinite(containerHeight) && containerHeight > 4 ? containerHeight + 14 : 46
);

/** 双岛底座高度：页签条高 + 4（移动端 36、md 起 40），比圆钮
 *  静止高矮 10px，圆钮上下各凸出 5px。测不到按移动端 36。 */
export const islandHeightFor = (containerHeight: number): number => (
    Number.isFinite(containerHeight) && containerHeight > 4 ? containerHeight + 4 : 36
);

/** 圆钮与左右双岛收口之间的缝宽：参考款约 5px，切换时圆钮横滑、
 *  两岛随之开合重组，缝恒定不粘连。 */
export const TWIN_ISLAND_GAP_PX = 5;

/** 双岛外侧端超出页签组左右缘的量：吃掉底槽 px-0.5 的 2px
 *  横向内边距，岛端与整排边缘齐平；岛外胶囊与岛端之间另有
 *  gap-1.5（6px）间隔，视觉分离约 4px。 */
export const TWIN_ISLAND_OUTER_INSET_PX = 2;

/**
 * 岛段随自身宽度淡入的不透明度：圆钮贴首/尾时对应岛宽收没，
 * 宽度从 0 长出来时 1px 以下全透明（免得 0 宽圆角留阴影点），
 * 到 13px 满格，中间线性渐入，不硬切 pop。非法宽按 0 处理。
 */
export const twinIslandOpacityForWidth = (width: number): number => (
    Number.isFinite(width) ? clamp((width - 1) / 12, 0, 1) : 0
);

/**
 * 双岛底座几何：选中圆钮（视觉左缘 knobLeft、视觉宽 knobWidth，
 * 布局坐标）把底座劈成左右两段——左岛从页签组左缘外
 * TWIN_ISLAND_OUTER_INSET_PX 起、到圆钮左缘减缝宽收口，右岛从
 * 圆钮右缘加缝宽起、到页签组右缘外同一量收口，两段各自
 * rounded-full 圆角。圆钮贴首/尾页签时对应侧岛宽钳到 0（圆钮
 * 本身作那一侧的收口，参考款边缘帧即单岛+圆钮）。输入非法
 * （NaN/负宽）时钳成有限非负，不产出 NaN 几何把底座画没。
 */
export const twinIslandWidths = (
    knobLeft: number,
    knobWidth: number,
    totalWidth: number,
): { leftWidth: number; rightLeft: number; rightWidth: number } => {
    const left = Number.isFinite(knobLeft) ? knobLeft : 0;
    const width = Number.isFinite(knobWidth) ? Math.max(knobWidth, 0) : 0;
    const total = Number.isFinite(totalWidth) ? Math.max(totalWidth, 0) : 0;
    const rightLeft = left + width + TWIN_ISLAND_GAP_PX;
    return {
        leftWidth: Math.max(left - TWIN_ISLAND_GAP_PX + TWIN_ISLAND_OUTER_INSET_PX, 0),
        rightLeft,
        rightWidth: Math.max(total + TWIN_ISLAND_OUTER_INSET_PX - rightLeft, 0),
    };
};

/**
 * 按下/拖动/轻点滑动中水滴的目标高度：按屏幕上上下各溢出底槽
 * PRESS_PILL_SCREEN_OVERFLOW_PX（6px，旧 12px 的一半，圆圈明显
 * 缩小）反推。ancestorScale 是测量时刻的祖先缩放（整排自适应缩
 * 小倍率）：measure 在 pointerdown 冒泡到页签条时跑，底槽按压放
 * 大还没启动，测到的倍率不含按压放大；膨胀稳态时底槽已放大
 * NAV_TRAY_PRESS_SCALE（1.06），屏幕溢出 = 布局溢出 × 自适应
 * 倍率 × 1.06，所以补偿公式预除 1.06（布局溢出 = 6 /（祖先缩
 * 放 × 1.06）），稳态屏幕溢出正好约 6px——不预除会涨到
 * 6 × 1.06 = 6.36px。按压中途重测（拖动待重测、松手吸附重测）
 * 时测到的倍率已含约 1.06、再预除一次，溢出约 5.7px；轻点松手
 * 后底槽缩回、水滴还在滑动膨胀时同理约 5.7px，都仍是约 6px 量
 * 级、不跳变。底槽高 = 页签条高 + 12：行高由岛高与岛外胶囊
 * （h-9/md:h-10 = 页签条高 + 4）决定，底槽 py-1 上下共 8px，
 * 合计 +12。目标高 = 底槽高 + 2 × 布局溢出：移动端页签条 32
 * （text-sm 行高 20 + py-1.5 共 12）、底槽 44 → 约 55.3，稳态
 * 屏幕溢出 6.0；md 起页签条 36（text-base 行高 24 + py-1.5
 * 共 12）、底槽 48 → 约 59.3，屏幕溢出同为 6.0。膨胀时离
 * 选中字形上下各约 17px，边距比静止更大。
 * 组件直接动画水滴的高度/视觉宽度到这个目标、不走 scale 拉伸，
 * 0.5px 色散环膨胀后仍是 0.5px 视觉厚度，不被倍率放大变厚。
 * 缩放测不到/不合法时按 1 处理并钳在 0.5–2，免得异常缩放把
 * 高度推飞；测不到页签条高度时按移动端约 55.3。
 */
export const PRESS_PILL_SCREEN_OVERFLOW_PX = 6;
export const pressPillHeightFor = (containerHeight: number, ancestorScale = 1): number => {
    if (!Number.isFinite(containerHeight) || containerHeight <= 4) {
        return 44 + (2 * PRESS_PILL_SCREEN_OVERFLOW_PX) / NAV_TRAY_PRESS_SCALE;
    }
    const scale = Number.isFinite(ancestorScale) && ancestorScale > 0
        ? clamp(ancestorScale, 0.5, 2)
        : 1;
    return containerHeight + 12
        + (2 * PRESS_PILL_SCREEN_OVERFLOW_PX) / (scale * NAV_TRAY_PRESS_SCALE);
};

/**
 * 水滴高度用的膨胀程度钳制：膨胀弹簧（SCALE_SPRING，阻尼
 * 已抬到过冲约 9%）带速度接管时仍可能冲过 1，高度只认到
 * MAX_PILL_INFLATE（1.08），峰值屏幕溢出约 6.4px（布局高移动
 * 端约 56.1、桌面约 60.1，相对底槽 44/48 的布局溢出再乘整排
 * 按压放大 1.06），果
 * 冻略超稳态 6px 但不失控。只钳高度
 * 这一路：色散环不透明度与折射强度仍吃原始膨胀值，峰值时照常
 * 满格；收缩下冲（负值）不钳，保留贴合时的果冻回弹。
 */
export const MAX_PILL_INFLATE = 1.08;
export const clampPillInflateForHeight = (inflate: number): number => Math.min(inflate, MAX_PILL_INFLATE);

/**
 * 水滴当前视觉宽度（圆形水滴）：静止（inflate 0、stretchX 1）
 * 为几何宽 × RESTING_PILL_SCALE_X（1.13，圆圈不贴字，见该常量
 * 的边距账）；膨胀稳态（inflate 1）为几何宽 × PRESS_SCALE_X
 * （1.16），边距比静止更大。顶部二字页签几何宽约 46（移动端）
 * /62（桌面），静止约 52.0×46 / 70.1×50、膨胀约 53.4×55.3 /
 * 71.9×59.3，配合 rounded-full 轮廓是近圆胶囊圆钮（旧膨胀
 * 约 54×66 / 73×70）。中间按 inflate 线性插值，与高度同一膨胀
 * 量、同一弹簧，宽高同步胀缩。inflate 过冲与高度同钳 1.08，
 * 收缩下冲为负时宽度同步略小于静止宽、与高度下冲一起果冻
 * 贴合，下限钳 -0.1 防异常值把宽度推没。拖动速度拉伸
 * （stretchX 超过 PRESS_SCALE_X 的部分）按几何宽的比例多加、
 * 封顶几何宽的 4%（即最高约 1.20 倍，仍小于旧速度峰值约
 * 1.24 倍）。几何宽测不到（NaN/非有限）或不为正（未量测的
 * 初值 0）时返回 0——没有真实标签就没有水滴；调用方左缘
 * dropletVisualLeft 对同一非法输入也回落有限值，两边契约
 * 一致，不产出 NaN 左缘。
 */
export const pressPillVisualWidth = (
    baseWidth: number,
    inflate: number,
    stretchX: number,
): number => {
    if (!Number.isFinite(baseWidth) || baseWidth <= 0) return 0;
    const resting = baseWidth * RESTING_PILL_SCALE_X;
    const target = baseWidth * PRESS_SCALE_X;
    const blend = Number.isFinite(inflate) ? clamp(inflate, -0.1, MAX_PILL_INFLATE) : 0;
    const velocityExtra = Number.isFinite(stretchX)
        ? baseWidth * clamp(stretchX - PRESS_SCALE_X, 0, 0.04)
        : 0;
    return Math.max(resting + (target - resting) * blend + velocityExtra, 0);
};

/**
 * 水滴视觉左缘：以覆盖/吸附几何（left/width）的中心为轴，视觉
 * 宽加宽多少左右各分一半，中心恒不变——覆盖比例、吸附中心、
 * 内容放大都继续按原几何走，视觉尺寸不污染它们。width 或视觉
 * 宽非法（NaN/非有限）时回落 left 本身（left 也非法时回 0），
 * 与 pressPillVisualWidth 对非法静止宽返回 0 的契约一致：不
 * 产出 NaN 左缘把水滴画没。
 */
export const dropletVisualLeft = (left: number, width: number, visualWidth: number): number => {
    if (!Number.isFinite(left)) return 0;
    if (!Number.isFinite(width) || !Number.isFinite(visualWidth)) return left;
    return left - (visualWidth - width) / 2;
};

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
