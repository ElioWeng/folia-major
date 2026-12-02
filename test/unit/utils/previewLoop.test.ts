import { describe, expect, it } from 'vitest';
import { shouldAdvanceOnTrackEnd, shouldLoopDeck } from '../../../src/utils/previewLoop';

// test/unit/utils/previewLoop.test.ts
// 试听片段不单曲循环：单曲循环是「这首歌再放一遍」，试听片段再放一遍还是只有 30 秒的片段，
// 所以片段放完就按普通结束处理，切到下一首。

describe('shouldLoopDeck', () => {
    it('loops the active deck on single repeat for a full track', () => {
        expect(shouldLoopDeck('one', true, false)).toBe(true);
    });

    it('never loops a preview clip, even on single repeat', () => {
        expect(shouldLoopDeck('one', true, true)).toBe(false);
    });

    it('never loops when repeat is off or list-wide, or on the deck that is not active', () => {
        expect(shouldLoopDeck('off', true, false)).toBe(false);
        expect(shouldLoopDeck('all', true, false)).toBe(false);
        expect(shouldLoopDeck('one', false, false)).toBe(false);
    });
});

describe('shouldAdvanceOnTrackEnd', () => {
    it('advances when repeat is off or list-wide', () => {
        expect(shouldAdvanceOnTrackEnd('off', false)).toBe(true);
        expect(shouldAdvanceOnTrackEnd('all', false)).toBe(true);
    });

    it('stays on the track for single repeat of a full song', () => {
        expect(shouldAdvanceOnTrackEnd('one', false)).toBe(false);
    });

    it('advances when a preview clip ends, even on single repeat', () => {
        expect(shouldAdvanceOnTrackEnd('one', true)).toBe(true);
    });
});
