import { useEffect, useState, useSyncExternalStore } from 'react';
import { listeningRecordsOf, watchRecentPlays, type ListeningRecord } from '../app/home/explore/recentPlays';
import { historyScopes } from '../app/scratchpad/useScratchpadHistory';
import { omni } from '../../services/onlineMusic/omni';
import { useOnlineProviderAccountStore } from '../../stores/useOnlineProviderAccountStore';
import { mergeListeningRecords } from './listeningStats';

// src/components/playback-history/useListeningRecords.ts
// 听歌统计与推荐读的那一份收听记录：每个在线平台按它此刻登录的账户、本地文件、此刻连着的
// Navidrome 各读最近 30 天的收听记录，合成一条（和速记簿「播放历史」读的是同一批来源，
// historyScopes）。放了一首、换了账户、平台增减时上面三处订阅任一变化都会重渲染，这里直接重读；
// 读本身按 plays 数组缓存过，合并也很轻，不另做 useMemo。

const subscribeProviders = (listener: () => void) => omni.subscribeProviders(listener);
const providerRegistryVersion = () => omni.getProviderRegistryVersion();

export const useListeningRecords = (): readonly ListeningRecord[] => {
    const [, setVersion] = useState(0);
    useEffect(() => watchRecentPlays(() => setVersion(current => current + 1)), []);
    useSyncExternalStore(subscribeProviders, providerRegistryVersion);
    // 平台摘要里的 user 来自账户 store：换了账户也重读。
    useOnlineProviderAccountStore(state => state.accounts);
    return mergeListeningRecords(historyScopes().map(listeningRecordsOf));
};
