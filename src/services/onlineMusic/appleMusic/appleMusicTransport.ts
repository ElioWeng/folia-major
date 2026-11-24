import { OnlineProviderError } from '../../../types/onlineMusic';
import type { ProviderAvailability, ProviderErrorCode } from '../../../types/onlineMusic';

// The provider's sole renderer-side boundary to the isolated desktop companion.
// The queue is Folia's: no next/previous of the companion's own.
export type AppleMusicOperation = 'showWindow' | 'hideWindow' | 'logout' | 'accountStatus' | 'search' | 'playlists' | 'playlistTracks' | 'playlistTrackCount' | 'lyrics'
    | 'songOriginal' | 'catalogSong' | 'catalogAlbum' | 'catalogAlbumTracks' | 'catalogArtist' | 'catalogArtistSongs' | 'catalogArtistAlbums' | 'libraryAlbums' | 'librarySongs' | 'libraryAlbumTracks' | 'stations' | 'station' | 'playStation' | 'personalFm' | 'addPlaylistTracks' | 'likeSong' | 'prepareNext' | 'playbackStatus' | 'playSong' | 'pause' | 'resume' | 'seek' | 'setVolume' | 'setRepeatOne' | 'ping';

// Start failures the main process classifies instead of exposing a native stack (Phase 1.4).
// The distinct code travels in OnlineProviderError.cause; the common code below is what the
// shared failure UI branches on.
export const APPLE_MUSIC_COMPANION_START_ERRORS = new Set(['companion-not-found', 'companion-unsupported', 'companion-start-timeout', 'protocol-mismatch', 'companion-start-failed']);
export type AppleMusicParams = Record<string, string | number | boolean | string[] | undefined>;
export type AppleMusicBridgeResult =
    | { ok: true; data: unknown }
    | { ok: false; error: string; httpStatus?: number | null; playbackStage?: string };

// macOS and Windows ship the system-WebView host (WKWebView / WebView2 Evergreen).
// Linux stays visible with a provider-owned explanation and never starts an unsupported player.
export const getAppleMusicTransportAvailability = (): ProviderAvailability => {
    const bridge = typeof window !== 'undefined' ? window.electron : undefined;
    if (typeof bridge?.appleMusicRequest !== 'function') return { configured: false, reason: 'runtime-unavailable' };
    if (bridge.platform === 'darwin' || bridge.platform === 'win32') return { configured: true };
    if (bridge.platform === 'linux') return { configured: false, reason: 'not-configured', messageKey: 'home.appleMusicLinuxUnsupported' };
    return { configured: false, reason: 'runtime-unavailable' };
};

// Translate protocol failures into the common provider error without copying credentials or response bodies.
const errorCode = (error: string): ProviderErrorCode => {
    if (error === 'auth-required') return 'auth-required';
    if (error === 'invalid-response' || error === 'invalid-request') return 'invalid-response';
    if (error === 'unsupported') return 'unsupported';
    // The page had the track but refused to play it: not a network failure, and retrying it at once is pointless.
    if (error === 'playback-failed') return 'not-playable';
    if (error === 'timeout' || error === 'disconnected' || error === 'request-failed') return 'network';
    // Phase 1.4: a classified companion start failure. The system is too old or the runtime
    // is missing, which is an 'unsupported' service; the other start failures stay a plain
    // 'unavailable' — the distinct code is kept in the error's cause for the login window.
    if (error === 'companion-unsupported') return 'unsupported';
    return 'unavailable';
};

export async function requestAppleMusic<T>(operation: AppleMusicOperation, params: AppleMusicParams = {}): Promise<T> {
    const request = typeof window !== 'undefined' ? window.electron?.appleMusicRequest : undefined;
    if (!request) throw new OnlineProviderError('unavailable', 'Apple Music companion is unavailable', 'appleMusic');
    let result: AppleMusicBridgeResult;
    try {
        result = await request(operation, params);
    } catch (error) {
        console.warn('[AppleMusic] Desktop request failed', error);
        throw new OnlineProviderError('network', 'Apple Music companion request failed', 'appleMusic');
    }
    if (!result.ok) {
        // Only fixed stage names enter the error; never forward remote exception text or URLs.
        const stages = ['prepared-queue', 'configure', 'queue', 'play', 'seek'];
        const stage = result.error === 'playback-failed' && stages.includes(result.playbackStage ?? '') ? result.playbackStage : undefined;
        throw new OnlineProviderError(errorCode(result.error), `Apple Music companion request failed${stage ? ` (stage: ${stage})` : ''}`, 'appleMusic', result.error, result.httpStatus ?? undefined);
    }
    return result.data as T;
}
