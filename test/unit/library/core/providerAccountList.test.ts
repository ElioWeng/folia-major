import { describe, expect, it } from 'vitest';
import { accountStorePort, offersNoLoginEntry } from '@/library/core/account/providerAccountDeps.service';
import { omni } from '@/services/onlineMusic/omni';
import { listOnlineMusicProviders } from '@/services/onlineMusic/providerRegistry';
import type { ProviderAccountSummary } from '@/types/onlineMusic';

// test/unit/library/core/providerAccountList.test.ts
// 账户 controller 的 provider 列表只列有登录入口的平台：登录窗口、首页平台列表与切换器共用这一份，
// 所以一处筛掉，三处一起不再把它当成登录选项。筛掉的只是列表里的那一行：平台本身仍在注册表里，
// 播放与嵌入照常走 omni。筛掉的理由是平台自己的声明（粘贴链接面板只剩状态行），不是平台名。

const summary = (providerId: string, patch: Partial<ProviderAccountSummary> = {}): ProviderAccountSummary => ({
    providerId: providerId as ProviderAccountSummary['providerId'],
    displayName: `${providerId} display`,
    shortName: providerId,
    availability: { configured: false },
    status: 'anonymous',
    user: null,
    collections: [],
    ...patch,
});

describe('a login entry the listener cannot use', () => {
    it('is a link-paste row whose panel declares only a status line', () => {
        // 前提是平台自己的声明：只剩状态行，没有说明也没有按钮（已在 loginModuleKnowsNoPlatform 里钉住）。
        expect(omni.getLinkPastePanel('appleMusic')).toEqual({ statusKey: 'login.appleMusicLoginNotOpen' });
        expect(offersNoLoginEntry(summary('appleMusic', { linkPaste: true }))).toBe(true);
    });

    it('stays when the companion is configured: the row is a real sign-in row then', () => {
        expect(offersNoLoginEntry(summary('appleMusic', { linkPaste: true, availability: { configured: true } }))).toBe(false);
    });

    it('stays when the panel names a note and a button', () => {
        expect(omni.getLinkPastePanel('qishui')).toMatchObject({
            noteKey: 'login.linkPasteNoteQishui',
            actionKey: 'login.linkPasteOpenQishui',
        });
        expect(offersNoLoginEntry(summary('qishui', { linkPaste: true }))).toBe(false);
    });

    it('stays when there is no panel at all: the shared paste-link entry is the way in', () => {
        expect(omni.getLinkPastePanel('youtube')).toBeNull();
        expect(offersNoLoginEntry(summary('youtube', { linkPaste: true }))).toBe(false);
        expect(offersNoLoginEntry(summary('a-mod-source', { linkPaste: true }))).toBe(false);
    });

    it('stays for a platform that is not link-paste', () => {
        expect(offersNoLoginEntry(summary('netease'))).toBe(false);
    });
});

describe('the account port provider list', () => {
    it('leaves out the platform with no login entry here, and keeps every other registered one', () => {
        // 这里没有伴侣：Apple Music 够不着，所以不在列表里。
        const listed = accountStorePort.listProviders().map(provider => provider.providerId);
        expect(listed).not.toContain('appleMusic');
        const registered = listOnlineMusicProviders().map(provider => provider.id);
        expect(registered).toContain('appleMusic');
        expect(listed).toEqual(registered.filter(id => id !== 'appleMusic'));
    });
});
