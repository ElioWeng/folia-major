import React, { useEffect } from 'react';
import { animate, motion, useMotionValue, useTransform, type MotionValue } from 'framer-motion';
import {
    TWIN_ISLAND_OUTER_INSET_PX,
    twinIslandOpacityForWidth,
    twinIslandWidths,
} from './liquidDropletModel';

// src/components/shared/TwinIslandNav.tsx
// 首页顶部页签 09 双岛开合的视觉层（借夏夏动效库第 37 期 09 款
// 参数时序，MIT；不用其 Canvas 整包）：选中项是独立蓝色实心圆钮
// （近圆胶囊装二字标签，静止就比底座高、上下凸出栏外），底座被
// 圆钮劈成左右两段、各自 rounded-full 圆角收口，与圆钮之间留恒定
// 缝宽；切换/拖动时圆钮横滑，两段底座随之开合重组。调用方用
// MotionValue 驱动圆钮视觉左缘/宽度/高度与页签组总宽/岛高，这里
// 只画四层：合并底座、左岛、右岛、蓝圆钮，全部
// pointer-events-none，凸出部分不挡上下内容点按；标签文字由
// 调用方排在本层之上（z-10），选中字纯白压在蓝钮上。没有当前
// 项时圆钮藏起、两岛合并成一整段底座，不假装选中。
//
// 显隐不硬切：合并底座与双岛+圆钮常驻同画、由同一个 splitOpacity
// 互补交叉淡化（合并层 1-o、双岛/圆钮 o），visible 翻转时岛面
// 像劈开/合拢一样平滑过渡，圆钮淡入淡出不 pop。岛段自身还随
// 宽度渐入（模型 twinIslandOpacityForWidth），圆钮贴首/尾时窄岛
// 长出来不硬冒。外部切回组内时调用方先把圆钮几何定位到目标
// 页签再翻 visible，淡入只发生在目标页签上、不在错误页签冒头。
// reduced-motion（calm）时淡化时长为 0、即时落定。
//
// 配色：参考款蓝钮+白底座。日光照参考款（白岛+蓝钮）；深色用等价
// 深蓝灰岛+同款蓝钮（Folia 深色底是海报背景，白岛太抢、深岛上
// 白字对比也够）。无 backdrop-filter、无磨砂/光带/高光弧（04 磨砂
// 透镜已回退），逐帧只动画几何（x/width/height）与 opacity，
// iPhone Safari 不逐帧重采样模糊。

type TwinIslandNavProps = {
    isDaylight: boolean;
    /** 圆钮视觉左缘（布局坐标，相对定位祖先的 padding box）。 */
    left: MotionValue<number>;
    /** 圆钮视觉宽度（已含横向拉伸）。 */
    width: MotionValue<number>;
    /** 圆钮高度（静止凸出高到膨胀高之间直接插值）。 */
    height: MotionValue<number>;
    /** 页签组总宽（布局坐标）：双岛外侧端据此收口。 */
    totalWidth: MotionValue<number>;
    /** 双岛底座高度（比圆钮静止高矮，圆钮上下凸出）。 */
    islandHeight: MotionValue<number>;
    /** 没有当前项、也不在移动时藏圆钮、双岛合并，不假装选中；
     *  翻转走交叉淡化过渡，不硬切。 */
    visible: boolean;
    /** reduced-motion：显隐即时落定、不淡化。 */
    calm?: boolean;
};

/** 显隐交叉淡化时长（秒）：够看清劈分/合并，又不拖沓。 */
const SPLIT_FADE_SECONDS = 0.18;

export const TwinIslandNav: React.FC<TwinIslandNavProps> = ({
    isDaylight,
    left,
    width,
    height,
    totalWidth,
    islandHeight,
    visible,
    calm = false,
}) => {
    /** 双岛几何随圆钮横滑实时劈分（模型 twinIslandWidths）：左岛宽、
     *  右岛左缘/宽都由圆钮位置派生，拖动/吸附/轻点慢滑同一条路，
     *  开合重组与圆钮严格同步，不另起动画。 */
    const leftIslandWidth = useTransform(
        [left, width, totalWidth],
        ([knobLeft, knobWidth, total]: number[]) => twinIslandWidths(knobLeft, knobWidth, total).leftWidth,
    );
    const rightIslandLeft = useTransform(
        [left, width, totalWidth],
        ([knobLeft, knobWidth, total]: number[]) => twinIslandWidths(knobLeft, knobWidth, total).rightLeft,
    );
    const rightIslandWidth = useTransform(
        [left, width, totalWidth],
        ([knobLeft, knobWidth, total]: number[]) => twinIslandWidths(knobLeft, knobWidth, total).rightWidth,
    );
    /** 无当前项时合并底座的整宽：页签组总宽加两侧外扩。 */
    const mergedWidth = useTransform(totalWidth, total => total + TWIN_ISLAND_OUTER_INSET_PX * 2);
    /** 显隐交叉淡化的单一驱动：1 = 双岛+圆钮、0 = 合并底座。
     *  初值按挂载时 visible 落定，首帧不淡入；翻转时动画过去，
     *  中途再翻从当前值接管、不跳变。 */
    const splitOpacity = useMotionValue(visible ? 1 : 0);
    useEffect(() => {
        const controls = animate(splitOpacity, visible ? 1 : 0, {
            duration: calm ? 0 : SPLIT_FADE_SECONDS,
            ease: 'easeOut',
        });
        return () => controls.stop();
    }, [calm, splitOpacity, visible]);
    /** 合并层与双岛互补：岛面总不透明度恒定，只有圆钮缝区随
     *  淡化填上/让开，看起来是底座劈开/合拢而非整层闪烁。 */
    const mergedOpacity = useTransform(splitOpacity, value => 1 - value);
    /** 岛宽收没时（圆钮贴首/尾）随宽渐入/渐出该岛（模型
     *  twinIslandOpacityForWidth），再乘显隐淡化。 */
    const leftIslandOpacity = useTransform(
        [leftIslandWidth, splitOpacity],
        ([islandWidth, split]: number[]) => twinIslandOpacityForWidth(islandWidth) * split,
    );
    const rightIslandOpacity = useTransform(
        [rightIslandWidth, splitOpacity],
        ([islandWidth, split]: number[]) => twinIslandOpacityForWidth(islandWidth) * split,
    );
    /** 圆钮与双岛共用同一轮廓曲率：border-radius 9999px。 */
    const borderRadius = '9999px';
    const islandStyle = {
        borderRadius,
        background: isDaylight ? 'rgba(255, 255, 255, 0.94)' : 'rgba(30, 34, 48, 0.94)',
        boxShadow: isDaylight
            ? '0 4px 14px rgba(15, 23, 42, 0.12), inset 0 0 0 0.5px rgba(0, 0, 0, 0.05)'
            : '0 4px 14px rgba(0, 0, 0, 0.35), inset 0 0 0 0.5px rgba(255, 255, 255, 0.08)',
    };

    return (
        <>
            {/* 合并底座：无当前项时整段显形，有当前项时淡出让位
                给双岛+圆钮；常驻同画才能交叉淡化不硬切。 */}
            <motion.span
                aria-hidden="true"
                className="absolute left-0 top-1/2 pointer-events-none"
                style={{
                    x: -TWIN_ISLAND_OUTER_INSET_PX,
                    y: '-50%',
                    width: mergedWidth,
                    height: islandHeight,
                    opacity: mergedOpacity,
                    ...islandStyle,
                }}
            />
            {/* 左岛：从页签组左缘外起到圆钮左侧缝宽处圆角收口。 */}
            <motion.span
                aria-hidden="true"
                className="absolute left-0 top-1/2 pointer-events-none"
                style={{
                    x: -TWIN_ISLAND_OUTER_INSET_PX,
                    y: '-50%',
                    width: leftIslandWidth,
                    height: islandHeight,
                    opacity: leftIslandOpacity,
                    ...islandStyle,
                }}
            />
            {/* 右岛：从圆钮右侧缝宽处起到页签组右缘外圆角收口。 */}
            <motion.span
                aria-hidden="true"
                className="absolute left-0 top-1/2 pointer-events-none"
                style={{
                    x: rightIslandLeft,
                    y: '-50%',
                    width: rightIslandWidth,
                    height: islandHeight,
                    opacity: rightIslandOpacity,
                    ...islandStyle,
                }}
            />
            {/* 蓝色圆钮：实心渐变+投影，静止凸出双岛上下，按下/拖动
                膨胀更高更圆；标签文字（调用方 z-10）在它之上。
                显隐随 splitOpacity 淡入淡出，不硬切 pop。 */}
            <motion.span
                aria-hidden="true"
                className="absolute left-0 top-1/2 pointer-events-none"
                style={{
                    x: left,
                    y: '-50%',
                    width,
                    height,
                    borderRadius,
                    opacity: splitOpacity,
                    background: 'linear-gradient(145deg, #4a90ff, #2563eb 55%, #1e40af)',
                    boxShadow: '0 8px 18px rgba(37, 99, 235, 0.38), inset 0 1px 0 rgba(255, 255, 255, 0.35), inset 0 -6px 12px rgba(30, 64, 175, 0.35)',
                }}
            />
        </>
    );
};

export default TwinIslandNav;
