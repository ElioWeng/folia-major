// src/components/login/window/platformGearModel.ts
// 登录窗口左侧竖向齿轮滚轮的纯规则：滚轮位置以「第几项在中间」计
// （可以是小数，拖动途中就在两项之间），松手吸附到最近的可用平台、
// 不可用（off）平台不吸附选中；每项离中心多远决定它转多少度、缩多
// 小、淡多少。组件只负责指针/滚轮/键盘接线与把位置动画到吸附点，
// 吸附落定才切换平台，拖动途中不触发登录。

/** 齿轮一项的高度（px）：相邻两项中心距，拖动位移按它换算成项数。 */
export const GEAR_ITEM_HEIGHT_PX = 56;

/** 离中心一项转的角度（deg）：三项外钳在两倍半，近乎侧对着人。 */
const GEAR_STEP_DEG = 34;
const GEAR_MAX_DEG = 72;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** 滚轮位置钳在首尾项之间；没有项时回 0，位置非法时回 0。 */
export const clampGearOffset = (offset: number, count: number): number => {
    if (!Number.isFinite(offset) || count <= 0) return 0;
    return clamp(offset, 0, count - 1);
};

/**
 * 拖动时的位置：首尾之外只跟手指走三成半（橡皮筋），松手再吸附回来，
 * 不让滚轮被拖出空白。count 不为正时回 0。
 */
export const rubberBandGearOffset = (offset: number, count: number): number => {
    if (!Number.isFinite(offset) || count <= 0) return 0;
    const last = count - 1;
    if (offset < 0) return offset * 0.35;
    if (offset > last) return last + (offset - last) * 0.35;
    return offset;
};

/** 拖动位移换算位置：手指上划（deltaYPx 为负）滚轮往后走，位置变大。 */
export const gearOffsetFromDrag = (startOffset: number, deltaYPx: number, count: number): number => (
    rubberBandGearOffset(startOffset - deltaYPx / GEAR_ITEM_HEIGHT_PX, count)
);

/**
 * 离 offset 最近的可用项下标；disabled 的不吸附。两项一样近时取
 * offset 偏向的那一侧（正好在中间取后面一项，和 Math.round 一致）。
 * 一个可用项都没有回 -1。
 */
export const nearestAvailableGearIndex = (offset: number, disabled: readonly boolean[]): number => {
    let best = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let index = 0; index < disabled.length; index += 1) {
        if (disabled[index]) continue;
        const distance = Math.abs(index - offset);
        if (distance < bestDistance - 1e-9 || (Math.abs(distance - bestDistance) <= 1e-9 && index > offset)) {
            best = index;
            bestDistance = distance;
        }
    }
    return best;
};

/**
 * 松手吸附到哪一项：先按甩动速度（项/秒，正为往后）把位置往前推一
 * 小段再取最近可用项，轻甩能多走一项、慢拖停在哪算哪。速度钳在
 * ±8 项/秒，推的距离封顶约 1.1 项，不一甩飞到尾。没有可用项回 -1。
 */
export const gearSnapIndex = (offset: number, velocityItemsPerSecond: number, disabled: readonly boolean[]): number => {
    const velocity = Number.isFinite(velocityItemsPerSecond) ? clamp(velocityItemsPerSecond, -8, 8) : 0;
    return nearestAvailableGearIndex(offset + velocity * 0.14, disabled);
};

/**
 * 方向键/Home/End 从当前项走到哪一项：上下键跳过不可用项，Home/End
 * 到首/末可用项；已经在头尾就停在原地。当前项不可用或不存在时，
 * 上下键从最近可用项起步。没有可用项回 -1。
 */
export const gearKeyboardIndex = (
    current: number,
    key: 'ArrowDown' | 'ArrowUp' | 'Home' | 'End',
    disabled: readonly boolean[],
): number => {
    const available = disabled.flatMap((off, index) => (off ? [] : [index]));
    if (available.length === 0) return -1;
    if (key === 'Home') return available[0];
    if (key === 'End') return available[available.length - 1];
    if (key === 'ArrowDown') return available.find(index => index > current) ?? available[available.length - 1];
    return [...available].reverse().find(index => index < current) ?? available[0];
};

/** 一项此刻的姿态：离中心 distance 项（正为在中心下方）时怎么画。 */
export type GearItemPose = {
    /** 绕横轴转的角度（deg）：下方项顶边朝人、上方项底边朝人，像齿轮的齿面。 */
    rotateXDeg: number;
    /** 缩放：中心 1，越远越小，三项外停在 0.73。 */
    scale: number;
    /** 不透明度：中心 1，约三项半外淡没。 */
    opacity: number;
};

/** 离中心 distance 项的姿态；distance 非法按中心算。 */
export const gearItemPose = (distance: number): GearItemPose => {
    const safe = Number.isFinite(distance) ? distance : 0;
    const away = Math.abs(safe);
    return {
        rotateXDeg: clamp(-safe * GEAR_STEP_DEG, -GEAR_MAX_DEG, GEAR_MAX_DEG) || 0,
        scale: 1 - Math.min(away, 3) * 0.09,
        opacity: clamp(1 - away * 0.27, 0, 1),
    };
};

/**
 * 吸附动画走多久（ms）：走得越远越久，180–420 之间；减动效时 0，
 * 直接落定不转。距离非法按 0 算。
 */
export const gearSettleDurationMs = (distanceItems: number, reducedMotion: boolean): number => {
    if (reducedMotion) return 0;
    const distance = Number.isFinite(distanceItems) ? Math.abs(distanceItems) : 0;
    return Math.round(clamp(180 + distance * 90, 180, 420));
};

/** 吸附动画的进度曲线：起步快、落定慢，不回弹过冲。入参钳在 0–1。 */
export const gearSettleEase = (progress: number): number => {
    const clamped = clamp(Number.isFinite(progress) ? progress : 0, 0, 1);
    return 1 - (1 - clamped) ** 3;
};

/**
 * 没有可用项可吸附时回正到哪一格：已选平台还在列表里就回它的位置
 * （哪怕它此刻 off），否则回离当前位置最近的整数格，钳在首尾之间。
 * 列表为空回 0。全 off/只筛出 off 时松手靠它停稳，不停半格。
 */
export const gearRestIndex = (offset: number, chosenIndex: number, count: number): number => {
    if (count <= 0) return 0;
    if (chosenIndex >= 0 && chosenIndex < count) return chosenIndex;
    return clamp(Math.round(Number.isFinite(offset) ? offset : 0), 0, count - 1);
};

/** 吸附落定复核的结果：落到哪一格、那一格能不能选中。 */
export type GearLandResolution = {
    index: number;
    /** 目标平台还在且可用：可以按落定结果切换。假时只是回正停稳，不切换。 */
    usable: boolean;
};

/**
 * 吸附落定复核：目标按平台身份记，不按下标记——吸附途中列表重排、
 * 变短、目标被筛掉或变 off 时，不选错平台、不卡空白。目标还在且
 * 可用就落到它现在的位置；不在/不可用就回正到已选平台（被筛掉时
 * 回最近可用项，再没有回最近整数格），usable 为假、不切换。
 */
export const resolveGearLand = (
    targetId: string | null,
    ids: readonly string[],
    disabled: readonly boolean[],
    chosenId: string | null,
    offset: number,
): GearLandResolution => {
    const at = targetId === null ? -1 : ids.indexOf(targetId);
    if (at >= 0 && !disabled[at]) return { index: at, usable: true };
    const chosenIndex = chosenId === null ? -1 : ids.indexOf(chosenId);
    if (chosenIndex >= 0) return { index: chosenIndex, usable: false };
    const nearest = nearestAvailableGearIndex(offset, disabled);
    return { index: nearest >= 0 ? nearest : gearRestIndex(offset, -1, ids.length), usable: false };
};

/** 轻点能选中的最远距离（项）：再远的项已经淡出/看不见，点中不算选中。 */
export const GEAR_TAP_MAX_DISTANCE = 2;

/**
 * 轻点落点换算成项下标：dyPx 是点位离滚轮中心的高差。离当前中心
 * 超过 GEAR_TAP_MAX_DISTANCE 项、或落在列表外，回 -1（不选中，
 * 调用方回正停稳）——淡出区和空白区不能点中看不见的远处平台。
 */
export const gearTapIndex = (offset: number, dyPx: number, count: number): number => {
    if (!Number.isFinite(offset) || !Number.isFinite(dyPx) || count <= 0) return -1;
    const index = Math.round(offset + dyPx / GEAR_ITEM_HEIGHT_PX);
    if (index < 0 || index >= count) return -1;
    return Math.abs(index - offset) <= GEAR_TAP_MAX_DISTANCE ? index : -1;
};

/**
 * 视觉中心那一项：离 offset 最近的整数格（off 项也可以在正中）。
 * 高亮框、读屏 activedescendant、回车语义都指它，和眼睛看到的
 * 中间项一致；吸附目标仍由 gearSnapIndex 跳过 off 项另算。
 * 列表为空回 -1。
 */
export const gearCenterIndex = (offset: number, count: number): number => {
    if (count <= 0) return -1;
    return clamp(Math.round(Number.isFinite(offset) ? offset : 0), 0, count - 1);
};
