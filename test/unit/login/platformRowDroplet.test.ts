import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
    edgeAutoScrollVelocity,
    platformRowChosenFloorAt,
    platformRowColorWeight,
    platformRowDepartingColorWeight,
    PLATFORM_ROW_CHOSEN_COLOR_FLOOR,
    PLATFORM_ROW_CHOSEN_FLOOR_FADE_MS,
} from '@/components/shared/liquidDropletModel';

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

describe('chosen 颜色下限', () => {
    it('下限是能辨认又弱于 lit 满格的中间值，权重取覆盖与下限大者', () => {
        expect(PLATFORM_ROW_CHOSEN_COLOR_FLOOR).toBe(0.55);
        expect(PLATFORM_ROW_CHOSEN_COLOR_FLOOR).toBeGreaterThan(0.45);
        expect(PLATFORM_ROW_CHOSEN_COLOR_FLOOR).toBeLessThan(1);
        // 水滴指向他行、chosen 覆盖归零：只降到下限，不与普通行无异。
        expect(platformRowColorWeight(0, PLATFORM_ROW_CHOSEN_COLOR_FLOOR)).toBe(0.55);
        expect(platformRowColorWeight(0.3, PLATFORM_ROW_CHOSEN_COLOR_FLOOR)).toBe(0.55);
        // 覆盖高于下限时纯跟覆盖；静止 chosen 覆盖满格、颜色满格。
        expect(platformRowColorWeight(0.8, PLATFORM_ROW_CHOSEN_COLOR_FLOOR)).toBe(0.8);
        expect(platformRowColorWeight(1, PLATFORM_ROW_CHOSEN_COLOR_FLOOR)).toBe(1);
        // 非 chosen 无下限；越界钳制。
        expect(platformRowColorWeight(0, 0)).toBe(0);
        expect(platformRowColorWeight(0.4, 0)).toBe(0.4);
        expect(platformRowColorWeight(2, 0)).toBe(1);
        expect(platformRowColorWeight(-1, -1)).toBe(0);
    });

    it('下限过渡两端精确、单调、逐毫秒无台阶', () => {
        const fade = PLATFORM_ROW_CHOSEN_FLOOR_FADE_MS;
        expect(platformRowChosenFloorAt(0, PLATFORM_ROW_CHOSEN_COLOR_FLOOR, 0)).toBe(0);
        expect(platformRowChosenFloorAt(0, PLATFORM_ROW_CHOSEN_COLOR_FLOOR, fade)).toBe(PLATFORM_ROW_CHOSEN_COLOR_FLOOR);
        expect(platformRowChosenFloorAt(PLATFORM_ROW_CHOSEN_COLOR_FLOOR, 0, 0)).toBe(PLATFORM_ROW_CHOSEN_COLOR_FLOOR);
        expect(platformRowChosenFloorAt(PLATFORM_ROW_CHOSEN_COLOR_FLOOR, 0, fade)).toBe(0);
        expect(platformRowChosenFloorAt(0.2, 0.55, -10)).toBe(0.2);
        expect(platformRowChosenFloorAt(0.2, 0.55, fade + 10)).toBe(0.55);
        let previous = platformRowChosenFloorAt(PLATFORM_ROW_CHOSEN_COLOR_FLOOR, 0, 0);
        for (let elapsed = 1; elapsed <= fade; elapsed += 1) {
            const current = platformRowChosenFloorAt(PLATFORM_ROW_CHOSEN_COLOR_FLOOR, 0, elapsed);
            expect(current).toBeLessThanOrEqual(previous);
            expect(previous - current).toBeLessThan(0.01);
            previous = current;
        }
    });

    it('chosen 翻转帧无台阶：悬停点选、轻点途中 click、外部改选三条路都连续', () => {
        const floor = PLATFORM_ROW_CHOSEN_COLOR_FLOOR;
        const fade = PLATFORM_ROW_CHOSEN_FLOOR_FADE_MS;
        const maxStep = (values: number[]): number => Math.max(
            ...values.slice(1).map((value, index) => Math.abs(value - values[index])),
        );
        const sample = (spanMs: number, weightAt: (elapsedMs: number) => number): number[] => (
            Array.from({ length: spanMs + 1 }, (_, elapsed) => weightAt(elapsed))
        );

        // 悬停他行已停稳再点选：新 chosen 覆盖≈1，权重恒满格不跳；
        // 旧 chosen 覆盖≈0、只剩下限，从下限平滑淡到 0，不一帧撤光。
        const clickedNew = sample(fade, elapsed => platformRowColorWeight(1, platformRowChosenFloorAt(0, floor, elapsed)));
        expect(clickedNew.every(weight => weight === 1)).toBe(true);
        const clickedOld = sample(fade, elapsed => platformRowColorWeight(0, platformRowChosenFloorAt(floor, 0, elapsed)));
        expect(clickedOld[0]).toBe(floor);
        expect(clickedOld[fade]).toBe(0);
        expect(maxStep(clickedOld)).toBeLessThan(0.01);

        // 轻点滑动途中 click 落下（旧覆盖 0.65、新覆盖 0.35，之后
        // 370ms 滑完）：翻转帧权重与翻转前同值，下限在覆盖底下涨落，
        // 全程逐毫秒无台阶，终点旧 0、新满格。
        const tapOld = sample(370, elapsed => platformRowColorWeight(
            0.65 * (1 - elapsed / 370),
            platformRowChosenFloorAt(floor, 0, elapsed),
        ));
        const tapNew = sample(370, elapsed => platformRowColorWeight(
            0.35 + 0.65 * (elapsed / 370),
            platformRowChosenFloorAt(0, floor, elapsed),
        ));
        expect(tapOld[0]).toBeCloseTo(0.65);
        expect(tapNew[0]).toBeCloseTo(0.35);
        expect(tapOld[370]).toBe(0);
        expect(tapNew[370]).toBe(1);
        expect(maxStep(tapOld)).toBeLessThan(0.01);
        expect(maxStep(tapNew)).toBeLessThan(0.01);

        // 外部改选、水滴从旧 chosen 滑向新 chosen（490ms）：旧权重
        // 从满格跟覆盖降到 0，新权重从 0 跟覆盖升到满格，下限过渡
        // 不在翻转帧垫出台阶。
        const externalOld = sample(490, elapsed => platformRowColorWeight(
            1 - elapsed / 490,
            platformRowChosenFloorAt(floor, 0, elapsed),
        ));
        const externalNew = sample(490, elapsed => platformRowColorWeight(
            elapsed / 490,
            platformRowChosenFloorAt(0, floor, elapsed),
        ));
        expect(externalOld[0]).toBe(1);
        expect(externalNew[0]).toBe(0);
        expect(externalOld[490]).toBe(0);
        expect(externalNew[490]).toBe(1);
        expect(maxStep(externalOld)).toBeLessThan(0.01);
        expect(maxStep(externalNew)).toBeLessThan(0.01);
    });

    it('lit 变空 departing 淡出：满格快照随下限 260ms 落到 0，放大同步、无台阶', () => {
        const floor = PLATFORM_ROW_CHOSEN_COLOR_FLOOR;
        const fade = PLATFORM_ROW_CHOSEN_FLOOR_FADE_MS;
        const maxStep = (values: number[]): number => Math.max(
            ...values.slice(1).map((value, index) => Math.abs(value - values[index])),
        );
        // 水滴正压在旧 chosen 上（快照满格 1、放大覆盖 1）时 chosen
        // 被清：颜色不一帧掉到下限 0.55，从满格 smoothstep 淡到 0，
        // 途中不低于正在淡出的下限；放大权重同一条曲线落到 0。
        const departing = Array.from({ length: fade + 1 }, (_, elapsed) => platformRowDepartingColorWeight(
            1,
            platformRowChosenFloorAt(floor, 0, elapsed),
            elapsed,
        ));
        expect(departing[0]).toBe(1);
        expect(departing[fade]).toBe(0);
        expect(maxStep(departing)).toBeLessThan(0.01);
        departing.forEach((weight, elapsed) => {
            expect(weight).toBeGreaterThanOrEqual(platformRowChosenFloorAt(floor, 0, elapsed));
        });
        const scale = Array.from({ length: fade + 1 }, (_, elapsed) => platformRowChosenFloorAt(1, 0, elapsed));
        expect(scale[0]).toBe(1);
        expect(scale[fade]).toBe(0);
        expect(maxStep(scale)).toBeLessThan(0.01);
        // 只剩下限托着（快照 = 下限、放大 0）：颜色就是下限淡出本身。
        expect(platformRowDepartingColorWeight(floor, floor, 0)).toBe(floor);
        expect(platformRowDepartingColorWeight(floor, 0, fade)).toBe(0);
        expect(platformRowChosenFloorAt(0, 0, fade / 2)).toBe(0);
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
        const capped = DROPLET_HOOK.match(/slidingTabLabelScale\(scale, content\.offsetWidth, PILL_EDGE_GAP_PX\)/g) ?? [];
        expect(capped).toHaveLength(3);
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
        // 控制器按覆盖与 chosen 下限的大者直写 color-mix；静止
        // 高亮满格、chosen 写下限、其余清 inline 回基线。放大只跟
        // 覆盖（weight），不吃下限。
        expect(DROPLET_HOOK).toContain('const color = Math.max(platformRowColorWeight(weight, floor), envelope?.color ?? 0);');
        expect(DROPLET_HOOK).toContain('const color = Math.max(at === index ? 1 : floor, envelope?.color ?? 0);');
        expect(DROPLET_HOOK).toContain("content.style.color = color > 0 ? platformRowLabelColor(color) : '';");
        // 行 class 只在竖列按 bright 翻色，横排恒基线 t2。
        expect(COLUMN).toContain("${tall && bright ? 'text-[color:var(--st-t1)]' : 'text-[color:var(--st-t2)]'}");
    });

    it('字重恒定单层且停稳同步落定：不先清 inline 等重渲染闪一帧', () => {
        // 横排名字恒 font-medium 单层（钉横排那一行本身，不拿竖列
        // 的同名 class 冒充），无加粗层/双层淡化；选中强调只靠
        // 颜色（覆盖+下限）与放大随覆盖连续变。
        expect(COLUMN).toContain('<span className="min-w-0 truncate text-[13px] font-medium">{name}</span>');
        // 竖列名字同为 font-medium，两处之外再无字重 class：字重
        // 不随 chosen/lit/bright 条件切换。
        expect(COLUMN).toContain('text-[13px] font-medium leading-[18px]');
        const mediumCalls = COLUMN.match(/text-\[13px\] font-medium/g) ?? [];
        expect(mediumCalls).toHaveLength(2);
        expect(COLUMN).not.toContain('font-bold');
        expect(COLUMN).not.toContain('font-semibold');
        expect(DROPLET_HOOK).not.toContain('slidingTabLabelBoldOpacity');
        // 滑动完成回调同步 paintResting 落定最终样式后才清 moving，
        // 与顶部页签同一条规矩：清 inline 等渲染会闪一帧基线小字。
        const slideStart = DROPLET_HOOK.indexOf('void waitForSettlePosition({');
        const slideBody = DROPLET_HOOK.slice(slideStart, DROPLET_HOOK.indexOf('const inflatePill', slideStart));
        expect(slideBody.indexOf('paintResting(alignIndex);')).toBeGreaterThan(-1);
        expect(slideBody.indexOf('paintResting(alignIndex);'))
            .toBeLessThan(slideBody.indexOf('setMoving(false);'));
    });

    it('lit 变空且水滴还在滑动/收缩：departing 淡出接管绘制，收尾不按目标写满格', () => {
        // 主对齐 effect lit 变空 moving/shrinking 分支同步 beginDeparting，
        // lastPaint 落 resting(-1)，下限 tick 按淡出重绘不盖过期形态。
        expect(DROPLET_HOOK).toContain('beginDeparting();');
        expect(DROPLET_HOOK).toContain("lastPaintRef.current = { kind: 'resting', index: -1 };");
        expect(DROPLET_HOOK).toContain('if (departingRef.current?.fadingOnly) {');
        // 滑动逐帧覆盖绘制在 lit 还空着时改走淡出；滑动收尾按当前
        // lit 重绘，lit 空不按滑动目标 paintResting 写满格。
        expect(DROPLET_HOOK).toContain('paintDeparting();');
        expect(DROPLET_HOOK).toContain('if (litIdRef.current === null) {');
        // 收缩收尾同样按淡出重绘续帧，不只清状态留残留。
        expect(DROPLET_HOOK.match(/departingRef\.current\?\.fadingOnly/g) ?? []).toHaveLength(5);
    });

    it('竖列保持原高亮块与几何，登录语义不破', () => {
        expect(COLUMN).toContain('bg-[var(--st-fill2)]');
        expect(COLUMN).toContain('aria-activedescendant={lit ? `login-row-${lit.providerId}` : undefined}');
        expect(COLUMN).toContain("rowOf(next.providerId)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })");
        expect(COLUMN).toContain('<Tooltip key={row.providerId} text={t(\'home.providerNotConfigured\')}');
    });
});
