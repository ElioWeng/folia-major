// src/utils/previewLoop.ts
// 试听片段（30 秒那种）不单曲循环：单曲循环是「这首歌再放一遍」，
// 试听片段再放一遍还是只有 30 秒的片段。片段放完就按普通结束处理，
// 切到下一首；列表循环、顺序播放本来就会切歌，不受影响。

import type { StageLoopMode } from '../types';

/** deck 的 `loop` 属性：只有单曲循环、在播的那只 deck、且不是试听片段时才挂。 */
export const shouldLoopDeck = (
    loopMode: StageLoopMode,
    isActiveDeck: boolean,
    isPreviewAudio: boolean,
): boolean => loopMode === 'one' && isActiveDeck && !isPreviewAudio;

/** 播完要不要按队列切下一首：单曲循环本来不切，只有试听片段放完例外。 */
export const shouldAdvanceOnTrackEnd = (
    loopMode: StageLoopMode,
    isPreviewAudio: boolean,
): boolean => loopMode !== 'one' || isPreviewAudio;
