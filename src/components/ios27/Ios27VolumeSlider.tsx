import React from 'react';
import { Slider } from '@ios27_design_system/react';

// src/components/ios27/Ios27VolumeSlider.tsx
// 面板里那根音量滑杆：iOS 27 Slider（原生 range），外面仍按 VolumeRow 的
// 预听 / 提交两段走——拖动时 onPreview，松手（指针抬起、失焦、按键松开）
// 才 onCommit。固定音量时（HiFi 没开软件音量）不传原生 disabled：滑杆要
// 留在 Tab 顺序里给读屏器读，改动被挡在 onChange 这一层。
// 键盘上原生 range 一步就是一个 step（0.37 → 0.42），PanelSlider 是贴格
// （0.37 → 0.40），差半格可以接受，写在这里免得以后当成 bug。

interface Ios27VolumeSliderProps {
    value: number;
    /** 固定音量：滑杆只读（仍可聚焦），静音键照常能按。 */
    fixed?: boolean;
    label: string;
    valueText: string;
    onPreview: (value: number) => void;
    onCommit: () => void;
}

const Ios27VolumeSlider: React.FC<Ios27VolumeSliderProps> = ({
    value,
    fixed = false,
    label,
    valueText,
    onPreview,
    onCommit,
}) => (
    <Slider
        min={0}
        max={1}
        step={0.05}
        value={value}
        // 原生 range 只有隐含的 slider 角色，[role="slider"] 查不到：显式写上，
        // 再把读屏器的读数定成百分比（和 PanelSlider 原来一样：40 / 100 / 0，
        // 不是原生值 0.4 / 1 / 0），aria-valuetext 仍是 "40%" 这种文本。
        role="slider"
        aria-label={label}
        aria-valuenow={Math.round(value * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuetext={valueText}
        aria-disabled={fixed || undefined}
        // 固定音量时整根滑杆变暗（原来 PanelSlider 把 opacity-40 写在自己身上；
        // iOS 27 Slider 的 input 类名写死在包里，暗色只能写在包它的那层上）。
        // touch-none：原来 PanelSlider 就是 touch-none，触摸拖动不被页面滚动抢走。
        className={fixed ? 'min-w-0 flex-1 touch-none opacity-40' : 'min-w-0 flex-1 touch-none'}
        onChange={(next) => {
            if (!fixed) {
                onPreview(next);
            }
        }}
        onPointerUp={onCommit}
        // 拖到一半被打断也要提交：手指出滑杆外松开、触摸被页面滚动抢走时
        // 只有 pointercancel / lostpointercapture，没有 pointerup。少了这
        // 两条，VolumeRow 的 isDraggingRef 永远清不掉，滑杆就卡在旧值上。
        onPointerCancel={onCommit}
        onLostPointerCapture={onCommit}
        onBlur={onCommit}
        onKeyUp={onCommit}
    />
);

export default Ios27VolumeSlider;
