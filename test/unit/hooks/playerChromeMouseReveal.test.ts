import { describe, expect, it, vi } from 'vitest';
import { revealPlayerChromeIfHidden, shouldRevealChromeOnMouseMove } from '@/hooks/usePlayerChromeAutoHide';

// test/unit/hooks/playerChromeMouseReveal.test.ts
// 歌词全屏下鼠标移入恢复控制栏的判定（2026-11-13 审查中-2）：只在默认的 always-visible 模式下装监听——
// auto-hide 模式已有同样的监听，always-hidden 是用户自己的选择，入口视图不是歌词全屏时也不装。

describe('shouldRevealChromeOnMouseMove', () => {
    it.each([
        ['lyrics', 'always-visible', false, true],
        ['lyrics', 'always-visible', true, false],
        ['lyrics', 'auto-hide', false, false],
        ['lyrics', 'always-hidden', false, false],
        ['player', 'always-visible', false, false],
        ['stay', 'always-visible', false, false],
        ['lattice', 'always-visible', false, false],
        [undefined, 'always-visible', false, false],
    ] as const)('entry=%s mode=%s suppressed=%s → %s', (entry, mode, suppressed, expected) => {
        expect(shouldRevealChromeOnMouseMove(entry, mode, suppressed)).toBe(expected);
    });
});

describe('revealPlayerChromeIfHidden', () => {
    it('writes false only when the chrome is actually hidden', () => {
        const setHidden = vi.fn();
        revealPlayerChromeIfHidden(true, setHidden);
        expect(setHidden).toHaveBeenCalledTimes(1);
        expect(setHidden).toHaveBeenCalledWith(false);
    });

    it('does not touch the store when the chrome is already visible (no write per mouse move)', () => {
        const setHidden = vi.fn();
        revealPlayerChromeIfHidden(false, setHidden);
        expect(setHidden).not.toHaveBeenCalled();
    });
});
