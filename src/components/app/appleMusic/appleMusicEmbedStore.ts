import { create } from 'zustand';
import type { AppleMusicEmbedErrorCode, AppleMusicEmbedTarget } from '../../../services/onlineMusic/appleMusic/appleMusicEmbed';
import type { AppleMusicLyricsResolution } from '../../../services/onlineMusic/appleMusic/appleMusicLyrics';

// src/components/app/appleMusic/appleMusicEmbedStore.ts
// The pasted link and the player it loaded, kept here instead of in the search
// page's local state: opening the fullscreen player unmounts the search page,
// and coming back must find the panel as it was left instead of an empty paste
// box. In-memory only, so a reload starts empty the way a fresh search does;
// the X button still clears it on purpose.
//
// The lyrics resolution for a link is remembered here too, by link: the same
// unmount would otherwise resolve the link all over again and flash the
// panel's loading line on every return. A retry still asks again and replaces
// what is remembered.

/** The link a lyrics resolution was found for: the parts the resolution depends on. */
export const appleMusicLyricsResolutionKey = (target: AppleMusicEmbedTarget): string =>
    [target.kind, target.id, target.trackId ?? '', target.slug ?? '', target.storefront].join('|');

interface AppleMusicEmbedState {
    input: string;
    target: AppleMusicEmbedTarget | null;
    errorCode: AppleMusicEmbedErrorCode | null;
    openFailed: boolean;
    /** Lyrics resolutions remembered by link, so a remount reuses them instead of resolving again. */
    lyricsResolutions: Record<string, AppleMusicLyricsResolution>;
    setInput: (value: string) => void;
    setLoaded: (target: AppleMusicEmbedTarget | null, errorCode: AppleMusicEmbedErrorCode | null) => void;
    setOpenFailed: (failed: boolean) => void;
    setLyricsResolution: (key: string, resolution: AppleMusicLyricsResolution) => void;
    clear: () => void;
}

export const useAppleMusicEmbedStore = create<AppleMusicEmbedState>()((set) => ({
    input: '',
    target: null,
    errorCode: null,
    openFailed: false,
    lyricsResolutions: {},
    setInput: (value) => set({ input: value }),
    setLoaded: (target, errorCode) => set({ target, errorCode }),
    setOpenFailed: (failed) => set({ openFailed: failed }),
    setLyricsResolution: (key, resolution) => set((state) => ({ lyricsResolutions: { ...state.lyricsResolutions, [key]: resolution } })),
    clear: () => set({ input: '', target: null, errorCode: null, openFailed: false, lyricsResolutions: {} }),
}));
