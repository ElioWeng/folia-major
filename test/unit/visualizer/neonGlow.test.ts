import { describe, expect, it } from 'vitest';
import {
    buildNeonDropShadowFilter,
    buildNeonTextShadow,
    buildNeonTubeBoxShadow,
} from '@/components/visualizer/neon/neonGlow';

// test/unit/visualizer/neonGlow.test.ts
// 霓虹灯管辉光：三层文字阴影、整行滤镜和灯管下划线都用主题强调色，颜色写不进时退回白色。

describe('buildNeonTextShadow', () => {
    it('stacks three glows in the accent colour', () => {
        const shadow = buildNeonTextShadow('#ff00aa');
        expect(shadow.split(', 0 0').length).toBe(3);
        expect(shadow).toContain('rgba(255, 0, 170, 0.9)');
        expect(shadow).toContain('rgba(255, 0, 170, 0.65)');
        expect(shadow).toContain('rgba(255, 0, 170, 0.45)');
    });

    it('falls back to white for an unparseable colour', () => {
        expect(buildNeonTextShadow('')).toContain('rgba(255, 255, 255, 0.9)');
    });
});

describe('buildNeonDropShadowFilter', () => {
    it('halos the rendered line in the accent colour', () => {
        const filter = buildNeonDropShadowFilter('#00ccff');
        expect(filter).toContain('drop-shadow(0 0 10px rgba(0, 204, 255, 0.8))');
        expect(filter).toContain('drop-shadow(0 0 28px rgba(0, 204, 255, 0.45))');
    });

    it('falls back to white for an unparseable colour', () => {
        const filter = buildNeonDropShadowFilter('');
        expect(filter).toContain('drop-shadow(0 0 10px rgba(255, 255, 255, 0.8))');
        expect(filter).toContain('drop-shadow(0 0 28px rgba(255, 255, 255, 0.45))');
    });
});

describe('buildNeonTubeBoxShadow', () => {
    it('glows the tube bar in the accent colour', () => {
        const shadow = buildNeonTubeBoxShadow('#ff00aa');
        expect(shadow).toContain('rgba(255, 0, 170, 0.9)');
        expect(shadow).toContain('rgba(255, 0, 170, 0.55)');
    });

    it('falls back to white for an unparseable colour', () => {
        const shadow = buildNeonTubeBoxShadow('');
        expect(shadow).toContain('rgba(255, 255, 255, 0.9)');
        expect(shadow).toContain('rgba(255, 255, 255, 0.55)');
    });
});
