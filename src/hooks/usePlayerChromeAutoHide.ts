import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import type { PlayerChromeVisibilityMode } from '../types/remoteControl';
import type { PlaybackEntryView } from '../stores/usePlaybackEntryViewStore';
import { isPlayerChromeVisibilityMode, PLAYER_CHROME_VISIBILITY_MODE_STORAGE_KEY, useAppChromeStore } from '../stores/useAppChromeStore';

// src/hooks/usePlayerChromeAutoHide.ts
// Coordinates persisted player-chrome modes with the legacy auto-hide setting.
type UsePlayerChromeAutoHideOptions = {
    autoHidePlayerChrome: boolean;
    initialPlayerChromeHidden: boolean;
    suppressPointerReveal?: boolean;
    setIsPlayerChromeHidden: React.Dispatch<React.SetStateAction<boolean>>;
    setAutoHidePlayerChromePreference: (enabled: boolean) => void;
    onModeChange?: (mode: PlayerChromeVisibilityMode) => void;
    /** Where pressing play lands; only `lyrics` hides the chrome on arrival (see useAppNavigation). */
    playbackEntryView?: PlaybackEntryView;
};

/**
 * Whether a mouse move should bring the player chrome back: only in lyrics fullscreen under the
 * default always-visible mode, where no other listener reveals it (auto-hide already listens,
 * always-hidden is the listener's own choice and stays hidden).
 */
export const shouldRevealChromeOnMouseMove = (
    playbackEntryView: PlaybackEntryView | undefined,
    mode: PlayerChromeVisibilityMode,
    suppressPointerReveal: boolean,
): boolean => (
    playbackEntryView === 'lyrics' && mode === 'always-visible' && !suppressPointerReveal
);

/**
 * The mousemove reveal only writes when the chrome is actually hidden. The listener stays
 * mounted for the whole session while the entry view is lyrics under always-visible, so an
 * unconditional setter would localStorage-write and notify the store on every mouse move
 * (the store setter has no old-value guard). High-frequency callbacks must compare old vs new
 * first — see frontend-runtime-guardrails.
 */
export const revealPlayerChromeIfHidden = (
    isPlayerChromeHidden: boolean,
    setIsPlayerChromeHidden: React.Dispatch<React.SetStateAction<boolean>>,
): void => {
    if (!isPlayerChromeHidden) return;
    setIsPlayerChromeHidden(false);
};

const getNextPlayerChromeVisibilityMode = (mode: PlayerChromeVisibilityMode): PlayerChromeVisibilityMode => {
    if (mode === 'always-hidden') return 'always-visible';
    if (mode === 'always-visible') return 'auto-hide';
    return 'always-hidden';
};

const getInitialPlayerChromeVisibilityMode = (autoHidePlayerChrome: boolean, initialPlayerChromeHidden: boolean): PlayerChromeVisibilityMode => {
    const storedMode = localStorage.getItem(PLAYER_CHROME_VISIBILITY_MODE_STORAGE_KEY);
    if (isPlayerChromeVisibilityMode(storedMode)) {
        return storedMode;
    }

    if (autoHidePlayerChrome) return 'auto-hide';
    return initialPlayerChromeHidden ? 'always-hidden' : 'always-visible';
};

export const usePlayerChromeAutoHide = ({
    autoHidePlayerChrome,
    initialPlayerChromeHidden,
    suppressPointerReveal = false,
    setIsPlayerChromeHidden,
    setAutoHidePlayerChromePreference,
    onModeChange,
    playbackEntryView,
}: UsePlayerChromeAutoHideOptions) => {
    const [playerChromeVisibilityMode, setPlayerChromeVisibilityMode] = useState<PlayerChromeVisibilityMode>(() => (
        getInitialPlayerChromeVisibilityMode(autoHidePlayerChrome, initialPlayerChromeHidden)
    ));
    const playerChromeVisibilityModeRef = useRef(playerChromeVisibilityMode);
    const timeoutIdRef = useRef<number | undefined>(undefined);
    const rafIdRef = useRef<number | undefined>(undefined);
    const isSynchronizingPreferenceRef = useRef(false);
    const hasInitializedPreferenceSyncRef = useRef(false);

    // One path for the cycle button and for a mode picked directly (the remote window's three-way choice).
    const setPlayerChromeVisibilityModeTo = useCallback((nextMode: PlayerChromeVisibilityMode) => {
        if (!isPlayerChromeVisibilityMode(nextMode) || nextMode === playerChromeVisibilityModeRef.current) {
            return;
        }
        const shouldAutoHide = nextMode === 'auto-hide';
        playerChromeVisibilityModeRef.current = nextMode;
        setPlayerChromeVisibilityMode(nextMode);
        if (autoHidePlayerChrome !== shouldAutoHide) {
            isSynchronizingPreferenceRef.current = true;
            setAutoHidePlayerChromePreference(shouldAutoHide);
        }
        onModeChange?.(nextMode);
    }, [autoHidePlayerChrome, onModeChange, setAutoHidePlayerChromePreference]);

    const cyclePlayerChromeVisibilityMode = useCallback(() => {
        setPlayerChromeVisibilityModeTo(getNextPlayerChromeVisibilityMode(playerChromeVisibilityModeRef.current));
    }, [setPlayerChromeVisibilityModeTo]);

    useEffect(() => {
        localStorage.setItem(PLAYER_CHROME_VISIBILITY_MODE_STORAGE_KEY, playerChromeVisibilityMode);
    }, [playerChromeVisibilityMode]);

    useEffect(() => {
        if (!hasInitializedPreferenceSyncRef.current) {
            hasInitializedPreferenceSyncRef.current = true;
            const shouldAutoHide = playerChromeVisibilityModeRef.current === 'auto-hide';
            if (autoHidePlayerChrome !== shouldAutoHide) {
                isSynchronizingPreferenceRef.current = true;
                setAutoHidePlayerChromePreference(shouldAutoHide);
            }
            return;
        }

        if (isSynchronizingPreferenceRef.current) {
            isSynchronizingPreferenceRef.current = false;
            return;
        }

        const nextMode = autoHidePlayerChrome ? 'auto-hide' : 'always-visible';
        playerChromeVisibilityModeRef.current = nextMode;
        setPlayerChromeVisibilityMode(nextMode);
    }, [autoHidePlayerChrome, setAutoHidePlayerChromePreference]);

    useEffect(() => {
        let isThrottled = false;
        let isPointerHeld = false;

        const clearAutoHideTimer = () => {
            window.clearTimeout(timeoutIdRef.current);
            timeoutIdRef.current = undefined;
        };

        const scheduleAutoHide = (delay: number) => {
            clearAutoHideTimer();
            if (isPointerHeld) return;
            timeoutIdRef.current = window.setTimeout(() => {
                timeoutIdRef.current = undefined;
                setIsPlayerChromeHidden(true);
            }, delay);
        };

        const showAndResetTimer = () => {
            setIsPlayerChromeHidden(false);
            scheduleAutoHide(3000);
        };

        const handleMouseOut = (event: MouseEvent) => {
            const hasLeftWindow = !event.relatedTarget || event.clientY <= 0 || event.clientX <= 0
                || event.clientX >= window.innerWidth || event.clientY >= window.innerHeight;
            if (hasLeftWindow) {
                scheduleAutoHide(300);
            }
        };

        const handleMouseMove = (event: MouseEvent) => {
            // A pointer released outside the window does not reliably deliver pointerup here.
            // Repair the held state as soon as the mouse comes back without a pressed button.
            if (isPointerHeld && event.buttons === 0) {
                isPointerHeld = false;
            }
            if (isThrottled) return;
            isThrottled = true;
            rafIdRef.current = requestAnimationFrame(() => {
                showAndResetTimer();
                isThrottled = false;
            });
        };
        const handlePointerDown = () => {
            isPointerHeld = true;
            clearAutoHideTimer();
            setIsPlayerChromeHidden(false);
        };
        const handlePointerUp = () => {
            isPointerHeld = false;
            showAndResetTimer();
        };
        const handleWindowBlur = () => {
            isPointerHeld = false;
            scheduleAutoHide(300);
        };

        if (playerChromeVisibilityMode === 'always-hidden') {
            setIsPlayerChromeHidden(true);
            return clearAutoHideTimer;
        }

        if (playerChromeVisibilityMode === 'always-visible') {
            setIsPlayerChromeHidden(false);
            return clearAutoHideTimer;
        }

        // Click-through still forwards mouse-move into the renderer, so auto-hide would read the
        // cursor passing over an untouchable window as user presence and pop the chrome back up.
        if (suppressPointerReveal) {
            clearAutoHideTimer();
            setIsPlayerChromeHidden(true);
            return clearAutoHideTimer;
        }

        showAndResetTimer();
        window.addEventListener('mouseout', handleMouseOut);
        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('pointerdown', handlePointerDown);
        window.addEventListener('pointerup', handlePointerUp);
        window.addEventListener('pointercancel', handlePointerUp);
        window.addEventListener('wheel', showAndResetTimer, { passive: true });
        window.addEventListener('blur', handleWindowBlur);

        return () => {
            clearAutoHideTimer();
            if (rafIdRef.current !== undefined) {
                cancelAnimationFrame(rafIdRef.current);
                rafIdRef.current = undefined;
            }
            window.removeEventListener('mouseout', handleMouseOut);
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('pointerdown', handlePointerDown);
            window.removeEventListener('pointerup', handlePointerUp);
            window.removeEventListener('pointercancel', handlePointerUp);
            window.removeEventListener('wheel', showAndResetTimer);
            window.removeEventListener('blur', handleWindowBlur);
        };
    }, [playerChromeVisibilityMode, suppressPointerReveal, setIsPlayerChromeHidden]);

    // Lyrics fullscreen under the default mode hides the chrome with no listener to bring it back:
    // a mouse move reveals it, the way the lyrics entry-view copy promises. Auto-hide already
    // listens for this; always-hidden is the listener's own choice and stays hidden.
    useEffect(() => {
        if (!shouldRevealChromeOnMouseMove(playbackEntryView, playerChromeVisibilityMode, suppressPointerReveal)) return;
        const reveal = () => revealPlayerChromeIfHidden(useAppChromeStore.getState().isPlayerChromeHidden, setIsPlayerChromeHidden);
        window.addEventListener('mousemove', reveal);
        return () => window.removeEventListener('mousemove', reveal);
    }, [playbackEntryView, playerChromeVisibilityMode, suppressPointerReveal, setIsPlayerChromeHidden]);

    return { playerChromeVisibilityMode, cyclePlayerChromeVisibilityMode, setPlayerChromeVisibilityModeTo };
};
