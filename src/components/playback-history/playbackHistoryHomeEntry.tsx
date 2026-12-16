import React from 'react';
import { useTranslation } from 'react-i18next';
import { History, type LucideIcon } from 'lucide-react';
import { openPlaybackHistory } from './playbackHistoryStore';

// src/components/playback-history/playbackHistoryHomeEntry.tsx
// 「最近播放」页在首页的可见入口：网格首页头部的胶囊按钮与 Bravais 首页窄缝
// （书库）直达入口共用这一份——文案、图标与打开动作都在这里，点的都是同一个
// 面板（playbackHistoryStore.open），不另写数据逻辑；命令台里那条命令调的也是它。
// 注意：这里不能 import BravaisHomeEntry（它在 library/suites/bravais 里，层边界测试
// 规定 suites 之外的文件不得伸进 suite）；入口的形状与它一致（结构类型，调用处按
// BravaisHomeEntry 接），只在这里用自己的类型写一遍。

/** 与 BravaisHomeEntry 同形的首页入口：id、文案、图标与打开动作。 */
export type PlaybackHistoryHomeEntry = {
    id: string;
    label: string;
    icon: LucideIcon;
    run: () => void;
};

/** Bravais 窄缝直达入口里这一项的 id（缝里按钮的 data-bravais-seam-action 由它生成）。 */
export const PLAYBACK_HISTORY_HOME_ENTRY_ID = 'playback-history';

/** Bravais 首页窄缝（书库）直达入口用的「最近播放」项：点了直接打开最近播放面板。 */
export const buildPlaybackHistoryHomeEntry = (t: (key: string) => string): PlaybackHistoryHomeEntry => ({
    id: PLAYBACK_HISTORY_HOME_ENTRY_ID,
    label: t('playbackHistory.title'),
    icon: History,
    run: openPlaybackHistory,
});

/** 网格首页头部的「最近播放」胶囊按钮：点了直接打开最近播放面板。样式由调用处给（胶囊尺寸与 Liquid Glass 表面类名），这里只定内容与动作。 */
export const PlaybackHistoryHomeButton: React.FC<{ className?: string }> = ({ className }) => {
    const { t } = useTranslation();
    return (
        <button
            type="button"
            data-testid="home-recent-plays"
            title={t('playbackHistory.title')}
            aria-label={t('playbackHistory.title')}
            onClick={openPlaybackHistory}
            className={className}
        >
            <History size={16} className="shrink-0" />
            <span>{t('playbackHistory.title')}</span>
        </button>
    );
};
