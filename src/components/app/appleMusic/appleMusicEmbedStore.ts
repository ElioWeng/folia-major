import { create } from 'zustand';
import type { AppleMusicEmbedErrorCode, AppleMusicEmbedTarget } from '../../../services/onlineMusic/appleMusic/appleMusicEmbed';

// src/components/app/appleMusic/appleMusicEmbedStore.ts
// The pasted link and the player it loaded, kept here instead of in the search
// page's local state: opening the fullscreen player unmounts the search page,
// and coming back must find the panel as it was left instead of an empty paste
// box. In-memory only, so a reload starts empty the way a fresh search does;
// the X button still clears it on purpose.

interface AppleMusicEmbedState {
    input: string;
    target: AppleMusicEmbedTarget | null;
    errorCode: AppleMusicEmbedErrorCode | null;
    openFailed: boolean;
    setInput: (value: string) => void;
    setLoaded: (target: AppleMusicEmbedTarget | null, errorCode: AppleMusicEmbedErrorCode | null) => void;
    setOpenFailed: (failed: boolean) => void;
    clear: () => void;
}

export const useAppleMusicEmbedStore = create<AppleMusicEmbedState>()((set) => ({
    input: '',
    target: null,
    errorCode: null,
    openFailed: false,
    setInput: (value) => set({ input: value }),
    setLoaded: (target, errorCode) => set({ target, errorCode }),
    setOpenFailed: (failed) => set({ openFailed: failed }),
    clear: () => set({ input: '', target: null, errorCode: null, openFailed: false }),
}));
