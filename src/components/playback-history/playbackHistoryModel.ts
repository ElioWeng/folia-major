import type { TFunction } from 'i18next';
import type { HistoryDay } from '../app/scratchpad/historyDays';

// src/components/playback-history/playbackHistoryModel.ts
// 「最近播放」页的纯函数：一天的标题（今天 / 昨天 / 某月某日）和一行里几点几分的时间。
// 不读 store、不碰 DOM，单测直接测它。

/** 一天组头的标题：今天、昨天，或按界面语言写的某月某日（带星期）。 */
export const historyDayLabel = (day: HistoryDay, t: TFunction, language: string): string => {
    if (day.kind === 'today') return t('playbackHistory.today');
    if (day.kind === 'yesterday') return t('playbackHistory.yesterday');
    return new Intl.DateTimeFormat(language, { month: 'long', day: 'numeric', weekday: 'short' }).format(day.start);
};

/** 一行里几点几分的时间（24 小时制，和速记簿历史行的写法一致）。 */
export const historyTimeLabel = (at: number, language: string): string => (
    new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at)
);
