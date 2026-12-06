import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { UnifiedSong } from '../../../types';
import type { MediaId, OmniCollection, OmniProviderId, ProviderCollection } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';
import { omni } from '../../../services/onlineMusic/omni';
import { resolveTrackShare, trackPlayPayloadToSongResult } from '../../../services/trackPlayService';
import SearchResultsList from '../search/SearchResultsList';

// Qishui on the web: the pasted-link entry on the search page. No bridge here,
// so a pasted share link (or a bare track id) resolves through `/api/track`
// and plays as a normal queued song; the recommended playlists below come
// from the same-origin `/api/qishuiRecommend` endpoint. The desktop never
// sees this file: there the bridge is up, so the source is a keyword search.

// The share resolver's own reasons, worded for the paste box.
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

type QishuiPasteFormProps = {
    onPlayTrack: (track: UnifiedSong) => void;
};

export const QishuiPasteForm: React.FC<QishuiPasteFormProps> = ({ onPlayTrack }) => {
    const { t } = useTranslation();
    const [text, setText] = useState('');
    const [error, setError] = useState('');
    const [isResolving, setIsResolving] = useState(false);

    const handleSubmit = useCallback(async () => {
        const value = text.trim();
        if (!value) {
            setError(t('qishui.shareEmpty'));
            return;
        }
        setIsResolving(true);
        setError('');
        const resolution = await resolveTrackShare(value);
        setIsResolving(false);
        if (resolution.kind === 'track') {
            const song = trackPlayPayloadToSongResult(resolution.payload);
            if (song) {
                onPlayTrack(song);
                return;
            }
            setError(t('qishui.shareUnreachable'));
            return;
        }
        if (resolution.kind === 'video') {
            // A video share has no track to play: say so, and do not invent one.
            setError(t('qishui.shareVideoNoTrack'));
            return;
        }
        setError(t(reasonKey(resolution.reason)));
    }, [onPlayTrack, text, t]);

    return (
        <div className="min-w-0 flex-1">
            <form
                className="search-field"
                onSubmit={(event) => {
                    event.preventDefault();
                    void handleSubmit();
                }}
            >
                <span className={`search-field-mark ${isResolving ? 'is-busy' : ''}`} aria-hidden="true" />
                <input
                    value={text}
                    onChange={event => setText(event.target.value)}
                    placeholder={t('qishui.pastePlaceholder')}
                    aria-label={t('qishui.pastePlaceholder')}
                />
                <button
                    type="submit"
                    disabled={isResolving}
                    className="search-flat-button shrink-0"
                >
                    {t('qishui.pastePlay')}
                </button>
            </form>
            {error ? (
                <p className="mt-2 text-sm font-semibold opacity-70" role="alert">{error}</p>
            ) : null}
        </div>
    );
};

type QishuiTabBodyProps = {
    onPlayTrack: (track: UnifiedSong) => void;
    onAddTrackToQueue: (track: UnifiedSong) => void;
    onCollectTrack?: (track: UnifiedSong) => void;
    canSaveTrackToPlaylist?: (track: UnifiedSong) => boolean;
    onSaveTrackToPlaylist?: (track: UnifiedSong) => void;
    onOpenArtist: (track: UnifiedSong, artistName: string, artistId?: MediaId, entityId?: string) => void;
    onOpenAlbum: (track: UnifiedSong, albumName: string, albumId?: MediaId, entityId?: string) => void;
    onOpenCollection: (collection: OmniCollection) => void;
};

/** 搜到的这页结果是哪家平台答上来的：汽水自己的，或汽水没有时顶上的另一家。 */
type SearchErrorKind = '' | 'auth-expired' | 'failed';

/**
 * 汽水标签页的整块内容：上面是关键词搜索框，紧跟着就是搜到的歌（没搜时
 * 是推荐歌单），粘贴分享入口在最下面。
 * 搜索先问汽水自己的搜索（同源 `/api/qishuiSearch`，带已绑定的 Cookie）：
 * 有结果就播汽水的；汽水搜不到或没答上来，就问另一家能搜的平台顶上——
 * 歌照样出得来，只是来源写清楚，不把别家的歌说成汽水的。
 */
export const QishuiTabBody: React.FC<QishuiTabBodyProps> = ({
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
    const [query, setQuery] = useState('');
    const [submitted, setSubmitted] = useState('');
    const [results, setResults] = useState<UnifiedSong[]>([]);
    const [source, setSource] = useState<OmniProviderId | null>(null);
    const [isSearching, setIsSearching] = useState(false);
    const [error, setError] = useState<SearchErrorKind>('');
    const [scrollTop, setScrollTop] = useState(0);
    // 连着搜两次时，先发的慢请求不许盖掉后一次的结果：只有最新一次搜索能写 state。
    const requestIdRef = useRef(0);

    const runSearch = useCallback(async (keyword: string) => {
        const q = keyword.trim();
        const requestId = ++requestIdRef.current;
        setSubmitted(q);
        if (!q) {
            setResults([]);
            setSource(null);
            setError('');
            return;
        }
        setIsSearching(true);
        setError('');
        try {
            // 汽水先答，答不上来由另一家能搜的平台顶上；谁答的写谁，不把别家的歌说成汽水的。
            const { page, providerId: answeredId, primaryError, fallbackError } = await omni.searchProviderSongsWithFallback('qishui', q, { limit: 20, offset: 0 });
            if (requestId !== requestIdRef.current) return;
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
            if (requestId !== requestIdRef.current) return;
            setResults([]);
            setSource(null);
            setError('failed');
        } finally {
            if (requestId === requestIdRef.current) setIsSearching(false);
        }
    }, []);

    const searched = submitted.trim() !== '';

    return (
        <div className="flex h-full flex-col gap-4">
            <form
                className="search-field shrink-0"
                onSubmit={(event) => {
                    event.preventDefault();
                    void runSearch(query);
                }}
            >
                <span className={`search-field-mark ${isSearching ? 'is-busy' : ''}`} aria-hidden="true" />
                <input
                    value={query}
                    onChange={event => setQuery(event.target.value)}
                    placeholder={t('qishui.searchPlaceholder')}
                    aria-label={t('qishui.searchPlaceholder')}
                />
                <button
                    type="submit"
                    disabled={isSearching}
                    className="search-flat-button shrink-0"
                >
                    {t('qishui.searchButton')}
                </button>
            </form>
            {error === 'auth-expired' ? (
                <p className="shrink-0 text-sm font-semibold opacity-70" role="alert">{t('qishui.cookieAuthExpired')}</p>
            ) : null}
            {source !== null && source !== 'qishui' && results.length > 0 ? (
                <p className="shrink-0 text-sm font-semibold opacity-60">{t('qishui.searchFallbackOther', { provider: omni.getProviderLabel(source) })}</p>
            ) : null}
            <div className="min-h-0 flex-1">
                {isSearching ? (
                    <div className="flex h-full items-center justify-center">
                        <div className="search-loader" role="status" aria-label={t('localMusic.searching')}>
                            <i />
                            <i />
                            <i />
                        </div>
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
                    <QishuiRecommendedPlaylists onOpenCollection={onOpenCollection} />
                )}
            </div>
            <div className="shrink-0">
                <QishuiPasteForm onPlayTrack={onPlayTrack} />
                <p className="mt-2 text-sm font-semibold opacity-60">{t('qishui.pasteHint')}</p>
            </div>
        </div>
    );
};

type QishuiRecommendedPlaylistsProps = {
    onOpenCollection: (collection: OmniCollection) => void;
};

export const QishuiRecommendedPlaylists: React.FC<QishuiRecommendedPlaylistsProps> = ({ onOpenCollection }) => {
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
                <div className="grid grid-cols-2 gap-4 overflow-y-auto sm:grid-cols-3 lg:grid-cols-4">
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
