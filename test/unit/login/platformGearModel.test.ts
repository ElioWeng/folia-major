import { describe, expect, it } from 'vitest';
import {
    GEAR_ITEM_HEIGHT_PX,
    clampGearOffset,
    gearCenterIndex,
    gearTapIndex,
    gearItemPose,
    gearKeyboardIndex,
    gearOffsetFromDrag,
    gearRestIndex,
    gearSettleDurationMs,
    gearSettleEase,
    gearSnapIndex,
    nearestAvailableGearIndex,
    resolveGearLand,
    rubberBandGearOffset,
} from '@/components/login/window/platformGearModel';

// test/unit/login/platformGearModel.test.ts
// 登录窗口左侧齿轮滚轮的纯规则：拖动位置换算与首尾橡皮筋、松手吸附
// 到最近可用平台（off 不吸附）、甩动投影、方向键跳过不可用项、离
// 中心距离决定的透视姿态（rotateX/缩放/透明度）、吸附时长与曲线。

const noneOff = [false, false, false, false, false];

describe('gear offset from drag', () => {
    it('上划往后走、下划往前走，一项高换一项', () => {
        expect(gearOffsetFromDrag(1, -GEAR_ITEM_HEIGHT_PX, 5)).toBe(2);
        expect(gearOffsetFromDrag(1, GEAR_ITEM_HEIGHT_PX, 5)).toBe(0);
        expect(gearOffsetFromDrag(1, -GEAR_ITEM_HEIGHT_PX / 2, 5)).toBe(1.5);
    });

    it('首尾之外只跟三成半，松手吸附得回来', () => {
        expect(rubberBandGearOffset(-1, 5)).toBeCloseTo(-0.35);
        expect(rubberBandGearOffset(5, 5)).toBeCloseTo(4.35);
        expect(rubberBandGearOffset(2.5, 5)).toBe(2.5);
        expect(gearOffsetFromDrag(0, GEAR_ITEM_HEIGHT_PX * 2, 5)).toBeCloseTo(-0.7);
    });

    it('钳制与非法输入不产出 NaN', () => {
        expect(clampGearOffset(-3, 5)).toBe(0);
        expect(clampGearOffset(9, 5)).toBe(4);
        expect(clampGearOffset(Number.NaN, 5)).toBe(0);
        expect(clampGearOffset(2, 0)).toBe(0);
        expect(rubberBandGearOffset(Number.NaN, 5)).toBe(0);
    });
});

describe('nearest available / snap', () => {
    it('吸附到最近一项，正中间取后面一项', () => {
        expect(nearestAvailableGearIndex(1.4, noneOff)).toBe(1);
        expect(nearestAvailableGearIndex(1.5, noneOff)).toBe(2);
        expect(nearestAvailableGearIndex(1.6, noneOff)).toBe(2);
        expect(nearestAvailableGearIndex(-0.7, noneOff)).toBe(0);
        expect(nearestAvailableGearIndex(9, noneOff)).toBe(4);
    });

    it('off 平台不吸附：停在它正中间也落到邻近可用项', () => {
        const disabled = [false, true, false, true, false];
        expect(nearestAvailableGearIndex(1, disabled)).toBe(2);
        expect(nearestAvailableGearIndex(0.9, disabled)).toBe(0);
        expect(nearestAvailableGearIndex(3, disabled)).toBe(4);
        expect(nearestAvailableGearIndex(2.6, disabled)).toBe(2);
    });

    it('一个可用项都没有回 -1', () => {
        expect(nearestAvailableGearIndex(0, [true, true])).toBe(-1);
        expect(gearSnapIndex(0, 3, [true])).toBe(-1);
        expect(gearKeyboardIndex(0, 'ArrowDown', [true, true])).toBe(-1);
    });

    it('甩动把吸附点往前推，慢拖停在哪算哪，速度封顶', () => {
        // 停在 1.2 慢松手回 1；以 4 项/秒上甩投影到 1.76 落 2。
        expect(gearSnapIndex(1.2, 0, noneOff)).toBe(1);
        expect(gearSnapIndex(1.2, 4, noneOff)).toBe(2);
        expect(gearSnapIndex(1.8, -4, noneOff)).toBe(1);
        // 速度再大也只推约 1.1 项，不一甩飞到尾。
        expect(gearSnapIndex(0, 100, noneOff)).toBe(1);
        expect(gearSnapIndex(4, -100, noneOff)).toBe(3);
        expect(gearSnapIndex(2, Number.NaN, noneOff)).toBe(2);
    });
});

describe('gear keyboard', () => {
    const disabled = [false, true, false, false, true];

    it('上下键跳过 off，头尾停住', () => {
        expect(gearKeyboardIndex(0, 'ArrowDown', disabled)).toBe(2);
        expect(gearKeyboardIndex(2, 'ArrowDown', disabled)).toBe(3);
        expect(gearKeyboardIndex(3, 'ArrowDown', disabled)).toBe(3);
        expect(gearKeyboardIndex(2, 'ArrowUp', disabled)).toBe(0);
        expect(gearKeyboardIndex(0, 'ArrowUp', disabled)).toBe(0);
    });

    it('Home/End 到首/末可用项', () => {
        expect(gearKeyboardIndex(3, 'Home', disabled)).toBe(0);
        expect(gearKeyboardIndex(0, 'End', disabled)).toBe(3);
    });
});

describe('gear item pose', () => {
    it('中心不转不缩不淡，上下对称转开', () => {
        expect(gearItemPose(0)).toEqual({ rotateXDeg: 0, scale: 1, opacity: 1 });
        const below = gearItemPose(1);
        const above = gearItemPose(-1);
        expect(below.rotateXDeg).toBe(-34);
        expect(above.rotateXDeg).toBe(34);
        expect(below.scale).toBeCloseTo(0.91);
        expect(below.opacity).toBeCloseTo(0.73);
        expect(above.scale).toBe(below.scale);
        expect(above.opacity).toBe(below.opacity);
    });

    it('越远转得越多、越小越淡，远处钳住不翻面不负透明', () => {
        let previous = gearItemPose(0);
        for (const distance of [0.5, 1, 1.5, 2, 3]) {
            const pose = gearItemPose(distance);
            expect(Math.abs(pose.rotateXDeg)).toBeGreaterThan(Math.abs(previous.rotateXDeg));
            expect(pose.scale).toBeLessThan(previous.scale);
            expect(pose.opacity).toBeLessThan(previous.opacity);
            previous = pose;
        }
        expect(gearItemPose(10).rotateXDeg).toBe(-72);
        expect(gearItemPose(-10).rotateXDeg).toBe(72);
        expect(gearItemPose(10).scale).toBeCloseTo(0.73);
        expect(gearItemPose(10).opacity).toBe(0);
        expect(gearItemPose(Number.NaN)).toEqual({ rotateXDeg: 0, scale: 1, opacity: 1 });
    });
});

describe('gear settle', () => {
    it('时长随距离涨、封顶，减动效直接落定', () => {
        expect(gearSettleDurationMs(0, false)).toBe(180);
        expect(gearSettleDurationMs(1, false)).toBe(270);
        expect(gearSettleDurationMs(10, false)).toBe(420);
        expect(gearSettleDurationMs(3, true)).toBe(0);
        expect(gearSettleDurationMs(Number.NaN, false)).toBe(180);
    });

    it('曲线两端精确、单调、不回弹过冲', () => {
        expect(gearSettleEase(0)).toBe(0);
        expect(gearSettleEase(1)).toBe(1);
        expect(gearSettleEase(-1)).toBe(0);
        expect(gearSettleEase(2)).toBe(1);
        let previous = 0;
        for (let progress = 0.05; progress <= 1; progress += 0.05) {
            const eased = gearSettleEase(progress);
            expect(eased).toBeGreaterThan(previous);
            expect(eased).toBeLessThanOrEqual(1);
            previous = eased;
        }
    });
});

describe('gear land resolution (identity, not index)', () => {
    const ids = ['a', 'b', 'c'];
    const noneOff3 = [false, false, false];

    it('目标还在且可用：落到它现在的位置，哪怕列表重排了', () => {
        expect(resolveGearLand('b', ids, noneOff3, 'a', 1)).toEqual({ index: 1, usable: true });
        expect(resolveGearLand('b', ['b', 'a', 'c'], noneOff3, 'a', 1)).toEqual({ index: 0, usable: true });
        expect(resolveGearLand('c', ['a', 'c'], [false, false], 'a', 1)).toEqual({ index: 1, usable: true });
    });

    it('目标被筛掉/变 off/列表变短：回正到已选，不切换', () => {
        expect(resolveGearLand('b', ['a', 'c'], [false, false], 'a', 1)).toEqual({ index: 0, usable: false });
        expect(resolveGearLand('b', ids, [false, true, false], 'a', 1)).toEqual({ index: 0, usable: false });
        expect(resolveGearLand('c', ['a'], [false], 'a', 2)).toEqual({ index: 0, usable: false });
    });

    it('已选也被筛掉：回最近可用项；全 off 回最近整数格', () => {
        expect(resolveGearLand('b', ['x', 'y'], [false, false], 'a', 0.6)).toEqual({ index: 1, usable: false });
        expect(resolveGearLand('b', ['x', 'y'], [true, true], 'a', 0.6)).toEqual({ index: 1, usable: false });
        expect(resolveGearLand(null, [], [], null, 2.4)).toEqual({ index: 0, usable: false });
    });

    it('gearRestIndex：已选优先，否则最近整数格钳在首尾', () => {
        expect(gearRestIndex(2.6, 0, 5)).toBe(0);
        expect(gearRestIndex(2.6, -1, 5)).toBe(3);
        expect(gearRestIndex(-0.7, -1, 5)).toBe(0);
        expect(gearRestIndex(9, -1, 5)).toBe(4);
        expect(gearRestIndex(1.4, 9, 5)).toBe(1);
        expect(gearRestIndex(1.4, -1, 0)).toBe(0);
    });
    it('gearTapIndex：两项内点中，淡出区/空白区/列表外不选中', () => {
        expect(gearTapIndex(5, 0, 15)).toBe(5);
        expect(gearTapIndex(5, 2 * GEAR_ITEM_HEIGHT_PX, 15)).toBe(7);
        expect(gearTapIndex(5, -2 * GEAR_ITEM_HEIGHT_PX, 15)).toBe(3);
        expect(gearTapIndex(5, 3 * GEAR_ITEM_HEIGHT_PX, 15)).toBe(-1);
        expect(gearTapIndex(5, -6 * GEAR_ITEM_HEIGHT_PX, 15)).toBe(-1);
        expect(gearTapIndex(0, -GEAR_ITEM_HEIGHT_PX, 15)).toBe(-1);
        expect(gearTapIndex(5, Number.NaN, 15)).toBe(-1);
        expect(gearTapIndex(5, 0, 0)).toBe(-1);
    });

    it('gearCenterIndex：视觉中心最近整数格，off 项也能在正中', () => {
        expect(gearCenterIndex(2.4, 5)).toBe(2);
        expect(gearCenterIndex(2.6, 5)).toBe(3);
        expect(gearCenterIndex(-0.8, 5)).toBe(0);
        expect(gearCenterIndex(9, 5)).toBe(4);
        expect(gearCenterIndex(1, 0)).toBe(-1);
    });
});
