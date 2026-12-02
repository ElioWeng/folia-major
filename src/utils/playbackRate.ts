// src/utils/playbackRate.ts
// 播放速度：一组固定档位，原速 1，播放在 Web 路线（<audio> deck）上按这个倍率跑；
// HiFi 路线（mpv）不走这里，见 useAudioSettingsStore 的 playbackRate。

/** 速度档位：半速、0.75、原速、1.25、1.5、两倍。 */
export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

export type PlaybackRate = (typeof PLAYBACK_RATES)[number];

/** 原速。 */
export const DEFAULT_PLAYBACK_RATE: PlaybackRate = 1;

/** 存着的值不合法（手改存储、旧版本）时回原速，不抛错。 */
export const resolvePlaybackRate = (saved: unknown): PlaybackRate => (
    typeof saved === 'number' && (PLAYBACK_RATES as readonly number[]).includes(saved)
        ? saved as PlaybackRate
        : DEFAULT_PLAYBACK_RATE
);

/** 循环到下一档：1 → 1.25 → 1.5 → 2 → 0.5 → 0.75 → 1。 */
export const nextPlaybackRate = (current: number): PlaybackRate => {
    const index = PLAYBACK_RATES.indexOf(resolvePlaybackRate(current));
    return PLAYBACK_RATES[(index + 1) % PLAYBACK_RATES.length] ?? DEFAULT_PLAYBACK_RATE;
};

/** 按钮和提示里写的倍率：`1×`、`1.25×`。 */
export const formatPlaybackRate = (rate: number): string => `${resolvePlaybackRate(rate)}×`;
