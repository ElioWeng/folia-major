import { useCallback } from 'react';
import { parseAppleMusicLink, type AppleMusicEmbedErrorCode, type AppleMusicEmbedTarget } from '../../../services/onlineMusic/appleMusic/appleMusicEmbed';
import { openOutsideLink } from '../../../utils/system/outsideLink';
import { useAppleMusicEmbedStore } from './appleMusicEmbedStore';

// src/components/app/appleMusic/useAppleMusicEmbed.ts
// 粘贴一条 music.apple.com 的歌曲或专辑分享链接，在苹果官方嵌入播放器（embed.music.apple.com 的 iframe）里播。
// 播放器是跨域 iframe，报不回播放状态，所以这里一律按 30 秒试听标注，想听全曲请点「在 Apple Music 打开」。
// 表单与播放器分开渲染（顶栏的粘贴框、结果区的播放器），状态共用这一个 hook。
// 链接与加载结果存在 appleMusicEmbedStore 里，不存在搜索页自己的 state 里：打开全屏播放器会卸载搜索页，
// 回来时面板要还是离开时的样子，而不是一个空粘贴框。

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
    const input = useAppleMusicEmbedStore(state => state.input);
    const target = useAppleMusicEmbedStore(state => state.target);
    const errorCode = useAppleMusicEmbedStore(state => state.errorCode);
    const openFailed = useAppleMusicEmbedStore(state => state.openFailed);

    const handleInputChange = useCallback((value: string) => {
        useAppleMusicEmbedStore.getState().setInput(value);
    }, []);

    const handleSubmit = useCallback((event: React.SyntheticEvent) => {
        event.preventDefault();
        // The link is read from the store at submit time, not closed over: the
        // paste box is a controlled input, so the store always holds the latest
        // text by the time the form is submitted.
        const store = useAppleMusicEmbedStore.getState();
        store.setOpenFailed(false);
        const result = parseAppleMusicLink(store.input);
        if (!result.ok) {
            store.setLoaded(null, result.code);
            return;
        }
        store.setLoaded(result.target, null);
    }, []);

    const handleClear = useCallback(() => {
        useAppleMusicEmbedStore.getState().clear();
    }, []);

    const openInAppleMusic = useCallback(async () => {
        const store = useAppleMusicEmbedStore.getState();
        if (!store.target) return;
        try {
            await openOutsideLink(store.target.sourceUrl);
            store.setOpenFailed(false);
        } catch (error) {
            console.warn('[AppleMusicEmbed] Could not open the Apple Music link', error);
            store.setOpenFailed(true);
        }
    }, []);

    return { input, target, errorCode, openFailed, handleInputChange, handleSubmit, handleClear, openInAppleMusic };
};
