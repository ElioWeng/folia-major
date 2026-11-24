import { History } from 'lucide-react';
import type { CommandPaletteCommand } from '../types';
import { createToggleCommand } from '../commandFactories';
import { togglePlaybackHistory } from '../../playback-history/playbackHistoryStore';

// src/components/command-palette/commands/playbackHistoryCommands.ts
// 「最近播放」页的命令：打开 / 收起这页（最近 7 天放过的歌，各来源合在一起，新的在前）。
// 没有快捷键：开合抽屉已经占了 Ctrl+J，这页从命令面板与播放队列页签头的按钮进就够了。

export const playbackHistoryCommands: CommandPaletteCommand[] = [
    createToggleCommand(
        'playback-history-open',
        'navigation',
        'Open or close the playback history',
        'The songs played here lately, all sources together, newest first',
        ['history', 'recently played', 'recent plays', 'play history', '最近播放', '播放历史', '播过的歌', '历史'],
        () => togglePlaybackHistory(),
        { icon: History },
    ),
];
