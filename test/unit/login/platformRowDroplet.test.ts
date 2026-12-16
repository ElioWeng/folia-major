import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { edgeAutoScrollVelocity } from '@/components/shared/liquidDropletModel';

// test/unit/login/platformRowDroplet.test.ts
// 登录窗口横排平台行的液态玻璃水滴：与首页顶部页签同一套视觉（共用
// LiquidDroplet）与纯规则（liquidDropletModel），横向手势归拖动选择、
// 溢出靠边缘自动滚动。纯逻辑测边缘滚动速度，结构测源码断言（同
// grid3DNavPillGlass 的做法）：底槽透明、溢出留白不撑高不挡点击、
// off 不膨胀、竖列保持原高亮块。

const readSource = (relative: string): string =>
    readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const COLUMN = readSource('../../../src/components/login/window/PlatformColumn.tsx');
const DROPLET_HOOK = readSource('../../../src/components/login/window/usePlatformRowDroplet.ts');

describe('edgeAutoScrollVelocity', () => {
    it('手指在可见区中部不滚，贴边越近滚得越快、封顶', () => {
        expect(edgeAutoScrollVelocity(200, 0, 400)).toBe(0);
        expect(edgeAutoScrollVelocity(28, 0, 400)).toBe(0);
        expect(edgeAutoScrollVelocity(14, 0, 400)).toBe(-260);
        expect(edgeAutoScrollVelocity(0, 0, 400)).toBe(-520);
        expect(edgeAutoScrollVelocity(386, 0, 400)).toBe(260);
        expect(edgeAutoScrollVelocity(400, 0, 400)).toBe(520);
    });

    it('拖出可见区也封顶，不无限加速；可见区太窄不滚', () => {
        expect(edgeAutoScrollVelocity(-80, 0, 400)).toBe(-520);
        expect(edgeAutoScrollVelocity(480, 0, 400)).toBe(520);
        expect(edgeAutoScrollVelocity(5, 0, 50)).toBe(0);
    });
});

describe('横排平台行液态玻璃', () => {
    it('底槽与顶部同款透明玻璃：alpha 近 0、0.5px 发丝描边、无黑底雾面', () => {
        expect(COLUMN).toContain('bg-white/[0.01] border-[0.5px] border-white/[0.14]');
        expect(COLUMN).toContain('bg-white/[0.02] border-[0.5px] border-black/[0.08]');
        expect(COLUMN).not.toContain('bg-black/40');
        expect(COLUMN).not.toContain('backdrop-blur');
        // 水滴走共用视觉层，不在登录窗里复制一份。
        expect(COLUMN).toContain('<LiquidDroplet isDaylight={isDaylight} {...droplet.droplet} />');
        expect(COLUMN).toContain("from '../../shared/LiquidDroplet'");
    });

    it('溢出留白：上下/左 padding + 负 margin 抵消，峰值不被 Sheet/横滚裁、容器不挡点击', () => {
        // py-5 + 上 -mt-4 下 -mb-6：底槽下移 4px，峰值顶端离 Sheet
        // body 滚动口上缘约 2.7px（原 -my-4 裁约 1.3px）；pl-5 + -ml-3
        // 左裁切边左移 12px、底槽不动，首项拉伸左缘不被裁。布局高度
        // 仍被负 margin 抵消、不撑高弹窗。
        expect(COLUMN).toContain('-mb-6 -ml-3 -mt-4 overflow-x-auto overscroll-x-contain py-5 pl-5 pr-2');
        expect(COLUMN).toContain('login-row-scroll pointer-events-none z-10');
        expect(COLUMN).toContain('pointer-events-auto relative mr-2 flex w-max');
    });

    it('横向手势归拖动、竖滑滚窗口：底槽与行都是 touch-action pan-y', () => {
        expect(COLUMN.match(/touchAction: 'pan-y'/g) ?? []).toHaveLength(2);
        // 桌面滚轮横滚保留（到了那一头放行给窗口）。
        expect(COLUMN).toContain("list.addEventListener('wheel', onWheel, { passive: false })");
        // 边缘自动滚动在控制器里，速度走模型纯函数。
        expect(DROPLET_HOOK).toContain('edgeAutoScrollVelocity(session.lastClientX, rect.left, rect.right)');
    });

    it('轻点慢滑、拖动吸附、off 不膨胀：复用模型弹簧与处置判定', () => {
        expect(DROPLET_HOOK).toContain('slideTo(geometry, pressedId, TAP_SLIDE_SPRING, velocity)');
        expect(DROPLET_HOOK).toContain("pressDisposition(pressedIndex, geometries) === 'ignore'");
        expect(DROPLET_HOOK).toContain('snapTabIndexAt(center, geometries)');
        expect(DROPLET_HOOK).toContain('onChooseIndexRef.current(targetIndex)');
        // reduced-motion 用登录窗 kit 机制，直接落位不膨胀。
        expect(DROPLET_HOOK).toContain('useKitReducedMotion()');
    });

    it('内容整体放大按实测宽封顶，长名字不越泡边', () => {
        expect(DROPLET_HOOK).toContain('PILL_EDGE_GAP_PX,');
        expect(COLUMN).toContain('rounded-full px-3');
        const capped = DROPLET_HOOK.match(/slidingTabLabelScale\((?:weight|1), content\.offsetWidth, PILL_EDGE_GAP_PX\)/g) ?? [];
        expect(capped).toHaveLength(2);
    });

    it('横排切竖列取消 session/动画，松手不吸附选中；触摸后兼容 hover 被抑制', () => {
        // active 变假清 session/边缘滚动/安全网并收起水滴；finishDrag
        // 非 active 只收尾不 onChoose。
        expect(DROPLET_HOOK).toContain('dragRef.current = null;');
        expect(DROPLET_HOOK).toContain('if (!activeRef.current) {');
        expect(DROPLET_HOOK).toContain('hoverSuppressUntilRef.current = performance.now() + TOUCH_HOVER_SUPPRESS_MS;');
        expect(COLUMN).toContain('droplet.shouldSuppressHover()');
        // session 在时 click 与键盘改选一律挡（第二指/Enter/方向键）。
        expect(DROPLET_HOOK).toContain('isClickBlockedBySession(dragRef.current !== null)');
        expect(COLUMN).toContain('droplet.hasSession()');
        // 无选中首次按住 moving 不被 ready 否决，收缩中 lit 变空不中途藏。
        expect(DROPLET_HOOK).toContain('dropletVisible({ ready, hasCurrent: litId !== null, moving, shrinking })');
        // 松手收缩走独立慢弹簧，膨胀仍走 SCALE_SPRING。
        expect(DROPLET_HOOK).toContain('const spring = options?.slow ? TAP_DEFLATE_SPRING : DEFLATE_SPRING;');
        expect(DROPLET_HOOK).toContain('animate(pillInflate, 1, SCALE_SPRING)');
    });

    it('横排名字色随覆盖连续插值，不随 bright 翻 class 跳色闪字', () => {
        // 控制器按覆盖直写 color-mix，静止满格、其余清 inline 回基线。
        expect(DROPLET_HOOK).toContain('content.style.color = platformRowLabelColor(weight);');
        expect(DROPLET_HOOK).toContain("content.style.color = at === index ? platformRowLabelColor(1) : '';");
        // 行 class 只在竖列按 bright 翻色，横排恒基线 t2。
        expect(COLUMN).toContain("${tall && bright ? 'text-[color:var(--st-t1)]' : 'text-[color:var(--st-t2)]'}");
    });

    it('竖列保持原高亮块与几何，登录语义不破', () => {
        expect(COLUMN).toContain('bg-[var(--st-fill2)]');
        expect(COLUMN).toContain('aria-activedescendant={lit ? `login-row-${lit.providerId}` : undefined}');
        expect(COLUMN).toContain("rowOf(next.providerId)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })");
        expect(COLUMN).toContain('<Tooltip key={row.providerId} text={t(\'home.providerNotConfigured\')}');
    });
});
