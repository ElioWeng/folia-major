import { describe, expect, it } from 'vitest';

// test/unit/lyrics/trackLyricParser.test.ts
// The one parser for `/api/track` lyric strings: standard LRC (+ [offset:],
// bilingual merge, YRC words) and the Luna word-by-word format.

import { extractLrcOffset, lunaToYrc, parseLrc, parseLunaLyrics } from '../../../src/utils/lyrics/trackLyricParser';

describe('parseLrc', () => {
    it('parses [mm:ss.xx] and [mm:ss.xxx] timestamps in seconds', () => {
        const parsed = parseLrc({ lrc: '[00:01.20]first\n[00:02.345]second\n' });
        expect(parsed.lines[0]?.startTime).toBeCloseTo(1.2, 3);
        expect(parsed.lines[1]?.startTime).toBeCloseTo(2.345, 3);
        expect(parsed.lines.map(line => line.fullText)).toEqual(['first', 'second']);
    });

    it('merges a translation onto the same timestamp', () => {
        const parsed = parseLrc({
            lrc: '[00:01.00]hello\n[00:05.00]world\n',
            translation: '[00:01.00]你好\n[00:05.00]世界\n',
        });
        expect(parsed.lines.map(line => line.translation)).toEqual(['你好', '世界']);
    });

    it('estimates endTime from the next line', () => {
        const parsed = parseLrc({ lrc: '[00:01.00]one\n[00:04.00]two\n' });
        expect(parsed.lines[0]?.endTime).toBeGreaterThan(1);
        expect(parsed.lines[0]?.endTime).toBeLessThanOrEqual(4);
    });

    it('shifts every timestamp by [offset:]', () => {
        const parsed = parseLrc({ lrc: '[offset:+1000]\n[00:01.00]one\n[00:04.00]two\n' });
        expect(parsed.lines.map(line => line.startTime)).toEqual([2, 5]);
    });

    it('shifts backwards on a negative [offset:] and clamps at zero', () => {
        const parsed = parseLrc({ lrc: '[offset:-2000]\n[00:01.00]one\n[00:04.00]two\n' });
        expect(parsed.lines.map(line => line.startTime)).toEqual([0, 2]);
    });

    it('prefers word-by-word text when present', () => {
        const parsed = parseLrc({
            lrc: '[00:01.00]plain\n',
            wordByWord: '[1000,3000](0,1000,0)word(1000,1000,0)s\n',
        });
        expect(parsed.isWordByWord).toBe(true);
        expect(parsed.lines[0]?.fullText).toBe('words');
        expect(parsed.lines[0]?.words.map(word => word.startTime)).toEqual([0, 1]);
    });

    it('returns no lines for empty lyrics', () => {
        expect(parseLrc({ lrc: '' }).lines).toEqual([]);
        expect(parseLrc({ lrc: '[ti:Only a title]\n' }).lines).toEqual([]);
    });
});

describe('extractLrcOffset', () => {
    it('returns 0 and the untouched text when there is no tag', () => {
        expect(extractLrcOffset('[00:01.00]one\n')).toEqual({ text: '[00:01.00]one\n', offsetMs: 0 });
    });

    it('strips the tag line and reads a negative offset', () => {
        const { text, offsetMs } = extractLrcOffset('[offset:-500]\n[00:01.00]one\n');
        expect(offsetMs).toBe(-500);
        expect(text).not.toContain('offset');
    });
});

describe('parseLunaLyrics', () => {
    const luna = [
        '[25810,2810]<0,370,0>这<600,310,0>一<910,300,0>路',
        '[29010,2570]<0,370,0>顺<600,330,0>着<930,160,0>少',
    ].join('\n');

    it('turns Luna word tags into absolute word times', () => {
        const parsed = parseLunaLyrics(luna);
        expect(parsed.isWordByWord).toBe(true);
        // parseYRC finalizes like the app's own YRC path: a '......' interlude
        // covers the 25-second intro before the first sung line.
        expect(parsed.lines).toHaveLength(3);
        expect(parsed.lines[0]?.fullText).toBe('......');
        expect(parsed.lines[0]?.startTime).toBeCloseTo(0.5, 3);
        expect(parsed.lines[1]?.startTime).toBeCloseTo(25.81, 3);
        expect(parsed.lines[1]?.endTime).toBeCloseTo(28.62, 3);
        expect(parsed.lines[1]?.fullText).toBe('这一路');
        // Word offsets are relative to the line start: 25810 + 0/600/910 ms.
        expect(parsed.lines[1]?.words.map(word => word.startTime)).toEqual([25.81, 26.41, 26.72]);
        expect(parsed.lines[1]?.words.map(word => word.text)).toEqual(['这', '一', '路']);
        expect(parsed.lines[2]?.words[0]?.startTime).toBeCloseTo(29.01, 3);
    });

    it('keeps the full line text and merges a translation', () => {
        const parsed = parseLunaLyrics(luna, '[00:25.81]first line\n[00:29.01]second line\n');
        expect(parsed.lines.map(line => line.translation)).toEqual([undefined, 'first line', 'second line']);
    });

    it('returns no lines for empty Luna text', () => {
        expect(parseLunaLyrics('').lines).toEqual([]);
    });
});

describe('lunaToYrc', () => {
    it('rewrites angle word tags as absolute YRC tags', () => {
        expect(lunaToYrc('[1000,2000]<0,500,0>a<500,500,0>b'))
            .toBe('[1000,2000](1000,500,0)a(1500,500,0)b');
    });

    it('leaves non-Luna lines untouched', () => {
        expect(lunaToYrc('[00:01.00]plain')).toBe('[00:01.00]plain');
    });
});
