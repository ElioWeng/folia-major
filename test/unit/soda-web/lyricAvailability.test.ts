// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLyricMatchSources } from '@/hooks/useLyricMatchSources';
import { isLyricMatchSourceOffered } from '@/utils/lyrics/lyricMatchSources';
import { useOnlineProviderAccountStore } from '@/stores/useOnlineProviderAccountStore';
import type { LyricProviderSource } from '@/types';

// The source is registered but the provider is not configured, so it is never offered,
// in any environment.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => vi.unstubAllGlobals());

describe('Soda Web lyric source runtime availability', () => {
    // The 'desktop with Soda Web IPC' case is a hypothetical probe: no such IPC
    // exists in production, the bridge object only stands in for one.
    it.each([
        { label: 'browser', bridge: undefined },
        { label: 'desktop without Soda Web IPC', bridge: {} },
        { label: 'desktop with Soda Web IPC', bridge: { sodaWebRequest: vi.fn() } },
    ])('never offers manual or automatic matching in $label', ({ bridge }) => {
        vi.stubGlobal('electron', bridge);
        useOnlineProviderAccountStore.setState({ accounts: {} });
        let sources: LyricProviderSource[] = [];
        const Probe = () => { sources = useLyricMatchSources(); return null; };
        const container = document.body.appendChild(document.createElement('div'));
        const root = createRoot(container);
        try {
            act(() => root.render(createElement(Probe)));
            expect(sources).not.toContain('soda-web');
            expect(isLyricMatchSourceOffered('soda-web')).toBe(false);
        } finally {
            act(() => root.unmount());
            container.remove();
        }
    });
});
