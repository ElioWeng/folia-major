import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { UnifiedSong } from '../../../types';
import type { OmniCollection, ProviderCollection } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';
import { omni } from '../../../services/onlineMusic/omni';
import { resolveTrackShare, trackPlayPayloadToSongResult } from '../../../services/trackPlayService';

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
