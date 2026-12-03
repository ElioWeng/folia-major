import { describe, expect, it, vi } from 'vitest';
import { searchCommands } from '../../../src/components/command-palette/commands/searchCommands';
import type { CommandPaletteContext } from '../../../src/components/command-palette/types';

// test/unit/command-palette/searchCommands.test.ts
// The search commands: against a link-paste source (Apple Music) they do not submit a keyword
// search and do not navigate — the palette stays open with a hint to paste the link on the
// search page; against a keyword source they submit and navigate as before.

const searchCurrent = searchCommands.find(command => command.id === 'search-current')!;

const contextFor = (sourceTab: string) => {
    const submitSearch = vi.fn(async () => true);
    const navigateToSearch = vi.fn();
    const setStatusMsg = vi.fn();
    const search = {
        currentSearchSourceTab: sourceTab,
        submitSearch,
        navigateToSearch,
        localSongs: [],
        localLibraryCatalog: undefined,
    };
    const shared = {
        t: (_key: string, fallback?: string) => fallback ?? _key,
        setStatusMsg,
    };
    return {
        submitSearch,
        navigateToSearch,
        setStatusMsg,
        context: { search, shared } as unknown as CommandPaletteContext,
    };
};

describe('search-current command', () => {
    it('does not search a link-paste source: it stays put and says to paste the link on the search page', async () => {
        const { submitSearch, navigateToSearch, setStatusMsg, context } = contextFor('appleMusic');
        const didExecute = await searchCurrent.execute('Shape of You', context);
        expect(didExecute).toBe(false);
        expect(submitSearch).not.toHaveBeenCalled();
        expect(navigateToSearch).not.toHaveBeenCalled();
        expect(setStatusMsg).toHaveBeenCalledTimes(1);
        expect(setStatusMsg).toHaveBeenCalledWith({
            type: 'info',
            text: 'Paste the link on the search page instead.',
        });
    });

    it('submits and navigates for a keyword source', async () => {
        const { submitSearch, navigateToSearch, setStatusMsg, context } = contextFor('netease');
        const didExecute = await searchCurrent.execute('Shape of You', context);
        expect(didExecute).toBe(true);
        expect(submitSearch).toHaveBeenCalledTimes(1);
        expect(submitSearch).toHaveBeenCalledWith(expect.objectContaining({
            query: 'Shape of You',
            sourceTab: 'netease',
            kind: 'song',
        }));
        expect(navigateToSearch).toHaveBeenCalledTimes(1);
        expect(setStatusMsg).not.toHaveBeenCalled();
    });
});
