import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    LIQUID_GLASS_GLASS_STRONG_CLASS,
    LIQUID_GLASS_PAGE_ENTER_CLASS,
    LIQUID_GLASS_PLAYER_BAR_CLASS,
    LIQUID_GLASS_PRESS_CLASS,
    LIQUID_GLASS_SAFE_BOTTOM_PAD_CLASS,
    LIQUID_GLASS_SAFE_TOP_PAD_CLASS,
    LIQUID_GLASS_SURFACE_CLASSES,
    LIQUID_GLASS_TOUCH_CLASS,
    liquidGlassClass,
    type LiquidGlassSurface,
} from '../../../src/components/app/liquidGlass/liquidGlass';

// test/unit/app/liquidGlass.test.ts
// 黑色 Liquid Glass 表面类名解析：样式在 liquidGlass.css 里，这里只钉住
// “表面 → 类名”的映射与几个共用常量的拼写，类名改了、测试先响。
// 另外直接读 CSS 文本断言样式真实存在、token 真实有效：只钉 TS 映射拦不住
// token 在 :root 上引用了不存在的变量这类失效（H1 曾因此在真实渲染中全部透明）。

const ALL_SURFACES: readonly LiquidGlassSurface[] = ['glassStrong', 'chip', 'row', 'iconButton'];

/** liquidGlass.css 的全文：下面的 CSS 断言都读它，不读构建产物。 */
const LIQUID_GLASS_CSS = readFileSync(
    new URL('../../../src/components/app/liquidGlass/liquidGlass.css', import.meta.url),
    'utf8',
);

/** 抓 CSS 里全部 “选择器 { 声明 }” 规则（含 @media 内层的规则）。先剥注释，免得注释文本混进选择器。 */
const CSS_RULES = [...LIQUID_GLASS_CSS.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(match => ({
    selector: match[1].trim(),
    body: match[2],
}));

/** 选择器里是否以独立类名出现（不是更长类名的子串）。 */
const selectorHasClass = (selector: string, className: string): boolean =>
    new RegExp(`(^|[\\s,.:])\\.${className}(?![\\w-])`).test(selector);

describe('liquidGlassClass', () => {
    it('maps every surface to a distinct lg- class', () => {
        const classes = ALL_SURFACES.map(surface => liquidGlassClass(surface));
        expect(classes).toHaveLength(ALL_SURFACES.length);
        for (const className of classes) {
            expect(className).toMatch(/^lg-[a-z-]+$/);
        }
        expect(new Set(classes).size).toBe(ALL_SURFACES.length);
    });

    it('matches the surface map one by one', () => {
        expect(LIQUID_GLASS_SURFACE_CLASSES).toEqual({
            glassStrong: 'lg-glass-strong',
            chip: 'lg-chip',
            row: 'lg-row',
            iconButton: 'lg-icon-btn',
        });
        for (const surface of ALL_SURFACES) {
            expect(liquidGlassClass(surface)).toBe(LIQUID_GLASS_SURFACE_CLASSES[surface]);
        }
    });

    it('adds the press class only when asked', () => {
        expect(liquidGlassClass('row')).toBe('lg-row');
        expect(liquidGlassClass('row', { press: true })).toBe(`lg-row ${LIQUID_GLASS_PRESS_CLASS}`);
        expect(liquidGlassClass('glassStrong', { press: false })).toBe('lg-glass-strong');
    });
});

describe('liquid glass shared classes', () => {
    it('exposes the exact class names the CSS defines', () => {
        expect(LIQUID_GLASS_PAGE_ENTER_CLASS).toBe('lg-page-enter');
        expect(LIQUID_GLASS_PRESS_CLASS).toBe('lg-press');
        expect(LIQUID_GLASS_TOUCH_CLASS).toBe('lg-touch');
        expect(LIQUID_GLASS_PLAYER_BAR_CLASS).toBe('lg-player-bar');
        expect(LIQUID_GLASS_GLASS_STRONG_CLASS).toBe('lg-glass-strong');
        expect(LIQUID_GLASS_SAFE_TOP_PAD_CLASS).toBe('lg-safe-top-pad');
        expect(LIQUID_GLASS_SAFE_BOTTOM_PAD_CLASS).toBe('lg-safe-bottom-pad');
    });
});

describe('liquidGlass.css is real (M3: TS 映射之外再钉住 CSS 本身)', () => {
    it('defines every mapped surface class in the CSS', () => {
        for (const className of Object.values(LIQUID_GLASS_SURFACE_CLASSES)) {
            expect(
                CSS_RULES.some(rule => selectorHasClass(rule.selector, className)),
                `${className} is mapped in liquidGlass.ts but has no rule in liquidGlass.css`,
            ).toBe(true);
        }
        // 共用常量对应的类名同样要在 CSS 里真实存在。
        for (const className of [
            LIQUID_GLASS_GLASS_STRONG_CLASS,
            LIQUID_GLASS_PAGE_ENTER_CLASS,
            LIQUID_GLASS_PRESS_CLASS,
            LIQUID_GLASS_TOUCH_CLASS,
            LIQUID_GLASS_PLAYER_BAR_CLASS,
            LIQUID_GLASS_SAFE_TOP_PAD_CLASS,
            LIQUID_GLASS_SAFE_BOTTOM_PAD_CLASS,
        ]) {
            expect(
                CSS_RULES.some(rule => selectorHasClass(rule.selector, className)),
                `${className} has no rule in liquidGlass.css`,
            ).toBe(true);
        }
    });

    it('defines the --lg-* tokens on .lg-root, never on bare :root', () => {
        // H1 回归：--bg-color / --text-primary 只写在 .lg-root 的内联 style 上，
        // :root 上引用它们会无定义无 fallback，计算值失效。token 只能落在 .lg-root 上。
        const rootRules = CSS_RULES.filter(rule => rule.selector === ':root');
        for (const rule of rootRules) {
            expect(rule.body).not.toMatch(/--lg-[a-z-]+:/);
        }
        const lgRoot = CSS_RULES.find(rule => rule.selector === '.lg-root');
        expect(lgRoot).toBeDefined();
        for (const token of ['--lg-bg:', '--lg-bg-strong:', '--lg-bg-soft:', '--lg-border:', '--lg-border-strong:']) {
            expect(lgRoot?.body).toContain(token);
        }
        // 日光覆盖同样落在 .lg-root 上，而不是 :root 上。
        const lightRoot = CSS_RULES.find(rule => rule.selector === ":root[data-theme='light'] .lg-root");
        expect(lightRoot).toBeDefined();
        for (const token of ['--lg-bg:', '--lg-bg-strong:', '--lg-bg-soft:']) {
            expect(lightRoot?.body).toContain(token);
        }
    });

    it('gives every var(--bg-color) / var(--text-primary) a fallback or a .lg-root home', () => {
        // 没有 fallback 的 var(--bg-color) / var(--text-primary) 只能出现在
        // .lg-root（或其日光覆盖）规则里——只有那里的内联 style 保证这两个变量存在。
        const bareVar = /var\(--(?:bg-color|text-primary)(?!\s*,)/g;
        for (const rule of CSS_RULES) {
            if (!bareVar.test(rule.body)) continue;
            bareVar.lastIndex = 0;
            expect(
                rule.selector.includes('.lg-root'),
                `${rule.selector} uses var(--bg-color) / var(--text-primary) with no fallback outside .lg-root`,
            ).toBe(true);
        }
    });
});
