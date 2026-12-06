import type { SongResult } from '../../../types';
import type { MediaId, OnlineExternalPlaybackProvider, ProviderExternalPlaybackStatus } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';
import { spotifyWebCatalogSongId } from './spotifyWebNormalize';
import { SPOTIFY_WEB_SIGNED_OUT, requestSpotifyWeb } from './spotifyWebTransport';
import {
    SPOTIFY_WEB_NEEDS_CLIENT_ID,
    clearSpotifyWebSession,
    getSpotifyWebAccessToken,
    isSpotifyWebConfigured,
    noteSpotifyWebAccountProduct,
    readSpotifyWebSession,
} from './spotifyWebAuth';

// Spotify Web's playback side: steering for Spotify's Web Playback SDK player. The Web API
// hands out no audio address (the audio is DRM-protected; a track object carries only a
// 30-second preview URL), so the `playback` member is detail-only (`getSongDetail`, with
// `getAudioSource` returning null): Folia steers the player and the player sounds the song,
// and only for a Premium subscriber.
// The SDK script (https://sdk.scdn.co/spotify-player.js) is loaded on demand and only
// after a successful sign-in; the player is a singleton named 'Folia' and its
// `getOAuthToken` callback hands it a fresh access token from `spotifyWebAuth.ts`.
// A free account cannot play full tracks: the SDK reports `account_error`, and the
// start-playback Web API call answers 403 `PREMIUM_REQUIRED` — both are reported as
// `subscription-required` through `describeFailure`, never as a silent failure.
// The 500ms status polling already exists in externalPlayback.ts.

/** Web Playback SDK script: loaded dynamically, unpinned (Spotify serves one current build). */
const SPOTIFY_WEB_SDK_URL = 'https://sdk.scdn.co/spotify-player.js';
const SCRIPT_TIMEOUT_MS = 10_000;
const READY_TIMEOUT_MS = 10_000;
/** How many upcoming tracks `prepareNext` queues ahead of the current one. */
const QUEUE_AHEAD_COUNT = 5;

interface SpotifyWebPlaybackTrack {
    uri?: unknown;
    id?: unknown;
    duration_ms?: unknown;
    name?: unknown;
}

interface SpotifyWebPlaybackState {
    paused?: unknown;
    position?: unknown;
    duration?: unknown;
    track_window?: {
        current_track?: SpotifyWebPlaybackTrack | null;
        previous_tracks?: SpotifyWebPlaybackTrack[];
        next_tracks?: SpotifyWebPlaybackTrack[];
    } | null;
}

interface SpotifyWebPlayerEvent {
    device_id?: string;
    message?: string;
}

interface SpotifyWebPlayer {
    connect(): Promise<boolean>;
    disconnect(): void;
    addListener(event: string, callback: (payload: SpotifyWebPlayerEvent) => void): boolean;
    removeListener(event: string, callback?: (payload: SpotifyWebPlayerEvent) => void): boolean;
    getCurrentState(): Promise<SpotifyWebPlaybackState | null>;
    pause(): Promise<void>;
    resume(): Promise<void>;
    seek(positionMs: number): Promise<void>;
    activateElement(): Promise<void>;
}

interface SpotifyWebPlaybackSdk {
    Player: new (options: {
        name: string;
        getOAuthToken: (callback: (token: string) => void) => void;
        volume?: number;
    }) => SpotifyWebPlayer;
}

const getSpotifySdk = (): SpotifyWebPlaybackSdk | undefined => {
    if (typeof window === 'undefined') return undefined;
    return (window as unknown as { Spotify?: SpotifyWebPlaybackSdk }).Spotify;
};

const numberValue = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) ? value : null;

/** The id of the track the SDK is sounding: its own id, or the id in its URI. */
const sdkTrackIdOf = (track: SpotifyWebPlaybackTrack | null | undefined): string | null => {
    if (typeof track?.id === 'string' && track.id) return track.id;
    const uri = typeof track?.uri === 'string' ? track.uri : '';
    return uri.startsWith('spotify:track:') ? uri.slice('spotify:track:'.length) || null : null;
};

const songDurationMs = (song: MediaId | SongResult): number => {
    if (typeof song !== 'object' || song === null) return 0;
    return numberValue((song as { durationMs?: unknown }).durationMs) ?? 0;
};

let scriptPromise: Promise<void> | null = null;
let player: SpotifyWebPlayer | null = null;
let deviceId: string | null = null;
let readyWaiters: Array<(deviceId: string) => void> = [];
/** Set when the SDK reports the signed-in account cannot play full tracks. */
let sdkAccountError = false;
/** The track the player is currently steering, and the URIs already queued after it. */
let currentTrackUri: string | null = null;
let queuedUris = new Set<string>();
/**
 * Native handoff: when the SDK moves to a queued next track on its own, getStatus
 * reports the asked song as ended and remembers the new track here, so the next
 * play() adopts it instead of transferring playback back to its start.
 */
let handoffId: string | null = null;
/** Whether the SDK has reported the current song as playing since it was started. */
let hasPlayedCurrent = false;
/** The connect() in flight, if any: concurrent steering calls share one connect. */
let connectTask: Promise<boolean> | null = null;

const loadSpotifyWebSdk = (): Promise<void> => {
    if (scriptPromise) return scriptPromise;
    scriptPromise = (async () => {
        if (typeof window === 'undefined' || typeof document === 'undefined') {
            throw new OnlineProviderError('unavailable', 'Spotify Web playback needs a browser', 'spotifyWeb');
        }
        if (getSpotifySdk()) return;
        await new Promise<void>((resolve, reject) => {
            const timeout = setTimeout(
                () => reject(new OnlineProviderError('network', 'Spotify Web player could not be loaded', 'spotifyWeb')),
                SCRIPT_TIMEOUT_MS,
            );
            // The SDK calls this once it is ready, so it must be set before the script is appended.
            const windowWithHook = window as unknown as { onSpotifyWebPlaybackSDKReady?: () => void };
            const previousReady = windowWithHook.onSpotifyWebPlaybackSDKReady;
            windowWithHook.onSpotifyWebPlaybackSDKReady = () => {
                clearTimeout(timeout);
                if (previousReady) previousReady();
                resolve();
            };
            const script = document.createElement('script');
            script.src = SPOTIFY_WEB_SDK_URL;
            script.async = true;
            script.onerror = () => {
                clearTimeout(timeout);
                windowWithHook.onSpotifyWebPlaybackSDKReady = previousReady;
                script.remove();
                reject(new OnlineProviderError('network', 'Spotify Web player could not be loaded', 'spotifyWeb'));
            };
            document.head.appendChild(script);
        });
    })();
    // A failed load must not poison later attempts: drop the promise so the next call retries.
    scriptPromise.catch(() => {
        scriptPromise = null;
    });
    return scriptPromise;
};

const createSpotifyWebPlayer = (): SpotifyWebPlayer => {
    const sdk = getSpotifySdk();
    if (!sdk) throw new OnlineProviderError('unavailable', 'Spotify Web player is not loaded', 'spotifyWeb');
    const created = new sdk.Player({
        name: 'Folia',
        getOAuthToken: (callback) => {
            void getSpotifyWebAccessToken().then((token) => callback(token ?? ''));
        },
    });
    created.addListener('ready', ({ device_id: readyDeviceId }) => {
        if (typeof readyDeviceId === 'string' && readyDeviceId) {
            deviceId = readyDeviceId;
            const waiters = readyWaiters;
            readyWaiters = [];
            waiters.forEach((resolve) => resolve(readyDeviceId));
        }
    });
    created.addListener('not_ready', () => {
        deviceId = null;
    });
    created.addListener('account_error', () => {
        // The signed-in account has no Premium: remember it, so the next steering call
        // refuses immediately instead of starting a player that cannot sound.
        sdkAccountError = true;
        noteSpotifyWebAccountProduct('free');
    });
    created.addListener('authentication_error', () => {
        // The token the player holds is dead: drop the session and the player with it.
        clearSpotifyWebSession();
        disconnectSpotifyWebPlayer();
    });
    return created;
};

const ensureSpotifyWebPlayer = async (): Promise<{ player: SpotifyWebPlayer; deviceId: string }> => {
    if (!isSpotifyWebConfigured()) {
        throw new OnlineProviderError('unavailable', SPOTIFY_WEB_NEEDS_CLIENT_ID, 'spotifyWeb');
    }
    if (!readSpotifyWebSession()) {
        throw new OnlineProviderError('auth-required', SPOTIFY_WEB_SIGNED_OUT, 'spotifyWeb');
    }
    if (sdkAccountError) {
        throw new OnlineProviderError('subscription-required', 'Spotify Web playback needs Premium', 'spotifyWeb');
    }
    await loadSpotifyWebSdk();
    if (!player) player = createSpotifyWebPlayer();
    if (deviceId) return { player, deviceId };
    let connected: boolean;
    try {
        if (!connectTask) {
            connectTask = player.connect().finally(() => {
                connectTask = null;
            });
        }
        connected = await connectTask;
    } catch (error) {
        throw new OnlineProviderError('network', 'Spotify Web player could not connect', 'spotifyWeb', error);
    }
    if (!connected) {
        throw new OnlineProviderError('network', 'Spotify Web player could not connect', 'spotifyWeb');
    }
    if (deviceId) return { player, deviceId };
    const readyDeviceId = await new Promise<string>((resolve, reject) => {
        const timeout = setTimeout(
            () => reject(new OnlineProviderError('network', 'Spotify Web player did not become ready', 'spotifyWeb')),
            READY_TIMEOUT_MS,
        );
        readyWaiters.push((id) => {
            clearTimeout(timeout);
            resolve(id);
        });
    });
    return { player, deviceId: readyDeviceId };
};

/** Tear the player down: called on logout and when its token is found dead. */
export const disconnectSpotifyWebPlayer = (): void => {
    readyWaiters = [];
    deviceId = null;
    sdkAccountError = false;
    currentTrackUri = null;
    queuedUris = new Set();
    handoffId = null;
    hasPlayedCurrent = false;
    if (player) {
        try {
            player.disconnect();
        } catch {
            // The player is already gone; nothing left to stop.
        }
        player = null;
    }
};

export const spotifyWebExternalPlayback: OnlineExternalPlaybackProvider = {
    canPlay() {
        // Sync only: configured, signed in, and not known to be a free account. A session
        // whose account type has not been read yet is optimistically playable; the first
        // real play attempt reports the truth.
        if (!isSpotifyWebConfigured()) return false;
        const session = readSpotifyWebSession();
        if (!session) return false;
        if (session.product === 'free' || sdkAccountError) return false;
        return true;
    },
    canPlayFullTrack() {
        // Stricter than `canPlay`: a tier not read yet counts as blocked, not playable.
        // The queue asks this before steering the player, so an unread tier never costs
        // a play on the gamble that it turns out to be a paying one.
        if (!isSpotifyWebConfigured()) return false;
        const session = readSpotifyWebSession();
        if (!session || session.product !== 'premium' || sdkAccountError) return false;
        return true;
    },
    async prepareNext(song, upcoming = []) {
        const { deviceId: id } = await ensureSpotifyWebPlayer();
        const currentId = (() => {
            try {
                return spotifyWebCatalogSongId(song);
            } catch {
                return null;
            }
        })();
        if (currentId && currentTrackUri !== `spotify:track:${currentId}`) {
            currentTrackUri = `spotify:track:${currentId}`;
            queuedUris = new Set();
        }
        const uris = upcoming.slice(0, QUEUE_AHEAD_COUNT).flatMap((next) => {
            try {
                return [spotifyWebCatalogSongId(next)];
            } catch {
                return [];
            }
        });
        for (const trackId of uris) {
            const uri = `spotify:track:${trackId}`;
            if (uri === currentTrackUri || queuedUris.has(uri)) continue;
            await requestSpotifyWeb('player_queue', { deviceId: id, uri });
            queuedUris.add(uri);
        }
    },
    async play(song, startSec = 0) {
        const { player: activePlayer, deviceId: id } = await ensureSpotifyWebPlayer();
        const catalogId = spotifyWebCatalogSongId(song);
        const uri = `spotify:track:${catalogId}`;
        // The SDK already moved to this track on its own (see getStatus): adopt it
        // instead of transferring playback back to its start; the queued tracks
        // after it stay queued.
        const adoptCurrent = handoffId === catalogId && startSec === 0;
        handoffId = null;
        try {
            // Required before playback starts in browsers that gate audio on a gesture.
            await activePlayer.activateElement();
        } catch {
            // Best effort: the transfer call below still decides whether playback starts.
        }
        if (!adoptCurrent) {
            await requestSpotifyWeb('player_play', {
                deviceId: id,
                uri,
                positionMs: Math.max(0, Math.round(startSec * 1000)),
            });
        }
        currentTrackUri = uri;
        hasPlayedCurrent = adoptCurrent;
        if (!adoptCurrent) queuedUris = new Set();
    },
    async pause() {
        const { player: activePlayer } = await ensureSpotifyWebPlayer();
        await activePlayer.pause();
    },
    async resume() {
        const { player: activePlayer } = await ensureSpotifyWebPlayer();
        await activePlayer.resume();
    },
    async seek(seconds) {
        const { player: activePlayer } = await ensureSpotifyWebPlayer();
        await activePlayer.seek(Math.max(0, Math.round(seconds * 1000)));
    },
    async getStatus(song): Promise<ProviderExternalPlaybackStatus> {
        const mediaId = spotifyWebCatalogSongId(song);
        const notPlaying: ProviderExternalPlaybackStatus = {
            mediaId,
            isPlaying: false,
            positionMs: 0,
            durationMs: songDurationMs(song),
            ended: false,
        };
        // No player yet (or it went away): nothing is sounding. This does not create a
        // player — the 500ms poll must not retry a failed load on every tick.
        if (!player || !deviceId) return notPlaying;
        let state: SpotifyWebPlaybackState | null;
        try {
            state = await player.getCurrentState();
        } catch (error) {
            console.warn('[SpotifyWebPlayback] Could not read the player state', error);
            return notPlaying;
        }
        if (!state) return notPlaying;
        const track = state.track_window?.current_track;
        const durationMs =
            numberValue(state.duration) ?? numberValue(track?.duration_ms) ?? songDurationMs(song);
        const positionMs = numberValue(state.position) ?? 0;
        const isPlaying = state.paused === false;
        const sdkTrackId = sdkTrackIdOf(track);
        const sdkTrackUri = typeof track?.uri === 'string' ? track.uri : null;
        if (sdkTrackId === mediaId) {
            if (isPlaying) hasPlayedCurrent = true;
            return {
                mediaId,
                isPlaying,
                positionMs,
                durationMs,
                // The SDK has no track-ended event Folia relies on; the app-level atEnd logic
                // covers the end of a track.
                ended: false,
            };
        }
        if (sdkTrackId === null) {
            // The SDK names no track: report the asked song as it stands.
            return { mediaId, isPlaying, positionMs, durationMs, ended: false };
        }
        const advancedToQueued = sdkTrackUri !== null && queuedUris.has(sdkTrackUri);
        if (!hasPlayedCurrent && !(advancedToQueued && positionMs > 2000)) {
            // The SDK state has not caught up with the transfer yet: neither ended
            // nor foreign, so the poll does not pause a song that has just started.
            // Exception: the SDK is already well into a queued next track, which
            // lag cannot explain — the asked song ended before any poll saw it
            // playing, so fall through and report it as ended below.
            return notPlaying;
        }
        if (advancedToQueued) {
            // The SDK moved to an approved next track on its own: the asked song is
            // over, and the next play() adopts the new track (see handoffId).
            handoffId = sdkTrackId;
            return {
                mediaId,
                isPlaying: false,
                ended: true,
                durationMs: songDurationMs(song),
                positionMs: songDurationMs(song),
            };
        }
        // The user is sounding another track somewhere else: report what the SDK
        // is actually playing and let the shared layer take the foreign-track path.
        return { mediaId: sdkTrackId, isPlaying, positionMs, durationMs, ended: false };
    },
    isStatusForSong(song, status) {
        try {
            return Boolean(status.mediaId) && status.mediaId === spotifyWebCatalogSongId(song);
        } catch (error) {
            if (error instanceof OnlineProviderError && error.code === 'unsupported') return false;
            throw error;
        }
    },
};
