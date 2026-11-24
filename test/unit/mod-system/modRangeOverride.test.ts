import { createRequire } from 'module';
import { describe, expect, it } from 'vitest';

// test/unit/mod-system/modRangeOverride.test.ts
// The mod market plan: a mod whose `folia` range only ran out above stops at 'host-range-expired'
// instead of 'host-version-mismatch', and loads once the user lets it through in a native dialog.
// Only the classifier is tested here: the loader-level flow (allow/revoke/uninstall through the
// main process) needs test/unit/mod-system/loaderHarness.ts, which this checkout (Folium 1.8)
// does not have — upstream's loader harness came with Folium 2.0.

const require = createRequire(import.meta.url);
const { classifyHostRange } = require('../../../electron/modSystem/manifest.cjs') as { classifyHostRange: (version: string | null, range: string) => string };

describe('classifyHostRange', () => {
    it.each([
        ['0.8.0', '>=0.7.0', 'ok'],
        ['0.8.0', '*', 'ok'],
        ['0.8.0', '>=0.7.0 <0.8.0', 'expired'],
        ['0.8.0', '<=0.7.29', 'expired'],
        ['1.0.0', '^0.7.0', 'expired'],
        ['0.8.0', '0.7.29', 'too-old'],
        ['0.8.0', '=0.7.29', 'too-old'],
        ['0.7.29', '0.7.29', 'ok'],
        ['0.7.20', '>=0.7.29', 'too-old'],
        ['0.7.20', '>=0.7.29 <0.8.0', 'too-old'],
        ['0.7.29', '>0.7.29', 'too-old'],
        ['0.6.0', '^0.7.0', 'too-old'],
        ['0.7.0', '0.7.29', 'too-old'],
        ['0.8.0', 'latest', 'invalid'],
        ['0.8.0', '', 'invalid'],
        [null, '>=0.7.0', 'invalid'],
        // A Cielo or release-candidate build counts as its base version.
        ['0.7.29-alpha.1795177495', '>=0.7.20 <0.8.0', 'ok'],
        ['0.8.0-rc.2', '>=0.7.0 <0.8.0', 'expired'],
        ['0.7.29+build.7', '>=0.7.29', 'ok'],
        ['0.7.29-', '>=0.7.0', 'invalid'],
    ])('Folia %s against "%s" is %s', (version, range, state) => {
        expect(classifyHostRange(version, range)).toBe(state);
    });
});
