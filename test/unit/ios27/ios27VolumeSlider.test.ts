// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import Ios27VolumeSlider from '@/components/ios27/Ios27VolumeSlider';

// test/unit/ios27/ios27VolumeSlider.test.ts
// 音量滑杆的 iOS 27 适配层（Ios27VolumeSlider）：拖动时只预听，松手才提交；
// 固定音量时改动被挡住、滑杆仍可聚焦、整根变暗；读屏器读到的是百分比。

describe('Ios27VolumeSlider', () => {
    let place: HTMLDivElement;
    let root: Root;

    const draw = (element: React.ReactElement) => {
        place = document.createElement('div');
        document.body.appendChild(place);
        root = createRoot(place);
        act(() => {
            root.render(element);
        });
    };

    afterEach(() => {
        act(() => {
            root.unmount();
        });
        place.remove();
    });

    const slider = (props: Partial<React.ComponentProps<typeof Ios27VolumeSlider>> = {}) => React.createElement(Ios27VolumeSlider, {
        value: 0.4,
        label: 'Volume',
        valueText: '40%',
        onPreview: vi.fn(),
        onCommit: vi.fn(),
        ...props,
    });

    const input = () => place.querySelector('input[type="range"]') as HTMLInputElement;

    /** 浏览器在拖动 / 按键时发 input 事件：用原生的 value setter 写值，
     * 不然 React 的 value 跟踪会把这次改动当成是它自己写的，直接吞掉。 */
    const moveTo = (next: number) => {
        const el = input();
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(el, String(next));
        act(() => {
            el.dispatchEvent(new Event('input', { bubbles: true }));
        });
    };

    it('previews while dragging and commits only on release', () => {
        const onPreview = vi.fn();
        const onCommit = vi.fn();
        draw(slider({ onPreview, onCommit }));
        moveTo(0.55);
        expect(onPreview).toHaveBeenCalledWith(0.55);
        expect(onCommit).not.toHaveBeenCalled();
        act(() => {
            input().dispatchEvent(new Event('pointerup', { bubbles: true }));
        });
        expect(onCommit).toHaveBeenCalledOnce();
    });

    it('commits on pointercancel when a drag is interrupted', () => {
        const onPreview = vi.fn();
        const onCommit = vi.fn();
        draw(slider({ onPreview, onCommit }));
        moveTo(0.55);
        expect(onPreview).toHaveBeenCalledWith(0.55);
        expect(onCommit).not.toHaveBeenCalled();
        act(() => {
            input().dispatchEvent(new Event('pointercancel', { bubbles: true }));
        });
        expect(onCommit).toHaveBeenCalledOnce();
        // 提交之后外面的值变了，滑杆要跟上（VolumeRow 靠提交清掉 dragging 标记
        // 才重新同步；适配层这里只验证受控值本身会跟着 prop 走）。
        act(() => {
            root.render(slider({ value: 0.7, onPreview, onCommit }));
        });
        expect(input().value).toBe('0.7');
    });

    it('commits on lostpointercapture', () => {
        const onPreview = vi.fn();
        const onCommit = vi.fn();
        draw(slider({ onPreview, onCommit }));
        moveTo(0.55);
        act(() => {
            input().dispatchEvent(new Event('lostpointercapture', { bubbles: true }));
        });
        expect(onCommit).toHaveBeenCalledOnce();
    });

    it('commits on keyup after a key move', () => {
        const onPreview = vi.fn();
        const onCommit = vi.fn();
        draw(slider({ onPreview, onCommit }));
        moveTo(0.45);
        expect(onPreview).toHaveBeenCalledWith(0.45);
        act(() => {
            input().dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowUp', bubbles: true }));
        });
        expect(onCommit).toHaveBeenCalledOnce();
    });

    it('blocks changes when fixed, stays focusable and dimmed', () => {
        const onPreview = vi.fn();
        const onCommit = vi.fn();
        draw(slider({ fixed: true, onPreview, onCommit }));
        const el = input();
        expect(el.getAttribute('aria-disabled')).toBe('true');
        expect(el.disabled).toBe(false);
        expect(el.parentElement!.className).toContain('opacity-40');
        moveTo(0.55);
        expect(onPreview).not.toHaveBeenCalled();
        expect(onCommit).not.toHaveBeenCalled();
    });

    it('reads as a percent to assistive tech', () => {
        draw(slider({ value: 0.4, valueText: '40%' }));
        const el = input();
        expect(el.getAttribute('role')).toBe('slider');
        expect(el.getAttribute('aria-valuenow')).toBe('40');
        expect(el.getAttribute('aria-valuetext')).toBe('40%');
        expect(el.getAttribute('aria-label')).toBe('Volume');
    });
});
