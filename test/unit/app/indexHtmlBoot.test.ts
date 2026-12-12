import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

// test/unit/app/indexHtmlBoot.test.ts
// index.html 的启动兜底：runtime-config.js 必须 defer 且排在主 bundle 前
// （async 会和 bootstrap 抢跑，同步会挡住 splash 首帧）；splash 慢提示的
// 内联脚本是 bundle 没下来时唯一能跑的代码，按应用内语言设置选五语文案、
// 先把 html lang 改对，按钮文案立即填，提示文案等 15 秒摘掉 hidden 显示后
// 才填进 live region 触发读屏播报，OBS / 透明窗口不设定时器。
// 内联脚本用 vm 加桩对象直接跑，
// 断言行为；只有脚本顺序和标记结构用静态断言。

const indexHtml = readFileSync(fileURLToPath(new URL('../../../index.html', import.meta.url)), 'utf8');

const inlineScript = (() => {
    const scripts = [...indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    expect(scripts).toHaveLength(1);
    return scripts[0]?.[1] ?? '';
})();

interface BootOptions {
    search?: string;
    pathname?: string;
    savedLanguage?: string | null;
    storageThrows?: boolean;
    languages?: string[];
    splashConnected?: boolean;
    splashHiding?: boolean;
}

const runBootScript = (options: BootOptions = {}) => {
    const message = { textContent: '' };
    let clickReload: (() => void) | null = null;
    const reloadButton = {
        textContent: '',
        addEventListener: (_type: string, handler: () => void) => {
            clickReload = handler;
        }
    };
    const slow = {
        hidden: true,
        querySelector: (selector: string) => (selector === 'p' ? message : reloadButton)
    };
    let splashRemoved = false;
    const splash = {
        isConnected: options.splashConnected ?? true,
        classList: {
            contains: (name: string) => name === 'is-hiding' && (options.splashHiding ?? false)
        },
        querySelector: (selector: string) => (selector === '.app-splash-slow' ? slow : null),
        remove: () => {
            splashRemoved = true;
        }
    };
    let timerCallback: (() => void) | null = null;
    let timerDelay: number | null = null;
    let reloadCount = 0;
    // 静态 HTML 里是 lang="en"，脚本解析出语言后应改掉它。
    const documentElement = { lang: 'en' };
    const context: Record<string, unknown> = {
        URLSearchParams,
        navigator: {
            languages: options.languages ?? ['en-US'],
            language: options.languages?.[0] ?? 'en-US'
        },
        document: {
            documentElement,
            getElementById: (id: string) => (id === 'app-splash' ? splash : null)
        },
        window: {
            location: {
                search: options.search ?? '',
                pathname: options.pathname ?? '/',
                reload: () => {
                    reloadCount += 1;
                }
            },
            localStorage: {
                getItem: (key: string) => {
                    if (options.storageThrows) {
                        throw new Error('storage unavailable');
                    }
                    return key === 'folia_app_language' ? (options.savedLanguage ?? null) : null;
                }
            },
            setTimeout: (callback: () => void, delay: number) => {
                timerCallback = callback;
                timerDelay = delay;
                return 1;
            }
        }
    };
    runInNewContext(inlineScript, context);
    return {
        message: () => message.textContent,
        reloadLabel: () => reloadButton.textContent,
        documentLang: () => documentElement.lang,
        slowHidden: () => slow.hidden,
        splashRemoved: () => splashRemoved,
        timerDelay: () => timerDelay,
        fireTimer: () => timerCallback?.(),
        clickReload: () => clickReload?.(),
        reloadCount: () => reloadCount
    };
};

describe('runtime-config script', () => {
    it('is deferred, not async, and ahead of the module entry so config lands before bootstrap reads it', () => {
        const tag = indexHtml.match(/<script[^>]*src="\/runtime-config\.js"[^>]*>/);
        expect(tag).not.toBeNull();
        expect(tag?.[0]).toContain(' defer');
        expect(tag?.[0]).not.toContain(' async');
        const moduleIndex = indexHtml.indexOf('<script type="module"');
        expect(moduleIndex).toBeGreaterThan(-1);
        expect(indexHtml.indexOf('/runtime-config.js')).toBeLessThan(moduleIndex);
    });
});

describe('splash slow hint markup', () => {
    it('keeps the live region on the message only, with the reload button outside it', () => {
        const container = indexHtml.match(/<div id="app-splash"[^>]*>/);
        expect(container).not.toBeNull();
        expect(container?.[0]).not.toContain('role="status"');
        expect(indexHtml).toContain('<div class="app-splash-slow" hidden>');
        expect(indexHtml).toContain('<p role="status" aria-live="polite"></p>');
        expect(indexHtml).toContain('<button type="button" class="app-splash-reload"></button>');
    });

    it('shrinks the mark on short viewports so the hint and button are not clipped', () => {
        const media = indexHtml.match(/@media \(max-height: 480px\) \{([\s\S]*?)\n {6}\}/);
        expect(media).not.toBeNull();
        expect(media?.[1]).toContain('.app-splash-blocks');
        expect(media?.[1]).toContain('vh');
    });

    it('checks the transparent-window guard before arming the timer, and the hiding guard before showing', () => {
        const guardIndex = indexHtml.indexOf("params.get('splash') === '0'");
        const timerIndex = indexHtml.indexOf('window.setTimeout');
        expect(guardIndex).toBeGreaterThan(-1);
        expect(timerIndex).toBeGreaterThan(guardIndex);
        expect(indexHtml.slice(guardIndex, timerIndex)).toContain('return;');
        const hidingIndex = indexHtml.indexOf("splash.classList.contains('is-hiding')");
        expect(hidingIndex).toBeGreaterThan(timerIndex);
        expect(indexHtml.indexOf('slow.hidden = false')).toBeGreaterThan(hidingIndex);
        expect(indexHtml).toContain('!splash.isConnected');
        // 文案在摘掉 hidden 之后才填进 live region，hidden 时填好读屏大概率不播报。
        const messageIndex = indexHtml.indexOf("slow.querySelector('p').textContent = text.message");
        expect(messageIndex).toBeGreaterThan(indexHtml.indexOf('slow.hidden = false'));
    });
});

describe('splash slow hint script', () => {
    it('shows the hint only after 15 seconds, filling the live region then, and reloads on button click', () => {
        const boot = runBootScript();
        expect(boot.timerDelay()).toBe(15000);
        expect(boot.slowHidden()).toBe(true);
        // 定时器触发前文案为空：hidden 时填好，摘掉 hidden 时读屏大概率不播报。
        expect(boot.message()).toBe('');
        expect(boot.documentLang()).toBe('en');
        boot.fireTimer();
        expect(boot.slowHidden()).toBe(false);
        expect(boot.message()).toContain('This is taking longer than usual');
        boot.clickReload();
        expect(boot.reloadCount()).toBe(1);
    });

    it.each([
        ['?obs=1', '/'],
        ['?splash=0', '/'],
        ['', '/obs']
    ])('removes the splash and arms no timer for transparent entry %s %s', (search, pathname) => {
        const boot = runBootScript({ search, pathname });
        expect(boot.splashRemoved()).toBe(true);
        expect(boot.timerDelay()).toBeNull();
    });

    it.each([
        { splashConnected: false },
        { splashHiding: true }
    ])('does not show the hint when React already took the splash down (%o)', (options) => {
        const boot = runBootScript(options);
        boot.fireTimer();
        expect(boot.slowHidden()).toBe(true);
        expect(boot.message()).toBe('');
    });

    it('prefers the in-app language setting over the browser language', () => {
        const boot = runBootScript({ savedLanguage: 'vi', languages: ['en-US'] });
        expect(boot.documentLang()).toBe('vi');
        expect(boot.message()).toBe('');
        expect(boot.reloadLabel()).toBe('Tải lại');
        boot.fireTimer();
        expect(boot.message()).toContain('Tải hơi lâu');
    });

    it.each([
        [['zh-CN'], 'zh-CN', '刷新重试'],
        [['zh-TW'], 'zh-TW', '重新整理重試'],
        [['zh-HK'], 'zh-TW', '重新整理重試'],
        [['zh-Hant'], 'zh-TW', '重新整理重試'],
        [['id-ID'], 'in', 'Muat ulang'],
        [['vi-VN'], 'vi', 'Tải lại'],
        [['fr-FR'], 'en', 'Reload']
    ])('maps browser language %j to %s copy and html lang when following the system', (languages, lang, label) => {
        const boot = runBootScript({ savedLanguage: 'system', languages });
        expect(boot.documentLang()).toBe(lang);
        expect(boot.reloadLabel()).toBe(label);
        expect(boot.message()).toBe('');
        boot.fireTimer();
        expect(boot.message()).not.toBe('');
    });

    it('falls back to the browser language when storage is unavailable', () => {
        const boot = runBootScript({ storageThrows: true, languages: ['zh-CN'] });
        expect(boot.documentLang()).toBe('zh-CN');
        expect(boot.reloadLabel()).toBe('刷新重试');
        expect(boot.message()).toBe('');
        boot.fireTimer();
        expect(boot.message()).toContain('加载有点慢');
    });
});
