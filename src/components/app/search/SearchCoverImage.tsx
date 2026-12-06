import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getCoverProxyUrl, getSizedCoverUrl } from '../../../utils/coverUrl';

// src/components/app/search/SearchCoverImage.tsx
// 搜索结果的封面：先直接走 CDN，失败时走同源封面代理（/api/lyric-proxy?coverUrl=，部署在服务端
// 代取，客户端直连 CDN 不通时封面仍能显示），再失败就只显示占位，绝不出现
// 浏览器那个破损图片的 "?"。桌面版没有封面代理路由，那里不走代理这一步。
//
// 一直没回音（连接挂住不出错）也往下一步走，别让封面一直空着；虚拟列表复用
// 行时换了封面就从直接地址重新开始。

/** 一张图这么久没加载出来也没报错，就当它挂住了，往下一步走。 */
const COVER_LOAD_TIMEOUT_MS = 10000;

type SearchCoverImageProps = {
    /** 封面原地址（metadata.coverUrl）；没有时直接显示占位。 */
    coverUrl: string | undefined;
    /** 想要的边长（传给 getSizedCoverUrl）。 */
    size: number;
    /** 没有封面、或所有来源都失败时显示的内容（不含 <img>）。 */
    fallback: React.ReactNode;
};

const isElectronWindow = (): boolean => (
    typeof window !== 'undefined'
    && Boolean((window as typeof window & { electron?: unknown }).electron)
);

const SearchCoverImage: React.FC<SearchCoverImageProps> = ({ coverUrl, size, fallback }) => {
    const directUrl = getSizedCoverUrl(coverUrl, size);
    const proxyUrl = directUrl ? getCoverProxyUrl(directUrl) : '';
    const useProxy = !isElectronWindow();
    const [stage, setStage] = useState<'direct' | 'proxy' | 'failed'>(directUrl ? 'direct' : 'failed');
    const settledRef = useRef(false);
    const timerRef = useRef<number | null>(null);

    // 换了一首歌（虚拟列表复用行）就从直接地址重新开始。
    useEffect(() => {
        settledRef.current = false;
        setStage(directUrl ? 'direct' : 'failed');
    }, [coverUrl, directUrl]);

    const advance = useCallback(() => {
        setStage(current => {
            if (current === 'direct') return useProxy && proxyUrl ? 'proxy' : 'failed';
            return 'failed';
        });
    }, [proxyUrl, useProxy]);

    const clearTimer = useCallback(() => {
        if (timerRef.current !== null) {
            window.clearTimeout(timerRef.current);
            timerRef.current = null;
        }
    }, []);

    const currentSrc = stage === 'direct' ? directUrl : stage === 'proxy' ? proxyUrl : '';

    useEffect(() => {
        if (!currentSrc || stage === 'failed') return undefined;
        settledRef.current = false;
        clearTimer();
        timerRef.current = window.setTimeout(() => {
            timerRef.current = null;
            if (!settledRef.current) advance();
        }, COVER_LOAD_TIMEOUT_MS);
        return clearTimer;
    }, [advance, clearTimer, currentSrc, stage]);

    if (!currentSrc || stage === 'failed') {
        return <>{fallback}</>;
    }

    return (
        <img
            key={currentSrc}
            src={currentSrc}
            alt=""
            loading="lazy"
            decoding="async"
            onLoad={() => {
                settledRef.current = true;
                clearTimer();
            }}
            onError={() => {
                settledRef.current = true;
                clearTimer();
                advance();
            }}
        />
    );
};

export default SearchCoverImage;
