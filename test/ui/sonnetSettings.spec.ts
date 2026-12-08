import { expect, test } from '@playwright/test';
import { waitForAppMounted } from '../helpers/appState';

// test/ui/sonnetSettings.spec.ts
// Verifies entering Sonnet from the real settings UI and the visibility tuning controls it exposes.

test('enters Sonnet from settings and exposes its layer controls', async ({ page }) => {
    await page.addInitScript(() => {
        localStorage.clear();
        localStorage.setItem('library_suite_prompt_seen', 'true');
        localStorage.setItem('folia_app_language', 'en');
        localStorage.setItem('visualizer_mode', 'classic');
        localStorage.setItem('static_mode', 'true');
    });
    await page.route('**/__mock_netease__/**', async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });
    await page.goto('/');
    await waitForAppMounted(page);
    await page.evaluate(async () => {
        const storeModulePath = '/src/stores/useSettingsModalStore.ts';
        const { useSettingsModalStore } = await import(storeModulePath);
        useSettingsModalStore.getState().openSettings('options', 'visualizer', 'visualizer');
    });

    const sonnetMode = page.getByRole('radio', { name: 'Sonnet', exact: true });
    await expect(sonnetMode).toBeVisible();
    await sonnetMode.click();

    await expect(page.getByText('Text only', { exact: true })).toBeVisible();
    await expect(page.getByText('Guide lines', { exact: true })).toBeVisible();
    await expect(page.getByText('Main scene', { exact: true })).toBeVisible();
    await expect(page.getByText('Text markers', { exact: true })).toBeVisible();
    await expect(page.getByText('Giant decorative outline text', { exact: true })).toBeVisible();
    await expect(page.getByText('Background decorations', { exact: true })).toBeVisible();

    const visualizerMode = await page.evaluate(async () => {
        const storeModulePath = '/src/stores/useVisualizerSettingsStore.ts';
        const { useVisualizerSettingsStore } = await import(storeModulePath);
        return useVisualizerSettingsStore.getState().visualizerMode;
    });
    expect(visualizerMode).toBe('sonnet');
});
