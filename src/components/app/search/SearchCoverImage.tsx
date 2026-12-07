import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getCoverProxyUrl, getSizedCoverUrl } from '../../../utils/coverUrl';

// src/components/app/search/SearchCoverImage.tsx
// 搜索结果的封面：先直接走 CDN，失败时走同源封面代理（/api/lyric-proxy?coverUrl=，部署在服务端
// 代取，客户端直连 CDN 不通时封面仍能显示），再失败就只显示占位，绝不出现
// 浏览器那个破损图片的 "?"。桌面版没有封面代理路由，那里不走代理这一步。
//
// 一直没回音（连接挂住不出错）也往下一步走，别让封面一直空着；虚拟列表复用
// 行时换了封面就从上次成功的那一步重新开始。
//
// 还有一层记忆（settledStageByDirectUrl）：虚拟列表滑出可视区就卸载行，回滑
// 时行重新挂载，组件 state 会重来一次。没有这份记忆，每次回滑都要在直连上
// 重新挂 3 秒才切代理——直连在某些网络下本来就挂住不出错，前面几条封面
// 就又灰一遍。记的是最后一次真正加载成功的那一步：直连通就下次还走直连
// （浏览器缓存里有图，立刻就出来），代理通就下次直接走代理（代理回答带
// 一天缓存，同样立刻就出来）。失败不记：失败是暂时的，下次挂载照常从
// 直连重新试；某一步后来又失败了，记的那条就作废，下次挂载同样重来。
// 从记忆的代理起步、代理又失败时，本次挂载内回头试一次直连（两步都试过
// 才变占位），不把用户留在灰色占位上等下一次重挂。记忆只认“最后一次真
// 加载成功的那一步”：单次报错不删记忆——同一张封面可能同时出现在几行
// 里，一行的偶发失败不能删掉另一行刚记下的可用条目；只有某一步彻底没
// 回音（挂住超时），才说明这条路现在不通，记的那条作废。

/**
 * 每张封面最后一次真正加载成功时走的是哪一步（直连还是代理），记在模块里。
 * key 是定好尺寸的直连地址；同一张图换了尺寸就另算。条目上限 1000，满了
 * 先删最早记的那条（Map 按插入顺序排），一个会话里几百条结果也装得下。
 */
const SETTLED_STAGE_CACHE_LIMIT = 1000;
const settledStageByDirectUrl = new Map<string, 'direct' | 'proxy'>();

const rememberSettledStage = (directUrl: string, stage: 'direct' | 'proxy'): void => {
    if (settledStageByDirectUrl.has(directUrl)) settledStageByDirectUrl.delete(directUrl);
    settledStageByDirectUrl.set(directUrl, stage);
    while (settledStageByDirectUrl.size > SETTLED_STAGE_CACHE_LIMIT) {
        const oldest = settledStageByDirectUrl.keys().next().value;
        if (oldest === undefined) break;
        settledStageByDirectUrl.delete(oldest);
    }
};

const forgetSettledStage = (directUrl: string): void => {
    settledStageByDirectUrl.delete(directUrl);
};

/**
 * 一张图这么久没加载出来也没报错，就当它挂住了，往下一步走。
 * 实测（2026-12-07）：上游 CDN 直连的首字节在网络好的机器上也要 0.7–2.8 秒，
 * 大陆经 VPN 访问时直连还会挂住不出错；10 秒才切代理，一整屏封面就灰 10 秒
 * 以上。直连 3 秒留住了绝大多数能通的直连，又把挂住时切代理的等待砍掉 7 秒。
 * 代理阶段单独给 9 秒：服务端代理自己的总预算就是 8 秒，代理图超过 3 秒
 * 才回来是常事，不能跟直连共用一个超时，否则慢网络下代理图永远等不到；
 * 多给 1 秒是留给服务端已取到图、响应还在回程路上的余量。
 */
const DIRECT_COVER_LOAD_TIMEOUT_MS = 3000;
const PROXY_COVER_LOAD_TIMEOUT_MS = 9000;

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
    && Boolean(window.electron)
);

const SearchCoverImage: React.FC<SearchCoverImageProps> = ({ coverUrl, size, fallback }) => {
    const directUrl = getSizedCoverUrl(coverUrl, size);
    const proxyUrl = directUrl ? getCoverProxyUrl(directUrl) : '';
    const useProxy = !isElectronWindow();
    const [stage, setStage] = useState<'direct' | 'proxy' | 'failed'>(
        // 回滑重挂时从上次真正加载成功的那一步开始，别在直连上重新挂 3 秒。
        directUrl ? (settledStageByDirectUrl.get(directUrl) ?? 'direct') : 'failed',
    );
    const settledRef = useRef(false);
    const timerRef = useRef<number | null>(null);
    /** 这次挂载里已经试过哪一步：从记忆的代理起步、代理又失败时，还能在本次挂载内回头试一次直连；两步都试过就不再绕圈。 */
    const triedRef = useRef({ direct: false, proxy: false });

    // 换了一首歌（虚拟列表复用行）就从上次成功的那一步重新开始，没记过的从直接地址开始。
    useEffect(() => {
        settledRef.current = false;
        const nextStage = directUrl ? (settledStageByDirectUrl.get(directUrl) ?? 'direct') : 'failed';
        triedRef.current = { direct: nextStage === 'direct', proxy: nextStage === 'proxy' };
        setStage(nextStage);
    }, [coverUrl, directUrl]);

    const advance = useCallback((reason: 'error' | 'timeout') => {
        // 偶发的一次报错不删记忆：同一张封面可能同时出现在几行里，另一行刚记下的
        // 可用条目不能被这一行的单次失败删掉。只有某一步彻底没回音（挂住超时），
        // 才说明这条路现在不通，记的那条作废，下次挂载从直连重试。
        if (reason === 'timeout' && directUrl && settledStageByDirectUrl.get(directUrl) === stage) {
            forgetSettledStage(directUrl);
        }
        if (stage === 'direct') {
            triedRef.current.direct = true;
            if (!useProxy || !proxyUrl || triedRef.current.proxy) {
                setStage('failed');
            } else {
                setStage('proxy');
            }
            return;
        }
        if (stage === 'proxy') {
            triedRef.current.proxy = true;
            setStage(triedRef.current.direct ? 'failed' : 'direct');
        }
    }, [directUrl, proxyUrl, stage, useProxy]);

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
            if (!settledRef.current) advance('timeout');
        }, stage === 'direct' ? DIRECT_COVER_LOAD_TIMEOUT_MS : PROXY_COVER_LOAD_TIMEOUT_MS);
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
            // 虚拟列表一次只挂可见行加前后各 6 行 overscan（约二十行），都算可见行附近：
            // 直接取图，别等浏览器判断懒加载，首屏封面少等一轮。
            loading="eager"
            decoding="async"
            onLoad={() => {
                settledRef.current = true;
                clearTimer();
                // 这一步真加载出来了：下次回滑重挂就从这一步开始，不用重走一遍。
                if (directUrl) rememberSettledStage(directUrl, stage);
            }}
            onError={() => {
                settledRef.current = true;
                clearTimer();
                advance('error');
            }}
        />
    );
};

export default SearchCoverImage;
