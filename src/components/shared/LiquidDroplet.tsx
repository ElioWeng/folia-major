import React, { useEffect, useId, useRef, useState } from 'react';
import { motion, useMotionValueEvent, useTransform, type MotionValue } from 'framer-motion';
import { lensDisplacementChannels, supportsSvgBackdropFilter } from './liquidDropletModel';

// src/components/shared/LiquidDroplet.tsx
// 首页顶部页签液态玻璃水滴的视觉层：调用方用 MotionValue 驱动水滴
// 的视觉左缘/宽度/高度与膨胀程度（几何直接动画、不走 scale，0.5px
// 描边膨胀后不变厚），这里画——SVG 折射定义（仅检测通过的桌面
// Chromium）、跟随光带、文字之下的磨砂透镜底层、压在内容边缘上
// 的细色散环与镜面高光上层。各层都 pointer-events-none，膨胀溢出底槽的部
// 分不挡上下内容点按；内容层须由调用方排在底层之上、色散环
// （z-20）之下。轮廓是圆形水滴：三层一律 border-radius: 9999px
// （rounded-full 等价），视觉宽由调用方按模型 pressPillVisualWidth
// 算（静止几何宽 ×1.13、膨胀 ×1.16，圆圈不贴字且比旧款小），
// 静止/滑动/膨胀全程都是圆形水滴。
//
// 玻璃取舍（04 磨砂透镜升级，借夏夏动效库第 37 期透镜参数，MIT）：
// 水滴底层加轻磨砂折射层——backdrop 固定 blur 2.5px + saturate
// 1.5，强度靠 opacity 随膨胀，叠对角淡蓝白渐变与跟随光带，内侧上下
// 两道高光弧；磨砂只作用于水滴之下的底槽/背景，文字在底层之上
// 不被糊住。细边不变：0.5px 发丝描边 + 细色散环，底色仍近透明
// （渐变峰值 alpha ≤0.12），不白、不黑。真折射（SVG
// feDisplacementMap + 径向置换贴图）只在检测到桌面 Chromium 支持
// backdrop-filter: url() 时挂到底层（见模型
// supportsSvgBackdropFilter）替代磨砂；iPhone Safari 走磨砂近似
// （-webkit- 前缀），不是真折射弯折，如实如此。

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
    /** 水滴高度（静止留边距高到膨胀溢出高之间直接插值）。 */
    height: MotionValue<number>;
    /** 膨胀程度 0（静止留边距）–1（按住饱满溢出）：驱动色散环不透明度与折射强度。 */
    inflate: MotionValue<number>;
    /** 没有当前项、也不在移动时藏起来，不假装选中。 */
    visible: boolean;
};

export const LiquidDroplet: React.FC<LiquidDropletProps> = ({ isDaylight, left, width, height, inflate, visible }) => {
    /** 色散环不透明度：静止 0.15 若有若无（底环衬底定边），膨胀
     *  一起来就快速升到明显（0.35 处 0.75）、满膨胀 1，滑动中
     *  色散看得清、停稳不抢眼。只动画既有 opacity，不新增重绘层。 */
    const rimOpacity = useTransform(inflate, [0, 0.35, 1], [0.15, 0.75, 1]);
    /** 磨砂滤镜固定一档（blur 2.5px + 饱和提亮），强度感靠底层
     *  opacity 随膨胀 0.4→1 动画：逐帧只动画 opacity，不逐帧改
     *  backdrop-filter 字符串，避免 iPhone 拖动时逐帧重采样模糊。
     *  只滤水滴之下的背景，文字层在上不受影响。 */
    const frostOpacity = useTransform(inflate, [0, 1], [0.4, 1]);
    /** 跟随光带不透明度：静止若有若无，膨胀时透镜背后蓝紫光带
     *  跟手显出来（参考款 glow 跟随），停稳收回。 */
    const haloOpacity = useTransform(inflate, [0, 1], [0.1, 0.45]);
    /** 光带几何直接放大（不用 scale，守描边不变厚规矩）：宽
     *  ×1.18、高 ×1.7，左缘回退半个增量保持同心。 */
    const haloWidth = useTransform(width, value => value * 1.18);
    const haloHeight = useTransform(height, value => value * 1.7);
    const haloLeft = useTransform([left, width], ([leftValue, widthValue]: number[]) => leftValue - widthValue * 0.09);
    /** 圆形水滴轮廓：border-radius 9999px（rounded-full 等价），
     *  三层共用同一值，曲率一致。 */
    const borderRadius = '9999px';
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
                膨胀程度直写 scale（静止弱、按住强），只滤水滴自身。 */}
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
            {/* 透镜光带：比水滴大一圈的蓝紫径向光晕跟随水滴几何，
                在底层之下、文字之下，膨胀时显、静止收；纯渐变无
                blur 滤镜，不新增重绘层成本。 */}
            <motion.span
                aria-hidden="true"
                className="absolute left-0 top-1/2 pointer-events-none"
                style={{
                    x: haloLeft,
                    y: '-50%',
                    width: haloWidth,
                    height: haloHeight,
                    borderRadius,
                    opacity: visible ? haloOpacity : 0,
                    background: isDaylight
                        ? 'radial-gradient(ellipse 50% 50% at 50% 50%, rgba(87, 158, 255, 0.35), rgba(137, 119, 251, 0.16) 55%, rgba(137, 119, 251, 0) 72%)'
                        : 'radial-gradient(ellipse 50% 50% at 50% 50%, rgba(87, 158, 255, 0.5), rgba(137, 119, 251, 0.24) 55%, rgba(137, 119, 251, 0) 72%)',
                }}
            />
            {/* 滑动水滴底层（磨砂透镜）：在文字之下，轻磨砂 backdrop
                （桌面 Chromium 挂真折射置换替代）+ 对角淡蓝白渐变 +
                一圈减弱的 0.5px 发丝底环。高度/视觉宽度直接动画几何
                （不用 scale），膨胀到屏幕溢出约 6px 时底环仍恒
                0.5px；pointer-events-none，上下溢出不挡内容点按。 */}
            <motion.span
                aria-hidden="true"
                className="absolute left-0 top-1/2 pointer-events-none"
                style={{
                    x: left,
                    y: '-50%',
                    width,
                    height,
                    borderRadius,
                    opacity: visible ? frostOpacity : 0,
                    background: isDaylight
                        ? 'linear-gradient(135deg, rgba(247, 255, 255, 0.12), rgba(207, 230, 255, 0.05) 45%, rgba(166, 201, 255, 0.1))'
                        : 'linear-gradient(135deg, rgba(247, 255, 255, 0.1), rgba(207, 230, 255, 0.03) 45%, rgba(166, 201, 255, 0.09))',
                    // 边缘合并：只留一圈与色散环同几何的 0.5px 发丝
                    // 底环且 alpha 压低（日光 0.06、深色 0.16），作
                    // 静止衬底；删掉上下偏移 0.5px 高光线（镜面感由
                    // 上层高光渐变承担），三层不再复合显约 1px，总
                    // 视觉边缘约 0.5px。不加外投影；磨砂见下 backdrop。
                    boxShadow: isDaylight
                        ? 'inset 0 0 0 0.5px rgba(0, 0, 0, 0.06)'
                        : 'inset 0 0 0 0.5px rgba(255, 255, 255, 0.16)',
                    // 隐藏时不挂 backdrop，免得看不见还占合成。
                    backdropFilter: !visible ? undefined : refraction ? `url(#${filterId})` : 'blur(2.5px) saturate(1.5) brightness(1.06)',
                    WebkitBackdropFilter: !visible || refraction ? undefined : 'blur(2.5px) saturate(1.5) brightness(1.06)',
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
                {/* 透镜内侧高光弧（参考款 lens() 上下两道 arc）：左上
                    强弧 + 右下弱弧，内缩 3px、1px 线，随上层
                    rimOpacity 静止淡、膨胀显，不加粗外边。 */}
                <span
                    className="absolute"
                    style={{
                        inset: '3px',
                        borderRadius,
                        border: '1px solid transparent',
                        borderTopColor: isDaylight ? 'rgba(255, 255, 255, 0.65)' : 'rgba(255, 255, 255, 0.55)',
                        borderLeftColor: isDaylight ? 'rgba(255, 255, 255, 0.4)' : 'rgba(255, 255, 255, 0.32)',
                        transform: 'rotate(-18deg)',
                    }}
                />
                <span
                    className="absolute"
                    style={{
                        inset: '5px',
                        borderRadius,
                        border: '1px solid transparent',
                        borderBottomColor: isDaylight ? 'rgba(255, 255, 255, 0.4)' : 'rgba(255, 255, 255, 0.3)',
                        borderRightColor: isDaylight ? 'rgba(255, 255, 255, 0.28)' : 'rgba(255, 255, 255, 0.2)',
                        transform: 'rotate(-18deg)',
                    }}
                />
            </motion.span>
        </>
    );
};

export default LiquidDroplet;
