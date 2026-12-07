import React, { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { UnifiedSong } from '../../../types';
import type { OmniCollection, OnlineProviderId, SearchLinkPasteResolution } from '../../../types/onlineMusic';
import { omni } from '../../../services/onlineMusic/omni';

// src/components/app/search/SearchLinkPasteForm.tsx
// 搜索页的通用粘贴框：当前来源的平台声明了 `searchLinkPaste` 能力时才挂出来。
// 粘贴的链接经 omni 交给那个平台解析：单曲进队列准备（不直接播），歌单进歌单页。
// 哪个平台、哪种链接由平台自己认，这里不认任何平台的名字。

type PasteReason = 'no-link-or-id' | 'not-found' | 'unsupported-kind' | 'unsupported-podcast' | 'not-embeddable' | 'youtube-music';

// 解析失败的原因，写给粘贴框看的文案键。
const reasonKey = (reason: PasteReason): string => {
    switch (reason) {
        case 'no-link-or-id': return 'search.pasteEmpty';
        case 'not-found': return 'search.pasteNotFound';
        case 'unsupported-kind': return 'search.pasteUnsupported';
        case 'unsupported-podcast': return 'search.pasteUnsupportedPodcast';
        case 'not-embeddable': return 'search.pasteNotEmbeddable';
        // Unreachable here: only the YouTube provider answers this, and it
        // has its own paste box — kept so the shared reason type stays total.
        case 'youtube-music': return 'search.pasteUnsupported';
    }
};

type SearchLinkPasteFormProps = {
    providerId: OnlineProviderId;
    providerLabel: string;
    onOpenCollection: (collection: OmniCollection) => void;
    onAddTrackToQueue: (track: UnifiedSong) => void;
};

export const SearchLinkPasteForm: React.FC<SearchLinkPasteFormProps> = ({
    providerId,
    providerLabel,
    onOpenCollection,
    onAddTrackToQueue,
}) => {
    const { t } = useTranslation();
    const [text, setText] = useState('');
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [isResolving, setIsResolving] = useState(false);

    const handleSubmit = useCallback(async () => {
        const value = text.trim();
        if (!value) {
            setError(t('search.pasteEmpty'));
            return;
        }
        setIsResolving(true);
        setError('');
        setNotice('');
        let resolution: SearchLinkPasteResolution;
        try {
            resolution = await omni.resolvePastedLink(providerId, value);
        } catch {
            setIsResolving(false);
            setError(t('search.pasteFailed'));
            return;
        }
        setIsResolving(false);
        if (resolution.kind === 'track') {
            onAddTrackToQueue(resolution.song);
            setText('');
            setNotice(t('search.pasteAddedTrack'));
            return;
        }
        if (resolution.kind === 'playlist') {
            onOpenCollection(resolution.collection);
            setText('');
            setNotice(t('search.pasteOpenedPlaylist'));
            return;
        }
        setError(t(reasonKey(resolution.reason)));
    }, [onAddTrackToQueue, onOpenCollection, providerId, text, t]);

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
                    onChange={event => {
                        setText(event.target.value);
                        setError('');
                        setNotice('');
                    }}
                    placeholder={t('search.pastePlaceholder', { provider: providerLabel })}
                    aria-label={t('search.pastePlaceholder', { provider: providerLabel })}
                />
                <button
                    type="submit"
                    disabled={isResolving}
                    className="search-flat-button shrink-0"
                >
                    {t('search.pasteGo')}
                </button>
            </form>
            {error ? (
                <p className="mt-2 text-sm font-semibold opacity-70" role="alert">{error}</p>
            ) : notice ? (
                <p className="mt-2 text-sm font-semibold opacity-70" role="status">{notice}</p>
            ) : null}
        </div>
    );
};

export default SearchLinkPasteForm;
