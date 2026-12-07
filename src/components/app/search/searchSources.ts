import { useMemo, useSyncExternalStore } from 'react';
import type { OnlineProviderId, ProviderAccountSummary } from '../../../types/onlineMusic';
import type { SearchSource } from '../../../stores/useSearchNavigationStore';
import { canSwitchToProviderDirectly } from '../../../library/core/account/onlineProviderAccountView';
import { resolveActiveProviderId } from '../../../library/core/account/accountRules';
import { omni } from '../../../services/onlineMusic/omni';
import { getNavidromeConfig } from '../../../services/navidromeService';
import { useOnlineProviderAccountStore } from '../../../stores/useOnlineProviderAccountStore';
import { useLibraryStore } from '../../../stores/useLibraryStore';

// src/components/app/search/searchSources.ts
// 搜索页列出哪些来源：当前在线平台，加上已经登录的、不需要登录的在线平台；本地曲库里有歌才列本地，Navidrome
// 开着并且填好了服务器才列它。没登录的在线平台不列（搜到了也放不了它的歌）。例外是粘贴链接的平台：
// 它不搜关键词、不用登录、也不需要配好后端，链接直接进官方嵌入播放器，所以没配好时也列出来。

type SearchSourceAvailability = {
    providers: readonly ProviderAccountSummary[];
    activeProviderId: OnlineProviderId;
    hasLocalSongs: boolean;
    navidromeReady: boolean;
};

/** 粘贴链接的入口：声明了这项能力、且关键词搜索在这台机器上不可用（后端没配好）或根本没有时才算。搜索未声明时按没有算，与 omni.isLinkPasteProvider 同一条规则。 */
const isLinkPasteEntry = (provider: ProviderAccountSummary): boolean => (
    provider.linkPaste === true && (!provider.availability.configured || provider.search !== true)
);

/** 不进搜索页标签的平台：Apple Music 的粘贴入口已拿掉（2026-12-07），标签只剩空壳，搜索页不再列它。登录窗口的入口也已拿掉（账户列表不再列没有登录入口的平台），嵌入播放器本身不动。 */
const isExcludedSearchTab = (providerId: OnlineProviderId): boolean => providerId === 'appleMusic';

/** 按上面的规则排出来源：当前平台在最前，其余在线平台按注册顺序，然后本地、Navidrome。 */
export const resolveSearchSources = ({
    providers,
    activeProviderId,
    hasLocalSongs,
    navidromeReady,
}: SearchSourceAvailability): SearchSource[] => {
    const others = providers
        .filter(provider => provider.providerId !== activeProviderId
            && !isExcludedSearchTab(provider.providerId)
            && (isLinkPasteEntry(provider)
                || (provider.availability.configured && canSwitchToProviderDirectly(provider))))
        .map(provider => provider.providerId);
    return [
        activeProviderId,
        ...others,
        ...(hasLocalSongs ? ['local' as const] : []),
        ...(navidromeReady ? ['navidrome' as const] : []),
    ];
};

/** 搜索页里粘贴链接的那几个来源。 */
export const resolveLinkPasteSources = (providers: readonly ProviderAccountSummary[]): SearchSource[] => (
    providers.filter(provider => isLinkPasteEntry(provider) && !isExcludedSearchTab(provider.providerId)).map(provider => provider.providerId)
);

/** Navidrome 开着，并且存着服务器地址与用户名。 */
const isNavidromeReady = (enabled: boolean): boolean => {
    if (!enabled) return false;
    const config = getNavidromeConfig();
    return Boolean(config?.serverUrl && config.username);
};

const subscribeProviders = (listener: () => void) => omni.subscribeProviders(listener);
const getProviderRegistryVersion = () => omni.getProviderRegistryVersion();

/**
 * 搜索页此刻的来源与当前平台（存的平台不在了时是回落后的那个）：账户 store 与 provider 注册表（mod 源增删）变了就重排。
 * `linkPasteSources` 是来源里粘贴链接的那几个：选到它们时顶栏不再是关键词搜索框。
 */
export const useSearchSources = (hasLocalSongs: boolean): { sources: SearchSource[]; activeProviderId: OnlineProviderId; linkPasteSources: SearchSource[] } => {
    const storedProviderId = useOnlineProviderAccountStore(state => state.activeProviderId);
    // 这里只看各平台登没登录：点红心、读喜欢列表不改这串字，搜索页不跟着重渲染。
    const signIns = useOnlineProviderAccountStore(state => Object.entries(state.accounts)
        .map(([providerId, account]) => `${providerId}:${account.status}`)
        .join('|'));
    const navidromeEnabled = useLibraryStore(state => state.navidromeEnabled);
    const registryVersion = useSyncExternalStore(subscribeProviders, getProviderRegistryVersion);
    // Read on every render: saving or clearing the server settings writes no store, so nothing would tell a memo.
    const navidromeReady = isNavidromeReady(navidromeEnabled);

    return useMemo(() => {
        const providers = omni.getProviderSummaries();
        const activeProviderId = resolveActiveProviderId(providers, storedProviderId);
        return {
            activeProviderId,
            sources: resolveSearchSources({
                providers,
                activeProviderId,
                hasLocalSongs,
                navidromeReady,
            }),
            linkPasteSources: resolveLinkPasteSources(providers),
        };
    // signIns 与 registryVersion 只为在它们变了时重读摘要。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [signIns, hasLocalSongs, navidromeReady, registryVersion, storedProviderId]);
};
