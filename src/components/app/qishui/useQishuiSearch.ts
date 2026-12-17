import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { UnifiedSong } from '../../../types';
import type { OmniProviderId } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';
import { omni } from '../../../services/onlineMusic/omni';
import { extractShareTarget, resolveTrackShare, trackPlayPayloadToSongResult } from '../../../services/trackPlayService';

// src/components/app/qishui/useQishuiSearch.ts
// 汽水标签页的搜索状态：顶栏一个输入框同时接关键词搜索与粘贴分享解析，
// 状态抬到搜索页（SearchWorkspace）——输入框画在平台标签上面、结果区画
// 在下面，两边共用同一份状态。以前这份状态活在标签页体内，切走标签页
// 时跟着卸载；抬上来后，离开汽水标签页或关掉搜索页时由 reset() 清一次，
// 是同一回事。

/** 搜到的这页结果是哪家平台答上来的：汽水自己的，或汽水没有时顶上的另一家。 */
export type QishuiSearchErrorKind = '' | 'auth-expired' | 'failed';

/**
 * 汽水先答的等待上限：超过这么久还没答上来，就并行问兜底平台（谁先有歌谁上，
 * 来源照样标注）。汽水自己的搜索客户端超时是 10 秒，等满它才问兜底，慢网络下
 * 搜索页要干等十几秒；3 秒还没答，多半是上游慢或没结果，不值得再等。
 */
export const QISHUI_SEARCH_FALLBACK_AFTER_MS = 3_000;

// 分享解析自己的失败原因，配给粘贴框的文案；与原来 QishuiPasteForm 里那份一致。
const reasonKey = (reason: string): string => {
    switch (reason) {
        case 'auth-expired': return 'qishui.cookieAuthExpired';
        case 'auth-required': return 'qishui.cookieAuthRequired';
        case 'not-found': return 'qishui.shareNotFound';
        case 'encrypted': return 'qishui.shareEncrypted';
        case 'unreachable': return 'qishui.shareUnreachable';
        default: return 'qishui.shareEmpty';
    }
};

export const useQishuiSearch = (onPlayTrack: (track: UnifiedSong) => void) => {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const [submitted, setSubmitted] = useState('');
    const [results, setResults] = useState<UnifiedSong[]>([]);
    const [source, setSource] = useState<OmniProviderId | null>(null);
    const [isSearching, setIsSearching] = useState(false);
    const [isResolving, setIsResolving] = useState(false);
    const [error, setError] = useState<QishuiSearchErrorKind>('');
    const [shareError, setShareError] = useState('');
    const [scrollTop, setScrollTop] = useState(0);
    // 连着搜两次时，先发的慢请求不许盖掉后一次的结果：只有最新一次搜索能写 state。
    // 搜索与解析各用各的号码：两者互不作废，忙标志才不会被对方的过期 return 卡死。
    const searchRequestIdRef = useRef(0);
    const resolveRequestIdRef = useRef(0);

    const runSearch = useCallback(async (keyword: string) => {
        const q = keyword.trim();
        const requestId = ++searchRequestIdRef.current;
        setSubmitted(q);
        // 一次新的关键词提交，盖掉上一条粘贴解析的报错。
        setShareError('');
        if (!q) {
            setResults([]);
            setSource(null);
            setError('');
            // 新搜索从顶上开始：列表按旧滚动位置恢复会把新结果打开在中部，
            // 页眉收起也跟着旧位置走；空提交同样清掉，下一次搜索不沿用。
            setScrollTop(0);
            return;
        }
        setIsSearching(true);
        setError('');
        try {
            // 汽水先答，答不上来由另一家能搜的平台顶上；谁答的写谁，不把别家的歌说成汽水的。
            const { page, providerId: answeredId, primaryError, fallbackError } = await omni.searchProviderSongsWithFallback('qishui', q, { limit: 20, offset: 0 }, { session: 'soda-search' }, { fallbackAfterMs: QISHUI_SEARCH_FALLBACK_AFTER_MS });
            if (requestId !== searchRequestIdRef.current) return;
            // 新结果从顶上开始：和 submitSearch 一样，落点与 isSearching
            // 翻 false 同一批把 scrollTop 清零；不这样做，列表卸载时
            // cleanup 会把旧滚动位置写回来，恢复 effect 再把新结果
            // 挂回旧位置，页眉收起也跟着旧位置走。
            setScrollTop(0);
            setResults(page.items);
            setSource(answeredId);
            // 凭证过期时先说过期：这是唯一可行的指引（去设置里重新绑定），别让它淹没在通用失败里。
            if (primaryError instanceof OnlineProviderError && primaryError.code === 'auth-expired') {
                setError('auth-expired');
            } else if (page.items.length === 0) {
                // 两边都没答上来才算失败；只是搜不到（都没错）就走下面的无结果文案。
                setError(primaryError !== undefined || fallbackError !== undefined ? 'failed' : '');
            }
        } catch {
            if (requestId !== searchRequestIdRef.current) return;
            setScrollTop(0);
            setResults([]);
            setSource(null);
            setError('failed');
        } finally {
            if (requestId === searchRequestIdRef.current) setIsSearching(false);
        }
    }, []);

    // 原来粘贴框的提交逻辑：解析出曲目就直接播；解析失败只报粘贴的错。
    const resolveShare = useCallback(async (value: string) => {
        // 防旧号码：解析回来时人可能已经切走标签或关了搜索，reset() 会把
        // 号码作废，过期的解析不许再播歌、也不许再写报错。
        const requestId = ++resolveRequestIdRef.current;
        setIsResolving(true);
        setShareError('');
        setError('');
        try {
            const resolution = await resolveTrackShare(value);
            if (requestId !== resolveRequestIdRef.current) return;
            if (resolution.kind === 'track') {
                const song = trackPlayPayloadToSongResult(resolution.payload);
                if (song) {
                    // 输入框和下面的结果有意不动：跟原来粘贴框播完后的样子一致，
                    // 输入里还留着刚解析的链接。
                    onPlayTrack(song);
                    return;
                }
                setShareError(t('qishui.shareUnreachable'));
                return;
            }
            if (resolution.kind === 'video') {
                // 视频分享没有可播的曲目：说清楚，不编一首出来。
                setShareError(t('qishui.shareVideoNoTrack'));
                return;
            }
            setShareError(t(reasonKey(resolution.reason)));
        } catch {
            // 解析本身极少抛错（取数全 catch，只有损坏缓存行一类极端情况）；
            // 抛了也别让按钮永久卡死，按解析失败报。
            if (requestId !== resolveRequestIdRef.current) return;
            setShareError(t('qishui.shareUnreachable'));
        } finally {
            if (requestId === resolveRequestIdRef.current) setIsResolving(false);
        }
    }, [onPlayTrack, t]);

    /**
     * 顶栏统一入口的提交：输入里带着链接或曲目 ID 就走粘贴解析，解析失败
     * 只报粘贴的错，不悄悄当歌名去搜；否则走关键词搜索。检测规则就是粘
     * 贴解析自己的 extractShareTarget：先找 URL，没有 URL 再找 15 位以上
     * 的纯数字曲目 ID，都没有才算歌名。
     */
    const submit = useCallback(() => {
        // 忙时不接新单：按钮本来就是禁用的，这里是第二道防线；万一有重叠
        // 提交，先一次的结果由号码守卫丢掉。
        if (isSearching || isResolving) return;
        const value = query.trim();
        if (!value) return;
        if (extractShareTarget(value).kind !== 'none') {
            void resolveShare(value);
            return;
        }
        void runSearch(value);
    }, [isResolving, isSearching, query, resolveShare, runSearch]);

    // 离开汽水标签页（或关掉搜索页）就清掉：以前这份状态活在标签页体内，
    // 切走标签页时跟着卸载；状态抬到搜索页后，靠这里复现同一次清空。
    const reset = useCallback(() => {
        searchRequestIdRef.current += 1;
        resolveRequestIdRef.current += 1;
        setQuery('');
        setSubmitted('');
        setResults([]);
        setSource(null);
        setIsSearching(false);
        setIsResolving(false);
        setError('');
        setShareError('');
        setScrollTop(0);
    }, []);

    const searched = submitted.trim() !== '';

    return {
        query,
        setQuery,
        submitted,
        results,
        source,
        isSearching,
        isResolving,
        isBusy: isSearching || isResolving,
        error,
        shareError,
        scrollTop,
        setScrollTop,
        searched,
        runSearch,
        submit,
        reset,
    };
};

export type QishuiSearch = ReturnType<typeof useQishuiSearch>;
