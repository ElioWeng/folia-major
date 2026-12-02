import { describe, expect, it } from 'vitest';
import {
    LIQUID_GLASS_PAGE_ENTER_CLASS,
    LIQUID_GLASS_PLAYER_BAR_CLASS,
    LIQUID_GLASS_PRESS_CLASS,
    LIQUID_GLASS_SURFACE_CLASSES,
    LIQUID_GLASS_TOUCH_CLASS,
    liquidGlassClass,
    type LiquidGlassSurface,
} from '../../../src/components/app/liquidGlass/liquidGlass';

// test/unit/app/liquidGlass.test.ts
// 黑色 Liquid Glass 表面类名解析：样式在 liquidGlass.css 里，这里只钉住
// “表面 → 类名”的映射与几个共用常量的拼写，类名改了、测试先响。

const ALL_SURFACES: readonly LiquidGlassSurface[] = ['glass', 'glassStrong', 'card', 'chip', 'row', 'iconButton'];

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
            glass: 'lg-glass',
            glassStrong: 'lg-glass-strong',
            card: 'lg-card',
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
        expect(liquidGlassClass('card', { press: false })).toBe('lg-card');
    });
});

describe('liquid glass shared classes', () => {
    it('exposes the exact class names the CSS defines', () => {
        expect(LIQUID_GLASS_PAGE_ENTER_CLASS).toBe('lg-page-enter');
        expect(LIQUID_GLASS_PRESS_CLASS).toBe('lg-press');
        expect(LIQUID_GLASS_TOUCH_CLASS).toBe('lg-touch');
        expect(LIQUID_GLASS_PLAYER_BAR_CLASS).toBe('lg-player-bar');
    });
});
