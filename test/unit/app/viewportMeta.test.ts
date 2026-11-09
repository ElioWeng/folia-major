import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// test/unit/app/viewportMeta.test.ts
// The viewport meta must carry viewport-fit=cover: without it, iOS Safari
// insets the layout viewport to the safe area in landscape, and the page
// renders with ~47pt black bars (the body background) on both sides.

const indexHtml = readFileSync(fileURLToPath(new URL('../../../index.html', import.meta.url)), 'utf8');

describe('viewport meta', () => {
    it('declares viewport-fit=cover so landscape fills the screen width', () => {
        const meta = indexHtml.match(/<meta name="viewport"[^>]*>/);
        expect(meta).not.toBeNull();
        expect(meta?.[0]).toContain('viewport-fit=cover');
        expect(meta?.[0]).toContain('width=device-width');
    });
});
