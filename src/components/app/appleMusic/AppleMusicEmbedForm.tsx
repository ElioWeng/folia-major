import React from 'react';
import { useTranslation } from 'react-i18next';
import type { AppleMusicEmbedControls } from './useAppleMusicEmbed';
import type { AppleMusicEmbedErrorCode } from '../../../services/onlineMusic/appleMusic/appleMusicEmbed';

// src/components/app/appleMusic/AppleMusicEmbedForm.tsx
// 粘贴链接的输入框：占位文字与「加载播放器」按钮。无效链接当场报错，不发起任何请求。

const ERROR_KEYS: Record<AppleMusicEmbedErrorCode, string> = {
    empty: 'appleMusicEmbed.errorEmpty',
    notAppleMusic: 'appleMusicEmbed.errorNotAppleMusic',
    notSongOrAlbum: 'appleMusicEmbed.errorNotSongOrAlbum',
    noId: 'appleMusicEmbed.errorNoId',
};

type AppleMusicEmbedFormProps = {
    controls: AppleMusicEmbedControls;
};

const AppleMusicEmbedForm: React.FC<AppleMusicEmbedFormProps> = ({ controls }) => {
    const { t } = useTranslation();
    const { input, errorCode } = controls;
    return (
        <div className="flex flex-col gap-3">
            <form onSubmit={controls.handleSubmit} className="flex items-center gap-3">
                <input
                    value={input}
                    onChange={event => controls.handleInputChange(event.target.value)}
                    placeholder={t('appleMusicEmbed.placeholder')}
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    aria-label={t('appleMusicEmbed.placeholder')}
                    autoFocus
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
        </div>
    );
};

export default AppleMusicEmbedForm;
