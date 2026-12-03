import { useCallback, useState } from 'react';
import { parseAppleMusicLink, type AppleMusicEmbedErrorCode, type AppleMusicEmbedTarget } from '../../../services/onlineMusic/appleMusic/appleMusicEmbed';
import { openOutsideLink } from '../../../utils/system/outsideLink';

// src/components/app/appleMusic/useAppleMusicEmbed.ts
// 粘贴一条 music.apple.com 的歌曲或专辑分享链接，在苹果官方嵌入播放器（embed.music.apple.com 的 iframe）里播。
// 播放器是跨域 iframe，报不回播放状态，所以这里一律按 30 秒试听标注，想听全曲请点「在 Apple Music 打开」。
// 表单与播放器分开渲染（顶栏的粘贴框、结果区的播放器），状态共用这一个 hook。

export interface AppleMusicEmbedControls {
    input: string;
    target: AppleMusicEmbedTarget | null;
    errorCode: AppleMusicEmbedErrorCode | null;
    openFailed: boolean;
    handleInputChange: (value: string) => void;
    handleSubmit: (event: React.SyntheticEvent) => void;
    handleClear: () => void;
    openInAppleMusic: () => Promise<void>;
}

export const useAppleMusicEmbed = (): AppleMusicEmbedControls => {
    const [input, setInput] = useState('');
    const [target, setTarget] = useState<AppleMusicEmbedTarget | null>(null);
    const [errorCode, setErrorCode] = useState<AppleMusicEmbedErrorCode | null>(null);
    const [openFailed, setOpenFailed] = useState(false);

    const handleInputChange = useCallback((value: string) => {
        setInput(value);
    }, []);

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

    return { input, target, errorCode, openFailed, handleInputChange, handleSubmit, handleClear, openInAppleMusic };
};
