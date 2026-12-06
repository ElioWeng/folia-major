import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const deleteByProviderMock = vi.hoisted(() => vi.fn(() => Promise.resolve(0)));

// The store drops the provider's cached tracks when a cookie is saved or cleared; the Dexie
// table itself is covered by trackCacheRepository.test.ts, so this file only pins the wiring.
vi.mock('@/services/repositories/trackCacheRepository', () => ({
    deleteCachedTracksByProvider: deleteByProviderMock,
}));

import { omni } from '@/services/onlineMusic/omni';
import { useQishuiCookieStore } from '@/stores/useQishuiCookieStore';

// test/unit/login/linkPasteBound.test.ts
// The link-paste pane a platform declares for the sign-in window says whether its Cookie is
// bound, right now: the declaration is read fresh from storage on every call, so binding in
// Settings and then opening the window shows bound, and signing out and opening it again
// shows the binding prompt. Only a made-up value is ever used here, never a real Cookie.
const COOKIE = 'sessionid=dummy-test-value-for-ui-check';

describe('the link-paste pane says whether the Cookie is bound', () => {
    let values: Map<string, string>;

    beforeEach(() => {
        values = new Map();
        const storage = {
            getItem: (key: string) => values.get(key) ?? null,
            setItem: (key: string, value: string) => values.set(key, value),
            removeItem: (key: string) => { values.delete(key); },
        };
        vi.stubGlobal('localStorage', storage);
        vi.stubGlobal('window', { localStorage: storage });
        useQishuiCookieStore.getState().clearQishuiCookie();
        deleteByProviderMock.mockClear();
    });

    afterEach(() => {
        useQishuiCookieStore.getState().clearQishuiCookie();
        vi.unstubAllGlobals();
    });

    it('declares no bound key while nothing is bound', () => {
        const panel = omni.getLinkPastePanel('qishui');
        expect(panel).toEqual({
            noteKey: 'login.linkPasteNoteQishui',
            actionKey: 'login.linkPasteOpenQishui',
            settingsAnchor: 'qishuiCookie',
        });
        expect(panel && 'bound' in panel).toBe(false);
    });

    it('declares the bound mask once a cookie is saved, and drops it again on sign-out', () => {
        expect(useQishuiCookieStore.getState().saveQishuiCookie(COOKIE)).toBe(true);
        // Binding is read fresh: opening the window after binding in Settings sees it.
        expect(omni.getLinkPastePanel('qishui')).toEqual({
            noteKey: 'login.linkPasteNoteQishui',
            actionKey: 'login.linkPasteOpenQishui',
            settingsAnchor: 'qishuiCookie',
            bound: { noteKey: 'login.linkPasteBoundQishui', actionKey: 'login.linkPasteManageQishui', mask: '••••heck' },
        });
        useQishuiCookieStore.getState().clearQishuiCookie();
        // And signing out is read fresh too: opening the window again is back to the prompt.
        const panel = omni.getLinkPastePanel('qishui');
        expect(panel).toEqual({
            noteKey: 'login.linkPasteNoteQishui',
            actionKey: 'login.linkPasteOpenQishui',
            settingsAnchor: 'qishuiCookie',
        });
        expect(panel && 'bound' in panel).toBe(false);
    });

    it('leaves the other platforms’ declarations alone', () => {
        expect(omni.getLinkPastePanel('appleMusic')).toEqual({
            noteKey: 'login.linkPasteNote',
            actionKey: 'login.linkPasteOpen',
            statusKey: 'login.appleMusicLoginNotOpen',
        });
        expect(omni.getLinkPastePanel('netease')).toBeNull();
    });
});
