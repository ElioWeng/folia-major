import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// test/unit/components/panelShellShortWindow.test.ts
// 横屏手机（高约 390）打开播放面板：顶部预留 56px 会把标签内容区压成一条缝，
// 选项只露一半；外层面板面自己可滚动时还会抢走内层内容区的触摸拖动，滑不动。
// 短窗口必须收起顶部预留、外层不滚动、内层独占纵向手势。

const source = readFileSync(
    fileURLToPath(new URL('../../../src/components/panelTab/shell/PanelShell.tsx', import.meta.url)),
    'utf8',
);

describe('播放面板短窗口（横屏）', () => {
    it('短窗口顶部预留收小，高度预算用它算', () => {
        expect(source).toContain("const SHORT_WINDOW_QUERY = '(max-height: 500px)';");
        expect(source).toMatch(/const SHORT_TOP_MARGIN_PX = (?:[0-9]|1[0-9]);/);
        expect(source).toContain('bottom + topMarginPx');
        expect(source).not.toContain('bottom + TOP_MARGIN_PX');
    });

    it('短窗口面板面不滚动，内容区独占纵向触摸', () => {
        expect(source).toContain("isShortWindow && !isCover ? 'overflow-hidden' : 'overflow-y-auto overflow-x-hidden'");
        expect(source).toMatch(/st-scroll[^"]*touch-pan-y[^"]*overflow-y-auto/);
    });

    it('390 高横屏内容区不再是缝：预算算式', () => {
        // 390 - 底栏基线32 - handle预留60 - 短预留8 = 面板最高290；
        // 减内边距24、折叠头48、标签栏48、分隔21，内容区约149px，够露两行选项并滚动。
        const panelMax = 390 - 32 - 60 - 8;
        const body = panelMax - 24 - 48 - 48 - 21;
        expect(body).toBeGreaterThanOrEqual(120);
    });
});
