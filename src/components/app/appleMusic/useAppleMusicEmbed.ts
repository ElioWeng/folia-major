import { useCallback } from 'react';
import { parseAppleMusicLink, type AppleMusicEmbedErrorCode, type AppleMusicEmbedTarget } from '../../../services/onlineMusic/appleMusic/appleMusicEmbed';
import { resolveAppleMusicTrackInfo, type AppleMusicResolvedTrack } from '../../../services/onlineMusic/appleMusic/appleMusicResolve';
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
    /** What /api/apple/resolve said the pasted link is (name, artist, cover); null while unasked or when the endpoint said no. */
    resolvedTrack: AppleMusicResolvedTrack | null;
    /** A resolve request is in flight for the current target. */
    resolving: boolean;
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
    const resolvedTrack = useAppleMusicEmbedStore(state => state.resolvedTrack);
    const resolving = useAppleMusicEmbedStore(state => state.resolving);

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
        // Ask the same-origin endpoint what song this link is, and show its
        // name, artist and cover under the player. Only a link that names one
        // track is asked: a plain album link has no single song to identify.
        // The answer is display-only — it never reaches the player or the
        // lyrics matching, which keep resolving the link their own way.
        const target = result.target;
        if (target.kind !== 'song' && !target.trackId) return;
        store.setResolving(true);
        const finish = (resolved: AppleMusicResolvedTrack | null): void => {
            const current = useAppleMusicEmbedStore.getState();
            // Another link in the meantime (or a clear) drops this answer: the
            // store only keeps the target it was asked for, by object identity.
            if (current.target !== target) return;
            current.setResolvedTrack(resolved);
            current.setResolving(false);
        };
        void resolveAppleMusicTrackInfo(target.sourceUrl).then(finish, () => finish(null));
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

    return { input, target, errorCode, openFailed, resolvedTrack, resolving, handleInputChange, handleSubmit, handleClear, openInAppleMusic };
};
