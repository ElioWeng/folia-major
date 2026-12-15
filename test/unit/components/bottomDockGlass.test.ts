import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// test/unit/components/bottomDockGlass.test.ts
// 底部液态玻璃的两条桌面上看不见的规则：高对比偏好要真的加重轮廓
// （::before 高光环 + box-shadow 外 ring，只改 border-color 会被高光环盖住），
// 底部同排（面板按钮、墙工具按钮、面板面）要与胶囊同抬安全区
// （刘海屏上挂件中心与胶囊中心对齐、面板面间距不被安全区吃掉）。

const read = (relative: string) => readFileSync(
    fileURLToPath(new URL(relative, import.meta.url)),
    'utf8',
);

describe('底部液态玻璃高对比与安全区', () => {
    it('prefers-contrast 同时加重 ::before 环与外 ring，日光用深色环', () => {
        const css = read('../../../src/components/floating-player/bottomDock.css')
            .replace(/\/\*[\s\S]*?\*\//g, '');
        const start = css.indexOf('@media (prefers-contrast: more)');
        expect(start).toBeGreaterThanOrEqual(0);
        const block = css.slice(start, css.indexOf(':root[data-reduce-motion', start));
        expect(block).toContain('.dock-liquid-glass::before');
        expect(block).toContain(":root[data-theme='light'] .dock-liquid-glass::before");
        // 日光环是深色渐变，不是白色高光环。
        expect(block).toMatch(/data-theme='light'\] \.dock-liquid-glass::before \{\s*background: linear-gradient\(135deg, rgb\(0 0 0 \//);
        // 明暗两支的外 ring 都从 1px 淡 ring 加重到 2px。
        expect(block.match(/0 0 0 2px rgb\(0 0 0 \//g)).toHaveLength(2);
    });

    it('墙工具按钮与面板面都挂 dock-safe-bottom，高度预算含安全区', () => {
        const css = read('../../../src/components/floating-player/bottomDock.css')
            .replace(/\/\*[\s\S]*?\*\//g, '');
        expect(css).toMatch(/\.dock-safe-bottom \{\s*margin-bottom: env\(safe-area-inset-bottom, 0px\);/);

        const wallTools = read('../../../src/components/wall/WallToolsButton.tsx');
        expect(wallTools).toContain('dock-companion--wall-tools dock-safe-bottom');
        expect(wallTools).toContain('calc(${value}px + env(safe-area-inset-bottom, 0px))');

        const panelShell = read('../../../src/components/panelTab/shell/PanelShell.tsx');
        expect(panelShell).toContain('dock-companion--panel-surface dock-safe-bottom');
        // maxHeight 与 headerRoom 各减一次安全区，顶边距不变。
        expect(panelShell.match(/- env\(safe-area-inset-bottom, 0px\)/g)).toHaveLength(2);
    });
});
