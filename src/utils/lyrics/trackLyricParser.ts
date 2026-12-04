// src/utils/lyrics/trackLyricParser.ts
//
// One parser for the raw lyric strings `/api/track` returns: LRC text, an
// optional translation, optional word-by-word text (YRC) and optional
// romanization. Everything timed already exists in `parserCore` — this file
// only adds what it does not have: the `[offset:]` tag, the Luna word format,
// and choosing YRC when word-by-word text is present.

import type { LyricData } from '../../types';
import { parseLRC, parseYRC } from './parserCore';

export interface ParseLrcInput {
    lrc: string;
    translation?: string;
    wordByWord?: string;
    romanization?: string;
}

// `[offset:+123]` / `[offset:-500]`: milliseconds added to every timestamp.
// parseLRC silently drops the tag line (no timestamp), so an offset file
// parsed raw would play its lines early or late by the offset.
const OFFSET_TAG_PATTERN = /^\s*\[offset:\s*([+-]?\d+)\s*\]\s*$/im;

/** Pull the `[offset:]` tag out of an LRC string; 0 when there is none. */
export const extractLrcOffset = (lrc: string): { text: string; offsetMs: number } => {
    const match = OFFSET_TAG_PATTERN.exec(lrc);
    if (!match) {
        return { text: lrc, offsetMs: 0 };
    }
    const offsetMs = Number(match[1]);
    return {
        text: lrc.replace(OFFSET_TAG_PATTERN, ''),
        offsetMs: Number.isFinite(offsetMs) ? offsetMs : 0,
    };
};

const shiftLyricData = (data: LyricData, offsetMs: number): LyricData => {
    if (offsetMs === 0) {
        return data;
    }
    const shiftSec = offsetMs / 1000;
    return {
        ...data,
        lines: data.lines.map(line => ({
            ...line,
            startTime: Math.max(0, line.startTime + shiftSec),
            endTime: Math.max(0, line.endTime + shiftSec),
            words: line.words.map(word => ({
                ...word,
                startTime: Math.max(0, word.startTime + shiftSec),
                endTime: Math.max(0, word.endTime + shiftSec),
            })),
        })),
    };
};

/**
 * Parse one track's raw lyrics into timed `Line[]` (seconds).
 * Word-by-word text wins when present (its words carry the timing); the plain
 * LRC is the fallback. Translation and romanization merge by timestamp, and
 * endTime is estimated — all inside parserCore.
 */
export const parseLrc = (input: ParseLrcInput): LyricData => {
    const { text, offsetMs } = extractLrcOffset(input.lrc);
    const translation = input.translation ?? '';
    const romanization = input.romanization ?? '';
    const parsed = input.wordByWord?.trim()
        ? parseYRC(input.wordByWord, translation, {}, romanization)
        : parseLRC(text, translation, {}, romanization);
    return shiftLyricData(parsed, offsetMs);
};

// Luna 逐字格式（汽水音乐 /lyric 下发的就是它）：
// `[行起始ms,行时长ms]<字偏移ms,字时长ms,?>字…`，例如
// `[25810,2810]<0,370,0>这<600,310,0>一…`。字偏移相对行起始，不是绝对时间。
const LUNA_LINE_PATTERN = /^\[(\d+),(\d+)\](.*)$/;
const LUNA_WORD_PATTERN = /<(\d+),(\d+),(\d+)>/g;

/**
 * Luna 文本转成 YRC 文本：只换字标签的括号，并把行内偏移换算成绝对毫秒
 * （`Word.startTime` 按类型约定是绝对秒数；直接把 `<0,…>` 交给 parseYRC
 * 会让第二行以后的字全落在 0 秒附近）。行头、排序、翻译合并与收尾都
 * 还是 parseYRC 的事。非 Luna 行原样透传，由 parseYRC 按 YRC 规则处理。
 */
export const lunaToYrc = (luna: string): string => luna
    .split(/\r?\n/)
    .map(rawLine => {
        const lineMatch = rawLine.match(LUNA_LINE_PATTERN);
        if (!lineMatch) {
            return rawLine;
        }
        const lineStartMs = Number(lineMatch[1]);
        const rest = lineMatch[3] ?? '';
        const converted = rest.replace(
            LUNA_WORD_PATTERN,
            (_match, offset, duration, flag) => `(${lineStartMs + Number(offset)},${duration},${flag})`,
        );
        return `[${lineMatch[1]},${lineMatch[2]}]${converted}`;
    })
    .join('\n');

/** Parse Luna word-by-word lyrics into timed `Line[]` (seconds, words absolute). */
export const parseLunaLyrics = (luna: string, translation = ''): LyricData =>
    parseYRC(lunaToYrc(luna), translation, {}, '');
