import React, { useEffect, useId, useRef, useState } from 'react';
import { motion, useMotionValueEvent, useTransform, type MotionValue } from 'framer-motion';
import { dropletBorderRadius, lensDisplacementChannels, supportsSvgBackdropFilter } from './liquidDropletModel';

// src/components/shared/LiquidDroplet.tsx
// 液态玻璃水滴的视觉层，首页顶部页签与登录窗口横排平台行共用：调用方
// 用 MotionValue 驱动水滴的视觉左缘/宽度/高度与膨胀程度（几何直接
// 动画、不走 scale，0.5px 描边膨胀后不变厚），这里只画三样东西——
// SVG 折射定义（仅检测通过的桌面 Chromium）、文字之下的全透明底层、
// 压在内容边缘上的细色散环与镜面高光上层。两层都 pointer-events-none，
// 膨胀溢出底槽的部分不挡上下内容点按；内容层须由调用方排在底层之上、
// 色散环（z-20）之下。形状是横向胶囊透镜：膨胀宽由调用方按模型
// pressPillVisualWidth 撑到宽高比不低于 1.65（平台行另由
// platformDropletVisualWidth/Height 给放大后内容留一圈边距、
// 不贴字体，顶部保持贴字），圆角按模型
// dropletBorderRadius 随高与膨胀程度算（静止 0.36 高、膨胀 0.30
// 高，都明显小于半高），不用全圆角——膨胀时不再是一颗正圆，
// 静止贴字时也是平缓端部的胶囊。
//
// 玻璃取舍：水滴静止/拖动/吸附全程全透明（底色 alpha 近 0：日光
// 0.008、深色 0.004，不挂 backdrop blur/雾面，只留 0.5px 发丝描边、
// 细色散环与镜面高光），底下底槽与背景原样透出，泡内内容不被雾面
// 糊住。真折射（SVG feDisplacementMap + 径向置换贴图，无高斯模糊
// 分量，只弯折边缘不糊字）只在检测到桌面 Chromium 支持
// backdrop-filter: url() 时才挂到底层（见模型
// supportsSvgBackdropFilter）；iPhone Safari 等不支持的就全透明 +
// 色散描边兜底，url() 滤镜根本不挂，不白闪、不黑底、文字不消失。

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

type LiquidDropletProps = {
    isDaylight: boolean;
    /** 水滴视觉左缘（布局坐标，相对定位祖先的 padding box）。 */
    left: MotionValue<number>;
    /** 水滴视觉宽度（已含横向拉伸）。 */
    width: MotionValue<number>;
    /** 水滴高度（静止贴合高到膨胀溢出高之间直接插值）。 */
    height: MotionValue<number>;
    /** 膨胀程度 0（静止贴合）–1（按住饱满溢出）：驱动色散环不透明度与折射强度。 */
    inflate: MotionValue<number>;
    /** 没有当前项、也不在移动时藏起来，不假装选中。 */
    visible: boolean;
};

export const LiquidDroplet: React.FC<LiquidDropletProps> = ({ isDaylight, left, width, height, inflate, visible }) => {
    /** 色散环不透明度：静止 0.15 若有若无（底环衬底定边），膨胀
     *  一起来就快速升到明显（0.35 处 0.75）、满膨胀 1，滑动中
     *  色散看得清、停稳不抢眼。只动画既有 opacity，不新增重绘层。 */
    const rimOpacity = useTransform(inflate, [0, 0.35, 1], [0.15, 0.75, 1]);
    /** 圆角半径随高与膨胀程度连续变（见模型 dropletBorderRadius）：
     *  两层与上层内的色散环/高光共用同一值，端部曲率始终一致，
     *  膨胀成横胶囊、静止贴字都不用全圆角。 */
    const borderRadius = useTransform(
        [height, inflate],
        ([currentHeight, currentInflate]: number[]) => dropletBorderRadius(currentHeight, currentInflate),
    );
    const filterId = `folia-lens-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
    /** SVG 折射的 feDisplacementMap 节点：膨胀程度直写它的 scale。 */
    const displacementRef = useRef<SVGFEDisplacementMapElement | null>(null);
    /** 真折射只在检测通过后挂（见文件头）；首帧与不支持时都是全透明
     *  兜底，检测在 effect 里做，挂上时只是底层 backdrop 换成 url()
     *  置换滤镜，描边/文字都不动，不闪。 */
    const [refraction, setRefraction] = useState(false);
    useEffect(() => {
        const cssSupportsUrl = typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
            && CSS.supports('backdrop-filter', 'url("#folia-lens")');
        if (supportsSvgBackdropFilter(navigator.userAgent, cssSupportsUrl) && lensMapUrl()) {
            setRefraction(true);
        }
    }, []);
    useMotionValueEvent(inflate, 'change', value => {
        displacementRef.current?.setAttribute('scale', String(0.12 + 0.28 * value));
    });

    return (
        <>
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
                className="absolute left-0 top-1/2 pointer-events-none"
                style={{
                    x: left,
                    y: '-50%',
                    width,
                    height,
                    borderRadius,
                    opacity: visible ? 1 : 0,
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
                className="absolute left-0 top-1/2 z-20 pointer-events-none"
                style={{
                    x: left,
                    y: '-50%',
                    width,
                    height,
                    borderRadius,
                    opacity: visible ? rimOpacity : 0,
                }}
            >
                <motion.span
                    className="absolute inset-0"
                    style={{
                        borderRadius,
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
                <motion.span
                    className="absolute inset-0"
                    style={{
                        borderRadius,
                        // 镜面高光压低 alpha：只在泡顶留一层薄亮，不在
                        // 文字上蒙雾面。
                        background: isDaylight
                            ? 'radial-gradient(ellipse 72% 58% at 30% 0%, rgba(255, 255, 255, 0.18), rgba(255, 255, 255, 0) 62%)'
                            : 'radial-gradient(ellipse 72% 58% at 30% 0%, rgba(255, 255, 255, 0.12), rgba(255, 255, 255, 0) 62%), radial-gradient(ellipse 60% 40% at 72% 108%, rgba(255, 255, 255, 0.06), rgba(255, 255, 255, 0) 65%)',
                    }}
                />
            </motion.span>
        </>
    );
};

export default LiquidDroplet;
