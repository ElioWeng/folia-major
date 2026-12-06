// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderAccountSummary } from '@/types/onlineMusic';

vi.mock('@/services/onlineMusic/omni', () => ({
    omni: { getProviderLabel: (id: string) => id, getLoginForm: () => null },
}));
vi.mock('@/components/modal/settings/kit/motion', async original => ({ ...(await original() as object), useKitReducedMotion: () => false }));
vi.mock('@/components/login/PlatformMark', () => ({
    AccountPicture: () => React.createElement('i', { 'data-picture': 'account' }),
    PlatformMark: () => React.createElement('i', { 'data-picture': 'mark' }),
    platformMarkOf: () => null,
}));
// The window chrome is stubbed out: only the message it is given is drawn.
vi.mock('@/components/login/window/LoginWindow', () => ({
    default: (props: { message?: React.ReactNode }) => React.createElement('div', null, props.message),
}));
vi.mock('@/components/login/done/LoginDone', async original => ({
    ...(await original() as object),
    loginDoneColours: () => null,
    useLoginDone: () => ({ current: {} }),
}));

import i18n from '@/i18n/config';
import LoginScreen from '@/components/login/window/LoginScreen';

// test/unit/login/loginLinkPastePane.test.ts
// The sign-in window's link-paste pane, drawn in jsdom: a row that needs no sign-in shows the
// paste-link note and a button that jumps to the search page; it never shows a sign-in method.
// A platform that declared its own pane shows its own note and button instead of the shared copy.
// A platform that declared only a status line shows just the title and the status: no note, no button.

const row = (providerId: string, extra: Partial<ProviderAccountSummary> = {}): ProviderAccountSummary => ({
    providerId, shortName: providerId, displayName: providerId, availability: { configured: true }, status: 'anonymous', user: null, collections: [], ...extra,
});

describe('the sign-in window\'s link-paste pane', () => {
    let root: Root;
    let place: HTMLElement;
    const draw = (element: React.ReactElement): void => act(() => root.render(element));

    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        (globalThis as { CSS?: unknown }).CSS ??= { escape: (text: string) => text };
        Element.prototype.scrollIntoView ??= () => { };
        place = document.body.appendChild(document.createElement('div'));
        root = createRoot(place);
    });
    afterEach(() => {
        act(() => root.unmount());
        place.remove();
        vi.unstubAllGlobals();
    });

    it('shows the paste-link note and the jump button, and no sign-in method', () => {
        const onOpenLinkPaste = vi.fn();
        const rows = [row('paste', { linkPaste: true, availability: { configured: false, reason: 'runtime-unavailable' } })];
        draw(React.createElement(LoginScreen, {
            isOpen: true, onClose: () => { }, rows, activeProviderId: 'netease',
            chosen: { providerId: 'paste', lead: 'link-paste' },
            login: null, onChoose: () => { }, onStart: () => { }, onSubmitForm: async () => { throw new Error('no form'); },
            onSelectMethod: () => { }, onReopenBrowser: () => { }, onRestartService: () => { }, onSwitch: () => { }, onSignOut: () => { },
            onSync: () => { }, buildReport: async () => '', onOpenLinkPaste,
        }));
        expect(place.textContent).toContain(i18n.t('login.linkPasteNote'));
        expect(place.textContent).not.toContain(i18n.t('login.appleMusicLoginNotOpen'));
        const buttons = [...place.querySelectorAll('button')];
        expect(buttons).toHaveLength(1);
        expect(buttons[0]?.textContent).toContain(i18n.t('login.linkPasteOpen'));
        act(() => { buttons[0]?.click(); });
        expect(onOpenLinkPaste).toHaveBeenCalledTimes(1);
        // No sign-in method UI: no QR code, no browser button, no form.
        expect(place.querySelector('img')).toBeNull();
        expect(place.querySelector('input')).toBeNull();
    });

    it('shows the panel’s status line above the note when it declared one, and still the note and the button', () => {
        const onOpenLinkPaste = vi.fn();
        const rows = [row('paste', { linkPaste: true, availability: { configured: false, reason: 'runtime-unavailable' } })];
        draw(React.createElement(LoginScreen, {
            isOpen: true, onClose: () => { }, rows, activeProviderId: 'netease',
            chosen: { providerId: 'paste', lead: 'link-paste' },
            login: null, onChoose: () => { }, onStart: () => { }, onSubmitForm: async () => { throw new Error('no form'); },
            onSelectMethod: () => { }, onReopenBrowser: () => { }, onRestartService: () => { }, onSwitch: () => { }, onSignOut: () => { },
            onSync: () => { }, buildReport: async () => '', onOpenLinkPaste,
            linkPastePanel: { noteKey: 'login.linkPasteNote', actionKey: 'login.linkPasteOpen', statusKey: 'login.appleMusicLoginNotOpen' },
        }));
        const status = i18n.t('login.appleMusicLoginNotOpen');
        const note = i18n.t('login.linkPasteNote');
        expect(place.textContent).toContain(status);
        expect(place.textContent).toContain(note);
        expect(place.textContent!.indexOf(status)).toBeLessThan(place.textContent!.indexOf(note));
        const buttons = [...place.querySelectorAll('button')];
        expect(buttons).toHaveLength(1);
        expect(buttons[0]?.textContent).toContain(i18n.t('login.linkPasteOpen'));
        act(() => { buttons[0]?.click(); });
        expect(onOpenLinkPaste).toHaveBeenCalledTimes(1);
    });

    it('shows only the title and the status line when the panel declared nothing else, and no button', () => {
        const rows = [row('paste', { linkPaste: true, availability: { configured: false, reason: 'runtime-unavailable' } })];
        draw(React.createElement(LoginScreen, {
            isOpen: true, onClose: () => { }, rows, activeProviderId: 'netease',
            chosen: { providerId: 'paste', lead: 'link-paste' },
            login: null, onChoose: () => { }, onStart: () => { }, onSubmitForm: async () => { throw new Error('no form'); },
            onSelectMethod: () => { }, onReopenBrowser: () => { }, onRestartService: () => { }, onSwitch: () => { }, onSignOut: () => { },
            onSync: () => { }, buildReport: async () => '', onOpenLinkPaste: () => { },
            linkPastePanel: { statusKey: 'login.appleMusicLoginNotOpen' },
        }));
        expect(place.textContent).toContain(i18n.t('login.appleMusicLoginNotOpen'));
        expect(place.textContent).not.toContain(i18n.t('login.linkPasteNote'));
        expect(place.querySelectorAll('button')).toHaveLength(0);
    });

    it('shows the platform’s own note and button when it declared a link-paste panel, not the shared copy', () => {
        const onOpenLinkPaste = vi.fn();
        const rows = [row('qishui', { linkPaste: true, availability: { configured: false, reason: 'runtime-unavailable' } })];
        draw(React.createElement(LoginScreen, {
            isOpen: true, onClose: () => { }, rows, activeProviderId: 'netease',
            chosen: { providerId: 'qishui', lead: 'link-paste' },
            login: null, onChoose: () => { }, onStart: () => { }, onSubmitForm: async () => { throw new Error('no form'); },
            onSelectMethod: () => { }, onReopenBrowser: () => { }, onRestartService: () => { }, onSwitch: () => { }, onSignOut: () => { },
            onSync: () => { }, buildReport: async () => '', onOpenLinkPaste,
            linkPastePanel: { noteKey: 'login.linkPasteNoteQishui', actionKey: 'login.linkPasteOpenQishui', settingsAnchor: 'qishuiCookie' },
        }));
        expect(place.textContent).toContain(i18n.t('login.linkPasteNoteQishui'));
        expect(place.textContent).not.toContain(i18n.t('login.linkPasteNote'));
        const buttons = [...place.querySelectorAll('button')];
        expect(buttons).toHaveLength(1);
        expect(buttons[0]?.textContent).toContain(i18n.t('login.linkPasteOpenQishui'));
        act(() => { buttons[0]?.click(); });
        expect(onOpenLinkPaste).toHaveBeenCalledTimes(1);
    });

    it('shows the bound note and the manage button when the panel says the Cookie is bound, not the binding prompt', () => {
        const onOpenLinkPaste = vi.fn();
        const rows = [row('qishui', { linkPaste: true, availability: { configured: false, reason: 'runtime-unavailable' } })];
        draw(React.createElement(LoginScreen, {
            isOpen: true, onClose: () => { }, rows, activeProviderId: 'netease',
            chosen: { providerId: 'qishui', lead: 'link-paste' },
            login: null, onChoose: () => { }, onStart: () => { }, onSubmitForm: async () => { throw new Error('no form'); },
            onSelectMethod: () => { }, onReopenBrowser: () => { }, onRestartService: () => { }, onSwitch: () => { }, onSignOut: () => { },
            onSync: () => { }, buildReport: async () => '', onOpenLinkPaste,
            linkPastePanel: {
                noteKey: 'login.linkPasteNoteQishui', actionKey: 'login.linkPasteOpenQishui', settingsAnchor: 'qishuiCookie',
                bound: { noteKey: 'login.linkPasteBoundQishui', actionKey: 'login.linkPasteManageQishui', mask: '••••d455' },
            },
        }));
        expect(place.textContent).toContain(i18n.t('login.linkPasteBoundQishui', { mask: '••••d455' }));
        expect(place.textContent).not.toContain(i18n.t('login.linkPasteNoteQishui'));
        const buttons = [...place.querySelectorAll('button')];
        expect(buttons).toHaveLength(1);
        expect(buttons[0]?.textContent).toContain(i18n.t('login.linkPasteManageQishui'));
        act(() => { buttons[0]?.click(); });
        expect(onOpenLinkPaste).toHaveBeenCalledTimes(1);
    });
});
