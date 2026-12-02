// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Stores read localStorage at import time; see foliumUiRegistries.test.ts.
const storage = vi.hoisted(() => {
    const items = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: {
            getItem: (key: string) => items.get(key) ?? null,
            setItem: (key: string, value: string) => { items.set(key, String(value)); },
            removeItem: (key: string) => { items.delete(key); },
            clear: () => items.clear(),
            key: (index: number) => Array.from(items.keys())[index] ?? null,
            get length() { return items.size; },
        },
    });
    return items;
});

import i18n from '@/i18n/config';
import { useAudioSettingsStore } from '@/stores/useAudioSettingsStore';
import { useStatusMessageStore } from '@/stores/useStatusMessageStore';

// test/unit/stores/audioSettingsSetters.test.ts
// The set-to-a-value forms of mute and repeat mode (Folium's playback.setMuted /
// setLoopMode call them) and the toggles that now delegate to them: one place
// persists and toasts, the value already in effect writes nothing and toasts
// nothing, and the toggles behave exactly as before.

const initialAudio = useAudioSettingsStore.getState();

beforeEach(() => {
    useAudioSettingsStore.setState(initialAudio, true);
    useStatusMessageStore.setState({ message: null });
    storage.clear();
});

describe('handleSetMuted', () => {
    it('sets and persists the mute switch, leaving the volume alone', () => {
        useAudioSettingsStore.setState({ volume: 0.5, isMuted: false });
        useAudioSettingsStore.getState().handleSetMuted(true);
        expect(useAudioSettingsStore.getState()).toMatchObject({ isMuted: true, volume: 0.5 });
        expect(storage.get('player_is_muted')).toBe('true');
    });

    it('writes nothing for the value already in effect', () => {
        useAudioSettingsStore.setState({ isMuted: true });
        useAudioSettingsStore.getState().handleSetMuted(true);
        expect(storage.has('player_is_muted')).toBe(false);
    });

    it('backs the toggle, which still flips and persists', () => {
        useAudioSettingsStore.setState({ isMuted: false });
        useAudioSettingsStore.getState().handleToggleMute();
        expect(useAudioSettingsStore.getState().isMuted).toBe(true);
        expect(storage.get('player_is_muted')).toBe('true');
        useAudioSettingsStore.getState().handleToggleMute();
        expect(useAudioSettingsStore.getState().isMuted).toBe(false);
        expect(storage.get('player_is_muted')).toBe('false');
    });
});

describe('handleSetLoopMode', () => {
    it('sets, persists and toasts the new mode', () => {
        useAudioSettingsStore.setState({ loopMode: 'off' });
        useAudioSettingsStore.getState().handleSetLoopMode('one');
        expect(useAudioSettingsStore.getState().loopMode).toBe('one');
        expect(storage.get('player_loop_mode')).toBe('one');
        expect(useStatusMessageStore.getState().message).toMatchObject({
            type: 'success',
            text: i18n.t('player.loopOne'),
            nonce: expect.any(Number),
        });
    });

    it('writes and toasts nothing for the mode already in effect', () => {
        useAudioSettingsStore.setState({ loopMode: 'all' });
        useAudioSettingsStore.getState().handleSetLoopMode('all');
        expect(storage.has('player_loop_mode')).toBe(false);
        expect(useStatusMessageStore.getState().message).toBeNull();
    });

    it('backs the toggle, which still cycles off, all, one and toasts each step', () => {
        useAudioSettingsStore.setState({ loopMode: 'off' });
        const seen: [string, string | undefined][] = [];
        for (let press = 0; press < 3; press += 1) {
            useAudioSettingsStore.getState().handleToggleLoopMode();
            seen.push([useAudioSettingsStore.getState().loopMode, useStatusMessageStore.getState().message?.text]);
        }
        expect(seen).toEqual([
            ['all', i18n.t('player.loopAll')],
            ['one', i18n.t('player.loopOne')],
            ['off', i18n.t('player.loopOff')],
        ]);
        expect(storage.get('player_loop_mode')).toBe('off');
    });
});

describe('handleSetShuffleMode', () => {
    it('sets, persists and toasts the new mode', () => {
        useAudioSettingsStore.setState({ shuffleMode: false });
        useAudioSettingsStore.getState().handleSetShuffleMode(true);
        expect(useAudioSettingsStore.getState().shuffleMode).toBe(true);
        expect(storage.get('player_shuffle_mode')).toBe('true');
        expect(useStatusMessageStore.getState().message).toMatchObject({
            type: 'success',
            text: i18n.t('player.shuffleOn'),
            nonce: expect.any(Number),
        });
    });

    it('writes and toasts nothing for the mode already in effect', () => {
        useAudioSettingsStore.setState({ shuffleMode: true });
        useAudioSettingsStore.getState().handleSetShuffleMode(true);
        expect(storage.has('player_shuffle_mode')).toBe(false);
        expect(useStatusMessageStore.getState().message).toBeNull();
    });

    it('backs the toggle, which flips and persists both ways', () => {
        useAudioSettingsStore.setState({ shuffleMode: false });
        useAudioSettingsStore.getState().handleToggleShuffleMode();
        expect(useAudioSettingsStore.getState().shuffleMode).toBe(true);
        expect(storage.get('player_shuffle_mode')).toBe('true');
        useAudioSettingsStore.getState().handleToggleShuffleMode();
        expect(useAudioSettingsStore.getState().shuffleMode).toBe(false);
        expect(storage.get('player_shuffle_mode')).toBe('false');
    });
});

describe('handleSetPlaybackRate', () => {
    it('sets and persists a listed rate', () => {
        useAudioSettingsStore.setState({ playbackRate: 1 });
        useAudioSettingsStore.getState().handleSetPlaybackRate(1.5);
        expect(useAudioSettingsStore.getState().playbackRate).toBe(1.5);
        expect(storage.get('player_playback_rate')).toBe('1.5');
    });

    it('falls back to 1× for an unlisted rate', () => {
        useAudioSettingsStore.setState({ playbackRate: 1.5 });
        useAudioSettingsStore.getState().handleSetPlaybackRate(1.3);
        expect(useAudioSettingsStore.getState().playbackRate).toBe(1);
        expect(storage.get('player_playback_rate')).toBe('1');
    });

    it('writes nothing for the rate already in effect', () => {
        useAudioSettingsStore.setState({ playbackRate: 1.25 });
        useAudioSettingsStore.getState().handleSetPlaybackRate(1.25);
        expect(storage.has('player_playback_rate')).toBe(false);
    });

    it('cycles 1 → 1.25 → 1.5 → 2 → 0.5 → 0.75 → 1 and toasts each step', () => {
        useAudioSettingsStore.setState({ playbackRate: 1 });
        const seen: [number, string | undefined][] = [];
        for (let press = 0; press < 6; press += 1) {
            useAudioSettingsStore.getState().handleCyclePlaybackRate();
            seen.push([useAudioSettingsStore.getState().playbackRate, useStatusMessageStore.getState().message?.text]);
        }
        expect(seen).toEqual([
            [1.25, i18n.t('player.playbackSpeedSet', { rate: '1.25×' })],
            [1.5, i18n.t('player.playbackSpeedSet', { rate: '1.5×' })],
            [2, i18n.t('player.playbackSpeedSet', { rate: '2×' })],
            [0.5, i18n.t('player.playbackSpeedSet', { rate: '0.5×' })],
            [0.75, i18n.t('player.playbackSpeedSet', { rate: '0.75×' })],
            [1, i18n.t('player.playbackSpeedSet', { rate: '1×' })],
        ]);
        expect(storage.get('player_playback_rate')).toBe('1');
    });
});
