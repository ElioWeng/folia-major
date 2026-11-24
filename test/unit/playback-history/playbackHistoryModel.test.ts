import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import { historyDayLabel, historyTimeLabel } from '../../../src/components/playback-history/playbackHistoryModel';
import type { HistoryDay } from '../../../src/components/app/scratchpad/historyDays';

// test/unit/playback-history/playbackHistoryModel.test.ts
// 「最近播放」页的纯函数：一天组头的标题（今天 / 昨天 / 某月某日）和一行里几点几分的时间。

const t = ((key: string) => (
    { 'playbackHistory.today': '今天', 'playbackHistory.yesterday': '昨天' }[key] ?? key
)) as TFunction;

const day = (start: number, kind: HistoryDay['kind']): HistoryDay => ({ start, kind, plays: [] });

describe('historyDayLabel', () => {
    it('says today for today', () => {
        expect(historyDayLabel(day(Date.now(), 'today'), t, 'zh-CN')).toBe('今天');
    });

    it('says yesterday for yesterday', () => {
        expect(historyDayLabel(day(Date.now(), 'yesterday'), t, 'zh-CN')).toBe('昨天');
    });

    it('writes an earlier day as a date, not a relative word', () => {
        const start = new Date(2026, 0, 3, 0, 0, 0).getTime();
        const label = historyDayLabel(day(start, 'earlier'), t, 'en');
        expect(label).toContain('January');
        expect(label).toContain('3');
        expect(label).not.toContain('Today');
    });
});

describe('historyTimeLabel', () => {
    it('writes the local time in 24 hours', () => {
        const at = new Date(2026, 0, 3, 5, 30).getTime();
        expect(historyTimeLabel(at, 'en')).toBe('05:30');
    });

    it('writes midnight as 00:00, not 12:00', () => {
        const at = new Date(2026, 0, 3, 0, 5).getTime();
        expect(historyTimeLabel(at, 'en')).toBe('00:05');
    });
});
