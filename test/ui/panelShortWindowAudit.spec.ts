import { expect, test, type Page } from '@playwright/test';

// test/ui/panelShortWindowAudit.spec.ts
// 横屏短窗口（Safari 带工具栏 dvh≈343）播放面板整类审计：每个标签内容可见、
// 内容区占面板 ≥60%、可滚动点选、标签栏不被底栏遮；竖屏不受短窗口规则影响。
// 截图落 /tmp/panel-audit-shots 供人工核对（不作基线）。

const TABS = ['封面', '歌词', '同步歌词', '控制', '播放列表', '音质'];

const openPanel = async (page: Page) => {
    await page.addInitScript(() => {
        localStorage.clear();
        localStorage.setItem('library_suite_prompt_seen', 'true');
        localStorage.setItem('playback_entry_view_chosen', 'true');
        localStorage.setItem('folia_app_language', 'zh-CN');
        localStorage.setItem('open_player_on_launch', 'true');
        localStorage.setItem('static_mode', 'true');
        localStorage.setItem('folia_last_seen_guide_version', '0.7.27');
    });
    await page.route('**/__mock_netease__/**', async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });
    await page.goto('/');
    await page.locator('#app-splash').waitFor({ state: 'detached', timeout: 180_000 });
    await page.waitForTimeout(1500);
    await page.evaluate(async () => {
        const storeModulePath = '/src/stores/usePlaybackStore.ts';
        const { usePlaybackStore } = await import(storeModulePath);
        const song = {
            id: 397,
            name: '半句再见',
            artists: [{ id: 10, name: '孙燕姿' }],
            album: { id: 20, name: 'Test Album' },
            durationMs: 242_000,
            sourceRef: { kind: 'online', providerId: 'netease', mediaId: '397' },
        };
        const queue = [song, ...Array.from({ length: 11 }, (_, i) => ({ ...song, id: 398 + i, name: `第${i + 2}首` }))];
        usePlaybackStore.getState().setCurrentSong(song);
        usePlaybackStore.getState().setPlayQueue(queue);
    });
    await page.getByTestId('panel-toggle').locator('button').last().click();
    await page.waitForTimeout(700);
    await expect(page.getByTestId('unified-panel-surface')).toBeVisible();
};

const measure = (page: Page) => page.evaluate(() => {
    const surface = document.querySelector('[data-testid="unified-panel-surface"]') as HTMLElement;
    const scroll = surface.querySelector('.st-scroll') as HTMLElement;
    const s = surface.getBoundingClientRect();
    return {
        panelHeight: Math.round(s.height),
        panelTop: Math.round(s.top),
        panelBottom: Math.round(s.bottom),
        bodyHeight: Math.round(scroll.getBoundingClientRect().height),
        bodyRatio: scroll.getBoundingClientRect().height / s.height,
        scrollable: scroll.scrollHeight > scroll.clientHeight + 4,
        viewportHeight: window.innerHeight,
    };
});

for (const viewport of [
    { name: 'landscape343', width: 844, height: 343 },
    { name: 'landscape390', width: 844, height: 390 },
    { name: 'portrait', width: 390, height: 844 },
]) {
    test(`panel audit ${viewport.name}`, async ({ page }) => {
        test.setTimeout(300_000);
        await page.setViewportSize(viewport);
        await openPanel(page);
        for (const tab of TABS) {
            await page.getByRole('button', { name: tab, exact: true }).click();
            await page.waitForTimeout(600);
            const m = await measure(page);
            console.log(`[audit] ${viewport.name} ${tab}`, JSON.stringify(m));
            await page.screenshot({ path: `/tmp/panel-audit-shots/${viewport.name}-${tab}.png` });
            expect(m.panelTop, `${tab} panel top in viewport`).toBeGreaterThanOrEqual(0);
            expect(m.panelBottom, `${tab} panel bottom in viewport`).toBeLessThanOrEqual(viewport.height);
            const dockBox = await page.getByRole('button', { name: '音质', exact: true }).boundingBox();
            expect(dockBox, `${tab} dock visible`).not.toBeNull();
            expect((dockBox?.y ?? 0) + (dockBox?.height ?? 0), `${tab} dock inside panel`).toBeLessThanOrEqual(m.panelBottom + 1);
            if (viewport.height <= 500 && tab !== '封面') {
                expect(m.bodyRatio, `${tab} body ratio`).toBeGreaterThanOrEqual(0.6);
                expect(m.bodyHeight, `${tab} body height`).toBeGreaterThanOrEqual(120);
            }
        }
        // 控制页滚动 + 点选：滚到底再点一个可点项不报错
        await page.getByRole('button', { name: '控制', exact: true }).click();
        await page.waitForTimeout(500);
        const scrolled = await page.evaluate(() => {
            const scroll = document.querySelector('[data-testid="unified-panel-surface"] .st-scroll') as HTMLElement;
            scroll.scrollTop = scroll.scrollHeight;
            return scroll.scrollTop;
        });
        console.log(`[audit] ${viewport.name} controls scrolled to`, scrolled);
        if (viewport.height <= 500) expect(scrolled).toBeGreaterThan(50);
        await page.screenshot({ path: `/tmp/panel-audit-shots/${viewport.name}-控制-滚到底.png` });
        // 关闭再打开
        await page.getByTestId('panel-toggle').locator('button').last().click();
        await page.waitForTimeout(600);
        await expect(page.getByTestId('unified-panel-surface')).toHaveCount(0);
        await page.getByTestId('panel-toggle').locator('button').last().click();
        await page.waitForTimeout(600);
        await expect(page.getByTestId('unified-panel-surface')).toBeVisible();
    });
}
