import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    CINEMATIC_INTRO_ABSOLUTE_TIMEOUT_MS,
    CINEMATIC_INTRO_SEEN_KEY,
    COMPACT_INTRO_TOTAL_MS,
    DESKTOP_PARTICLE_COUNT,
    FULL_INTRO_TOTAL_MS,
    INTRO_PHASES,
    MOBILE_PARTICLE_COUNT,
    REDUCED_INTRO_TOTAL_MS,
    decideIntroVariant,
    markIntroSeen,
    particleCountForWidth,
    phaseAtElapsedMs,
    readIntroSeen,
    shouldMarkIntroSeen,
    shouldSkipCinematicIntro,
    totalMsForVariant,
} from '../../../src/components/cinematicIntro/cinematicIntroTimeline';

// test/unit/cinematicIntro/cinematicIntroTimeline.test.ts
// 开场动画纯逻辑的覆盖：变体判定、跳过条件、时间线相位、粒子分档、存储键的容错读写。

describe('decideIntroVariant', () => {
    it('plays the full intro on first launch', () => {
        expect(decideIntroVariant({ seen: false, reducedMotion: false, skipped: false })).toBe('full');
    });

    it('plays the compact intro once seen', () => {
        expect(decideIntroVariant({ seen: true, reducedMotion: false, skipped: false })).toBe('compact');
    });

    it('prefers the reduced variant over compact when reduced motion is on', () => {
        expect(decideIntroVariant({ seen: true, reducedMotion: true, skipped: false })).toBe('reduced');
    });

    it('skips entirely when the surface asks for it', () => {
        expect(decideIntroVariant({ seen: false, reducedMotion: false, skipped: true })).toBe('skip');
        expect(decideIntroVariant({ seen: true, reducedMotion: true, skipped: true })).toBe('skip');
    });
});

describe('shouldSkipCinematicIntro', () => {
    const main = { search: '', pathname: '/', isMainApp: true };

    it('plays on the main app window', () => {
        expect(shouldSkipCinematicIntro(main)).toBe(false);
    });

    it('skips for obs=1, /obs and splash=0', () => {
        expect(shouldSkipCinematicIntro({ ...main, search: '?obs=1' })).toBe(true);
        expect(shouldSkipCinematicIntro({ ...main, pathname: '/obs' })).toBe(true);
        expect(shouldSkipCinematicIntro({ ...main, search: '?splash=0' })).toBe(true);
    });

    it('skips on non-main surfaces (remote control window)', () => {
        expect(shouldSkipCinematicIntro({ ...main, isMainApp: false })).toBe(true);
    });

    it('does not skip for unrelated query params', () => {
        expect(shouldSkipCinematicIntro({ ...main, search: '?mockSong=1' })).toBe(false);
    });
});

describe('timeline', () => {
    it('totals match the design values', () => {
        expect(totalMsForVariant('full')).toBe(FULL_INTRO_TOTAL_MS);
        expect(totalMsForVariant('compact')).toBe(COMPACT_INTRO_TOTAL_MS);
        expect(totalMsForVariant('reduced')).toBe(REDUCED_INTRO_TOTAL_MS);
        expect(FULL_INTRO_TOTAL_MS).toBe(4500);
        expect(COMPACT_INTRO_TOTAL_MS).toBe(1300);
        expect(REDUCED_INTRO_TOTAL_MS).toBe(600);
    });

    it('walks the full phases in order', () => {
        expect(phaseAtElapsedMs('full', 0)).toBe('particles');
        expect(phaseAtElapsedMs('full', 799)).toBe('particles');
        expect(phaseAtElapsedMs('full', 800)).toBe('converge');
        expect(phaseAtElapsedMs('full', 1799)).toBe('converge');
        expect(phaseAtElapsedMs('full', 1800)).toBe('logo');
        expect(phaseAtElapsedMs('full', 2799)).toBe('logo');
        expect(phaseAtElapsedMs('full', 2800)).toBe('wordmark');
        expect(phaseAtElapsedMs('full', 3499)).toBe('wordmark');
        expect(phaseAtElapsedMs('full', 3500)).toBe('reveal');
        expect(phaseAtElapsedMs('full', 99999)).toBe('reveal');
    });

    it('walks the compact and reduced phases in order', () => {
        expect(phaseAtElapsedMs('compact', 0)).toBe('logo');
        expect(phaseAtElapsedMs('compact', 699)).toBe('logo');
        expect(phaseAtElapsedMs('compact', 700)).toBe('reveal');
        expect(phaseAtElapsedMs('reduced', 0)).toBe('logo');
        expect(phaseAtElapsedMs('reduced', 299)).toBe('logo');
        expect(phaseAtElapsedMs('reduced', 300)).toBe('reveal');
    });

    it('ends every phase list in reveal and keeps the absolute timeout above the full total', () => {
        for (const variant of ['full', 'compact', 'reduced'] as const) {
            const phases = INTRO_PHASES[variant];
            expect(phases[phases.length - 1].phase).toBe('reveal');
        }
        expect(CINEMATIC_INTRO_ABSOLUTE_TIMEOUT_MS).toBeGreaterThan(FULL_INTRO_TOTAL_MS);
        // 超时在 5600ms 触发，留出 400ms 淡出：卸载不晚于 6000ms（M2）。
        expect(CINEMATIC_INTRO_ABSOLUTE_TIMEOUT_MS).toBe(5600);
        expect(CINEMATIC_INTRO_ABSOLUTE_TIMEOUT_MS + 400).toBe(6000);
    });
});

describe('particleCountForWidth', () => {
    it('uses 18 particles on narrow screens and 40 on desktop', () => {
        expect(particleCountForWidth(390)).toBe(MOBILE_PARTICLE_COUNT);
        expect(particleCountForWidth(639)).toBe(MOBILE_PARTICLE_COUNT);
        expect(particleCountForWidth(640)).toBe(DESKTOP_PARTICLE_COUNT);
        expect(particleCountForWidth(1440)).toBe(DESKTOP_PARTICLE_COUNT);
        expect(MOBILE_PARTICLE_COUNT).toBe(18);
        expect(DESKTOP_PARTICLE_COUNT).toBe(40);
    });

    it('falls back to the mobile count when the width is unknown', () => {
        expect(particleCountForWidth(0)).toBe(MOBILE_PARTICLE_COUNT);
    });
});

describe('seen key storage', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    const stubStorage = (store: Record<string, string>, throwing?: 'get' | 'set') => {
        const storage = {
            getItem: (key: string): string | null => {
                if (throwing === 'get') throw new Error('denied');
                return store[key] ?? null;
            },
            setItem: (key: string, value: string): void => {
                if (throwing === 'set') throw new Error('denied');
                store[key] = value;
            },
            removeItem: (key: string): void => {
                delete store[key];
            },
        };
        vi.stubGlobal('window', { localStorage: storage });
    };

    it('reads and writes the dedicated seen key', () => {
        const store: Record<string, string> = {};
        stubStorage(store);
        expect(readIntroSeen()).toBe(false);
        markIntroSeen();
        expect(store[CINEMATIC_INTRO_SEEN_KEY]).toBe('1');
        expect(readIntroSeen()).toBe(true);
    });

    it('treats a throwing localStorage as unseen and never throws on write', () => {
        stubStorage({}, 'get');
        expect(readIntroSeen()).toBe(false);
        stubStorage({}, 'set');
        expect(() => markIntroSeen()).not.toThrow();
    });

    it('returns false without a window (SSR / node)', () => {
        expect(readIntroSeen()).toBe(false);
        expect(() => markIntroSeen()).not.toThrow();
    });
});

describe('shouldMarkIntroSeen', () => {
    it('marks seen only when the full intro plays through (M1)', () => {
        expect(shouldMarkIntroSeen('full', 'completed')).toBe(true);
        expect(shouldMarkIntroSeen('compact', 'completed')).toBe(false);
        expect(shouldMarkIntroSeen('reduced', 'completed')).toBe(false);
    });

    it('marks seen on an explicit skip, whatever the variant', () => {
        expect(shouldMarkIntroSeen('full', 'skipped')).toBe(true);
        expect(shouldMarkIntroSeen('compact', 'skipped')).toBe(true);
        expect(shouldMarkIntroSeen('reduced', 'skipped')).toBe(true);
    });

    it('never marks seen on the absolute-timeout fallback (M1)', () => {
        expect(shouldMarkIntroSeen('full', 'timed-out')).toBe(false);
        expect(shouldMarkIntroSeen('compact', 'timed-out')).toBe(false);
        expect(shouldMarkIntroSeen('reduced', 'timed-out')).toBe(false);
    });
});
