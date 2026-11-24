import { describe, expect, it } from 'vitest';
import { applyChorusRangesByTime, applyDetectedChorusEffects } from '@/utils/lyrics/chorusEffects';

// test/unit/lyrics/chorusEffects.test.ts

const lyrics = () => ({
    lines: [
        { fullText: '主歌', startTime: 1, endTime: 2, words: [] },
        { fullText: '副歌', startTime: 10, endTime: 12, words: [] },
        { fullText: '副歌', startTime: 20, endTime: 22, words: [] },
    ],
    isWordByWord: false,
});

describe('chorusEffects', () => {
    it('marks ranges from a source as source and keeps the ranges for the progress tick', () => {
        const result = applyChorusRangesByTime(lyrics(), [{ startTime: 9, endTime: 13 }], () => 0);

        expect(result.lines[1]).toMatchObject({ isChorus: true, chorusOrigin: 'source' });
        expect(result.lines[2].isChorus).toBeUndefined();
        expect(result.sourceChorusRanges).toEqual([{ startTime: 9, endTime: 13 }]);
    });

    it('marks ranges read back off guessed lines as text and keeps no source ranges', () => {
        const result = applyChorusRangesByTime(lyrics(), [{ startTime: 9, endTime: 13 }], () => 0, 'text');

        expect(result.lines[1]).toMatchObject({ isChorus: true, chorusOrigin: 'text' });
        expect(result.sourceChorusRanges).toBeUndefined();
    });

    it('marks text-detected choruses as text', () => {
        const result = applyDetectedChorusEffects(lyrics(), '[00:10.00]副歌\n[00:20.00]副歌', () => 0);

        expect(result.lines[1]).toMatchObject({ isChorus: true, chorusOrigin: 'text' });
        expect(result.lines[2]).toMatchObject({ isChorus: true, chorusOrigin: 'text' });
        expect(result.lines[0].isChorus).toBeUndefined();
    });
});
