// src/services/onlineMusic/youtube/youtubeEmbedPlayer.ts
// YouTube's official embed player (the IFrame Player API), steered as Folia's
// external player: Folia never sees an audio address — the video sounds inside
// YouTube's own iframe, with its ads and its membership rules untouched, and
// Folia only drives play / pause / seek / volume and follows the player's
// clock, the same way it steers the other external players.
//
// The player is VISIBLE, on purpose: a music video is watched, not just heard,
// and the IFrame API is an embed player, not a hidden audio pipe. The first play
// builds a small floating video window (bottom right, above the player bar);
// it is shown while the video sounds and hidden when it stops: the window
// follows this provider's own play / pause / resume / seek / error / end calls,
// so a stop, a skip or another provider's song all hide it without any other
// module being involved. (A paused video's window hides too; resuming brings
// it back.)
//
// Two gates keep a video that cannot be embedded from ever sounding as if it
// could: pasting one is refused before it becomes a song (the oEmbed read,
// see `youtubeTransport.ts`), and a video that slips past that read and fails
// in the player itself (error 101/150: embedding forbidden) is remembered here
// and `getStatus` throws for it, so the poll reports a failure instead of a
// playing track. No audio is extracted, no ad or membership check is bypassed.
// The API script (https://www.youtube.com/iframe_api) is loaded on demand and
// unpinned: YouTube serves one current build.
// A window rebuild does not carry this player over (its iframe belongs to the
// old window): `adopt` leaves it alone and the caller sees no track loaded.

import type { SongResult } from '../../../types';
import type { OnlineExternalPlaybackProvider, ProviderExternalPlaybackStatus } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';
import { getPlaybackSourceRef } from '../../../utils/appPlaybackGuards';
import { youtubeVideoIdOf } from './youtubeNormalize';

/** The IFrame Player API script: loaded on demand, unpinned (one current build). */
const YOUTUBE_IFRAME_API_URL = 'https://www.youtube.com/iframe_api';
/** How long the player script may take to load. */
const SCRIPT_TIMEOUT_MS = 10_000;
/** The floating video window: big enough for the player's own controls. */
const PLAYER_WIDTH_PX = 320;
const PLAYER_HEIGHT_PX = 180;

const PLAYER_STATE_UNSTARTED = -1;
const PLAYER_STATE_ENDED = 0;
const PLAYER_STATE_PLAYING = 1;
const PLAYER_STATE_BUFFERING = 3;

// The smallest part of the IFrame Player API this file uses.
interface YoutubePlayer {
    loadVideoById(args: { videoId: string; startSeconds?: number }): void;
    playVideo(): void;
    pauseVideo(): void;
    seekTo(seconds: number, allowSeekAhead: boolean): void;
    setVolume(volume: number): void;
    getCurrentTime(): number;
    getDuration(): number;
    destroy(): void;
}

interface YoutubePlayerEvent {
    data: number;
}

interface YoutubeApi {
    Player: new (element: HTMLElement, options: {
        width: number;
        height: number;
        videoId: string;
        playerVars: Record<string, string | number>;
        events: {
            onReady: () => void;
            onStateChange: (event: YoutubePlayerEvent) => void;
            onError: (event: YoutubePlayerEvent) => void;
        };
    }) => YoutubePlayer;
}

type YoutubeWindow = {
    YT?: YoutubeApi;
    onYouTubeIframeAPIReady?: () => void;
};

const youtubeWindow = (): YoutubeWindow | undefined => (
    typeof window === 'undefined' ? undefined : (window as unknown as YoutubeWindow)
);

let apiPromise: Promise<YoutubeApi> | null = null;
let player: YoutubePlayer | null = null;
let playerReady: Promise<void> | null = null;
let container: HTMLDivElement | null = null;
/** The video the player has loaded, or null. */
let currentVideoId: string | null = null;
/** The player's last reported state (-1 before it ever reports). */
let playerState = PLAYER_STATE_UNSTARTED;
/** The player's last error for the loaded video, or null. */
let lastError: number | null = null;

// Loads the IFrame Player API once. The API calls `onYouTubeIframeAPIReady`
// when it is ready; a previous handler (another loader) is chained, not lost.
const ensureApi = (): Promise<YoutubeApi> => {
    if (apiPromise) return apiPromise;
    apiPromise = new Promise<YoutubeApi>((resolve, reject) => {
        const win = youtubeWindow();
        if (!win) {
            reject(new OnlineProviderError('network', 'YouTube player needs a browser window', 'youtube'));
            return;
        }
        if (win.YT?.Player) {
            resolve(win.YT);
            return;
        }
        const timeout = setTimeout(() => {
            reject(new OnlineProviderError('network', 'YouTube player script timed out', 'youtube'));
        }, SCRIPT_TIMEOUT_MS);
        const previousReady = win.onYouTubeIframeAPIReady;
        win.onYouTubeIframeAPIReady = () => {
            clearTimeout(timeout);
            try { previousReady?.(); } catch { /* another loader's handler; not this player's */ }
            if (win.YT?.Player) resolve(win.YT);
            else reject(new OnlineProviderError('network', 'YouTube player script did not provide a player', 'youtube'));
        };
        const script = document.createElement('script');
        script.src = YOUTUBE_IFRAME_API_URL;
        script.async = true;
        script.onerror = () => {
            clearTimeout(timeout);
            reject(new OnlineProviderError('network', 'YouTube player script could not be loaded', 'youtube'));
        };
        document.head.appendChild(script);
    });
    // A failed load must not poison later plays: the next one tries again.
    apiPromise.catch(() => { apiPromise = null; });
    return apiPromise;
};

// The floating window's visibility follows this provider's own calls only
// (see the file comment): shown while the video sounds, hidden when it stops.
const showContainer = (): void => {
    if (container) container.style.display = '';
};

const hideContainer = (): void => {
    if (container) container.style.display = 'none';
};

// Builds the floating video window once, hidden until the first play.
const ensureContainer = (): HTMLDivElement => {
    if (container) return container;
    const box = document.createElement('div');
    box.id = 'folia-youtube-player';
    box.setAttribute('aria-label', 'YouTube video player');
    const width = Math.min(PLAYER_WIDTH_PX, Math.max(200, window.innerWidth - 32));
    const height = Math.round((width * 9) / 16);
    box.style.cssText = 'position: fixed; right: 16px; bottom: 176px; z-index: 70; '
        + `width: ${width}px; height: ${height}px; border-radius: 12px; overflow: hidden; `
        + 'background: #000; box-shadow: 0 8px 32px rgba(0, 0, 0, 0.45); display: none;';
    const mount = document.createElement('div');
    mount.style.cssText = 'width: 100%; height: 100%;';
    box.appendChild(mount);
    document.body.appendChild(box);
    container = box;
    return box;
};

// Builds the player once, in the floating window, and waits until it is ready.
const ensurePlayer = async (): Promise<YoutubePlayer> => {
    if (player) {
        await playerReady;
        return player;
    }
    const api = await ensureApi();
    const box = ensureContainer();
    const mount = box.firstElementChild as HTMLElement;
    const width = box.clientWidth || PLAYER_WIDTH_PX;
    const height = box.clientHeight || PLAYER_HEIGHT_PX;
    let resolveReady!: () => void;
    playerReady = new Promise<void>(resolve => { resolveReady = resolve; });
    const created = new api.Player(mount, {
        width,
        height,
        videoId: '',
        playerVars: {
            autoplay: 0,
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
            origin: window.location.origin,
        },
        events: {
            onReady: () => resolveReady(),
            onStateChange: event => { playerState = event.data; },
            onError: event => { lastError = event.data; hideContainer(); },
        },
    });
    player = created;
    await playerReady;
    return created;
};

// A YouTube song the external route may start: an embeddable video. A song
// stamped `official-redirect` or `unavailable` is never started here.
const isPlayableYoutubeSong = (song: SongResult): boolean => {
    const sourceRef = getPlaybackSourceRef(song);
    if (sourceRef.kind !== 'online' || sourceRef.providerId !== 'youtube') return false;
    return sourceRef.playbackStatus !== 'official-redirect' && sourceRef.playbackStatus !== 'unavailable';
};

const noPlayerStatus = (): ProviderExternalPlaybackStatus => ({
    mediaId: '',
    isPlaying: false,
    positionMs: 0,
    durationMs: 0,
    ended: false,
});

export const youtubeExternalPlayback: OnlineExternalPlaybackProvider = {
    canPlay(song) {
        return isPlayableYoutubeSong(song);
    },

    canPlayFullTrack(song) {
        // An embeddable video plays in full in the embed player; nothing here is
        // a preview, and no account tier gates it.
        return isPlayableYoutubeSong(song);
    },

    async play(song, startSec) {
        const videoId = youtubeVideoIdOf(song);
        if (!videoId) {
            throw new OnlineProviderError('unsupported', 'YouTube song has no video id', 'youtube');
        }
        const playing = await ensurePlayer();
        showContainer();
        if (currentVideoId !== videoId) {
            // A new load clears the previous video's error: it says nothing
            // about this one.
            lastError = null;
            playerState = PLAYER_STATE_UNSTARTED;
            currentVideoId = videoId;
            // Loading a video starts it; the explicit play below only makes
            // sure a reloaded player does not stay cued.
            playing.loadVideoById({ videoId, startSeconds: Math.max(0, startSec) });
        } else {
            playing.seekTo(Math.max(0, startSec), true);
        }
        playing.playVideo();
    },

    pause() {
        hideContainer();
        player?.pauseVideo();
        return Promise.resolve();
    },

    resume() {
        showContainer();
        player?.playVideo();
        return Promise.resolve();
    },

    seek(seconds) {
        showContainer();
        player?.seekTo(Math.max(0, seconds), true);
        return Promise.resolve();
    },

    setVolume(volume) {
        const level = Math.min(1, Math.max(0, Number.isFinite(volume) ? volume : 1));
        player?.setVolume(Math.round(level * 100));
        return Promise.resolve();
    },

    getStatus() {
        if (!player || currentVideoId === null) return Promise.resolve(noPlayerStatus());
        // The player refused this video (101/150: embedding forbidden, or
        // 100: removed/private): report a failure, never a playing track.
        if (lastError !== null) {
            hideContainer();
            return Promise.reject(new OnlineProviderError('unavailable', `YouTube player error ${lastError}`, 'youtube'));
        }
        let clock: { positionMs: number; durationMs: number };
        try {
            clock = {
                positionMs: Math.max(0, player.getCurrentTime() * 1000),
                durationMs: Math.max(0, player.getDuration() * 1000),
            };
        } catch {
            // Not ready to answer yet: no track is reported loaded.
            return Promise.resolve(noPlayerStatus());
        }
        const ended = playerState === PLAYER_STATE_ENDED;
        if (ended) hideContainer();
        return Promise.resolve({
            mediaId: currentVideoId,
            isPlaying: playerState === PLAYER_STATE_PLAYING,
            positionMs: clock.positionMs,
            durationMs: clock.durationMs,
            ended,
            starting: playerState === PLAYER_STATE_BUFFERING,
        });
    },

    isStatusForSong(song, status) {
        const videoId = youtubeVideoIdOf(song);
        return videoId !== null && status.mediaId === videoId;
    },

    adopt(song) {
        // The player belongs to this window's page: a rebuilt window has no
        // player to take over, and a player holding another video is nobody's
        // here. The caller reads the status and sees that.
        if (player && currentVideoId !== null && currentVideoId === youtubeVideoIdOf(song)) {
            showContainer();
        }
    },
};

/** Test hook: forgets the player built by a test, so the next test starts fresh. */
export const __resetYoutubeEmbedPlayerForTests = (): void => {
    try { player?.destroy(); } catch { /* a test double may not destroy */ }
    player = null;
    playerReady = null;
    apiPromise = null;
    currentVideoId = null;
    playerState = PLAYER_STATE_UNSTARTED;
    lastError = null;
    if (container) {
        container.remove();
        container = null;
    }
};
