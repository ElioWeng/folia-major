import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// test/unit/app/grid3DHeaderSafeArea.test.ts
// 首页顶栏的安全区：viewport-fit=cover + 添加到主屏幕的独立应用模式下，
// 页面顶到状态栏 / 灵动岛下面；顶栏只留 p-4 / lg:p-8 的内边距，标志、
// 设置和搜索框会被状态栏盖住（竖屏只剩页签那排看得见）。顶部内边距
// 要是“原来那份 + 安全区”，浏览器里安全区是 0、什么都不变。

describe('首页顶栏的安全区', () => {
    it('真读 Grid3D.css：顶栏顶部内边距是 1rem + 安全区，lg 下是 2rem + 安全区', () => {
        const cssPath = fileURLToPath(new URL('../../../src/library/suites/grid/home/Grid3D.css', import.meta.url));
        // 先去注释：注释里会逐字提到这条规则，带注释匹配会命中注释而不是规则本身。
        const css = readFileSync(cssPath, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        const mobile = css.match(/\.grid3d-header\.grid3d-header\s*\{[^}]*padding-top:\s*calc\(1rem \+ env\(safe-area-inset-top, 0px\)\)/);
        expect(mobile).not.toBeNull();
        const desktop = css.match(/@media\s*\(min-width:\s*1024px\)\s*\{[^}]*\.grid3d-header\.grid3d-header\s*\{[^}]*padding-top:\s*calc\(2rem \+ env\(safe-area-inset-top, 0px\)\)/);
        expect(desktop).not.toBeNull();
    });

    it('Grid3D.tsx 的顶栏挂着 grid3d-header 这个类', () => {
        const tsxPath = fileURLToPath(new URL('../../../src/library/suites/grid/home/Grid3D.tsx', import.meta.url));
        const tsx = readFileSync(tsxPath, 'utf8');
        expect(tsx).toContain('grid3d-header grid grid-cols-2 lg:grid-cols-3');
        expect(tsx).toContain("import './Grid3D.css';");
    });
});
