// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import zhCN from '../../src/i18n/locales/zh-CN';
import { NewFeaturesIntro } from '../../src/components/modal/NewFeaturesIntro';
import { RELEASE_HISTORY } from '../../src/components/modal/newFeaturesRelease';

// test/unit/newFeaturesIntro.test.ts
// The release notes dialog lists every version that has notes, newest first, all sections expanded.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const lookup = (tree: unknown, path: string): unknown => path.split('.').reduce<unknown>(
    (node, segment) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[segment] : undefined),
    tree,
);

beforeAll(async () => {
    await i18n.use(initReactI18next).init({
        lng: 'zh-CN',
        fallbackLng: false,
        resources: { 'zh-CN': { translation: zhCN } },
        interpolation: { escapeValue: false },
    });
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
});

describe('NewFeaturesIntro', () => {
    it('renders every version heading in newest-first order with its localized text', async () => {
        await act(async () => root.render(createElement(NewFeaturesIntro)));
        const headings = [...container.querySelectorAll('[data-testid="release-history-entry"] > h3')].map(heading => heading.textContent);
        expect(headings).toEqual(RELEASE_HISTORY.map(entry => `v${entry.version}`));
        expect(headings).toHaveLength(RELEASE_HISTORY.length);
        // Localized text renders, not raw keys: the newest intro and the oldest first card title.
        const newest = RELEASE_HISTORY[0];
        const oldest = RELEASE_HISTORY[RELEASE_HISTORY.length - 1];
        expect(container.textContent).toContain(String(lookup(zhCN, `${newest.i18nKey}.intro`)));
        expect(container.textContent).toContain(String(lookup(zhCN, `${oldest.i18nKey}.${oldest.features[0].id}.title`)));
        // The major-update tags render with their codenames.
        const tags = [...container.querySelectorAll('[data-testid="release-major-update"]')];
        expect(tags).toHaveLength(7);
        const tagText = tags.map(tag => tag.textContent).join(' ');
        for (const codename of ['Pleiades', 'Spica', 'Sabbat-of-the-witch', 'Sparkle', 'Rainy', 'Fawkes']) {
            expect(tagText).toContain(codename);
        }
        expect(tagText).toContain('Rainy Update SP1');
    });
});
