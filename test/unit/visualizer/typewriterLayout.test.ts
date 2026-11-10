import { describe, expect, it } from 'vitest';
import { countTypedGraphemes } from '@/components/visualizer/typewriter/typewriterLayout';
import type { GraphemeTiming } from '@/utils/lyrics/graphemeTiming';

// test/unit/visualizer/typewriterLayout.test.ts
// 打字机歌词的显现进度：字按自己的开始时间一个一个打出，计数只在字素边界上动，
// 倒带（seek 回去）时计数跟着回去，行还没开始时一个字也不出。

const timeline = (starts: number[]): GraphemeTiming[] => starts.map((startTime, index) => ({
    char: String(index),
    startTime,
    endTime: startTime + 0.2,
}));

describe('countTypedGraphemes', () => {
    it('types nothing before the first grapheme starts', () => {
        expect(countTypedGraphemes(timeline([10, 10.2, 10.4]), 9.999)).toBe(0);
    });

    it('types a grapheme once its own start time is reached', () => {
        const line = timeline([10, 10.2, 10.4]);
        expect(countTypedGraphemes(line, 10)).toBe(1);
        expect(countTypedGraphemes(line, 10.2)).toBe(2);
        expect(countTypedGraphemes(line, 10.4)).toBe(3);
    });

    it('keeps every sung grapheme on screen after the line ends', () => {
        expect(countTypedGraphemes(timeline([10, 10.2, 10.4]), 99)).toBe(3);
    });

    it('rewinds when the song seeks back', () => {
        const line = timeline([10, 10.2, 10.4]);
        expect(countTypedGraphemes(line, 10.4)).toBe(3);
        expect(countTypedGraphemes(line, 10.1)).toBe(1);
    });

    it('types graphemes sharing a start time together', () => {
        expect(countTypedGraphemes(timeline([10, 10, 10.2]), 10)).toBe(2);
    });

    it('counts every started grapheme even when the timeline is not sorted by start time', () => {
        expect(countTypedGraphemes(timeline([10.4, 10, 10.2]), 10.2)).toBe(2);
    });

    it('types nothing for an empty line', () => {
        expect(countTypedGraphemes([], 10)).toBe(0);
    });
});
