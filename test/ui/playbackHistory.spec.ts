import { expect, test, type Page } from '@playwright/test';
import { installBaseState, mockNeteaseApi, openApp } from './helpers/appFixtures';

// test/ui/playbackHistory.spec.ts
// 全局「最近播放」页：命令面板进得去、空态与有记录两种样子、点歌不报错、Esc 收得起来。
// 播放记录直接种进 localStorage（recentPlays.ts 读的那把 key），不走真实播放。

const palette = (page: Page) => page.getByTestId('command-palette-panel');
const paletteInput = (page: Page) => palette(page).getByRole('combobox');

const pressUntilPaletteOpens = async (page: Page) => {
    await expect.poll(async () => {
        await page.keyboard.press('ControlOrMeta+k');
        return palette(page).count();
    }).toBeGreaterThan(0);
};

const openHistoryPage = async (page: Page) => {
    await pressUntilPaletteOpens(page);
    await paletteInput(page).fill('playback history');
    const row = palette(page).getByText('Open or close the playback history', { exact: true }).first();
    await expect(row).toBeVisible();
    await row.click();
    await expect(page.getByRole('dialog', { name: 'Recently played' })).toBeVisible();
};

// 今天中午与昨天中午：不管几点跑，两个时间一定分属今天与昨天。
const seedPlays = (page: Page) => page.addInitScript(() => {
    const atNoon = (daysAgo: number) => {
        const date = new Date();
        date.setDate(date.getDate() - daysAgo);
        date.setHours(12, 0, 0, 0);
        return date.getTime();
    };
    const song = (id: number, name: string) => ({
        id,
        name,
        artists: [{ id: id + 1000, name: 'Seed Artist' }],
        sourceRef: { kind: 'online', providerId: 'netease', mediaId: String(id) },
    });
    localStorage.setItem('folia_recent_plays', JSON.stringify({
        'netease:': [
            { song: song(1, 'Seed Song Today'), at: atNoon(0), heardAt: 0, days: [] },
            { song: song(2, 'Seed Song Yesterday'), at: atNoon(1), heardAt: 0, days: [] },
        ],
    }));
});

const bootGuest = async (page: Page) => {
    await installBaseState(page, { neteaseMode: 'guest' });
    await mockNeteaseApi(page, 'guest');
    await openApp(page);
};

test('shows the empty state when nothing was played', async ({ page }) => {
    await bootGuest(page);
    await openHistoryPage(page);
    await expect(page.getByText('Nothing played in the last 7 days.')).toBeVisible();
});

test('lists seeded plays by day, plays one on click, closes on Escape', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(String(error)));
    await installBaseState(page, { neteaseMode: 'guest' });
    seedPlays(page);
    await mockNeteaseApi(page, 'guest');
    await openApp(page);

    await openHistoryPage(page);
    await expect(page.getByText('Seed Song Today')).toBeVisible();
    await expect(page.getByText('Seed Song Yesterday')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Yesterday' })).toBeVisible();

    await page.getByText('Seed Song Today').click();
    await expect(page.getByRole('dialog', { name: 'Recently played' })).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Recently played' })).toBeHidden();
    expect(errors).toEqual([]);
});
