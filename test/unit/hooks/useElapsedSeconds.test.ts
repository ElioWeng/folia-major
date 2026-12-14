// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { elapsedWaitSeconds, useElapsedSeconds } from '@/hooks/useElapsedSeconds';

// test/unit/hooks/useElapsedSeconds.test.ts
// 已等秒数：算法（还没开始或时钟倒退不报负数）与 hook 生命周期（active 翻转、
// resetKey 变化清零、卸载清定时器）。搜歌与取码进度文案共用。

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('elapsedWaitSeconds', () => {
    it('counts whole seconds waited', () => {
        expect(elapsedWaitSeconds(1_000, 1_000)).toBe(0);
        expect(elapsedWaitSeconds(1_000, 1_999)).toBe(0);
        expect(elapsedWaitSeconds(1_000, 22_500)).toBe(21);
    });

    it('answers 0 before the wait starts or if the clock went backwards', () => {
        expect(elapsedWaitSeconds(0, 99_000)).toBe(0);
        expect(elapsedWaitSeconds(5_000, 4_000)).toBe(0);
    });
});

describe('useElapsedSeconds', () => {
    let container: HTMLDivElement;
    let root: Root;

    const Probe = ({ active, resetKey }: { active: boolean; resetKey?: string | number }) => {
        const seconds = useElapsedSeconds(active, undefined, resetKey);
        return createElement('p', null, `waited ${seconds}s`);
    };
    const render = (active: boolean, resetKey?: string | number) => {
        act(() => root.render(createElement(Probe, { active, resetKey })));
    };
    const advance = (ms: number) => {
        act(() => { vi.advanceTimersByTime(ms); });
    };

    beforeEach(() => {
        vi.useFakeTimers();
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.useRealTimers();
    });

    it('counts up while active and renders the waited seconds', () => {
        render(true, 'a');
        expect(container.textContent).toBe('waited 0s');
        advance(3_000);
        expect(container.textContent).toBe('waited 3s');
    });

    it('resets when active flips off and on again', () => {
        render(true, 'a');
        advance(5_000);
        expect(container.textContent).toBe('waited 5s');
        render(false, 'a');
        expect(container.textContent).toBe('waited 0s');
        expect(vi.getTimerCount()).toBe(0);
        render(true, 'a');
        advance(2_000);
        expect(container.textContent).toBe('waited 2s');
    });

    it('resets on a new resetKey without active flipping (back-to-back searches)', () => {
        render(true, 1);
        advance(7_000);
        expect(container.textContent).toBe('waited 7s');
        render(true, 2);
        expect(container.textContent).toBe('waited 0s');
        advance(1_000);
        expect(container.textContent).toBe('waited 1s');
    });

    it('clears its timer on unmount', () => {
        render(true, 'a');
        advance(1_000);
        expect(vi.getTimerCount()).toBe(1);
        act(() => root.unmount());
        expect(vi.getTimerCount()).toBe(0);
        // afterEach 再 unmount 一次是安全的空操作。
        root = createRoot(container);
    });
});
