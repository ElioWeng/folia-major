import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useThemeSettingsStore } from '@/stores/useThemeSettingsStore';

// test/unit/stores/themeSettingsDataTheme.test.ts
// iOS 27 的 token 靠 `<html data-theme>` 决定亮/暗，而不是跟随系统偏好：不写这个属性，
// 浅色系统上的用户会拿到浅色 token，而 Folia 界面本身是深色，出现“半浅半深”。
// 这个属性由 theme store 自己同步，所以主窗口之外的根只要 import 了 store 就能拿到，
// 不依赖 App 挂载。

describe('theme settings store data-theme sync', () => {
    let values: Map<string, string>;
    let attributes: Map<string, string>;

    beforeEach(() => {
        values = new Map();
        attributes = new Map();
        const storage = {
            getItem: (key: string) => values.get(key) ?? null,
            setItem: (key: string, value: string) => values.set(key, value),
        };
        vi.stubGlobal('localStorage', storage);
        vi.stubGlobal('window', { localStorage: storage });
        vi.stubGlobal('document', {
            documentElement: {
                setAttribute: (name: string, value: string) => attributes.set(name, value),
                removeAttribute: (name: string) => attributes.delete(name),
            },
        });
        useThemeSettingsStore.setState({ isDaylight: false, followSystemTheme: false });
    });

    afterEach(() => {
        useThemeSettingsStore.setState({ isDaylight: false, followSystemTheme: false });
        vi.unstubAllGlobals();
    });

    it('writes dark when daylight is off', () => {
        useThemeSettingsStore.getState().setDaylightPreference(false);
        expect(attributes.get('data-theme')).toBe('dark');
    });

    it('writes light when daylight is on', () => {
        useThemeSettingsStore.getState().setDaylightPreference(true);
        expect(attributes.get('data-theme')).toBe('light');
    });

    it('follows the toggle back to dark', () => {
        useThemeSettingsStore.getState().setDaylightPreference(true);
        expect(attributes.get('data-theme')).toBe('light');

        useThemeSettingsStore.getState().setDaylightPreference(false);
        expect(attributes.get('data-theme')).toBe('dark');
    });

    // 这两条要重新 import 一份模块：store 的初始值只在模块加载时从 localStorage 读一次，
    // 复用上面那份已经加载好的 store 测不到它。
    it('is already written when the module finishes loading', async () => {
        values.set('default_theme_daylight', 'true');
        vi.resetModules();
        await import('@/stores/useThemeSettingsStore');
        expect(attributes.get('data-theme')).toBe('light');
    });

    it('defaults to dark when nothing is stored', async () => {
        vi.resetModules();
        await import('@/stores/useThemeSettingsStore');
        expect(attributes.get('data-theme')).toBe('dark');
    });
});
