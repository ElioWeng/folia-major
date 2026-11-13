import { expect, test, type Page } from '@playwright/test';
import { waitForAppMounted } from '../helpers/appState';
import {
    installBaseState,
    localImportFixture,
    mockNeteaseApi,
    mockNavidromeApi,
} from './helpers/appFixtures';

// test/ui/cinematicIntro.spec.ts
// 电影级开场动画的端到端覆盖：首次完整动画、后续精简动画、跳过（按钮/Esc/点遮罩）、刷新、
// 减动态、localStorage 抛错 fallback、OBS/splash=0 跳过、页面切换不重复触发、播放与歌词不受影响、
// 绝对超时兜底。
// 截图不进基线：写到 test-results/cinematic-intro/，人工验收时再复制出来。

const SHOT_DIR = 'test-results/cinematic-intro';
const INTRO = '[data-testid="cinematic-intro"]';
const SKIP_BUTTON = '[data-testid="cinematic-intro-skip"]';

// H1 之后开场是否减动态由动效面的开关决定（reduce_motion_cinematicIntro），
// installBaseState 默认把全部动效面都种成降级。完整/精简用例要显式关掉这一面，
// 减动态用例显式打开。init 脚本按注册顺序执行：种子脚本先跑、这里后跑，覆盖它。
// （只靠 emulateMedia 已触发不了减动态：followSystem 默认关闭，见 issue #370。）
const setCinematicIntroMotion = async (page: Page, reduced: boolean) => {
    await page.addInitScript((value: string) => {
        localStorage.setItem('reduce_motion_cinematicIntro', value);
    }, reduced ? 'true' : 'false');
};

const gotoApp = async (page: Page, path = '/') => {
    await page.goto(path);
    await waitForAppMounted(page);
};

const collectPageErrors = (page: Page) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(String(error)));
    return errors;
};

const expectNoPageErrors = (errors: string[]) => {
    expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
};

test.describe('cinematic intro', () => {
    test('desktop first launch plays the full intro then reveals the player', async ({ page }) => {
        test.setTimeout(120_000);
        const errors = collectPageErrors(page);
        await installBaseState(page, { neteaseMode: 'logged-in' });
        await mockNeteaseApi(page, 'logged-in');
        await setCinematicIntroMotion(page, false);

        await gotoApp(page);

        const intro = page.locator(INTRO);
        // 相位轮询必须第一个做（M4）：Logo 窗口只有 3000–5000ms，toBeVisible 这类前置断言
        // 在慢机器上会把时间拖过窗口。接受 logo/wordmark/reveal 任一——轮询到时截图，
        // 常见情况仍是 logo 相位。8s 轮询覆盖整个完整版（到 reveal 6500–8000ms），
        // 挂载偏斜再大也不会错过。
        await expect.poll(async () => intro.getAttribute('data-phase'), { timeout: 8_000 })
            .toMatch(/^(logo|wordmark|reveal)$/);
        await page.screenshot({ path: `${SHOT_DIR}/01-desktop-full-logo.png` });
        await expect(intro).toHaveAttribute('data-variant', 'full');
        await expect(page.locator(SKIP_BUTTON)).toBeVisible();
        await expect(page.locator(SKIP_BUTTON)).toHaveText('Skip intro');
        await expect(intro).toBeHidden({ timeout: 10_000 });
        await expect(page.getByRole('heading', { name: 'Daily Mix' }).first()).toBeVisible();
        await page.screenshot({ path: `${SHOT_DIR}/02-desktop-after-intro.png` });
        expectNoPageErrors(errors);
    });

    test('skip button exits immediately and the player is usable', async ({ page }) => {
        test.setTimeout(120_000);
        const errors = collectPageErrors(page);
        await installBaseState(page, { neteaseMode: 'logged-in' });
        await mockNeteaseApi(page, 'logged-in');
        await setCinematicIntroMotion(page, false);

        await gotoApp(page);
        await expect(page.locator(INTRO)).toBeVisible();
        await page.locator(SKIP_BUTTON).click();
        await expect(page.locator(INTRO)).toBeHidden({ timeout: 5_000 });
        await expect(page.getByRole('heading', { name: 'Daily Mix' }).first()).toBeVisible();
        expectNoPageErrors(errors);
    });

    test('Escape skips the intro', async ({ page }) => {
        test.setTimeout(120_000);
        const errors = collectPageErrors(page);
        await installBaseState(page, { neteaseMode: 'logged-in' });
        await mockNeteaseApi(page, 'logged-in');
        await setCinematicIntroMotion(page, false);

        await gotoApp(page);
        await expect(page.locator(INTRO)).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator(INTRO)).toBeHidden({ timeout: 5_000 });
        await expect(page.getByRole('heading', { name: 'Daily Mix' }).first()).toBeVisible();
        expectNoPageErrors(errors);
    });

    test('clicking the overlay skips the intro (M3)', async ({ page }) => {
        test.setTimeout(120_000);
        const errors = collectPageErrors(page);
        await installBaseState(page, { neteaseMode: 'logged-in' });
        await mockNeteaseApi(page, 'logged-in');
        await setCinematicIntroMotion(page, false);

        await gotoApp(page);
        const intro = page.locator(INTRO);
        await expect(intro).toBeVisible();
        // 点 Logo 上方的空白处：中央容器 pointer-events:none，点击落到遮罩本身
        // （不是跳过按钮），走容器 onClick 的跳过路径。
        await intro.click({ position: { x: 720, y: 400 } });
        await expect(intro).toBeHidden({ timeout: 5_000 });
        await expect(page.getByRole('heading', { name: 'Daily Mix' }).first()).toBeVisible();
        expectNoPageErrors(errors);
    });

    test('the intro is always gone within 10s even without interaction (M3)', async ({ page }) => {
        test.setTimeout(120_000);
        const errors = collectPageErrors(page);
        await installBaseState(page, { neteaseMode: 'logged-in' });
        await mockNeteaseApi(page, 'logged-in');
        await setCinematicIntroMotion(page, false);

        // 安全界的计时从开场第一次出现算起（不是从 goto 算起：dev 下模块加载本身就要好几秒）。
        // 自然播完 8120ms + 400ms 淡出 ≈ 8520ms；即使自然定时器坏掉，超时 8600ms + 400ms
        // 淡出 = 9000ms 也一定卸载。10s 是留给慢机器的余量。
        await page.goto('/');
        const intro = page.locator(INTRO);
        let firstSeen = 0;
        await expect.poll(async () => {
            const variant = await intro.getAttribute('data-variant');
            if (variant && firstSeen === 0) firstSeen = Date.now();
            return variant;
        }, { timeout: 15_000 }).toBe('full');
        await expect(intro).toBeHidden({ timeout: 10_000 });
        expect(Date.now() - firstSeen).toBeLessThan(10_000);
        await expect(page.getByRole('heading', { name: 'Daily Mix' }).first()).toBeVisible();
        expectNoPageErrors(errors);
    });

    test('second launch plays the compact intro and in-app navigation does not retrigger it', async ({ page }) => {
        test.setTimeout(150_000);
        const errors = collectPageErrors(page);
        await installBaseState(page, {
            neteaseMode: 'logged-in',
            navidromeEnabled: true,
            localImportFixture,
        });
        await mockNeteaseApi(page, 'logged-in');
        await mockNavidromeApi(page);
        await setCinematicIntroMotion(page, false);

        await gotoApp(page);
        await expect(page.locator(INTRO)).toBeHidden({ timeout: 10_000 });
        const seen = await page.evaluate(() => localStorage.getItem('folia.cinematicIntro.seen.v1'));
        expect(seen).toBe('1');

        // 刷新：installBaseState 的种子脚本每次加载都会 localStorage.clear()，
        // 所以要在刷新前再挂一个种子脚本，把 seen 键写回去 —— 这才是“第二次启动”。
        await page.addInitScript(() => {
            localStorage.setItem('folia.cinematicIntro.seen.v1', '1');
        });
        await page.reload();
        // 精简版全程 1300ms：不等挂载完成再看（M4）——reload 一返回就开始轮询变体，
        // 挂载慢也不会错过；轮询本身会等 intro 出现。
        const intro = page.locator(INTRO);
        await expect.poll(async () => intro.getAttribute('data-variant'), { timeout: 10_000 }).toBe('compact');
        // L6：第二次启动的前提显式化——刷新后 seen 键仍在。
        const seenAfterReload = await page.evaluate(() => localStorage.getItem('folia.cinematicIntro.seen.v1'));
        expect(seenAfterReload).toBe('1');
        await page.screenshot({ path: `${SHOT_DIR}/03-desktop-compact.png` });
        await waitForAppMounted(page);
        await expect(intro).toBeHidden({ timeout: 5_000 });

        // 页面内切换（去 Navidrome 再回首页）不再触发开场。
        await page.getByRole('button', { name: 'Navi' }).last().click();
        await expect(page.getByText('Aurora Echoes').first()).toBeVisible();
        await expect(page.locator(INTRO)).toHaveCount(0);
        expectNoPageErrors(errors);
    });

    test('?intro=full replays the full intro even when already seen', async ({ page }) => {
        test.setTimeout(120_000);
        const errors = collectPageErrors(page);
        await installBaseState(page, { neteaseMode: 'logged-in' });
        await mockNeteaseApi(page, 'logged-in');
        await setCinematicIntroMotion(page, false);
        // 种子脚本会 localStorage.clear()，这里后挂的脚本把 seen 键写回去，
        // 模拟“已经看过完整版”的启动；?intro=full 应无视它，仍播完整版。
        await page.addInitScript(() => {
            localStorage.setItem('folia.cinematicIntro.seen.v1', '1');
        });

        await gotoApp(page, '/?intro=full');
        const intro = page.locator(INTRO);
        await expect(intro).toHaveAttribute('data-variant', 'full');
        await expect(intro).toBeHidden({ timeout: 12_000 });
        await expect(page.getByRole('heading', { name: 'Daily Mix' }).first()).toBeVisible();
        expectNoPageErrors(errors);
    });

    test('mobile 390x844 first launch fits without overflow', async ({ page }) => {
        test.setTimeout(120_000);
        const errors = collectPageErrors(page);
        await page.setViewportSize({ width: 390, height: 844 });
        await installBaseState(page, { neteaseMode: 'logged-in' });
        await mockNeteaseApi(page, 'logged-in');
        await setCinematicIntroMotion(page, false);

        await gotoApp(page);
        const intro = page.locator(INTRO);
        // 与桌面首测同理（M4）：相位轮询第一个做，接受 logo/wordmark/reveal 任一；
        // 8s 轮询覆盖整个完整版，挂载偏斜再大也不会错过。
        await expect.poll(async () => intro.getAttribute('data-phase'), { timeout: 8_000 })
            .toMatch(/^(logo|wordmark|reveal)$/);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow).toBe(0);
        await page.screenshot({ path: `${SHOT_DIR}/04-mobile-full-logo.png` });
        await expect(intro).toHaveAttribute('data-variant', 'full');
        await expect(intro).toBeHidden({ timeout: 10_000 });
        await expect(page.getByRole('heading', { name: 'Daily Mix' }).first()).toBeVisible();
        expectNoPageErrors(errors);
    });

    test('reduced motion shows a short static entry', async ({ page }) => {
        test.setTimeout(120_000);
        const errors = collectPageErrors(page);
        await installBaseState(page, { neteaseMode: 'logged-in', preserveNativeMediaQueries: true });
        await mockNeteaseApi(page, 'logged-in');
        // 触发减动态的是动效面开关（H1），不是 emulateMedia 本身：followSystem 默认关闭，
        // 光有系统偏好不会降级。这里显式打开开场这一面；emulateMedia 留着表示真实用户的
        // 系统偏好状态。
        await setCinematicIntroMotion(page, true);
        await page.emulateMedia({ reducedMotion: 'reduce' });

        await gotoApp(page);
        const intro = page.locator(INTRO);
        await expect(intro).toBeVisible();
        await expect(intro).toHaveAttribute('data-variant', 'reduced');
        await page.screenshot({ path: `${SHOT_DIR}/05-desktop-reduced.png` });
        await expect(intro).toBeHidden({ timeout: 5_000 });
        await expect(page.getByRole('heading', { name: 'Daily Mix' }).first()).toBeVisible();
        expectNoPageErrors(errors);
    });

    test('a throwing localStorage still reaches the player', async ({ page }) => {
        test.setTimeout(120_000);
        const errors = collectPageErrors(page);
        await installBaseState(page, { neteaseMode: 'logged-in' });
        await mockNeteaseApi(page, 'logged-in');
        await setCinematicIntroMotion(page, false);
        // 只让开场自己的键抛错（模拟隐私模式下该键被禁），其余存储照常。
        await page.addInitScript(() => {
            const key = 'folia.cinematicIntro.seen.v1';
            const originalSet = Storage.prototype.setItem;
            const originalGet = Storage.prototype.getItem;
            Storage.prototype.setItem = function (k: string, v: string) {
                if (k === key) throw new Error('storage denied');
                return originalSet.call(this, k, v);
            };
            Storage.prototype.getItem = function (k: string) {
                if (k === key) throw new Error('storage denied');
                return originalGet.call(this, k);
            };
        });

        await gotoApp(page);
        const intro = page.locator(INTRO);
        await expect(intro).toBeVisible();
        await expect(intro).toHaveAttribute('data-variant', 'full');
        await expect(intro).toBeHidden({ timeout: 10_000 });
        await expect(page.getByRole('heading', { name: 'Daily Mix' }).first()).toBeVisible();
        expectNoPageErrors(errors);
    });

    test('OBS and splash=0 skip the intro entirely', async ({ page }) => {
        test.setTimeout(120_000);
        const errors = collectPageErrors(page);
        await installBaseState(page, { neteaseMode: 'logged-in' });
        await mockNeteaseApi(page, 'logged-in');
        await setCinematicIntroMotion(page, false);

        await gotoApp(page, '/?obs=1');
        // OBS 浏览器源挂的是独立的源组件，不渲染主应用首页：只断言开场没出现、页面没报错。
        await expect(page.locator(INTRO)).toHaveCount(0);
        await expect(page.locator('body')).toBeVisible();

        await gotoApp(page, '/?splash=0');
        await expect(page.locator(INTRO)).toHaveCount(0);
        await expect(page.getByRole('heading', { name: 'Daily Mix' }).first()).toBeVisible();
        expectNoPageErrors(errors);
    });

    test('playback and lyrics still work after the intro', async ({ page }) => {
        test.setTimeout(150_000);
        const errors = collectPageErrors(page);
        await installBaseState(page, { neteaseMode: 'logged-in' });
        await mockNeteaseApi(page, 'logged-in');
        await setCinematicIntroMotion(page, false);

        await gotoApp(page, '/?mockSong');
        await expect(page.locator(INTRO)).toBeHidden({ timeout: 10_000 });
        // 真实本地播放链路：mock 歌进队列并出现在播放栏，点开能看到逐字歌词。
        await expect(page.getByText('Mock Song').first()).toBeVisible({ timeout: 15_000 });
        await page.screenshot({ path: `${SHOT_DIR}/06-desktop-after-intro-mocksong.png` });
        await page.getByText('Mock Song').first().click();
        await expect(page.getByText('Light').first()).toBeVisible({ timeout: 15_000 });
        expectNoPageErrors(errors);
    });
});
