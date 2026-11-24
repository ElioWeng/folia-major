import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LibraryHomeSurfaceProps } from '../../core/suite/suite.contract';
import type { LibraryHomeTabKey } from '../../core/home/homeModel.contract';
import { isOnlineHomeTab, resolveHomeSourceGroups, type LibraryHomeSourceGroup } from '../../core/home/homeSources';
import { LOCAL_HOME_SECTIONS, localHomeSectionOfRow } from '../../core/home/localHomeModel';
import { NAVIDROME_HOME_SECTIONS } from '../../core/home/navidrome/navidromeHomeModel';
import { useLibraryHomeSources } from '../../core/home/useLibraryHomeSources';
import { useLibraryHomeOnline } from '../../core/home/online/useLibraryHomeOnline';
import { useLibraryHomeActions } from '../../core/home/useLibraryHomeActions';
import { useLibraryHomeDirectory } from '../../core/home/useLibraryHomeDirectory';
import { useLibraryHomeTabsRegistration } from '../../core/home/useLibraryHomeSurfaceRegistration';
import { useNavidromeHomeSectionStore } from '../../core/home/navidrome/useNavidromeHomeSectionStore';
import { useThemeSettingsStore } from '../../../stores/useThemeSettingsStore';
import { LibraryMasonryLocalList, LibraryMasonryNavidromeList, LibraryMasonryOnlineList } from './LibraryMasonryHomeLists';
import { useLibraryMasonryHomeKeys } from './useLibraryMasonryHomeKeys';

// src/library/suites/masonry/LibraryMasonryHome.tsx
// 首页 surface 的瀑布流实现：顶上两排页签——来源（在线 / 本地 / Navidrome，可用性与不可用原因来自首页模型）
// 与来源下的分区（在线的歌单 / 电台 / 专辑，本地四个 section，Navidrome 五个 section）——下面是当前目录的
// 瀑布流卡片墙（LibraryMasonryDirectory）。来源、页签、在线列表、首页资源与动作都来自 Library Core（与网格的
// Grid3D、列表的 LibraryListHome 用同一套绑定、同一份首页资源，所以切 suite 不重新请求）；页签条交给首页
// surface 句柄（useLibraryHomeTabsRegistration）。在线页签未登录时是平台列表（LibraryMasonryAccountList），
// 已登录时 F2 打开它（切换平台、登出）；扫码登录框与切换确认由 account surface（LibraryMasonryAccount）画。
// P8 起集合页与歌手页也不回落网格（见 entry.ts）。更新徽标、搜索框、舞台入口属于网格的首页外观，这里不做。
// 这里不引用网格、TUI、列表的任何实现。

type SectionTab = { key: string; label: string; active: boolean; disabledReason?: string };

const LibraryMasonryHome: React.FC<LibraryHomeSurfaceProps> = (props) => {
    const {
        account,
        user,
        playlists,
        cloudPlaylist,
        navidromeEnabled,
        localMusicState,
        setLocalMusicState,
        homeResources,
        onOpenGridView,
        isInteractive,
        declaredActions,
        theme,
    } = props;
    const { t } = useTranslation();
    const isDaylight = useThemeSettingsStore(state => state.isDaylight);
    const accentColor = theme.accentColor || 'currentColor';
    // 在线页签的平台列表（F2）：已登录时替换目录列表；未登录时列表总是显示，与这个开关无关。
    const [accountsOpen, setAccountsOpen] = useState(false);

    // 与 Grid3D / LibraryListHome 同一套首页模型：来源与页签、在线列表（认领首页资源里的在线数据）、目录 key 与隐藏作用域。
    const sources = useLibraryHomeSources({ account, user, playlists, cloudPlaylist, navidromeEnabled });
    const { tab, setTab, online, tabs } = sources;
    const onlineList = useLibraryHomeOnline(homeResources, sources);
    const { scanPercent, snapshot: actionState } = useLibraryHomeActions(homeResources.actions);
    const { directoryKey, hiddenScope } = useLibraryHomeDirectory({
        tab,
        providerId: online.providerId,
        localRow: localMusicState.activeRow,
    });
    const navidromeSection = useNavidromeHomeSectionStore(state => state.section);
    const setNavidromeSection = useNavidromeHomeSectionStore(state => state.setSection);

    const selectTab = (key: LibraryHomeTabKey) => {
        const target = tabs.find(candidate => candidate.key === key);
        if (!target || target.disabledReason) return false;
        // 与 Grid3D / BravaisHome 相同：原生页签接手时通知宿主（重选当前页签也通知），开着的模组首页页面随之关掉。
        props.onNativeTabSelected?.();
        if (key !== tab) setAccountsOpen(false);
        setTab(key);
        return true;
    };
    useLibraryHomeTabsRegistration({
        getState: () => ({ active: tab, tabs }),
        setTab: selectTab,
    });

    const groups = useMemo(() => resolveHomeSourceGroups(tabs), [tabs]);
    const activeSource: LibraryHomeSourceGroup['source'] = isOnlineHomeTab(tab) ? 'online' : tab === 'local' ? 'local' : 'navidrome';
    const sourceLabel = (group: LibraryHomeSourceGroup) => (
        group.source === 'online' ? online.providerLabel : group.tabs[0]?.label ?? group.source
    );
    const selectSource = (group: LibraryHomeSourceGroup) => {
        if (group.disabledReason) return;
        // 在线来源回到当前的在线页签（不可用时取第一个可用的）。
        const current = group.tabs.find(candidate => candidate.key === tab && !candidate.disabledReason);
        const target = current ?? group.tabs.find(candidate => !candidate.disabledReason);
        if (target) selectTab(target.key);
    };

    // 当前来源下的分区：在线是三个在线页签，本地与 Navidrome 是各自的 section。
    const localSectionKey = localHomeSectionOfRow(localMusicState.activeRow).key;
    const sections: SectionTab[] = activeSource === 'online'
        ? (groups.find(group => group.source === 'online')?.tabs ?? []).map(candidate => ({
            key: candidate.key,
            label: candidate.label,
            active: candidate.key === tab,
            disabledReason: candidate.disabledReason,
        }))
        : activeSource === 'local'
            ? LOCAL_HOME_SECTIONS.map(section => ({
                key: section.key,
                label: t(section.labelKey) || (section.fallbackLabelKey ? t(section.fallbackLabelKey) : section.key),
                active: section.key === localSectionKey,
            }))
            : NAVIDROME_HOME_SECTIONS.map(section => ({
                key: section.key,
                label: t(section.labelKey),
                active: section.key === navidromeSection,
            }));
    const selectSection = (key: string) => {
        if (activeSource === 'online') {
            selectTab(key as LibraryHomeTabKey);
        } else if (activeSource === 'local') {
            const section = LOCAL_HOME_SECTIONS.find(candidate => candidate.key === key);
            if (section) setLocalMusicState(previous => ({ ...previous, activeRow: section.row }));
        } else {
            const section = NAVIDROME_HOME_SECTIONS.find(candidate => candidate.key === key);
            if (section) setNavidromeSection(section.key);
        }
    };

    // 平台换了（确认切换之后）、或当前平台变成未登录（列表本来就是页签内容）时收起 F2 的平台列表，
    // 之后登录成功回到的是新平台的内容，而不是一个还开着的列表。
    const isGuest = online.accountView === 'guest';
    useEffect(() => setAccountsOpen(false), [online.providerId, isGuest]);
    const toggleAccounts = () => {
        if (activeSource !== 'online') {
            const onlineGroup = groups.find(group => group.source === 'online');
            if (!onlineGroup || onlineGroup.disabledReason) return;
            selectSource(onlineGroup);
            setAccountsOpen(true);
            return;
        }
        // 未登录时平台列表本来就是在线页签的内容，F2 不另开一层。
        if (isGuest) return;
        setAccountsOpen(open => !open);
    };

    // Tab / F6 不在这里抢：页签是原生按钮（见 useLibraryMasonryHomeKeys）。
    useLibraryMasonryHomeKeys({ isActive: isInteractive, onToggleAccounts: toggleAccounts });

    const common = {
        directoryKey,
        hiddenScope,
        declaredActions,
        isInteractive,
        accentColor,
        isDaylight,
        homeActions: homeResources.actions,
        onOpenGridView,
        directoryActions: props.directoryActions,
    };
    // 开发版的 suite 切换浮层在首页上贴着左下角：给它留出底部的一行，别盖住内容。
    const devSwitchGutter = import.meta.env.DEV ? 'pb-8' : '';
    // 顶上让出桌面版自绘标题栏的拖拽区（h-8，盖在整个窗口最上面），否则来源页签点不到；网格的首页页头同样留了 p-8。

    return (
        <div
            data-library-home="masonry"
            data-ponder-page-scope="none"
            className={`relative flex h-full w-full flex-col overflow-hidden pt-8 ${devSwitchGutter}`}
            style={{ backgroundColor: 'var(--bg-color)', color: 'var(--text-primary)' }}
        >
            <header className="shrink-0 border-b border-current/10 px-4 pb-2 pt-1">
                <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label={t('libraryTui.homeSources')}>
                    {groups.map(group => {
                        const active = group.source === activeSource;
                        return (
                            <button
                                key={group.source}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                data-masonry-source={group.source}
                                disabled={Boolean(group.disabledReason)}
                                title={group.disabledReason || undefined}
                                onClick={() => selectSource(group)}
                                className={`rounded-full px-3 py-1 text-[13px] ${active ? 'font-semibold' : 'opacity-60 hover:opacity-100'} disabled:cursor-not-allowed disabled:line-through disabled:opacity-30`}
                                style={active ? { backgroundColor: accentColor, color: '#fff' } : undefined}
                            >
                                {sourceLabel(group)}
                            </button>
                        );
                    })}
                    {actionState.scan?.active ? (
                        <span className="ml-auto tabular-nums text-[12px] opacity-60" data-masonry-scan>{`${t('options.scanProgress')} ${scanPercent}%`}</span>
                    ) : null}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[12px]" role="tablist">
                    {sections.map(section => (
                        <button
                            key={section.key}
                            type="button"
                            role="tab"
                            aria-selected={section.active}
                            data-masonry-section={section.key}
                            disabled={Boolean(section.disabledReason)}
                            title={section.disabledReason || undefined}
                            onClick={() => selectSection(section.key)}
                            className={`${section.active ? 'font-semibold underline underline-offset-4' : 'opacity-60 hover:opacity-100'} disabled:cursor-not-allowed disabled:opacity-30`}
                            style={section.active ? { color: accentColor } : undefined}
                        >
                            {section.label}
                        </button>
                    ))}
                </div>
            </header>

            {activeSource === 'online' ? (
                <LibraryMasonryOnlineList
                    {...common}
                    tab={tab}
                    online={online}
                    list={onlineList}
                    account={account}
                    accountsOpen={accountsOpen}
                    onCloseAccounts={() => setAccountsOpen(false)}
                />
            ) : activeSource === 'local' ? (
                <LibraryMasonryLocalList
                    {...common}
                    localSongs={props.localSongs}
                    localPlaylists={props.localPlaylists}
                    catalog={props.localLibraryCatalog}
                    activeRow={localMusicState.activeRow}
                    setActiveRow={row => setLocalMusicState(previous => ({ ...previous, activeRow: row }))}
                    treesResource={homeResources.localDirectoryTrees}
                />
            ) : (
                <LibraryMasonryNavidromeList
                    {...common}
                    overview={homeResources.navidromeOverview}
                    onOpenSettings={props.onOpenSettings ? () => props.onOpenSettings?.('help') : undefined}
                />
            )}
        </div>
    );
};

export default LibraryMasonryHome;
