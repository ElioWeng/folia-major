import type { SongResult } from '../../../types';
import type { AudioQualityPreference, AudioSourceOptions, ProviderAudioSource, ProviderLyricsResult } from '../../../types/onlineMusic';
import { OnlineProviderError } from '../../../types/onlineMusic';
import { QISHUI_AUTH_EXPIRED_CODE, QISHUI_AUTH_REQUIRED_CODE, resolveTrackPlayDetailed } from '../../../services/trackPlayService';
import { getQishuiAvailability } from './qishuiTransport';
import { QISHUI_SIGNED_OUT_MESSAGE } from './qishuiFailure';
import { qishuiSongId } from './qishuiMutations';

// Qishui playback on the web: there is no Electron bridge here, so audio and
// lyrics resolve through the same-origin `/api/track` aggregation
// (trackPlayService), with the bound Cookie on the request — the same layer
// the lyrics fallback already uses, not the platform's raw API. The desktop
// bridge path is untouched: `getQishuiAvailability().configured` picks it.
// Audio failures keep the shared failure path: no address is a null (the
// player counts down to the next song), a refused credential is thrown so the
// failure rules can tell it from "no audio" apart.

/** True where this page has no desktop bridge: the web build. */
export const isQishuiWebRuntime = (): boolean => !getQishuiAvailability().configured;

/**
 * One song's playable address from `/api/track`. Null when the provider has
 * no audio for it (restricted, encrypted, unknown): the caller treats that
 * as "no audio" and skips on. Throws when the request itself failed: a bound
 * credential that ran out (`auth-expired`), a missing login
 * (`auth-required`), or the server not answering (`network`).
 */
export const resolveQishuiWebAudioSource = async (
    song: SongResult,
    quality: AudioQualityPreference,
    options?: AudioSourceOptions,
): Promise<ProviderAudioSource | null> => {
    const input = { providerId: 'qishui', trackId: qishuiSongId(song), quality };
    // A media error on the cached address: pass the Dexie row over and mint a fresh signed URL,
    // instead of replaying the refused one. The options argument is only passed when set, so the
    // normal path keeps its one-argument call.
    const { payload, failure } = await (options?.forceRefresh
        ? resolveTrackPlayDetailed(input, { bypassCache: true })
        : resolveTrackPlayDetailed(input));
    if (payload?.audioUrl) {
        return {
            url: payload.audioUrl,
            fetchedAt: payload.fetchedAt,
            quality: 'standard',
            ...(payload.preview ? { preview: true } : {}),
            ...(payload.preview && payload.clipStartMs !== undefined ? { clipStartMs: payload.clipStartMs } : {}),
        };
    }
    if (payload) {
        // The track resolved but the provider gave no address (restricted,
        // member-only, encrypted): nothing to play, and asking again gives
        // the same answer.
        return null;
    }
    if (failure?.code === QISHUI_AUTH_EXPIRED_CODE) {
        throw new OnlineProviderError('auth-expired', 'Qishui login has expired', 'qishui');
    }
    if (failure?.code === QISHUI_AUTH_REQUIRED_CODE) {
        throw new OnlineProviderError('auth-required', QISHUI_SIGNED_OUT_MESSAGE, 'qishui');
    }
    if (failure === undefined || failure.status >= 500) {
        // No refusal and no payload: the request never got an answer (network
        // or timeout); a 5xx is the server not answering either.
        throw new OnlineProviderError('network', 'Qishui did not answer', 'qishui');
    }
    // The server refused this track (not found, encrypted, restricted):
    // there is no address to play, and asking again gives the same.
    return null;
};

/**
 * One song's lyrics from `/api/track`, already parsed (Luna word-by-word
 * timings kept). Throws when the track does not resolve: the caller falls
 * back to the SyncedLyrics `/api/track` retry, which reads the same cached
 * answer instead of starting a second lyrics pipeline.
 */
export const resolveQishuiWebLyrics = async (song: SongResult): Promise<ProviderLyricsResult> => {
    const { payload, failure } = await resolveTrackPlayDetailed({
        providerId: 'qishui',
        trackId: qishuiSongId(song),
    });
    if (!payload) {
        if (failure?.code === QISHUI_AUTH_EXPIRED_CODE) {
            throw new OnlineProviderError('auth-expired', 'Qishui login has expired', 'qishui');
        }
        if (failure?.code === QISHUI_AUTH_REQUIRED_CODE) {
            throw new OnlineProviderError('auth-required', QISHUI_SIGNED_OUT_MESSAGE, 'qishui');
        }
        throw new OnlineProviderError('unavailable', 'Qishui lyrics are unavailable', 'qishui');
    }
    return {
        lyrics: payload.lyrics.length > 0
            ? { lines: payload.lyrics, ...(payload.lyricsWordByWord ? { isWordByWord: true } : {}) }
            : null,
        isPureMusic: payload.isPureMusic,
    };
};
