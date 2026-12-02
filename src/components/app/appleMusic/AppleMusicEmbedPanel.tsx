import React, { useCallback, useState } from 'react';
import { ExternalLink, Link2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { parseAppleMusicLink, type AppleMusicEmbedErrorCode, type AppleMusicEmbedTarget } from '../../../services/onlineMusic/appleMusic/appleMusicEmbed';
import { openOutsideLink } from '../../../utils/system/outsideLink';

// src/components/app/appleMusic/AppleMusicEmbedPanel.tsx
// 搜索页里的 Apple Music 链接入口：粘贴一条 music.apple.com 的歌曲或专辑分享链接，
// 在苹果官方嵌入播放器（embed.music.apple.com 的 iframe）里播。播放器是跨域 iframe，
// 报不回播放状态，所以这里一律按 30 秒试听标注，想听全曲请点「在 Apple Music 打开」。

const ERROR_KEYS: Record<AppleMusicEmbedErrorCode, string> = {
    empty: 'appleMusicEmbed.errorEmpty',
    notAppleMusic: 'appleMusicEmbed.errorNotAppleMusic',
    notSongOrAlbum: 'appleMusicEmbed.errorNotSongOrAlbum',
    noId: 'appleMusicEmbed.errorNoId',
};

const AppleMusicEmbedPanel: React.FC = () => {
    const { t } = useTranslation();
    const [isOpen, setIsOpen] = useState(false);
    const [input, setInput] = useState('');
    const [target, setTarget] = useState<AppleMusicEmbedTarget | null>(null);
    const [errorCode, setErrorCode] = useState<AppleMusicEmbedErrorCode | null>(null);
    const [openFailed, setOpenFailed] = useState(false);

    const handleSubmit = useCallback((event: React.SyntheticEvent) => {
        event.preventDefault();
        setOpenFailed(false);
        const result = parseAppleMusicLink(input);
        if (!result.ok) {
            setTarget(null);
            setErrorCode(result.code);
            return;
        }
        setErrorCode(null);
        setTarget(result.target);
    }, [input]);

    const handleClear = useCallback(() => {
        setTarget(null);
        setErrorCode(null);
        setOpenFailed(false);
        setInput('');
    }, []);

    const openInAppleMusic = useCallback(async () => {
        if (!target) return;
        try {
            await openOutsideLink(target.sourceUrl);
            setOpenFailed(false);
        } catch (error) {
            console.warn('[AppleMusicEmbed] Could not open the Apple Music link', error);
            setOpenFailed(true);
        }
    }, [target]);

    return (
        <div className="flex flex-col gap-3">
            <div>
                <button
                    type="button"
                    onClick={() => setIsOpen(open => !open)}
                    className="search-flat-button"
                    aria-expanded={isOpen}
                >
                    <Link2 size={14} />
                    {t('appleMusicEmbed.toggle')}
                </button>
            </div>
            {isOpen && (
                <>
                    <form onSubmit={handleSubmit} className="flex items-center gap-3">
                        <input
                            value={input}
                            onChange={event => setInput(event.target.value)}
                            placeholder={t('appleMusicEmbed.placeholder')}
                            inputMode="url"
                            autoComplete="off"
                            spellCheck={false}
                            aria-label={t('appleMusicEmbed.toggle')}
                            className="min-w-0 flex-1 border-b-2 px-1 py-2 text-sm font-semibold outline-none"
                            style={{ borderColor: 'var(--search-ink)' }}
                        />
                        <button type="submit" className="search-flat-button shrink-0">
                            {t('appleMusicEmbed.load')}
                        </button>
                    </form>
                    {errorCode && (
                        <p role="alert" className="text-sm font-semibold opacity-80">
                            {t(ERROR_KEYS[errorCode])}
                        </p>
                    )}
                    {target && (
                        <div className="flex flex-col gap-2">
                            <iframe
                                key={target.embedUrl}
                                src={target.embedUrl}
                                title={t('appleMusicEmbed.playerTitle')}
                                height={target.kind === 'album' ? 450 : 175}
                                allow="autoplay *; encrypted-media *; fullscreen *; clipboard-write"
                                sandbox="allow-forms allow-popups allow-same-origin allow-scripts allow-storage-access-by-user-activation allow-top-navigation-by-user-activation"
                                loading="lazy"
                                style={{ width: '100%', border: 0, borderRadius: 10, overflow: 'hidden' }}
                            />
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
                                <span className="font-bold">{t('appleMusicEmbed.previewLabel')}</span>
                                <span className="opacity-70">{t('appleMusicEmbed.previewHint')}</span>
                                <button type="button" onClick={() => { void openInAppleMusic(); }} className="search-flat-button">
                                    <ExternalLink size={14} />
                                    {t('appleMusicEmbed.openInAppleMusic')}
                                </button>
                                <button type="button" onClick={handleClear} className="search-flat-button">
                                    <X size={14} />
                                    {t('appleMusicEmbed.clear')}
                                </button>
                            </div>
                            {openFailed && (
                                <p role="alert" className="text-sm font-semibold opacity-80">
                                    {t('appleMusicEmbed.openFailed')}
                                </p>
                            )}
                            {/* The iframe is cross-origin, so a failed load cannot be detected
                                reliably; this hint stays visible either way. */}
                            <p className="text-xs opacity-60">{t('appleMusicEmbed.loadHint')}</p>
                        </div>
                    )}
                </>
            )}
        </div>
    );
};

export default AppleMusicEmbedPanel;
