// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { isCommandPaletteCommandEnabled } from '@/components/command-palette/commandRegistry';
import { modsCommands } from '@/components/command-palette/commands/modsCommands';

// test/unit/command-palette/modsCommandsPlatform.test.ts
// The mods commands open the desktop-only mods window, so they are electron-only like the
// other two mods commands already were. In a browser (no window.electron) none of them may
// show up in the palette, even with the mod system switch on.
describe('mods commands are electron-only', () => {
    it('declares platform electron on all three', () => {
        expect(modsCommands.map(command => command.id)).toEqual(['mods', 'mods-market', 'mods-check-updates']);
        for (const command of modsCommands) {
            expect(command.platform).toEqual(['electron']);
        }
    });

    it('hides all three from the web palette', () => {
        expect((window as unknown as { electron?: unknown }).electron).toBeUndefined();
        // No context: the mods commands' own isAvailable defaults to true without one, so only
        // the platform gate can hide them here — exactly what this pins.
        for (const command of modsCommands) {
            expect(isCommandPaletteCommandEnabled(command)).toBe(false);
        }
    });
});
