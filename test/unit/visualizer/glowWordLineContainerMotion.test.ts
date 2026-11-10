import { describe, expect, it } from 'vitest';
import type { Line } from '@/types';
import {
    getGlowWordLineContainerMotion,
    resolveGlowWordRenderProfile,
} from '@/components/visualizer/glowWordTiming';

// test/unit/visualizer/glowWordLineContainerMotion.test.ts
// Pins the line-entrance timing: the active line is already being sung at its startTime,
// so its entrance has to land with it instead of fading in ~0.3s later (half a beat at
// 100-120 BPM), which reads as the lyrics lagging the song.

const line = (startTime: number, endTime: number): Line => ({
    words: [],
    startTime,
    endTime,
    fullText: 'test line',
});

const animateDuration = (motion: ReturnType<typeof getGlowWordLineContainerMotion>): number | undefined => {
    const animate = motion.animate as { transition?: { duration?: number } };
    return animate.transition?.duration;
};

const initialOpacity = (motion: ReturnType<typeof getGlowWordLineContainerMotion>): number | undefined => {
    const initial = motion.initial as { opacity?: number };
    return initial.opacity;
};

describe('glow word line container motion', () => {
    it('enters a normal line within a couple of frames of its startTime', () => {
        const profile = resolveGlowWordRenderProfile(line(10, 13));
        expect(profile?.lineTransitionMode).toBe('normal');
        const motion = getGlowWordLineContainerMotion(profile);
        // 0.12s ease from a mostly-visible pose: legible within a couple of frames.
        expect(animateDuration(motion)).toBeLessThanOrEqual(0.15);
        expect(initialOpacity(motion)).toBeGreaterThanOrEqual(0.5);
    });

    it('keeps the fast entrance for short lines (at least as quick as normal)', () => {
        const profile = resolveGlowWordRenderProfile(line(10, 10.12));
        expect(profile?.lineTransitionMode).toBe('fast');
        const motion = getGlowWordLineContainerMotion(profile);
        expect(animateDuration(motion)).toBeLessThanOrEqual(0.15);
        expect(initialOpacity(motion)).toBeGreaterThanOrEqual(0.5);
    });

    it('keeps micro lines instant', () => {
        const profile = resolveGlowWordRenderProfile(line(10, 10.05));
        expect(profile?.lineTransitionMode).toBe('none');
        const motion = getGlowWordLineContainerMotion(profile);
        expect(initialOpacity(motion)).toBe(1);
    });
});
