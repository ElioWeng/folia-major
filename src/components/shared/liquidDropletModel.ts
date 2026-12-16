// src/components/shared/liquidDropletModel.ts
// 液态玻璃水滴滑动选择的纯规则，首页顶部页签与登录窗口横排平台行共用
// （login 不能直引 library suite，见 Dedicatus D207，所以模型住共用处）：
// 胶囊中心钳制、相邻项间的位置/宽度插值、松手吸附到最近可用项、
// 轻点未选中项的滑动弹簧与按下处置、内容被胶囊覆盖的比例，以及指针
// 坐标换算、拖后 click 抑制、方向键落点、速度拉伸平滑、指针 session
// 失效与多指处置判定、触摸隐式捕获的转移处置、横滚容器边缘自动滚动
// 速度、水滴可见性与触摸后兼容 hover 抑制。两处控制器共用的弹簧与
// 尺寸常量也住这里，避免顶部与平台行各抄一份慢慢漂移。组件只负责
// 测量与事件接线。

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

/** 触摸 session 结束后抑制兼容 hover 的窗口（ms）：兼容 mouseenter 在
 *  pointerup 后紧接着送达，500ms 足够盖住它，又不至于挡住之后真鼠标
 *  移入的悬停语义。 */
export const TOUCH_HOVER_SUPPRESS_MS = 500;

/**
 * 这次 hover 该不该抑制：触摸拖动松手后浏览器补发的兼容 mouseenter
 * 落在抑制窗口内，放行会把 pointed 改到手指底下的平台（可能不是吸附
 * 选中的那个），水滴停在非选中平台上。窗口外是真鼠标悬停，照常。
 */
export const isHoverSuppressedAfterTouch = (suppressUntil: number, now: number): boolean => now < suppressUntil;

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
 * 字重不参与选中强调：顶部页签与平台行都是恒定字重单层，只让
 * 颜色与放大随覆盖连续变。切 font-bold class 一帧跳变还撑宽布局；
 * 直接动画 font-weight 数值，中文静态字重（PingFang 只有离散档）
 * 会被浏览器就近取档、覆盖过阈值整档跳；常规/加粗双层交叉淡化
 * 中段两层字形错位重影发软。放大满格 1.55 倍 + 全亮色已足够区分
 * 选中态，不再叠字重。
 */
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

/** smoothstep（两端斜率 0、中段最陡 1.5 倍）：下限/淡出过渡共用。 */
const smoothstep = (value: number): number => {
    const clamped = clamp(value, 0, 1);
    return clamped * clamped * (3 - 2 * clamped);
};

/**
 * 登录窗口横排平台行内容色随胶囊覆盖比例（weight 0–1，off 已在
 * 调用处封顶）连续插值：在 kit 主题的次要文字色 --st-t2 与主要
 * 文字色 --st-t1 之间按比例 color-mix。不能靠 bright class 切
 * t2/t1：lit/chosen 一翻色就整档跳（transition-colors 也只是把
 * 跳变摊成一小段，与水滴覆盖脱钩，水滴滑到哪行哪行闪一下）。
 * 覆盖微小变化时混合百分比只微小变化，无台阶；主题变量改值
 * 时插值端点跟着走，不在这里抄一份颜色。
 */
export const platformRowLabelColor = (weight: number): string => (
    `color-mix(in srgb, var(--st-t1) ${(clamp(weight, 0, 1) * 100).toFixed(1)}%, var(--st-t2))`
);

/**
 * 横排选中的平台（chosen）不在水滴底下时的颜色下限：指针/键盘指向
 * 他行、水滴离开后，chosen 的色重只降到这里、不降到与普通行无异的
 * 0——横排没有竖列那道选中色条，下限是它剩下的唯一选中标记。
 * 0.55 在 t2→t1 之间过半、一眼能与普通行（0）分开，又明显弱于
 * 水滴底下 lit 行的满格（1），不与高亮抢。只托颜色：放大仍只跟
 * 覆盖走，放大是水滴/lit 的标记，chosen 不靠它。
 */
export const PLATFORM_ROW_CHOSEN_COLOR_FLOOR = 0.55;

/** chosen 身份翻转时下限的过渡时长（ms）：见 platformRowChosenFloorAt。 */
export const PLATFORM_ROW_CHOSEN_FLOOR_FADE_MS = 260;

/**
 * 横排一行内容的颜色权重：水滴覆盖与 chosen 下限取大者。稳态下
 * chosen 的下限是 PLATFORM_ROW_CHOSEN_COLOR_FLOOR、非 chosen 是
 * 0，即 max(覆盖, chosen ? 0.55 : 0)；覆盖高于下限时（水滴正滑过
 * 或停在 chosen 上）颜色纯跟覆盖，静止 chosen 覆盖满格、颜色满格
 * 不变。chosenFloor 传的是当前下限值（身份翻转过渡中在 0 与
 * 0.55 之间，见 platformRowChosenFloorAt），不是身份本身。
 */
export const platformRowColorWeight = (coverage: number, chosenFloor: number): number => (
    clamp(Math.max(clamp(coverage, 0, 1), clamp(chosenFloor, 0, 1)), 0, 1)
);

/**
 * chosen 身份翻转时一行下限在 elapsedMs 处的当前值：从翻转帧的旧
 * 值 smoothstep 过渡到新目标（新 chosen 0→0.55、旧 chosen
 * 0.55→0），两端斜率 0。下限不能随身份一帧翻档：悬停他行点选时
 * 旧 chosen 覆盖≈0、只剩下限托着，一帧撤掉就是 0.55→0 整档跳
 * 色；轻点滑动途中 click 落下时新 chosen 覆盖还没到下限，一帧
 * 垫上下限就是 0→0.55 跳色。过渡中下限与覆盖都是连续量，颜色
 * 权重取两者的 max 仍连续；点选瞬间新 chosen 覆盖≈1 时 max 恒
 * 为 1，下限在底下涨不露头、不跳。翻转途中再翻（快速连点）从
 * 当前值接着过渡，不回起点。
 */
export const platformRowChosenFloorAt = (
    from: number,
    to: number,
    elapsedMs: number,
    durationMs: number = PLATFORM_ROW_CHOSEN_FLOOR_FADE_MS,
): number => {
    if (durationMs <= 0 || elapsedMs >= durationMs) return clamp(to, 0, 1);
    if (elapsedMs <= 0) return clamp(from, 0, 1);
    return clamp(from + (to - from) * smoothstep(elapsedMs / durationMs), 0, 1);
};

/**
 * 高亮变空（chosen 被清掉、改选到被搜索过滤掉的平台、指着的行被
 * 过滤掉）时一行内容的颜色权重：从变空那一帧实际画着的权重
 * （snapshot，水滴正压在旧 chosen 上时是满格 1、只剩下限托着时
 * 是下限）按同一条 260ms smoothstep 淡到 0，途中不低于当前
 * chosen 下限。不能直接改画下限：满格一帧掉到 0.55 是台阶；
 * 也不能继续按水滴覆盖画：水滴还在滑动/收缩时覆盖停在旧行上，
 * 满格色与放大就无限期残留。放大权重同理用
 * platformRowChosenFloorAt(snapshot, 0, elapsedMs) 从变空帧的
 * 覆盖权重淡到 0，颜色与放大同步落下、终点清 inline。
 */
export const platformRowDepartingColorWeight = (
    snapshot: number,
    chosenFloor: number,
    elapsedMs: number,
    durationMs: number = PLATFORM_ROW_CHOSEN_FLOOR_FADE_MS,
): number => platformRowColorWeight(
    platformRowChosenFloorAt(snapshot, 0, elapsedMs, durationMs),
    chosenFloor,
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
 *  clampPillInflateForHeight（1.08）兜底，峰值屏幕溢出约 13.3px。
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

/** 按住/拖动/轻点滑动时水滴的横向膨胀（视觉宽度倍率下限）：宽
 *  标签膨胀宽至少是静止宽的 1.18 倍，拖动中再按速度多拉伸一点
 *  （最高约 1.24 倍）；窄标签改由 PRESS_PILL_MIN_ASPECT 按膨胀高
 *  撑宽，见 pressPillVisualWidth。 */
export const PRESS_SCALE_X = 1.18;

/** 手指停住多久后横向拉伸回落到基础放大（没有 move 事件也要回落）。 */
export const SCALE_DECAY_DELAY_MS = 80;

/** 玻璃泡比按钮/行热区左右各内缩这么多（热区 px-3 的 12px 内边距
 *  减去它，泡边离未放大内容约 11px）。几何在 measure 处统一内缩：
 *  泡位置/宽度插值、吸附中心（内缩后中心不变）、覆盖比例都按内缩
 *  后的几何走，热区本身不缩。改 px-3 或内缩量时同步这里。 */
export const PILL_INSET_X_PX = 1;

/** 泡边离未放大内容的横向距离：px-3 内边距 12px 减胶囊内缩 1px。
 *  内容放大封顶按它算（maxSlidingTabLabelScale）：长标签 1.55 倍
 *  单侧多出会越过泡边，按实测内容宽把上限降到 1 + 2×11/内容宽；
 *  短标签上限仍高于 1.55，保持满格。 */
export const PILL_EDGE_GAP_PX = 12 - PILL_INSET_X_PX;

/**
 * 轻点未选中页签时水滴滑过去的弹簧：比拖动松手吸附（PILL_SNAP_SPRING）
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
 * 水滴高度用的膨胀程度钳制：膨胀弹簧（SCALE_SPRING，阻尼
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
 * 膨胀态水滴的最小宽高比：横向胶囊透镜，宽明显大于高。顶部二字
 * 页签静止宽约 46（移动端）/50（桌面）、膨胀高约 55.7/57.0，只按
 * PRESS_SCALE_X 加宽只有约 54/59 宽，与高几乎相等、配全圆角就是
 * 一颗正圆。膨胀宽取 max(静止宽 × 1.18, 膨胀高 × 1.65)：二字页签
 * 膨胀约 91.9×55.7（移动端）/94.1×57.0（桌面），宽高比 1.65；
 * 平台行在此之上另加不贴字边距（platformDropletVisualWidth：
 * 典型宽约 91 膨胀约 119、短名约 70 由宽高比撑到约 107.3），
 * 不再近圆。
 * 再宽会更多盖住相邻字（顶部二字页签半宽约 46、相邻字内缘离
 * 中心约 36，泡边已压进相邻字约 10px，靠全透明 + pointer-events
 * -none 不挡读与点），1.65 是横胶囊感与盖邻字之间的取值。
 */
export const PRESS_PILL_MIN_ASPECT = 1.65;

/**
 * 水滴当前视觉宽度：静止（inflate 0、stretchX 1）恰为静止宽；
 * 膨胀稳态（inflate 1）为 max(静止宽 × PRESS_SCALE_X, 膨胀高 ×
 * PRESS_PILL_MIN_ASPECT)，宽高比不低于 1.65；中间按 inflate 线性
 * 插值，与高度同一膨胀量、同一弹簧，宽高同步胀缩。inflate 过冲
 * 与高度同钳 1.08（峰值宽高比仍约 1.64），收缩下冲为负时宽度
 * 同步略小于静止宽、与高度下冲一起果冻贴合，下限钳 -0.1 防异常
 * 值把宽度推没。拖动速度拉伸（stretchX 超过 PRESS_SCALE_X 的
 * 部分）只按静止宽的比例多加、封顶静止宽的 6%（与旧 1.24 倍
 * 封顶同量）：窄标签的膨胀增量已很大，速度项再按增量放大就会
 * 一拖盖满相邻字。膨胀高测不到/非法时只按 1.18 倍加宽回落。
 * 静止宽测不到（NaN/非有限）或不为正（未量测的初值 0）时返回
 * 0——没有真实标签就没有水滴，不按膨胀高凭空撑出一颗；调用方
 * 左缘 dropletVisualLeft 对同一非法输入也回落有限值，两边契约
 * 一致，不产出 NaN 左缘。
 */
export const pressPillVisualWidth = (
    baseWidth: number,
    pressHeight: number,
    inflate: number,
    stretchX: number,
): number => {
    if (!Number.isFinite(baseWidth) || baseWidth <= 0) return 0;
    const base = baseWidth;
    const byScale = base * PRESS_SCALE_X;
    const byAspect = Number.isFinite(pressHeight) && pressHeight > 0
        ? pressHeight * PRESS_PILL_MIN_ASPECT
        : 0;
    const target = Math.max(byScale, byAspect);
    const blend = Number.isFinite(inflate) ? clamp(inflate, -0.1, MAX_PILL_INFLATE) : 0;
    const velocityExtra = Number.isFinite(stretchX)
        ? base * clamp(stretchX - PRESS_SCALE_X, 0, 0.06)
        : 0;
    return Math.max(base + (target - base) * blend + velocityExtra, 0);
};

/** 静止态圆角占水滴高的比例：贴字胶囊但不用全圆角（0.5）。 */
export const RESTING_DROPLET_RADIUS_RATIO = 0.36;

/** 膨胀态圆角占水滴高的比例：明显小于高的一半，横胶囊透镜的
 *  平缓端部，不再是正圆/半圆端。 */
export const PRESS_DROPLET_RADIUS_RATIO = 0.3;

/**
 * 水滴圆角半径：按当前高乘比例，比例随膨胀程度从静止 0.36 高
 * 平滑降到膨胀 0.30 高——顶部静止约 7.2/8.6（高 20/24）、膨胀
 * 约 16.7/17.1（高约 55.7/57.0，半高约 27.9/28.5）；平台行静止
 * 约 14.2–16.6（高约 39.4–46.1，随名字长短）、膨胀约 19.5
 * （高 65，半高 32.5）。两态都明显
 * 小于半高，不用 rounded-full 的全圆角；高与膨胀同弹簧变化，
 * 圆角连续跟随、不跳档。inflate 越界钳在 0–1（过冲/下冲时比例
 * 停在端点，只由高本身带果冻量）。
 */
export const dropletBorderRadius = (height: number, inflate: number): number => {
    const safeHeight = Number.isFinite(height) ? Math.max(height, 0) : 0;
    const ratio = RESTING_DROPLET_RADIUS_RATIO
        + (PRESS_DROPLET_RADIUS_RATIO - RESTING_DROPLET_RADIUS_RATIO)
        * (Number.isFinite(inflate) ? clamp(inflate, 0, 1) : 0);
    return safeHeight * ratio;
};

/**
 * 水滴视觉左缘：以覆盖/吸附几何（left/width）的中心为轴，视觉
 * 宽加宽多少左右各分一半，中心恒不变——覆盖比例、吸附中心、
 * 内容放大都继续按原几何走，视觉尺寸不污染它们。width 或视觉
 * 宽非法（NaN/非有限）时回落 left 本身（left 也非法时回 0），
 * 与 pressPillVisualWidth 对非法静止宽返回 0 的契约一致：不
 * 产出 NaN 左缘把水滴画没。顶部页签与平台行共用这一条。
 */
export const dropletVisualLeft = (left: number, width: number, visualWidth: number): number => {
    if (!Number.isFinite(left)) return 0;
    if (!Number.isFinite(width) || !Number.isFinite(visualWidth)) return left;
    return left - (visualWidth - width) / 2;
};

/** 平台行水滴静止态左右边距：放大后的图标+名字（视觉内容）每侧
 *  再留这么多，水滴比内容宽松一圈、不贴字体。顶部页签不吃这
 *  个边距，保持贴字规格。 */
export const PLATFORM_DROPLET_PAD_X_PX = 12;

/** 平台行水滴膨胀态左右边距下限：比静止再宽松一点；短名平台
 *  膨胀宽由宽高比撑宽，实际边距比这更大（见下表）。 */
export const PLATFORM_DROPLET_PRESS_PAD_X_PX = 14;

/** 平台行水滴静止态上下边距：放大后的内容（图标高 × 放大倍率）
 *  上下每侧再留这么多。膨胀高仍由 pressPillHeightFor 定（上下
 *  各溢出底槽约 12px），膨胀态上下边距自然更宽松。 */
export const PLATFORM_DROPLET_PAD_Y_PX = 7;

/** 平台行内容（图标+名字）未放大时的高：图标 22px 是最高的一
 *  件（PlatformColumn 横排 PlatformMark size 22，改图标大小时
 *  同步这里），名字 13px、头像 18px 都矮于它。 */
export const PLATFORM_ROW_CONTENT_HEIGHT_PX = 22;

/**
 * 平台行内容放大后的视觉宽/倍率：内容未放大宽 = 静止胶囊宽 −
 * 2 × PILL_EDGE_GAP_PX（行 px-3 内边距 24px − 胶囊内缩 2px，
 * 内容宽 = 行宽 − 24、胶囊宽 = 行宽 − 2）；放大倍率与控制器
 * 直写内容 transform 的 slidingTabLabelScale 满覆盖同值（封顶
 * 规则见 maxSlidingTabLabelScale）。内容宽不小于 40 时封顶恰
 * 让放大后内容宽 = 胶囊宽——旧水滴边正贴着放大后的图标/名字，
 * 这就是平台行要另加边距的原因；更窄的内容放大封顶 1.55 倍、
 * 放大后仍窄于胶囊宽，边距只会更大。边距一律按这个视觉内容
 * 算，不按未放大内容算，免得放大后又贴边。
 */
const platformScaledContent = (pillWidth: number): { width: number; scale: number } => {
    const contentWidth = Math.max(pillWidth - PILL_EDGE_GAP_PX * 2, 0);
    const scale = maxSlidingTabLabelScale(contentWidth, PILL_EDGE_GAP_PX);
    return { width: contentWidth * scale, scale };
};

/**
 * 平台行水滴当前视觉宽度：静止 = 放大后内容宽 + 左右各
 * PLATFORM_DROPLET_PAD_X_PX（12px）；膨胀稳态 = max(横胶囊宽
 * pressPillVisualWidth、放大后内容宽 + 左右各 14px)，宽高比
 * 仍不低于 1.65、边距同步保留且更宽松。典型平台（胶囊宽约
 * 91）静止约 115、膨胀约 119（边距项胜出，宽高比约 1.83）；
 * 短名（约 70）静止约 94、膨胀约 107.3（宽高比项胜出，边距
 * 约 18.6）；长名（约 166）静止约 190、膨胀约 195.9（1.18 倍
 * 项胜出，边距约 14.9）。中间按 inflate 与高度同一膨胀量插
 * 值（过冲同钳 1.08、收缩下冲边距同步略收的果冻量），拖动
 * 速度拉伸与 pressPillVisualWidth 同账：只多加胶囊宽的至多
 * 6%。只派生视觉宽：覆盖/吸附/内容放大仍按原胶囊几何，左缘
 * 由 dropletVisualLeft 以原中心为轴。胶囊宽非法/不为正返回
 * 0，与 pressPillVisualWidth 同契约。顶部页签不走这里。
 */
export const platformDropletVisualWidth = (
    pillWidth: number,
    pressHeight: number,
    inflate: number,
    stretchX: number,
): number => {
    if (!Number.isFinite(pillWidth) || pillWidth <= 0) return 0;
    const scaledWidth = platformScaledContent(pillWidth).width;
    const resting = scaledWidth + PLATFORM_DROPLET_PAD_X_PX * 2;
    const pressed = Math.max(
        pressPillVisualWidth(pillWidth, pressHeight, 1, PRESS_SCALE_X),
        scaledWidth + PLATFORM_DROPLET_PRESS_PAD_X_PX * 2,
    );
    const blend = Number.isFinite(inflate) ? clamp(inflate, -0.1, MAX_PILL_INFLATE) : 0;
    const velocityExtra = Number.isFinite(stretchX)
        ? pillWidth * clamp(stretchX - PRESS_SCALE_X, 0, 0.06)
        : 0;
    return Math.max(resting + (pressed - resting) * blend + velocityExtra, 0);
};

/**
 * 平台行水滴当前视觉高度：静止 = 放大后内容高（图标 22 × 放
 * 大倍率）+ 上下各 PLATFORM_DROPLET_PAD_Y_PX（7px）——典型
 * 平台倍率约 1.32、静止高约 43.0，短名倍率约 1.46、高约
 * 46.1，长名倍率约 1.15、高约 39.4（旧静止高恒 32，放大后
 * 内容上下边距只有约 1.5/0/3.3px，短名几乎贴边）；膨胀稳态
 * 仍是 pressHeight（行高 36 时 65，上下各溢出底槽约 12px 不
 * 变，膨胀态上下边距约 16.5–19.8px）。中间按 inflate 插值，
 * 过冲同钳 1.08：峰值高约 66.5–67.1、峰值溢出约 12.8–13.0px，
 * 不超过旧账 13.3px。静止高随胶囊宽连续变（滑动换平台时宽
 * 本就在动画），不跳档；典型/短名静止高略超底槽高 41（上下
 * 各溢出约 1.0/2.5px），横滚容器 py-5 留白足够不裁。胶囊宽
 * 非法/不为正返回 0；膨胀高非法时停在静止高不胀飞。顶部页
 * 签不走这里，静止高保持页签条高 −4 的贴字规格。
 */
export const platformDropletVisualHeight = (
    pillWidth: number,
    pressHeight: number,
    inflate: number,
): number => {
    if (!Number.isFinite(pillWidth) || pillWidth <= 0) return 0;
    const resting = PLATFORM_ROW_CONTENT_HEIGHT_PX * platformScaledContent(pillWidth).scale
        + PLATFORM_DROPLET_PAD_Y_PX * 2;
    const pressed = Number.isFinite(pressHeight) && pressHeight > 0 ? pressHeight : resting;
    const blend = Number.isFinite(inflate) ? clamp(inflate, -0.1, MAX_PILL_INFLATE) : 0;
    return Math.max(resting + (pressed - resting) * blend, 0);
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

/**
 * 横滚容器里拖动选择时，手指贴近可见边缘的自动滚动速度（px/s，
 * 负向左、正向右）：横向手势归水滴拖动（touch-action: pan-y），
 * 原生横滚让位，平台多到溢出时靠拖到边缘把后面的滚进来。离边缘
 * edgePx 以外不滚；越贴边越快，贴到边（或拖出可见区）封顶
 * maxPxPerSec。调用处再按剩余可滚距离钳制、滚不动就停。
 */
export const edgeAutoScrollVelocity = (
    clientX: number,
    viewLeft: number,
    viewRight: number,
    edgePx = 28,
    maxPxPerSec = 520,
): number => {
    if (edgePx <= 0 || viewRight - viewLeft <= edgePx * 2) return 0;
    if (clientX < viewLeft + edgePx) {
        return -maxPxPerSec * clamp(1 - (clientX - viewLeft) / edgePx, 0, 1);
    }
    if (clientX > viewRight - edgePx) {
        return maxPxPerSec * clamp(1 - (viewRight - clientX) / edgePx, 0, 1);
    }
    return 0;
};
