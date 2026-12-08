import type { MutableRefObject, RefObject } from 'react';
import { applyOnlineAudioSourceMetadata } from '../../../../services/onlinePlayback';
import { isTrialAudioProxyHost, unwrapTrialAudioProxyUrl } from '../../../../services/lyricProxy';
import { omni } from '../../../../services/onlineMusic/omni';
import type { SongResult } from '../../../../types';
import type { AudioQualityPreference } from '../../../../types/onlineMusic';
import {
    getOnlineProviderIdForSong,
    getPlaybackSongKey,
    isLocalPlaybackSong,
    isNavidromePlaybackSong,
    isSamePlaybackSong,
    isStagePlaybackSong,
    replacePlaybackSongWhereQueued,
} from '../../../../utils/appPlaybackGuards';
import { setAudioSrc, setCurrentAudioSourceProviderId, setCurrentSong, setPlayQueue, usePlaybackStore } from '../../../../stores/usePlaybackStore';
import { askedSongKeyRef, startOfAskedSong } from '../currentSong';
import { loadOnlineSongAudio } from '../source/songAudioSource';
import { onlineFailureOf, type OnlineFailure } from '../../../../services/onlineMusic/failure/onlineFailureCase';

// src/components/app/playback/restore/createOnlineRecoveryController.ts

// What asking for the song's address again came to. `failure` is there where the address was asked
// for and could not be had: it says why, where the media error alone would not. `stale`: the song
// changed, or started again, while its address was asked for: nothing is to be done with the answer.
export type OnlineRecovery = { recovered: true } | { recovered: false; stale?: true; failure?: OnlineFailure };

export interface OnlineRecoveryOptions {
    failedSrc?: string | null;
    resumeAt?: number;
    autoplay: boolean;
    // Asked again when the address has come: a pause pressed while it was asked for stands.
    shouldAutoplay?: () => boolean;
    // A retry the listener asked for: the same file may be asked for once more.
    force?: boolean;
    // The media cache's copy is the one that failed to play: the platform is asked, not the cache.
    bypassMediaCache?: boolean;
    // The provider's cached address is the one that failed to play: it is asked anew for a fresh
    // signed URL instead of serving the refused one again. Only the media-error path sets it.
    forceRefresh?: boolean;
}

type RecoveryControllerParams = {
    audioQuality: AudioQualityPreference;
    currentSong: SongResult | null;
    audioSrc: string | null;
    audioRef: RefObject<HTMLAudioElement | null>;
    blobUrlRef: MutableRefObject<string | null>;
    shouldAutoPlayRef: MutableRefObject<boolean>;
    pendingResumeTimeRef: MutableRefObject<number | null>;
    // The recoveries in flight, one per start of a song (its key and `startOfAskedSong`): one for a
    // start never answers for another, also when the same song was started again.
    onlinePlaybackRecoveryRef: MutableRefObject<Map<string, Promise<OnlineRecovery>>>;
    lastAudioRecoverySourceRef: MutableRefObject<string | null>;
    currentOnlineAudioUrlFetchedAtRef: MutableRefObject<number | null>;
    persistLastPlaybackCache: (song: SongResult | null, queue: SongResult[]) => Promise<void>;
    onlineAudioUrlTtlMs: number;
    onlineAudioUrlRefreshBufferMs: number;
};

// Provider stream URLs carry a per-request token in the query (QQ mints a fresh `vkey`/`guid`
// every call), so comparing whole URLs never matches and the error -> refresh -> error cycle
// runs unbounded. The origin+path identifies the media file itself, which is what "we already
// refreshed this and it still failed" actually means. Cleared again once playback succeeds.
export const getOnlineRecoveryKey = (src: string | null | undefined): string | null => {
    if (!src) {
        return null;
    }

    try {
        const parsedUrl = new URL(src);
        // The desktop app's own YouTube Music and Spotify stream URLs are new on every request too:
        // without this a track that keeps failing would be refreshed forever, each time under a
        // different string.
        if (parsedUrl.protocol === 'folia-ytm:' || parsedUrl.protocol === 'folia-spotify:') {
            return `${parsedUrl.protocol}//${parsedUrl.host}${parsedUrl.pathname}`;
        }
        // Only remote streams carry a token in the query; blob: and friends have no meaningful origin.
        if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
            return src;
        }
        // A relayed trial address carries the real audio address inside `?audioUrl=`:
        // the key is the media itself, so two different trials do not share one key
        // while the same trial re-fetched under a new signature still matches itself.
        if (parsedUrl.pathname === '/api/lyric-proxy') {
            const inner = parsedUrl.searchParams.get('audioUrl');
            if (inner) {
                try {
                    const innerUrl = new URL(inner);
                    if (innerUrl.protocol === 'http:' || innerUrl.protocol === 'https:') {
                        return `${innerUrl.origin}${innerUrl.pathname}`;
                    }
                } catch {
                    // Fall through to the relay address itself.
                }
            }
        }
        return `${parsedUrl.origin}${parsedUrl.pathname}`;
    } catch {
        return src;
    }
};

// Whether an address the player holds is a trial clip of its song, not a whole
// track. The address must be one a provider handed out as a clip — through the
// relay, or straight from the audio CDN — AND the provider's own record must say
// it is a clip. The host alone cannot tell them apart: a whole track from
// that provider plays straight from the same CDN host as its trial clip. Where the record has
// been forgotten (a URL handed out too long ago), this answers false: a recovery
// then runs the rescue again, which is slow but never wrong.
export const isTrialPlaybackSource = (src: string | null | undefined): boolean => {
    if (!src) return false;
    if (unwrapTrialAudioProxyUrl(src) === null && !isTrialAudioProxyHost(src)) return false;
    return omni.isPreviewAudioSource(src);
};

// The file a trial address points at: the last segment of its path, a hash of
// the audio. The CDN mints a fresh address per fetch — host and leading
// timestamp/hash segments rotate every few minutes — so only this segment tells
// "the same clip fetched again" from "a different clip". Null where the address
// has no file segment, or is not a remote address at all.
export const getTrialAudioFileKey = (src: string | null | undefined): string | null => {
    if (!src) return null;
    try {
        const parsed = new URL(src);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        const segments = parsed.pathname.split('/').filter(Boolean);
        const file = segments[segments.length - 1] ?? '';
        return file === '' ? null : file;
    } catch {
        return null;
    }
};

// Creates online-stream refresh and recovery helpers without tying them to a React hook.
export const createOnlineRecoveryController = ({
    audioQuality,
    currentSong,
    audioSrc,
    audioRef,
    blobUrlRef,
    shouldAutoPlayRef,
    pendingResumeTimeRef,
    onlinePlaybackRecoveryRef,
    lastAudioRecoverySourceRef,
    currentOnlineAudioUrlFetchedAtRef,
    persistLastPlaybackCache,
    onlineAudioUrlTtlMs,
    onlineAudioUrlRefreshBufferMs,
}: RecoveryControllerParams) => {
    const shouldRefreshCurrentOnlineAudioSource = () => {
        if (!currentSong || isLocalPlaybackSong(currentSong) || isNavidromePlaybackSong(currentSong) || isStagePlaybackSong(currentSong)) {
            return false;
        }

        if (!audioSrc || audioSrc.startsWith('blob:')) {
            return false;
        }

        const fetchedAt = currentOnlineAudioUrlFetchedAtRef.current;
        if (!fetchedAt) {
            return false;
        }

        return Date.now() - fetchedAt >= onlineAudioUrlTtlMs - onlineAudioUrlRefreshBufferMs;
    };

    // Asks for a fresh address for the current online song. What a failure means is the caller's to
    // decide; a failure never touches the queue or the cache.
    const recoverOnlinePlaybackSource = async ({
        failedSrc,
        resumeAt,
        autoplay,
        shouldAutoplay,
        force = false,
        bypassMediaCache = false,
        forceRefresh = false,
    }: OnlineRecoveryOptions): Promise<OnlineRecovery> => {
        const song = currentSong;
        const audioElement = audioRef.current;

        if (!song || !audioElement || isLocalPlaybackSong(song) || isNavidromePlaybackSong(song) || isStagePlaybackSong(song)) {
            return { recovered: false };
        }

        const normalizedFailedSrc = getOnlineRecoveryKey(failedSrc || audioElement.currentSrc || audioSrc || null);

        const songKey = getPlaybackSongKey(song);
        const start = startOfAskedSong();
        const recoveryKey = `${songKey}#${start}`;
        // A recovery already in flight for this start of this song has not failed yet:
        // joining it cannot restart the error -> refresh -> error loop the guard below
        // stops, so it is checked first. Otherwise a media error arriving while the
        // stall watchdog's recovery is still asking for a fresh address would answer
        // "already refreshed" at once, and the song would be skipped instead of recovered.
        const pendingRecovery = onlinePlaybackRecoveryRef.current.get(recoveryKey);
        if (pendingRecovery) {
            return pendingRecovery;
        }

        if (!force && normalizedFailedSrc && lastAudioRecoverySourceRef.current === normalizedFailedSrc) {
            return { recovered: false };
        }

        const recoveryTask = (async (): Promise<OnlineRecovery> => {
            if (normalizedFailedSrc) {
                lastAudioRecoverySourceRef.current = normalizedFailedSrc;
            }

            try {
                // A failed trial is recovered by asking for a fresh link, not by
                // running the cross-source rescue again: the rescue takes up to
                // 25 s, and re-running it here rebuilds the same wait that
                // killed the song in the first place (15 s stall watchdog,
                // then a recovery that itself takes 20 s). A whole track that
                // failed still gets its rescue: only trials skip it.
                const failedSrcForTrialCheck = failedSrc || audioElement.currentSrc || audioSrc || '';
                const failedIsTrial = isTrialPlaybackSource(failedSrcForTrialCheck);
                const audioResult = await loadOnlineSongAudio(song, audioQuality, null, {
                    bypassMediaCache,
                    forceRefresh,
                    allowCrossSourceRescue: !failedIsTrial,
                    // The rescue (trial-to-full) is checked against this too: a recovery
                    // superseded mid-rescue never writes its rescued URL in.
                    isCurrent: () => askedSongKeyRef.current === songKey && startOfAskedSong() === start && Boolean(audioRef.current),
                });
                if (askedSongKeyRef.current !== songKey || startOfAskedSong() !== start || !audioRef.current) {
                    if (audioResult.kind === 'ok' && audioResult.blobUrl) {
                        URL.revokeObjectURL(audioResult.blobUrl);
                    }
                    return { recovered: false, stale: true };
                }

                if (audioResult.kind === 'unavailable') {
                    return { recovered: false, failure: audioResult.failure };
                }

                if (blobUrlRef.current && blobUrlRef.current !== audioResult.blobUrl) {
                    URL.revokeObjectURL(blobUrlRef.current);
                    blobUrlRef.current = null;
                }

                if (audioResult.blobUrl) {
                    blobUrlRef.current = audioResult.blobUrl;
                }

                const resolvedSong = applyOnlineAudioSourceMetadata(song, audioResult.replayGain);
                const replayGain = resolvedSong.replayGain;
                if (replayGain) {
                    setCurrentSong(prev => {
                        if (!prev || !isSamePlaybackSong(prev, song)) return prev;
                        return { ...prev, replayGain };
                    });
                    // The queue as it is now: a retry can be pressed long after the error, and the
                    // queue's edits made meanwhile stay.
                    // Only the entry is refreshed with its gain: a song the queue no longer holds (the user
                    // removed it, or a mod replaced the queue) is not put back in front of it.
                    const liveQueue = usePlaybackStore.getState().playQueue;
                    const resolvedQueue = replacePlaybackSongWhereQueued(liveQueue, resolvedSong);
                    if (resolvedQueue) setPlayQueue(resolvedQueue);
                    void persistLastPlaybackCache(
                        resolvedSong,
                        resolvedQueue ?? liveQueue,
                    );
                }

                pendingResumeTimeRef.current = Math.max(0, resumeAt ?? audioRef.current.currentTime ?? 0);
                // A fresh address must not undo a pause pressed while it was asked for.
                shouldAutoPlayRef.current = autoplay && (shouldAutoplay?.() ?? true);
                currentOnlineAudioUrlFetchedAtRef.current = audioResult.fetchedAt;
                // The audio for this song came from another provider (the trial-to-full
                // rescue): label it in the player. Null where the audio is the song's
                // own provider's.
                setCurrentAudioSourceProviderId(audioResult.rescuedFrom ? audioResult.rescuedFrom.providerId : null);
                // The address just recovered is itself already refreshed: a media error on it is the
                // same failure again, not a new file to ask for — even where the provider mints a new
                // path per request (a per-request signature in the path), so the origin+path key
                // above would not recognise it. Without this, a provider whose fresh address also
                // fails would be asked again for every failure, minting forever instead of skipping.
                // A blob copy has no meaningful origin and keeps the failed address's key instead,
                // so a copy that cannot be decoded is still asked past the media cache. Cleared
                // again once playback succeeds, and on a new start, like the failed address.
                if (audioResult.audioSrc && !audioResult.audioSrc.startsWith('blob:')) {
                    lastAudioRecoverySourceRef.current = getOnlineRecoveryKey(audioResult.audioSrc);
                }
                // A trial clip that just failed through the relay, and came back as the
                // same clip through the relay again, has no other route left through
                // the relay: play the clip straight from the audio CDN instead. The
                // relay is only a workaround for clients that cannot reach the CDN,
                // so where the relay itself is the leg that fails, the direct address
                // is the one remaining legitimate route — the same 30-second clip,
                // nothing more. The guard above already refuses a second automatic
                // recovery for this same media, so a direct address that fails too
                // still ends in the skip, not in a loop. "The same clip" is judged
                // by the file name, not the whole address: the CDN mints a fresh
                // address per fetch — the host (m702/m802) and the leading
                // timestamp/hash segments rotate every few minutes — while the
                // file name, a hash of the audio, stays the same. Comparing whole
                // origin+path used to say "different file" for the same clip
                // fetched a minute later, and the fallback silently never ran.
                let recoveredAudioSrc = audioResult.audioSrc;
                const failedRelayInner = unwrapTrialAudioProxyUrl(
                    failedSrc || audioElement.currentSrc || audioSrc || '',
                );
                const freshRelayInner = unwrapTrialAudioProxyUrl(audioResult.audioSrc);
                if (
                    failedRelayInner
                    && freshRelayInner
                    && getTrialAudioFileKey(freshRelayInner) !== null
                    && getTrialAudioFileKey(freshRelayInner) === getTrialAudioFileKey(failedRelayInner)
                ) {
                    recoveredAudioSrc = freshRelayInner;
                    console.log(`[App] Trial relay failed for "${song.name}"; playing the trial direct instead`);
                }
                setAudioSrc(recoveredAudioSrc);
                return { recovered: true };
            } catch (error) {
                console.error('[App] Failed to recover online playback source', error);
                const providerId = getOnlineProviderIdForSong(song) ?? undefined;
                return { recovered: false, failure: onlineFailureOf({ operation: 'audio', providerId }, { error }) };
            } finally {
                onlinePlaybackRecoveryRef.current.delete(recoveryKey);
            }
        })();

        onlinePlaybackRecoveryRef.current.set(recoveryKey, recoveryTask);
        return recoveryTask;
    };

    return {
        shouldRefreshCurrentOnlineAudioSource,
        recoverOnlinePlaybackSource,
    };
};
