// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useAppleMusicEmbed } from '@/components/app/appleMusic/useAppleMusicEmbed';
import { appleMusicLyricsResolutionKey, useAppleMusicEmbedStore } from '@/components/app/appleMusic/appleMusicEmbedStore';

// test/unit/appleMusic/appleMusicEmbedState.test.ts
// The pasted link and the player it loaded live in the embed store, not in the
// search page's local state: unmounting the search page (opening the fullscreen
// player does that) and mounting it again must find the panel as it was left,
// and only the X button clears it. A lyrics resolution remembered for a link
// survives the same round trip and is dropped by the same clear.

const LINK = 'https://music.apple.com/hk/album/%E6%B3%A1%E6%B2%AB/6775778892?i=6775779188';

describe('the Apple Music embed state', () => {
    let root: Root | null;
    let place: HTMLElement;
    let controls: ReturnType<typeof useAppleMusicEmbed> | null;

    const Probe = () => {
        controls = useAppleMusicEmbed();
        return null;
    };
    const draw = () => {
        act(() => {
            root!.render(React.createElement(Probe));
        });
    };
    const submit = (value: string) => {
        act(() => {
            controls!.handleInputChange(value);
        });
        act(() => {
            controls!.handleSubmit({ preventDefault: () => {} } as React.SyntheticEvent);
        });
    };

    beforeEach(() => {
        place = document.createElement('div');
        document.body.appendChild(place);
        root = createRoot(place);
        useAppleMusicEmbedStore.setState({ input: '', target: null, errorCode: null, openFailed: false, lyricsResolutions: {} });
    });

    afterEach(() => {
        if (root) {
            act(() => root!.unmount());
            root = null;
        }
        place.remove();
        controls = null;
        useAppleMusicEmbedStore.setState({ input: '', target: null, errorCode: null, openFailed: false, lyricsResolutions: {} });
    });

    it('keeps the pasted link and its player across an unmount and a remount', () => {
        draw();
        submit(LINK);
        expect(controls!.input).toBe(LINK);
        expect(controls!.target).not.toBeNull();
        expect(controls!.target!.trackId).toBe('6775779188');
        expect(controls!.errorCode).toBeNull();

        act(() => root!.unmount());
        root = createRoot(place);
        draw();
        expect(controls!.input).toBe(LINK);
        expect(controls!.target).not.toBeNull();
        expect(controls!.target!.trackId).toBe('6775779188');
        expect(controls!.errorCode).toBeNull();
    });

    it('keeps an invalid link’s error across an unmount and a remount', () => {
        draw();
        submit('https://example.com/not-a-song');
        expect(controls!.target).toBeNull();
        expect(controls!.errorCode).not.toBeNull();

        act(() => root!.unmount());
        root = createRoot(place);
        draw();
        expect(controls!.input).toBe('https://example.com/not-a-song');
        expect(controls!.target).toBeNull();
        expect(controls!.errorCode).not.toBeNull();
    });

    it('clears everything only when asked to', () => {
        draw();
        submit(LINK);
        expect(controls!.target).not.toBeNull();
        act(() => {
            controls!.handleClear();
        });
        expect(controls!.input).toBe('');
        expect(controls!.target).toBeNull();
        expect(controls!.errorCode).toBeNull();

        act(() => root!.unmount());
        root = createRoot(place);
        draw();
        expect(controls!.input).toBe('');
        expect(controls!.target).toBeNull();
    });

    it('keeps a remembered lyrics resolution across a remount and drops it on clear', () => {
        draw();
        submit(LINK);
        const key = appleMusicLyricsResolutionKey(controls!.target!);
        act(() => {
            useAppleMusicEmbedStore.getState().setLyricsResolution(key, { status: 'no-info' });
        });
        expect(useAppleMusicEmbedStore.getState().lyricsResolutions[key]).toEqual({ status: 'no-info' });

        act(() => root!.unmount());
        root = createRoot(place);
        draw();
        expect(useAppleMusicEmbedStore.getState().lyricsResolutions[key]).toEqual({ status: 'no-info' });

        act(() => {
            controls!.handleClear();
        });
        expect(useAppleMusicEmbedStore.getState().lyricsResolutions).toEqual({});
    });
});
