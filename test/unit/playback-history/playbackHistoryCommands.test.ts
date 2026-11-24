import { beforeEach, describe, expect, it } from 'vitest';
import { COMMAND_PALETTE_COMMANDS } from '../../../src/components/command-palette/commandRegistry';
import { playbackHistoryCommands } from '../../../src/components/command-palette/commands/playbackHistoryCommands';
import { readCommandText } from '../command-palette/commandContractChecks';
import { usePlaybackHistoryStore } from '../../../src/components/playback-history/playbackHistoryStore';
import en from '../../../src/i18n/locales/en';
import zhCN from '../../../src/i18n/locales/zh-CN';
import id from '../../../src/i18n/locales/in';
import vi from '../../../src/i18n/locales/vi';

// test/unit/playback-history/playbackHistoryCommands.test.ts
// 「最近播放」页的入口：命令在注册表里只有一条，执行一次打开、再执行一次收起，
// 四份语言文件里都有它的标题与描述。

describe('playback history command', () => {
    beforeEach(() => {
        usePlaybackHistoryStore.setState({ isOpen: false });
    });

    it('registers exactly one command, in the navigation group', () => {
        expect(playbackHistoryCommands.map(command => command.id)).toEqual(['playback-history-open']);
        expect(playbackHistoryCommands[0].group).toBe('navigation');
        expect(COMMAND_PALETTE_COMMANDS.filter(command => command.id === 'playback-history-open')).toHaveLength(1);
    });

    it('opens the page on execute, closes it on a second execute', async () => {
        const command = COMMAND_PALETTE_COMMANDS.find(item => item.id === 'playback-history-open')!;
        await command.execute('', {} as unknown as Parameters<typeof command.execute>[1]);
        expect(usePlaybackHistoryStore.getState().isOpen).toBe(true);
        await command.execute('', {} as unknown as Parameters<typeof command.execute>[1]);
        expect(usePlaybackHistoryStore.getState().isOpen).toBe(false);
    });

    it.each([
        ['en', en],
        ['zh-CN', zhCN],
        ['in', id],
        ['vi', vi],
    ])('has a title and description in %s', (_name, locale) => {
        const text = readCommandText(locale, 'playback-history-open');
        expect(text?.title).toBeTruthy();
        expect(text?.description).toBeTruthy();
    });
});
