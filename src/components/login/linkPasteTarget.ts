import type { LinkPastePanel, OnlineProviderId } from '../../types/onlineMusic';
import { SETTINGS_ANCHOR_DEFINITIONS, settingsAnchorSubview, type SettingsAnchorId } from '../modal/settings/navigation/settingsAnchorModel';
import { openSettings } from '../../stores/useSettingsModalStore';
import { useSearchNavigationStore } from '../../stores/useSearchNavigationStore';

// src/components/login/linkPasteTarget.ts
// 粘贴链接的平台那一幅的按钮去哪：默认是搜索页那个平台；平台声明了设置锚点时，是设置里那个锚点
// （命令面板跳设置锚点走同一条路）。锚点不在设置那张表里时也回搜索页，不让一个写错的声明把按钮弄哑。

/** 按钮的去向：搜索页的那个平台，或者设置里的一个锚点。 */
export type LinkPasteTarget = { kind: 'search' } | { kind: 'settings-anchor'; anchorId: SettingsAnchorId };

export const resolveLinkPasteTarget = (panel: LinkPastePanel | null | undefined): LinkPasteTarget => {
    const anchor = panel?.settingsAnchor;
    if (anchor && Object.hasOwn(SETTINGS_ANCHOR_DEFINITIONS, anchor)) return { kind: 'settings-anchor', anchorId: anchor as SettingsAnchorId };
    return { kind: 'search' };
};

/** 按去向走：设置锚点就打开设置、落在那个锚点上；否则打开搜索页那个平台。 */
export const openLinkPasteTarget = (providerId: OnlineProviderId, panel: LinkPastePanel | null | undefined): void => {
    const target = resolveLinkPasteTarget(panel);
    if (target.kind === 'settings-anchor') openSettings('options', settingsAnchorSubview(target.anchorId), null, target.anchorId);
    else useSearchNavigationStore.getState().openSearchSource(providerId);
};
