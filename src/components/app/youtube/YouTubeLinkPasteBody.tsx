// src/components/app/youtube/YouTubeLinkPasteBody.tsx
// YouTube on the search page: the pasted-link entry. YouTube has no keyword
// search in Folia (it needs a Data API key), so this tab is the paste box
// alone: a youtube.com / youtu.be video link, or a bare video id, resolves
// through omni and plays at once in YouTube's official embed player. A video
// whose owner forbids embedding is refused here with its own message — it is
// never queued as if it could play. This file names no other platform: the
// provider is reached only through omni.

import React, { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { UnifiedSong } from '../../../types';
import { omni } from '../../../services/onlineMusic/omni';

// The paste resolution's reasons, worded for the paste box.
const reasonKey = (reason: string): string => {
    switch (reason) {
        case 'not-embeddable': return 'youtube.pasteNotEmbeddable';
        case 'not-found': return 'youtube.pasteNotFound';
        case 'unsupported-kind': return 'search.pasteUnsupported';
        case 'youtube-music': return 'youtube.pasteYoutubeMusic';
        default: return 'youtube.pasteEmpty';
    }
};

type YouTubeLinkPasteBodyProps = {
    onPlayTrack: (track: UnifiedSong) => void;
};

export const YouTubeLinkPasteBody: React.FC<YouTubeLinkPasteBodyProps> = ({ onPlayTrack }) => {
    const { t } = useTranslation();
    const [text, setText] = useState('');
    const [error, setError] = useState('');
    const [isResolving, setIsResolving] = useState(false);

    const handleSubmit = useCallback(async () => {
        const value = text.trim();
        if (!value) {
            setError(t('youtube.pasteEmpty'));
            return;
        }
        setIsResolving(true);
        setError('');
        let resolution;
        try {
            resolution = await omni.resolvePastedLink('youtube', value);
        } catch {
            setIsResolving(false);
            setError(t('search.pasteFailed'));
            return;
        }
        setIsResolving(false);
        if (resolution.kind === 'track') {
            onPlayTrack(resolution.song);
            setText('');
            return;
        }
        if (resolution.kind === 'playlist') {
            // YouTube never resolves a playlist here; the branch only satisfies the type.
            setError(t('search.pasteUnsupported'));
            return;
        }
        setError(t(reasonKey(resolution.reason)));
    }, [onPlayTrack, text, t]);

    return (
        <div className="flex h-full flex-col gap-4">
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
                        }}
                        placeholder={t('youtube.pastePlaceholder')}
                        aria-label={t('youtube.pastePlaceholder')}
                    />
                    <button
                        type="submit"
                        disabled={isResolving}
                        className="search-flat-button shrink-0"
                    >
                        {t('youtube.pastePlay')}
                    </button>
                </form>
                {error ? (
                    <p className="mt-2 text-sm font-semibold opacity-70" role="alert">{error}</p>
                ) : null}
            </div>
            <p className="shrink-0 text-sm font-semibold opacity-60">{t('youtube.pasteHint')}</p>
        </div>
    );
};

export default YouTubeLinkPasteBody;
