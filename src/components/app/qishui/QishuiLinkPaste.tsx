import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { UnifiedSong } from '../../../types';
import type { MediaId, OmniCollection, ProviderCollection } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';
import { omni } from '../../../services/onlineMusic/omni';
import { extractShareTarget } from '../../../services/trackPlayService';
import SearchResultsList from '../search/SearchResultsList';
import type { QishuiSearch } from './useQishuiSearch';
import { useElapsedSeconds } from '../../../hooks/useElapsedSeconds';

// Qishui on the web: the pasted-link entry on the search page. No bridge here,
// so a pasted share link (or a bare track id) resolves through `/api/track`
// and plays as a normal queued song; the recommended playlists below come
// from the same-origin `/api/qishuiRecommend` endpoint. The desktop never
// sees this file: there the bridge is up, so the source is a keyword search.
// Keyword search and pasted-link resolving share one input box at the top of
// the search page, above the source tabs (see QishuiSearchForm); this file
// only draws what stays below the tabs: the results, or the recommended
// playlists when nothing was searched yet.

type QishuiSearchFormProps = {
    /** 输入框现在的值。 */
    value: string;
    onChange: (value: string) => void;
    /** 正在搜歌名或正在解析链接时，按钮不可点。 */
    isBusy: boolean;
    onSubmit: () => void;
    /** 顶栏里占满一行时传 'flex-1'。 */
    className?: string;
};

/**
 * 汽水标签页顶栏的统一输入框：歌名/歌手与分享链接/曲目 ID 共用一个框。
 * 输入里带着链接或曲目 ID 时按钮说“解析并播放”，否则说“搜索”；检测
 * 规则与粘贴解析共用 extractShareTarget（先找 URL，没有再找 15 位以上
 * 的纯数字曲目 ID）。空输入时按钮不可点。
 */
export const QishuiSearchForm: React.FC<QishuiSearchFormProps> = ({ value, onChange, isBusy, onSubmit, className }) => {
    const { t } = useTranslation();
    const isShareTarget = extractShareTarget(value).kind !== 'none';
    const empty = value.trim() === '';
    return (
        <form
            className={`search-field ${className ?? 'shrink-0'}`}
            onSubmit={(event) => {
                event.preventDefault();
                onSubmit();
            }}
        >
            <span className={`search-field-mark ${isBusy ? 'is-busy' : ''}`} aria-hidden="true" />
            <input
                value={value}
                onChange={event => onChange(event.target.value)}
                placeholder={t('qishui.searchUnifiedPlaceholder')}
                aria-label={t('qishui.searchUnifiedPlaceholder')}
            />
            <button
                type="submit"
                disabled={isBusy || empty}
                className="search-flat-button shrink-0"
            >
                {isShareTarget ? t('qishui.pastePlay') : t('qishui.searchButton')}
            </button>
        </form>
    );
};

type QishuiTabBodyProps = {
    /** 顶栏统一输入框共用的搜索状态（useQishuiSearch），由搜索页持有。 */
    search: QishuiSearch;
    /** 歌单或推荐歌单的滚动位置：交给搜索页收起矮视口下的页眉。 */
    onListScroll?: (scrollTop: number) => void;
    onPlayTrack: (track: UnifiedSong) => void;
    onAddTrackToQueue: (track: UnifiedSong) => void;
    onCollectTrack?: (track: UnifiedSong) => void;
    canSaveTrackToPlaylist?: (track: UnifiedSong) => boolean;
    onSaveTrackToPlaylist?: (track: UnifiedSong) => void;
    onOpenArtist: (track: UnifiedSong, artistName: string, artistId?: MediaId, entityId?: string) => void;
    onOpenAlbum: (track: UnifiedSong, albumName: string, albumId?: MediaId, entityId?: string) => void;
    onOpenCollection: (collection: OmniCollection) => void;
};

/**
 * 汽水标签页在平台标签下面的那块内容：搜到的歌（没搜时是推荐歌单）。
 * 关键词搜索框与粘贴分享入口已经合成顶栏的一个输入框，不在这里。
 * 搜索先问汽水自己的搜索（同源 `/api/qishuiSearch`，带已绑定的 Cookie）：
 * 有结果就播汽水的；汽水搜不到或没答上来，就问另一家能搜的平台顶上——
 * 歌照样出得来，只是来源写清楚，不把别家的歌说成汽水的。
 */
export const QishuiTabBody: React.FC<QishuiTabBodyProps> = ({
    search,
    onListScroll,
    onPlayTrack,
    onAddTrackToQueue,
    onCollectTrack,
    canSaveTrackToPlaylist,
    onSaveTrackToPlaylist,
    onOpenArtist,
    onOpenAlbum,
    onOpenCollection,
}) => {
    const { t } = useTranslation();
    const { submitted, results, source, isSearching, error, shareError, scrollTop, setScrollTop, searched, runSearch } = search;
    // 搜歌进度：和搜索页一致，转圈之外说已等秒数。
    const searchWaitSeconds = useElapsedSeconds(isSearching, undefined, submitted);

    return (
        <div className="flex h-full flex-col gap-4">
            {shareError ? (
                <p className="shrink-0 text-sm font-semibold opacity-70" role="alert">{shareError}</p>
            ) : null}
            {error === 'auth-expired' ? (
                <p className="shrink-0 text-sm font-semibold opacity-70" role="alert">{t('qishui.cookieAuthExpired')}</p>
            ) : null}
            {source !== null && source !== 'qishui' && results.length > 0 ? (
                <p className="shrink-0 text-sm font-semibold opacity-60">{t('qishui.searchFallbackOther', { provider: omni.getProviderLabel(source) })}</p>
            ) : null}
            <div className="min-h-0 flex-1">
                {isSearching ? (
                    <div className="flex h-full flex-col items-center justify-center gap-4">
                        <div className="search-loader" role="status" aria-label={t('localMusic.searching')}>
                            <i />
                            <i />
                            <i />
                        </div>
                        <p className="text-sm font-semibold tabular-nums opacity-60">{t('search.waiting', { seconds: searchWaitSeconds })}</p>
                    </div>
                ) : error === 'failed' && results.length === 0 ? (
                    <div className="flex h-full flex-col items-center justify-center gap-6 text-center">
                        <div className="search-void" aria-hidden="true" />
                        <p className="text-sm font-semibold opacity-70">{t('search.error')}</p>
                        <button
                            type="button"
                            onClick={() => void runSearch(submitted)}
                            className="search-flat-button"
                        >
                            {t('search.retry')}
                        </button>
                    </div>
                ) : searched ? (
                    results.length > 0 ? (
                        <SearchResultsList
                            tracks={results}
                            revealKey={`qishui-search:${submitted}:${source ?? ''}`}
                            scrollTop={scrollTop}
                            onScrollTopChange={setScrollTop}
                            onListScroll={onListScroll}
                            onPlayTrack={onPlayTrack}
                            onAddTrackToQueue={onAddTrackToQueue}
                            onCollectTrack={onCollectTrack}
                            canSaveTrackToPlaylist={canSaveTrackToPlaylist}
                            onSaveTrackToPlaylist={onSaveTrackToPlaylist}
                            onOpenArtist={onOpenArtist}
                            onOpenAlbum={onOpenAlbum}
                            onOpenCollection={onOpenCollection}
                        />
                    ) : (
                        <div className="flex h-full flex-col items-center justify-center gap-6 text-center">
                            <div className="search-void" aria-hidden="true" />
                            <p className="text-sm font-semibold opacity-60">{t('home.noResults')}</p>
                        </div>
                    )
                ) : (
                    <QishuiRecommendedPlaylists onOpenCollection={onOpenCollection} onListScroll={onListScroll} />
                )}
            </div>
        </div>
    );
};

type QishuiRecommendedPlaylistsProps = {
    onOpenCollection: (collection: OmniCollection) => void;
    /** 歌单网格的滚动位置：交给搜索页收起矮视口下的页眉。 */
    onListScroll?: (scrollTop: number) => void;
};

export const QishuiRecommendedPlaylists: React.FC<QishuiRecommendedPlaylistsProps> = ({ onOpenCollection, onListScroll }) => {
    const { t } = useTranslation();
    const [collections, setCollections] = useState<ProviderCollection[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState('');

    const load = useCallback(async () => {
        setIsLoading(true);
        setError('');
        try {
            const lists = await omni.getProviderRecommendedCollections('qishui', 20);
            setCollections(lists);
        } catch (thrown) {
            if (thrown instanceof OnlineProviderError && thrown.code === 'auth-expired') {
                setError(t('qishui.cookieAuthExpired'));
            } else if (thrown instanceof OnlineProviderError && thrown.code === 'auth-required') {
                setError(t('qishui.cookieAuthRequired'));
            } else {
                setError(t('qishui.recommendedFailed'));
            }
        } finally {
            setIsLoading(false);
        }
    }, [t]);

    useEffect(() => {
        void load();
    }, [load]);

    return (
        <div className="flex h-full flex-col gap-4">
            <h2 className="text-sm font-semibold opacity-70">{t('qishui.recommendedPlaylists')}</h2>
            {isLoading ? (
                <div className="flex h-full items-center justify-center">
                    <div className="search-loader" role="status" aria-label={t('qishui.recommendedLoading')}>
                        <i />
                        <i />
                        <i />
                    </div>
                </div>
            ) : error ? (
                <div className="flex h-full flex-col items-center justify-center gap-6 text-center">
                    <div className="search-void" aria-hidden="true" />
                    <p className="text-sm font-semibold opacity-70">{error}</p>
                    <button
                        type="button"
                        onClick={() => void load()}
                        className="search-flat-button"
                    >
                        {t('search.retry')}
                    </button>
                </div>
            ) : collections.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-6 text-center">
                    <div className="search-void" aria-hidden="true" />
                    <p className="text-sm font-semibold opacity-60">{t('qishui.recommendedEmpty')}</p>
                </div>
            ) : (
                <div className="grid grid-cols-2 gap-4 overflow-y-auto sm:grid-cols-3 lg:grid-cols-4" onScroll={event => onListScroll?.(event.currentTarget.scrollTop)}>
                    {collections.map(collection => (
                        <button
                            key={collection.id}
                            type="button"
                            onClick={() => onOpenCollection(collection)}
                            className="flex flex-col gap-2 text-left"
                        >
                            {collection.coverUrl ? (
                                <img src={collection.coverUrl} alt="" className="aspect-square w-full rounded-lg object-cover" />
                            ) : (
                                <div className="aspect-square w-full rounded-lg opacity-20" style={{ backgroundColor: 'var(--search-ink)' }} aria-hidden="true" />
                            )}
                            <span className="text-sm font-semibold leading-snug">{collection.name}</span>
                            <span className="text-xs opacity-60">
                                {collection.trackCount !== undefined ? t('qishui.trackCount', { n: collection.trackCount }) : collection.description ?? ''}
                            </span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
};
