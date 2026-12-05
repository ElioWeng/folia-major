import { afterEach, describe, expect, it } from 'vitest';
import { openLinkPasteTarget, resolveLinkPasteTarget } from '@/components/login/linkPasteTarget';
import { useSearchNavigationStore } from '@/stores/useSearchNavigationStore';
import { useSettingsModalStore } from '@/stores/useSettingsModalStore';

// test/unit/login/linkPasteTarget.test.ts
// The link-paste pane's button: where it goes. A panel that names a settings anchor opens the
// settings dialog on that anchor; anything else (no panel, no anchor, an anchor the settings
// do not know) opens the search page on that provider.

const panel = { noteKey: 'login.linkPasteNoteQishui', actionKey: 'login.linkPasteOpenQishui', settingsAnchor: 'qishuiCookie' };

describe('resolveLinkPasteTarget', () => {
    it('sends no panel, or a panel without a settings anchor, to the search page', () => {
        expect(resolveLinkPasteTarget(null)).toEqual({ kind: 'search' });
        expect(resolveLinkPasteTarget(undefined)).toEqual({ kind: 'search' });
        expect(resolveLinkPasteTarget({ noteKey: 'login.linkPasteNote', actionKey: 'login.linkPasteOpen' })).toEqual({ kind: 'search' });
    });

    it('sends a panel with a known settings anchor to that anchor', () => {
        expect(resolveLinkPasteTarget(panel)).toEqual({ kind: 'settings-anchor', anchorId: 'qishuiCookie' });
    });

    it('sends a panel with an unknown anchor to the search page, not nowhere', () => {
        expect(resolveLinkPasteTarget({ ...panel, settingsAnchor: 'no-such-anchor' })).toEqual({ kind: 'search' });
    });

    it('does not mistake prototype property names for known anchors', () => {
        expect(resolveLinkPasteTarget({ ...panel, settingsAnchor: 'toString' })).toEqual({ kind: 'search' });
        expect(resolveLinkPasteTarget({ ...panel, settingsAnchor: 'constructor' })).toEqual({ kind: 'search' });
        expect(resolveLinkPasteTarget({ ...panel, settingsAnchor: 'hasOwnProperty' })).toEqual({ kind: 'search' });
    });
});

describe('openLinkPasteTarget', () => {
    afterEach(() => {
        useSettingsModalStore.getState().closeSettings();
        useSearchNavigationStore.setState({ isSearchOpen: false });
    });

    it('opens the settings dialog on the anchor the panel names, and leaves the search page shut', () => {
        openLinkPasteTarget('qishui', panel);
        const settings = useSettingsModalStore.getState().settingsModalState;
        expect(settings.isOpen).toBe(true);
        expect(settings.initialTab).toBe('options');
        expect(settings.initialSubview).toBe('integration');
        expect(settings.initialAnchor?.id).toBe('qishuiCookie');
        expect(useSearchNavigationStore.getState().isSearchOpen).toBe(false);
    });

    it('opens the search page on that provider when the panel names no anchor', () => {
        openLinkPasteTarget('appleMusic', null);
        expect(useSettingsModalStore.getState().settingsModalState.isOpen).toBe(false);
        const search = useSearchNavigationStore.getState();
        expect(search.isSearchOpen).toBe(true);
        expect(search.searchSourceTab).toBe('appleMusic');
    });
});
