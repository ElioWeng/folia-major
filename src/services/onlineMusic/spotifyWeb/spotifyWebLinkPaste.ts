export type SpotifyWebLinkKind = 'track' | 'playlist' | 'album' | 'artist' | 'episode' | 'show';

export interface SpotifyWebLinkRef {
    kind: SpotifyWebLinkKind;
    id: string;
}

// 粘贴链接解析：官方分享链接与应用内 URI 里的曲目 / 歌单 / 专辑 / 歌手 / 单集 / 节目 id。
// 只解析，不发请求：取元数据由调用方经 transport 的 `song_detail` 等操作做。
// 链接里的 id 是 22 位 base62；query 串（如 `?si=…`）与地区前缀（如 `/intl-de/`）都允许；
// 嵌入播放器链接（`/embed/track/…`）也认。单集与节目只认出来、不打开：调用方按
// “不支持该种类”回答，不让它们落到“没粘贴链接”的提示里。
const WEB_LINK_PATTERN = /https?:\/\/open\.spotify\.com\/(?:intl-[a-z]{2}\/)?(?:embed\/)?(track|playlist|album|artist|episode|show)\/([A-Za-z0-9]{22})(?:[/?#]|$)/i;
const APP_LINK_PATTERN = /\bspotify:(track|playlist|album|artist|episode|show):([A-Za-z0-9]{22})\b/i;

/** 从一段粘贴文本里认出一个官方链接：分享链接优先，其次是应用内 URI；认不出回 null。 */
export const parseSpotifyWebLink = (text: string): SpotifyWebLinkRef | null => {
    const trimmed = text.trim();
    if (!trimmed) return null;
    const web = WEB_LINK_PATTERN.exec(trimmed);
    if (web?.[1] && web[2]) {
        return { kind: web[1].toLowerCase() as SpotifyWebLinkKind, id: web[2] };
    }
    const app = APP_LINK_PATTERN.exec(trimmed);
    if (app?.[1] && app[2]) {
        return { kind: app[1].toLowerCase() as SpotifyWebLinkKind, id: app[2] };
    }
    return null;
};
