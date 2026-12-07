import { describe, expect, it } from 'vitest';
import en from '../../src/i18n/locales/en';
import inLocale from '../../src/i18n/locales/in';
import vi from '../../src/i18n/locales/vi';
import zhCN from '../../src/i18n/locales/zh-CN';
import { RELEASE_HISTORY } from '../../src/components/modal/newFeaturesRelease';
import { USER_GUIDE_AUTO_OPEN_VERSION } from '../../src/components/modal/userGuideContent';

// test/unit/newFeaturesRelease.test.ts
// The release intro reads every card's text by key at render time; a key missing in one locale shows the raw key there.

const LOCALES = { en, in: inLocale, vi, 'zh-CN': zhCN } as Record<string, unknown>;

const lookup = (tree: unknown, path: string): unknown => path.split('.').reduce<unknown>(
    (node, segment) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[segment] : undefined),
    tree,
);

// Every history entry's text must be a non-empty string in every locale.
const expectNonEmptyString = (tree: unknown, key: string): void => {
    const value = lookup(tree, key);
    expect(typeof value, key).toBe('string');
    expect((value as string).length, key).toBeGreaterThan(0);
};

// The card ids a locale carries for a release, in published order — the reverse direction of
// the text check below, so a card left out of the history (rather than a key missing from a
// locale) fails here.
const cardIdsInLocale = (tree: unknown, i18nKey: string): string[] => {
    const release = lookup(tree, i18nKey) as Record<string, unknown> | undefined;
    if (!release || typeof release !== 'object') return [];
    return Object.keys(release).filter(key => {
        const card = release[key] as Record<string, unknown> | undefined;
        return card && typeof card === 'object'
            && typeof card.title === 'string' && typeof card.description === 'string';
    });
};

const semverParts = (version: string): number[] => version.split('.').map(part => Number(part));

const compareSemver = (a: number[], b: number[]): number => {
    for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
        const diff = (a[index] ?? 0) - (b[index] ?? 0);
        if (diff !== 0) return diff;
    }
    return 0;
};

describe('release history', () => {
    it('lists every version that has notes, newest first, starting at the auto-open version', () => {
        expect(RELEASE_HISTORY.length).toBe(25);
        const versions = RELEASE_HISTORY.map(entry => entry.version);
        expect(new Set(versions).size).toBe(versions.length);
        for (let index = 1; index < versions.length; index += 1) {
            expect(
                compareSemver(semverParts(versions[index - 1]), semverParts(versions[index])),
                `${versions[index - 1]} should come before ${versions[index]}`,
            ).toBeGreaterThan(0);
        }
        expect(RELEASE_HISTORY[0].version).toBe(USER_GUIDE_AUTO_OPEN_VERSION);
        expect(RELEASE_HISTORY[0].i18nKey).toBe(`releaseNotes.v${(USER_GUIDE_AUTO_OPEN_VERSION ?? '').replace(/\./g, '_')}`);
    });

    it.each(Object.keys(LOCALES))('has the intro and every card title / description in %s', (locale) => {
        const tree = LOCALES[locale];
        for (const entry of RELEASE_HISTORY) {
            const texts = [
                `${entry.i18nKey}.intro`,
                ...entry.features.flatMap(feature => [
                    `${entry.i18nKey}.${feature.id}.title`,
                    `${entry.i18nKey}.${feature.id}.description`,
                ]),
            ];
            for (const key of texts) {
                expectNonEmptyString(tree, key);
            }
            const ids = entry.features.map(feature => feature.id);
            expect(new Set(ids).size).toBe(ids.length);
            // Reverse direction: the locale must not carry a card the history leaves out.
            expect(cardIdsInLocale(tree, entry.i18nKey), entry.i18nKey).toEqual(ids);
        }
    });

    it.each(Object.keys(LOCALES))('has the major update label in %s whenever a release names one', (locale) => {
        for (const entry of RELEASE_HISTORY) {
            if (!entry.majorUpdate) continue;
            const label = lookup(LOCALES[locale], 'help.majorUpdateLabel');
            expect(label).toEqual(expect.stringContaining('{{codename}}'));
            if (!entry.majorUpdate.servicePack) continue;
            const servicePackLabel = lookup(LOCALES[locale], 'help.servicePackLabel');
            expect(servicePackLabel).toEqual(expect.stringContaining('{{codename}}'));
            expect(servicePackLabel).toEqual(expect.stringContaining('{{servicePack}}'));
        }
    });

    it('names each major update codename in its English intro', () => {
        for (const entry of RELEASE_HISTORY) {
            if (!entry.majorUpdate) continue;
            const intro = lookup(LOCALES.en, `${entry.i18nKey}.intro`);
            expect(typeof intro, entry.i18nKey).toBe('string');
            expect(intro as string).toContain(entry.majorUpdate.codename);
            if (entry.majorUpdate.servicePack) {
                expect(intro as string).toContain(`SP${entry.majorUpdate.servicePack}`);
            }
        }
    });
});
