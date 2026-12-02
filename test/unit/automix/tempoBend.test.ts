import { describe, expect, it } from 'vitest';
import { applyTempoBend, resetTempoBend } from '../../../src/services/automix/tempoBend';

// test/unit/automix/tempoBend.test.ts
// The bend is relative to the listener's own playback speed: a deck already running at 1.25x
// bends to 1.25x the stretch, and settling puts it back at 1.25x, not at 1x.

const element = (playbackRate = 1) => ({
    playbackRate,
    preservesPitch: false,
} as unknown as HTMLAudioElement);

describe('applyTempoBend', () => {
    it('multiplies the stretch onto the base rate, and reports the stretch', () => {
        const deck = element(1.25);
        expect(applyTempoBend(deck, 1.1, 1.25)).toBe(1.1);
        expect(deck.playbackRate).toBeCloseTo(1.375, 10);
        expect(deck.preservesPitch).toBe(true);
    });

    it('a stretch of 1 settles the deck back at the base rate, not at 1x', () => {
        const deck = element(1.375);
        expect(applyTempoBend(deck, 1, 1.25)).toBe(1);
        expect(deck.playbackRate).toBe(1.25);
    });

    it('a stretch within tolerance of 1 also settles back at the base rate', () => {
        const deck = element(1.375);
        expect(applyTempoBend(deck, 1.0005, 1.25)).toBe(1);
        expect(deck.playbackRate).toBe(1.25);
    });
});

describe('resetTempoBend', () => {
    it('puts a bent deck back at the base rate', () => {
        const deck = element(1.375);
        resetTempoBend(deck, 1.25);
        expect(deck.playbackRate).toBe(1.25);
    });

    it('leaves a deck already at the base rate alone', () => {
        const deck = element(1.25);
        resetTempoBend(deck, 1.25);
        expect(deck.playbackRate).toBe(1.25);
    });

    it('does nothing without a deck', () => {
        expect(() => resetTempoBend(null, 1.25)).not.toThrow();
    });
});
