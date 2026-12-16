import { expect, test } from './fixtures';

// test/component/loginPlatformGearWheel.spec.ts
// 登录窗口左侧的平台齿轮滚轮：8 个平台竖着成一圈齿、中间一项选中，
// 方向键转一格、吸附落定才切换（探针的 onChoose 把选中换过去），
// 全程不报错。探针在 dev/probes/loginWindow.probe.tsx。

test('the gear wheel shows every platform and arrow-down settles on the next', async ({ page, mount }) => {
    await page.setViewportSize({ width: 1000, height: 560 });
    await mount('loginWindow', { count: 8, lang: 'en', motion: 'off' });
    // 登录窗口画在 #root 外面（portal）。
    const list = page.getByRole('dialog').getByRole('listbox');
    await expect(list.locator('[data-row]')).toHaveCount(8);

    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    const before = await list.getAttribute('aria-activedescendant');
    await list.focus();
    await page.keyboard.press('ArrowDown');
    // 减动效：直接落定，中间项换成下一项且被选中。
    await expect.poll(() => list.getAttribute('aria-activedescendant')).not.toBe(before);
    const after = await list.getAttribute('aria-activedescendant');
    await expect(list.locator(`#${after}`)).toHaveAttribute('aria-selected', 'true');
    expect(errors).toEqual([]);
});
