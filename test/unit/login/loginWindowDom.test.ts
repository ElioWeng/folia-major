// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderAccountSummary } from '@/types/onlineMusic';

// test/unit/login/loginWindowDom.test.ts
// Small rules of the sign-in window that live in its components, where the tests of
// loginHostState and loginDoneFrame do not reach: the window tells the animation whether it is
// open; the picture flies only to a switcher that shows the platform that signed in; the switcher
// holds its own picture back only for that platform; the platform gear wheel switches only once
// it settles, by keyboard and by drag alike. The components are drawn in jsdom: frames are
// called by hand with a made-up clock.

const seen = vi.hoisted(() => ({ done: null as null | { playing: boolean; providerId: string | null } }));
// What the mocked omni answers for a row's link-paste panel: set per test, cleared after each.
const linkPastePanels = vi.hoisted(() => ({} as Record<string, { noteKey: string; actionKey: string; settingsAnchor?: string; bound?: { noteKey: string; actionKey: string; mask: string } }>));

vi.mock('@/services/onlineMusic/omni', () => ({
    omni: { getProviderLabel: (id: string) => id, getLoginForm: () => null, getLinkPastePanel: (id: string) => linkPastePanels[id] ?? null },
}));
vi.mock('@/components/modal/settings/kit/motion', async original => ({ ...(await original() as object), useKitReducedMotion: () => false }));
vi.mock('@/components/login/PlatformMark', () => ({
    AccountPicture: () => React.createElement('i', { 'data-picture': 'account' }),
    PlatformMark: () => React.createElement('i', { 'data-picture': 'mark' }),
    platformMarkOf: () => ({ letter: 'P', color: '#888888', onColor: '#ffffff' }),
}));
vi.mock('@/components/login/window/LoginWindow', () => ({ default: () => null }));
vi.mock('@/components/login/done/LoginDone', async original => ({
    ...(await original() as object),
    loginDoneColours: () => null,
    useLoginDone: (given: { playing: boolean; providerId: string | null }) => {
        seen.done = { playing: given.playing, providerId: given.providerId };
        return { current: {} };
    },
}));

import i18n from '@/i18n/config';
import { loginDonePill } from '@/components/login/done/LoginDone';
import { LOGIN_DONE } from '@/components/login/done/loginDoneFrame';
import { useLoginWindowStore } from '@/components/login/loginWindowStore';
import SwitcherPill from '@/components/login/SwitcherPill';
import LoginScreen, { type LoginScreenProps } from '@/components/login/window/LoginScreen';
import PlatformGearWheel from '@/components/login/window/PlatformGearWheel';
import type { LibraryAccountController, LibraryLoginPhase } from '@/library/core/account/account.contract';

const row = (providerId: string, extra: Partial<ProviderAccountSummary> = {}): ProviderAccountSummary => ({
    providerId, shortName: providerId, displayName: providerId, availability: { configured: true }, status: 'anonymous', user: null, collections: [], ...extra,
});
const signedIn = (providerId: string) => row(providerId, { status: 'authenticated', user: { id: 1, nickname: 'someone' } });
// The pill reads the platforms and the one in use from the account controller: one that only shows them.
const accountShowing = (providers: ProviderAccountSummary[], activeProviderId: string): LibraryAccountController => {
    const snapshot = { providers, activeProviderId, login: null, pendingSwitch: null, logout: { providerId: null, status: 'idle' as const }, sync: { providerId: null, status: 'idle' as const }, lastLoginCompletion: null };
    return { getSnapshot: () => snapshot, subscribe: () => () => { } } as unknown as LibraryAccountController;
};

describe('the sign-in window, drawn', () => {
    let root: Root;
    let place: HTMLElement;
    const draw = (element: React.ReactElement): void => act(() => root.render(element));

    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        // jsdom has neither of the two.
        (globalThis as { CSS?: unknown }).CSS ??= { escape: (text: string) => text };
        Element.prototype.scrollIntoView ??= () => { };
        place = document.body.appendChild(document.createElement('div'));
        root = createRoot(place);
        seen.done = null;
    });
    afterEach(() => {
        act(() => root.unmount());
        place.remove();
        vi.unstubAllGlobals();
        useLoginWindowStore.setState({ landing: null });
        for (const key of Object.keys(linkPastePanels)) delete linkPastePanels[key];
    });

    it('tells the animation after a scan to play only while the window is open, and which platform signs in', () => {
        const screen = (isOpen: boolean, phase: LibraryLoginPhase): React.ReactElement => React.createElement(LoginScreen, {
            isOpen, onClose: () => { }, rows: [row('a')], activeProviderId: null, chosen: { providerId: 'a', lead: 'sign-in' },
            login: {
                id: 1, providerId: 'a', phase, methods: [], selectedMethodId: null, inBrowser: false, codeImage: '', startAttempt: 1, startStartedAt: 0, canReopenLoginPage: false,
                failure: null, selfCheck: null, localService: { available: false, failed: false, error: null, restarting: false }, texts: null,
                checksAfterLogin: false,
            },
            onChoose: () => { }, onStart: () => { }, onSubmitForm: async () => ({ sessionId: 0, providerId: 'a', outcome: 'completed' }), onSelectMethod: () => { }, onReopenBrowser: () => { }, onRestartService: () => { },
            onSwitch: () => { }, onSignOut: () => { }, onSync: () => { }, buildReport: async () => '',
        } satisfies LoginScreenProps);
        draw(screen(true, 'scanned'));
        expect(seen.done).toEqual({ playing: true, providerId: 'a' });
        // The window was closed after the scan: the sign-in's state is still "scanned" until the next opening.
        draw(screen(false, 'scanned'));
        expect(seen.done).toEqual({ playing: false, providerId: 'a' });
        draw(screen(true, 'waiting'));
        expect(seen.done?.playing).toBe(false);
    });

    it('the switcher says which platform it shows, and the picture flies only to that one', () => {
        const pill = (active: string): React.ReactElement => React.createElement(SwitcherPill, { account: accountShowing([signedIn('a'), signedIn('b')], active), onBackToPlayer: () => { } });
        expect(loginDonePill('a')).toBeNull();
        draw(pill('a'));
        expect(loginDonePill('a')).toBe(place.querySelector('[data-login-pill]'));
        // Signed in to b, the switch to it declined: the switcher still shows a.
        expect(loginDonePill('b')).toBeNull();
        draw(pill('b'));
        expect(loginDonePill('b')).toBe(place.querySelector('[data-login-pill]'));
        expect(loginDonePill('a')).toBeNull();
    });

    // The real useLoginDone (this file hands the window a stand-in), its frames called by hand with a made-up clock.
    it('the picture flies to a switcher that shows the platform that signed in, to no other, and the window leaves either way', async () => {
        const { useLoginDone } = await vi.importActual<typeof import('@/components/login/done/LoginDone')>('@/components/login/done/LoginDone');
        const frames: FrameRequestCallback[] = [];
        vi.stubGlobal('requestAnimationFrame', (step: FrameRequestCallback) => frames.push(step));
        vi.stubGlobal('cancelAnimationFrame', () => { });
        // jsdom lays nothing out: every element of the animation and the switcher's picture get a box of some size.
        const sized = (): HTMLElement => Object.assign(document.createElement('div'), { getBoundingClientRect: () => ({ left: 10, top: 10, width: 40, height: 40 }) as DOMRect });
        const pill = document.body.appendChild(sized());

        // Signs in to b while the switcher shows `shown`; answers whether the flying picture was drawn when the window was told to leave.
        const flewTo = (shown: string): boolean => {
            pill.dataset.loginPill = shown;
            const drawn = { tile: sized(), flood: sized(), picture: sized(), flight: sized() };
            const onLeave = vi.fn();
            const Player = (): null => {
                const parts = useLoginDone({ playing: true, providerId: 'b', scanned: true, confirmed: true, read: true, onLeave, onEnd: () => { } });
                Object.assign(parts.current, drawn);
                return null;
            };
            draw(React.createElement(Player));
            const start = performance.now();
            // One frame after the colour has left the tile (the window is measured), one after the window is to leave.
            for (const since of [LOGIN_DONE.front + 100, LOGIN_DONE.leave + 100]) frames.shift()!(start + since);
            expect(onLeave).toHaveBeenCalledTimes(1);
            draw(React.createElement('i'));
            frames.length = 0;
            return drawn.flight.style.visibility === 'visible';
        };
        const flew = { shown: flewTo('b'), other: flewTo('a') };
        pill.remove();
        // The other: signed in to b, the switch to it declined, the switcher still shows a.
        expect(flew).toEqual({ shown: true, other: false });
    });

    it('the switcher holds its picture back only while the picture of the platform it shows is on its way', () => {
        draw(React.createElement(SwitcherPill, { account: accountShowing([signedIn('a'), signedIn('b')], 'a'), onBackToPlayer: () => { } }));
        const picture = place.querySelector<HTMLElement>('[data-login-pill]')!;
        expect(picture.style.opacity).toBe('');
        act(() => useLoginWindowStore.setState({ landing: 'b' }));
        expect(picture.style.opacity).toBe('');
        act(() => useLoginWindowStore.setState({ landing: 'a' }));
        expect(picture.style.opacity).toBe('0');
        act(() => useLoginWindowStore.setState({ landing: null }));
        expect(picture.style.opacity).toBe('');
    });

    // The gear wheel: a key or a drag turns it, and the platform switches only when the
    // settle animation lands — never mid-turn, so no sign-in starts for platforms passed by.
    const gearFrames = (): { run: (now: number) => void } => {
        const frames = new Map<number, FrameRequestCallback>();
        let nextId = 1;
        vi.stubGlobal('requestAnimationFrame', (step: FrameRequestCallback) => {
            const id = nextId;
            nextId += 1;
            frames.set(id, step);
            return id;
        });
        vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
        return {
            run: now => act(() => {
                const due = [...frames.values()];
                frames.clear();
                due.forEach(step => step(now));
            }),
        };
    };

    it('the gear wheel switches by arrow key only once it settles, skipping off platforms', () => {
        const { run } = gearFrames();
        let now = performance.now();
        const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
        try {
            const onChoose = vi.fn();
            const rows = [row('a'), row('b', { availability: { configured: false } }), row('c')];
            draw(React.createElement(PlatformGearWheel, { rows, chosenId: 'a', onChoose }));
            const list = place.querySelector<HTMLElement>('[role="listbox"]')!;
            expect(list.getAttribute('aria-activedescendant')).toBe('login-row-a');
            act(() => { list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); });
            // Mid-turn (b is off, so it turns toward c): nothing chosen yet.
            now += 100;
            run(now);
            expect(onChoose).not.toHaveBeenCalled();
            now += 500;
            run(now);
            expect(onChoose).toHaveBeenCalledTimes(1);
            expect(onChoose.mock.calls[0][0].providerId).toBe('c');
        } finally {
            clock.mockRestore();
        }
    });

    it('dragging the gear wheel chooses nothing until release and settle', () => {
        const { run } = gearFrames();
        let now = performance.now();
        const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
        try {
            const onChoose = vi.fn();
            draw(React.createElement(PlatformGearWheel, { rows: [row('a'), row('b'), row('c')], chosenId: 'a', onChoose }));
            const list = place.querySelector<HTMLElement>('[role="listbox"]')!;
            const pointer = (type: string, clientY: number): Event => {
                const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
                Object.assign(event, { pointerId: 1, pointerType: 'touch' });
                return event;
            };
            act(() => { list.dispatchEvent(pointer('pointerdown', 300)); });
            now += 50;
            // Most of an item up: b is nearest the middle, but not settled.
            act(() => { list.dispatchEvent(pointer('pointermove', 260)); });
            expect(onChoose).not.toHaveBeenCalled();
            now += 300;
            act(() => { list.dispatchEvent(pointer('pointerup', 260)); });
            expect(onChoose).not.toHaveBeenCalled();
            now += 500;
            run(now);
            expect(onChoose).toHaveBeenCalledTimes(1);
            expect(onChoose.mock.calls[0][0].providerId).toBe('b');
        } finally {
            clock.mockRestore();
        }
    });

    it('Enter mid-settle does not choose at once: it lands first, then chooses', () => {
        const { run } = gearFrames();
        let now = performance.now();
        const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
        try {
            const onChoose = vi.fn();
            draw(React.createElement(PlatformGearWheel, { rows: [row('a'), row('b'), row('c')], chosenId: 'a', onChoose }));
            const list = place.querySelector<HTMLElement>('[role="listbox"]')!;
            const key = (name: string) => act(() => { list.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); });
            key('ArrowDown');
            now += 100;
            run(now);
            // Still turning toward b: Enter must not fire the sign-in early.
            key('Enter');
            expect(onChoose).not.toHaveBeenCalled();
            now += 600;
            run(now);
            run(now + 600);
            expect(onChoose).toHaveBeenCalledTimes(1);
            expect(onChoose.mock.calls[0][0].providerId).toBe('b');
        } finally {
            clock.mockRestore();
        }
    });

    it('tapping the chosen platform mid-settle rolls back to centre before re-choosing', () => {
        const { run } = gearFrames();
        let now = performance.now();
        const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
        try {
            const onChoose = vi.fn();
            draw(React.createElement(PlatformGearWheel, { rows: [row('a'), row('b'), row('c')], chosenId: 'a', onChoose }));
            const list = place.querySelector<HTMLElement>('[role="listbox"]')!;
            act(() => { list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); });
            now += 100;
            run(now);
            const pointer = (type: string, clientY: number): Event => {
                const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
                Object.assign(event, { pointerId: 1, pointerType: 'touch' });
                return event;
            };
            // Tap on a: mid-turn it sits above the centre (jsdom box is
            // 0 high, so the centre is clientY 0 and a is at about -42).
            act(() => { list.dispatchEvent(pointer('pointerdown', -42)); });
            expect(document.activeElement).toBe(list);
            act(() => { list.dispatchEvent(pointer('pointerup', -42)); });
            expect(onChoose).not.toHaveBeenCalled();
            now += 600;
            run(now);
            run(now + 600);
            expect(onChoose).toHaveBeenCalledTimes(1);
            expect(onChoose.mock.calls[0][0].providerId).toBe('a');
        } finally {
            clock.mockRestore();
        }
    });

    it('the settle target is a platform, not an index: reordering mid-settle still lands on it', () => {
        const { run } = gearFrames();
        let now = performance.now();
        const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
        try {
            const onChoose = vi.fn();
            const wheel = (rows: ProviderAccountSummary[]) => React.createElement(PlatformGearWheel, { rows, chosenId: 'a', onChoose });
            draw(wheel([row('a'), row('b'), row('c')]));
            const list = place.querySelector<HTMLElement>('[role="listbox"]')!;
            act(() => { list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); });
            // b moves to the front while the wheel turns toward index 1 (now a).
            draw(wheel([row('b'), row('a'), row('c')]));
            now += 600;
            run(now);
            now += 600;
            run(now);
            expect(onChoose).toHaveBeenCalledTimes(1);
            expect(onChoose.mock.calls[0][0].providerId).toBe('b');
        } finally {
            clock.mockRestore();
        }
    });

    it('a target that turns off or vanishes mid-settle rolls back to the chosen platform', () => {
        const { run } = gearFrames();
        let now = performance.now();
        const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
        try {
            for (const rowsAfter of [
                [row('a'), row('b', { availability: { configured: false } }), row('c')],
                [row('a'), row('c')],
            ]) {
                const onChoose = vi.fn();
                const wheel = (rows: ProviderAccountSummary[]) => React.createElement(PlatformGearWheel, { rows, chosenId: 'a', onChoose });
                draw(wheel([row('a'), row('b'), row('c')]));
                const list = place.querySelector<HTMLElement>('[role="listbox"]')!;
                act(() => { list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); });
                draw(wheel(rowsAfter));
                now += 600;
                run(now);
                now += 600;
                run(now);
                expect(onChoose).not.toHaveBeenCalled();
                expect(list.getAttribute('aria-activedescendant')).toBe('login-row-a');
                draw(React.createElement('i'));
            }
        } finally {
            clock.mockRestore();
        }
    });

    it('with every platform off, releasing a drag rests on a whole item, choosing nothing', () => {
        const { run } = gearFrames();
        let now = performance.now();
        const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
        try {
            const onChoose = vi.fn();
            const off = (id: string) => row(id, { availability: { configured: false } });
            draw(React.createElement(PlatformGearWheel, { rows: [off('a'), off('b'), off('c')], chosenId: null, onChoose }));
            const list = place.querySelector<HTMLElement>('[role="listbox"]')!;
            const pointer = (type: string, clientY: number): Event => {
                const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
                Object.assign(event, { pointerId: 1, pointerType: 'touch' });
                return event;
            };
            act(() => { list.dispatchEvent(pointer('pointerdown', 300)); });
            now += 50;
            act(() => { list.dispatchEvent(pointer('pointermove', 260)); });
            now += 300;
            act(() => { list.dispatchEvent(pointer('pointerup', 260)); });
            now += 600;
            run(now);
            expect(onChoose).not.toHaveBeenCalled();
            // Rested on b's whole slot (translateY 0), not half an item off.
            expect(place.querySelector<HTMLElement>('[data-row="b"]')!.style.transform).toContain('translateY(0px)');
        } finally {
            clock.mockRestore();
        }
    });

    it('a key press cancels the wheel settle timer; wheel at the end lets scrolling through', async () => {
        const { run } = gearFrames();
        let now = performance.now();
        const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
        try {
            const onChoose = vi.fn();
            draw(React.createElement(PlatformGearWheel, { rows: [row('a'), row('b'), row('c')], chosenId: 'a', onChoose }));
            const list = place.querySelector<HTMLElement>('[role="listbox"]')!;
            const wheel = (deltaY: number): boolean => {
                const event = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true });
                act(() => { list.dispatchEvent(event); });
                return event.defaultPrevented;
            };
            // At the top already: scrolling further up is the window's, not the wheel's.
            expect(wheel(-56)).toBe(false);
            expect(wheel(56)).toBe(true);
            // Enter before the 150ms timer: settles and chooses once; the
            // timer must not fire afterwards and choose again.
            act(() => { list.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
            expect(onChoose).not.toHaveBeenCalled();
            now += 600;
            run(now);
            expect(onChoose).toHaveBeenCalledTimes(1);
            expect(onChoose.mock.calls[0][0].providerId).toBe('b');
            await new Promise(resolve => setTimeout(resolve, 220));
            now += 600;
            run(now);
            expect(onChoose).toHaveBeenCalledTimes(1);
        } finally {
            clock.mockRestore();
        }
    });

    it('IME composition keys do not switch platforms', () => {
        const onChoose = vi.fn();
        draw(React.createElement(PlatformGearWheel, { rows: [row('a'), row('b')], chosenId: 'a', onChoose }));
        const list = place.querySelector<HTMLElement>('[role="listbox"]')!;
        act(() => { list.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true })); });
        expect(onChoose).not.toHaveBeenCalled();
    });

    it('the link-paste row says bound when the panel says so, and no sign-in needed when it does not', () => {
        const column = (): React.ReactElement => React.createElement(PlatformGearWheel, {
            rows: [row('paste', { linkPaste: true, availability: { configured: false, reason: 'runtime-unavailable' } })],
            chosenId: 'paste', onChoose: () => { },
        });
        draw(column());
        expect(place.textContent).toContain(i18n.t('home.providerNoAccount'));
        expect(place.textContent).not.toContain(i18n.t('login.rowLinkPasteBound'));
        expect(place.querySelector('[data-row="paste"]')?.getAttribute('aria-label')).toBeNull();
        // The panel is asked again on every draw: binding after the window opened is seen on the next draw.
        linkPastePanels['paste'] = {
            noteKey: 'login.linkPasteNoteQishui', actionKey: 'login.linkPasteOpenQishui', settingsAnchor: 'qishuiCookie',
            bound: { noteKey: 'login.linkPasteBoundQishui', actionKey: 'login.linkPasteManageQishui', mask: '••••d455' },
        };
        draw(column());
        expect(place.textContent).toContain(i18n.t('login.rowLinkPasteBound'));
        expect(place.textContent).not.toContain(i18n.t('home.providerNoAccount'));
        expect(place.querySelector('[data-row="paste"]')?.getAttribute('aria-label')).toContain(i18n.t('login.rowLinkPasteBound'));
    });
});
