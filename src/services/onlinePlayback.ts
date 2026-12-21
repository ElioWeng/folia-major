import { LyricData, OnlineLyricsState, ReplayGainInfo, SongResult } from '../types';
import { saveToCache } from './db';
import { PrefetchedSongData, isUrlValid, updatePrefetchedAudioUrl } from './prefetchService';
import { isPureMusicLyricText } from '../utils/lyrics/pureMusic';
import { hasRenderableLyrics } from '../utils/lyrics/validity';
import { readCachedPlaybackLyrics } from './onlineMusic/cachedPlaybackLyrics';
import { decideAutoLyricMatch, guardStructuralVersionLyrics, isAutoLyricMatchDue, isAutoMatchedLineOnlyOverride, loadOnlineLyricsState, resolveOnlineLyrics, resolveOnlineLyricsPureMusic, saveOnlineLyricsState } from '../utils/onlineLyricsState';
import { autoMatchBestLyric } from '../utils/lyrics/autoMatchBestLyric';
import { isStructuralVersionTitle } from '../utils/lyrics/matchScore';
import { getPlatformLyricSource } from '../utils/lyrics/lyricSources';
import { settlesOnOwnWordTiming } from '../utils/lyrics/ownWordTiming';
import { createSafeObjectUrl } from '../utils/blobGuards';
import type { AudioQualityPreference, MediaId, OmniProviderId, OnlineFailureStage, ProviderAudioSource } from '../types/onlineMusic';
import { decideTrialToFullRescue, type CrossSourceAudioMatch } from './onlineMusic/crossSourceAudioMatch';
import { findAggregateFullTrack, type AggregateFallbackMatch } from './onlineMusic/aggregateAudioFallback';
import { confirmedPlaybackStatusOf } from './onlineMusic/confirmedPlaybackStatus';
import { getPlaybackStatus } from './onlineMusic/songAvailability';
import { OnlineProviderError } from '../types/onlineMusic';
import { getTitlePrefixArtist } from '../utils/lyrics/searchQuery';
import { omni } from './onlineMusic/omni';
import { autoRetryDelaysMs, logOnlineFailure, onlineFailureOf, type OnlineFailure } from './onlineMusic/failure/onlineFailureCase';
import { noteOnlineRequestCooldown, onlineRequestCooldown } from './onlineMusic/failure/onlineRequestCooldown';
import { getSongResourceCacheKey } from './onlineMusic/resourceKeys';
import { deleteCachedSongAudio, getCachedSongAudioBlob, getCachedSongReplayGain } from './onlineMusic/resourceCache';
import { measureSongAudio, notTheSongWhy } from './wholeSongCheck';
import { isCachedSongAudioDistrusted } from './playbackRecovery/mediaCacheGuard';
import { toPlayableAudioUrl } from '../utils/appPlaybackHelpers';
import { getOnlineProviderIdForSong } from '../utils/appPlaybackGuards';
import { getProviderSongMetadata } from './onlineMusic/songMetadata';
import { useLyricSettingsStore } from '../stores/useLyricSettingsStore';
import { useOnlineProviderAccountStore } from '../stores/useOnlineProviderAccountStore';
import { saveLyricCacheSongMetadata } from './lyricExport/lyricCacheMetadata';
import { errorFields } from '../utils/errorText';

// How long playback waits for a stored copy's header to give its play length (`wholeCopy`). Past
// it the copy plays untested: the check must not hold up a song that starts from the cache.
const COPY_CHECK_CEILING_MS = 300;

export type OnlineAudioSourceResult =
    // `preview`: the URL plays a preview clip of the song, as its provider said (omni notes it).
    // `rescuedFrom`: the URL is a free whole copy of the song from another provider (the
    // trial-to-full rescue): the song itself is unchanged, only its audio came from
    // elsewhere — the player labels it, the row does not.
    | { kind: 'ok'; audioSrc: string; blobUrl?: string; replayGain?: ReplayGainInfo; preview?: boolean; rescuedFrom?: { providerId: OmniProviderId; matchedSongId: MediaId; score: number } }
    | { kind: 'unavailable'; failure: OnlineFailure };

export interface LoadOnlineAudioSourceOptions {
    // The media cache's copy is passed over: it is the copy that just failed to play.
    bypassMediaCache?: boolean;
    // The provider's cached address is passed over too: it is the address that just failed to
    // play, so the provider is asked anew for a fresh signed URL instead of serving the refused
    // one again. Only the media-error recovery sets it; normal playback keeps its cache.
    forceRefresh?: boolean;
    // Where the platform could not be reached, asks again by itself (`autoRetryDelaysMs`) as long as
    // the play that asks is still the one wanted, and says so before each wait.
    retry?: {
        isCurrent: () => boolean;
        onRetrying?: (shown: OnlineFailure, attempt: number) => void;
        sleep?: (ms: number) => Promise<void>;
    };
    // The play that asks is still the one wanted: checked before a trial-to-full rescue
    // starts and after it lands, so a superseded play never writes a rescued URL in.
    // Where absent, the rescue runs unchecked (restore and recovery pass their own).
    isCurrent?: () => boolean;
    // Whether a trial clip may be rescued to a free whole copy on another provider.
    // An automix advance passes false: the blend plays what it readied.
    allowCrossSourceRescue?: boolean;
}

const sleepBeforeRetry = (ms: number): Promise<void> => new Promise(resolve => {
    globalThis.setTimeout(resolve, ms);
});

export async function loadOnlineSongAudioSource(
    song: SongResult,
    audioQuality: AudioQualityPreference,
    prefetched: PrefetchedSongData | null,
    options: LoadOnlineAudioSourceOptions = {},
): Promise<OnlineAudioSourceResult> {
    // The copy in the media cache is taken only where it was fetched at the level the option now
    // means for this song's provider, or at an unknown one. A copy of another level is passed
    // over for a URL of the level asked for: the option decides what plays, cached or not.
    const providerId = getOnlineProviderIdForSong(song) ?? undefined;
    const level = providerId ? omni.resolveAudioQuality(providerId, audioQuality) : undefined;
    // A copy that failed to decode earlier in this session, or that the caller passes over, is not
    // read; a copy that cannot be read is logged and passed over: the platform is asked instead.
    const readCopy = async (atLevel?: AudioQualityPreference): Promise<Blob | null> => {
        if (options.bypassMediaCache || isCachedSongAudioDistrusted(song)) return null;
        try {
            return await getCachedSongAudioBlob(song, atLevel);
        } catch (error) {
            console.warn('[OnlinePlayback] Failed to read the cached audio; asking the provider instead', error);
            return null;
        }
    };
    // A copy proven not to be the song (under half its length) is a clip stored as the song, most
    // likely a preview kept before the writers checked what they store (wholeSongCheck.ts). It is
    // deleted with its level, and the song is asked of its platform as if there were no copy. Only
    // the file measured is deleted: one written since (the end of a play of this song) stays. Any
    // other copy plays, also one whose length cannot be told within the ceiling.
    const wholeCopy = async (blob: Blob | null): Promise<Blob | null> => {
        if (!blob) return null;
        const length = await measureSongAudio(song, blob, COPY_CHECK_CEILING_MS);
        if (length.verdict !== 'clip') return blob;
        let outcome: string;
        try {
            outcome = await deleteCachedSongAudio(song, blob.size) ? 'deleted' : 'left, a newer file is there';
        } catch (error) {
            outcome = `not deleted (${errorFields(error).name})`;
        }
        console.log(`[Cache] Copy of "${song.name}" ${outcome}: it is ${notTheSongWhy(length)}`);
        return null;
    };
    const playCopy = async (copy: Blob | null) => {
        const blob = await wholeCopy(copy);
        const blobUrl = blob && createSafeObjectUrl(blob);
        if (!blobUrl) return null;
        // Nothing on this path ever asks the provider again, so the stored gain is the only
        // one a cached track can have. Without it every cached track reaches the fader at 0dB.
        let replayGain = song.replayGain ?? prefetched?.replayGain;
        if (!replayGain) {
            replayGain = await getCachedSongReplayGain(song);
            if (replayGain) console.log(`[Cache] ReplayGain recovered for "${song.name}" from the store, not the provider`);
        }
        return { kind: 'ok' as const, audioSrc: blobUrl, blobUrl, replayGain };
    };
    // Where no URL can be had (offline, a sign-in that has ended, a song taken down), the copy that
    // was passed over for its level is what plays: another level is better than no song.
    const playCopyOfAnyLevel = async () => {
        const played = level ? await playCopy(await readCopy()) : null;
        if (played) console.log(`[Cache] No URL for "${song.name}": its copy of another level plays`);
        return played;
    };

    const fromCopy = await playCopy(await readCopy(level));
    if (fromCopy) return fromCopy;

    // A trial clip of the song, rescued to a free whole copy of the same song — same
    // name, same artist, same version — on another provider, where one exists. Null
    // where there is none, the rescue is not allowed, or the play was superseded: the
    // caller then plays the trial as before. The song itself is never swapped: only
    // its audio comes from elsewhere, and the player labels that (rescuedFrom).
    const rescueTrialToFull = async (): Promise<OnlineAudioSourceResult | null> => {
        if (options.allowCrossSourceRescue === false) return null;
        if (options.isCurrent && !options.isCurrent()) return null;
        const lookupStartedAtMs = Date.now();
        let match: CrossSourceAudioMatch | null;
        try {
            match = await decideTrialToFullRescue(song, audioQuality);
        } catch (error) {
            console.warn('[OnlinePlayback] Trial-to-full rescue failed; playing the trial instead', error);
            return null;
        }
        if (!match) {
            // No free whole copy anywhere: the trial plays as before — but the attempt is
            // on the record now, so a trial that plays is distinguishable from a rescue
            // that never ran (the runtime log shows this line only where the rescue ran).
            console.log(`[OnlinePlayback] Trial-to-full rescue found no free whole copy for "${song.name}"; playing the trial instead`);
            return null;
        }
        if (options.isCurrent && !options.isCurrent()) return null;
        console.log(`[OnlinePlayback] Trial-to-full rescue found a whole copy of "${song.name}" from ${match.providerId} (score ${match.score}); saved for the next play`);
        updatePrefetchedAudioUrl(song, match.audioUrl, audioQuality, match.replayGain, { lookupStartedAtMs });
        return {
            kind: 'ok',
            audioSrc: match.audioUrl,
            replayGain: match.replayGain,
            preview: false,
            rescuedFrom: { providerId: match.providerId, matchedSongId: match.song.id, score: match.score },
        };
    };

    // A trial clip is handed to the player at once; looking for a free whole copy
    // of it runs behind the play instead of in front of it. Awaiting the rescue
    // here held the song for up to 25 s before a byte played — longer than the
    // failure window on a phone, so the song died before it ever started. The
    // rescue still writes a whole copy it finds to the prefetch cache (inside
    // rescueTrialToFull), so the next play of this song can use it; this play
    // stays on the trial. A rescue that throws is already swallowed inside
    // rescueTrialToFull; the catch here covers the cache write after a match.
    const startTrialToFullRescueInBackground = (): void => {
        void rescueTrialToFull().catch((error: unknown) => {
            console.warn('[OnlinePlayback] Background trial-to-full rescue failed', error);
        });
    };

    // The anonymous aggregate fallback (aggregateAudioFallback.ts): a public
    // catalogue answers a whole-track address with no account at all, so a
    // membership song that only trials (or has no address) here can still play
    // whole on this play, not just the next one.
    //
    // The lookup may start in parallel with the own provider's address request,
    // not after it: serially, a slow own answer plus the aggregate search and
    // probe stacked up to tens of seconds of silence before a trial even
    // sounded (reported 2026-12-17, ~35 s on a phone). Signed in is not the
    // same as able to play whole: a signed-in non-member is handed the same
    // trial a signed-out listener is ("当前账号仅可试听此歌曲", reported
    // 2026-12-21), so a signed-in account still speculates where a trial is
    // suspected (the song's status says premium/preview, or this session
    // already handed this account a trial for it). Where nothing suspects a
    // trial, a signed-in account does not speculate: every first play of a
    // free or member song would otherwise send its title and artist to the
    // aggregate family and load those fragile public instances for a copy
    // the serial decision would throw away. The trial verdict itself still
    // starts the lookup then (rescueViaAggregate), and the wait cap runs
    // from that start, so a first-time signed-in non-member trial is rescued
    // within the cap from the verdict. Signed-out (or not-yet-known) accounts
    // speculate as before, and speculation never runs where this session
    // already knows the own provider gives the whole track, or a whole
    // prefetched address is about to play.
    //
    // The decision stays serial: a whole track from the own provider always
    // wins, however ready the aggregate copy is, and the lookup is aborted
    // the moment it lands — a signed-in member's whole track is never raced
    // off its own source or downgraded to the aggregate copy. Only a trial,
    // a membership refusal or no address at all takes the aggregate copy.
    // The one early take — a ready aggregate copy starting before the own
    // provider answers — is signed-out only, where a trial is suspected. A
    // signed-in account never early-takes, not even on a confirmed premium
    // verdict from earlier this session: that verdict has no expiry, so an
    // account that has since become a member would have its slow whole
    // answer taken over by the aggregate copy, the copy written to the
    // prefetch cache, and the late whole answer discarded — the downgrade
    // sticking until the cache entry expired. Signed in, the lookup may run
    // in parallel but the own answer always decides. A confirmed whole
    // track is likewise never taken over. The grace is measured from the
    // own attempt's start, so a retry gets its own full grace instead of
    // being robbed the moment it begins, and no early take runs during a
    // retry wait at all.
    //
    // Waiting for the aggregate is capped from when the lookup started, so a
    // trial never sounds first and then jumps to the whole track: either the
    // whole copy is in hand within the cap and plays from the start, or the
    // trial (or the failure) stands for this play. Past the cap the lookup is
    // aborted, not left running to write a late copy over whatever the cache
    // gained meanwhile; the same abort fires on a song change and the moment
    // the own provider's whole track wins.
    // 25 s, up from 18/12/8: on a slow phone network the
    // aggregate search and probe (each route raced staggered, one retry on
    // a route failure) regularly needed longer than the cap from the
    // lookup's start, and the cap settling the play on the trial was the
    // reported "still a trial" (2026-12-17, again 2026-12-19 with the
    // aggregate origin loaded and searches landing at 14-15 s). The lookup
    // runs parallel with the own provider, and a ready copy still starts
    // at the early-take grace below, so the longer cap is only paid where
    // the alternative is the trial itself.
    const AGGREGATE_WAIT_CAP_MS = 25_000;
    const AGGREGATE_EARLY_TAKE_MS = 4_000;
    const prefetchedUsable = Boolean(
        prefetched?.audioUrl && prefetched.audioUrl !== 'CACHED_IN_DB'
        && isUrlValid(prefetched.audioUrlFetchedAt),
    );
    const prefetchedPreview = Boolean(
        prefetchedUsable && prefetched?.audioUrl && omni.isPreviewAudioSource(prefetched.audioUrl),
    );
    const prefetchedWhole = prefetchedUsable && !prefetchedPreview;
    const accounts = useOnlineProviderAccountStore.getState().accounts;
    const accountStatus = providerId && providerId in accounts
        ? accounts[providerId].status
        : undefined;
    const confirmedStatus = confirmedPlaybackStatusOf(song);
    const knownWhole = confirmedStatus === 'free-full' || prefetchedWhole;
    const playbackStatus = getPlaybackStatus(song);
    const trialSuspected = prefetchedPreview
        || confirmedStatus === 'premium-required'
        || playbackStatus === 'premium-required'
        || playbackStatus === 'free-preview';
    // Early take is signed-out only (see the header): a signed-in account's
    // confirmed premium verdict may predate a membership bought this
    // session, so its own answer always decides. A preview address in hand
    // never reaches the own-request loop below, so it cannot qualify here.
    const earlyTakeAllowed = !knownWhole
        && accountStatus === 'anonymous' && trialSuspected;
    // Speculation is narrowed for signed-in accounts to suspected trials
    // (see the header); a preview in hand is itself a suspected trial, so
    // its rescue still starts at once — except where a whole track is
    // already confirmed, where the own provider is asked first below.
    const speculationAllowed = !knownWhole
        && (accountStatus !== 'authenticated' || trialSuspected);
    // A preview address in hand, but this session already confirmed the own
    // provider gives the whole track (the account may have become a member
    // since the preview was prefetched): the preview must not rescue via
    // the aggregate without asking the own provider first. It stays as the
    // fallback where the own request fails, so bypassing it cannot lose a
    // playable address.
    const prefetchedPreviewFallback = prefetchedPreview && confirmedStatus === 'free-full'
        ? prefetched
        : null;

    let aggregateStartedAtMs: number | null = null;
    let aggregateLookup: Promise<AggregateFallbackMatch | null> | null = null;
    let aggregateController: AbortController | null = null;
    let aggregateWatcher: ReturnType<typeof globalThis.setInterval> | null = null;
    let aggregateEarlyTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
    let aggregateEarlyTimerResolve: (() => void) | null = null;
    let aggregateEarlySettle: ((result: OnlineAudioSourceResult | null) => void) | null = null;
    let aggregateCancelled = false;
    // Bumped whenever an attempt's early take is settled from outside (own
    // answer, cancellation, a rescue take): the async early take checks it
    // after every wait, so a settled take can never land late over a retry
    // or a verdict that already decided.
    let aggregateEarlyGeneration = 0;
    let aggregateCopyWritten = false;

    const clearAggregateTimers = (): void => {
        if (aggregateWatcher !== null) globalThis.clearInterval(aggregateWatcher);
        aggregateWatcher = null;
        if (aggregateEarlyTimer !== null) globalThis.clearTimeout(aggregateEarlyTimer);
        aggregateEarlyTimer = null;
        aggregateEarlyTimerResolve?.();
        aggregateEarlyTimerResolve = null;
    };
    // The lookup is no longer wanted (cap, song change, the own whole track, a
    // verdict the aggregate may not rescue): abort its requests, stop its
    // timers, and settle any early take still counting its grace with null.
    const cancelAggregateLookup = (): void => {
        aggregateCancelled = true;
        aggregateEarlyGeneration += 1;
        clearAggregateTimers();
        aggregateController?.abort();
        aggregateEarlySettle?.(null);
        aggregateEarlySettle = null;
    };

    // The own answer for an attempt is in: that attempt's early take is over
    // (its grace timer stopped, its promise settled), while the lookup itself
    // may still serve the rescue below.
    const isAggregateCancelled = (): boolean => aggregateCancelled;
    const settleEarlyTake = (): void => {
        aggregateEarlyGeneration += 1;
        if (aggregateEarlyTimer !== null) globalThis.clearTimeout(aggregateEarlyTimer);
        aggregateEarlyTimer = null;
        aggregateEarlyTimerResolve?.();
        aggregateEarlyTimerResolve = null;
        aggregateEarlySettle?.(null);
        aggregateEarlySettle = null;
    };

    const takeAggregateMatch = (match: AggregateFallbackMatch): OnlineAudioSourceResult => {
        aggregateEarlyGeneration += 1;
        clearAggregateTimers();
        aggregateController?.abort();
        if (!aggregateCopyWritten) {
            aggregateCopyWritten = true;
            console.log(`[OnlinePlayback] Aggregate fallback found a whole copy of "${song.name}" from ${match.providerId} (score ${match.score})`);
            // The address is a whole track at the tier its bitrate says (320k is
            // 'high'), whatever an earlier trial at the same address was noted
            // as: the player's preview mark and the media cache's level read
            // the registry, and neither may claim a tier the copy is not.
            const aggregateLevel = Number.isFinite(match.bitrateKbps) && match.bitrateKbps > 0
                ? (match.bitrateKbps >= 192 ? 'high' as const : 'standard' as const)
                : undefined;
            omni.markAudioSourceAsWhole(match.audioUrl, aggregateLevel);
            updatePrefetchedAudioUrl(
                song,
                match.audioUrl,
                aggregateLevel ?? audioQuality,
                undefined,
                { lookupStartedAtMs: aggregateStartedAtMs ?? Date.now() },
            );
        }
        return {
            kind: 'ok',
            audioSrc: match.audioUrl,
            preview: false,
            rescuedFrom: { providerId: match.providerId, matchedSongId: match.matchedSongId, score: match.score },
        };
    };

    const startAggregateLookup = (): Promise<AggregateFallbackMatch | null> | null => {
        if (aggregateLookup) return aggregateLookup;
        if (aggregateCancelled) return null;
        if (options.allowCrossSourceRescue === false) return null;
        if (options.isCurrent && !options.isCurrent()) return null;
        const metadata = getProviderSongMetadata(song);
        const artist = metadata.artists.map(entry => entry.name).join(', ');
        if (metadata.durationMs <= 0 || !artist.trim()) return null;
        aggregateStartedAtMs = Date.now();
        aggregateController = new AbortController();
        aggregateLookup = findAggregateFullTrack({
            title: song.name,
            artist,
            durationMs: metadata.durationMs,
            album: metadata.album.name || undefined,
        }, aggregateController.signal).catch((error: unknown) => {
            console.warn('[OnlinePlayback] Aggregate fallback failed; keeping the original route', error);
            return null;
        });
        // A song change has no event to hook: poll the caller's currency while
        // the lookup (or an early take's grace) is outstanding, and abort the
        // moment this play is superseded. Every exit path below cancels too,
        // which is what stops the watcher.
        if (options.isCurrent) {
            aggregateWatcher = globalThis.setInterval(() => {
                if (options.isCurrent && !options.isCurrent()) cancelAggregateLookup();
            }, 500);
        }
        return aggregateLookup;
    };

    // The aggregate whole copy, waited for up to the cap from the lookup's
    // start (the own provider's answer time already counts against it, since
    // the two ran in parallel). Null past the cap, where there is none, the
    // rescue is not allowed, or the play was superseded; past the cap the
    // lookup is aborted rather than left to land late (see the header).
    const rescueViaAggregate = async (): Promise<OnlineAudioSourceResult | null> => {
        const lookup = startAggregateLookup();
        if (!lookup || aggregateStartedAtMs === null) return null;
        const remainingMs = AGGREGATE_WAIT_CAP_MS - (Date.now() - aggregateStartedAtMs);
        let capTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
        const match = await Promise.race([
            lookup,
            remainingMs <= 0
                ? Promise.resolve(null)
                : new Promise<null>(resolve => {
                    capTimer = globalThis.setTimeout(() => resolve(null), remainingMs);
                }),
        ]).finally(() => {
            if (capTimer !== null) globalThis.clearTimeout(capTimer);
        });
        if (!match) {
            cancelAggregateLookup();
            return null;
        }
        if (options.isCurrent && !options.isCurrent()) {
            cancelAggregateLookup();
            return null;
        }
        return takeAggregateMatch(match);
    };

    // A ready aggregate copy, taken before the own provider answers: only
    // under the safe conditions in the header, and only once the own attempt
    // has had its full grace. Null where any of that does not hold, where no
    // copy exists, or where the lookup was cancelled meanwhile — the caller
    // then simply waits for the own answer.
    const earlyAggregateTake = async (
        attemptStartedAtMs: number,
    ): Promise<OnlineAudioSourceResult | null> => {
        if (!earlyTakeAllowed) return null;
        const lookup = startAggregateLookup();
        if (!lookup) return null;
        const generation = aggregateEarlyGeneration;
        return new Promise<OnlineAudioSourceResult | null>(resolve => {
            aggregateEarlySettle = resolve;
            void (async () => {
                const match = await lookup;
                if (!match || isAggregateCancelled() || generation !== aggregateEarlyGeneration) {
                    resolve(null);
                    return;
                }
                const graceRemainingMs = attemptStartedAtMs + AGGREGATE_EARLY_TAKE_MS - Date.now();
                if (graceRemainingMs > 0) {
                    await new Promise<void>(timerResolve => {
                        aggregateEarlyTimerResolve = timerResolve;
                        aggregateEarlyTimer = globalThis.setTimeout(() => {
                            aggregateEarlyTimer = null;
                            aggregateEarlyTimerResolve = null;
                            timerResolve();
                        }, graceRemainingMs);
                    });
                }
                if (isAggregateCancelled() || generation !== aggregateEarlyGeneration) {
                    resolve(null);
                    return;
                }
                if (options.isCurrent && !options.isCurrent()) {
                    cancelAggregateLookup();
                    resolve(null);
                    return;
                }
                console.log(`[OnlinePlayback] Own provider had not answered within ${AGGREGATE_EARLY_TAKE_MS} ms for "${song.name}"; the aggregate whole copy starts instead`);
                resolve(takeAggregateMatch(match));
            })();
        });
    };

    if (speculationAllowed) {
        void startAggregateLookup();
    }

    if (!prefetchedPreviewFallback
        && prefetched?.audioUrl && prefetched.audioUrl !== 'CACHED_IN_DB' && isUrlValid(prefetched.audioUrlFetchedAt)) {
        if (omni.isPreviewAudioSource(prefetched.audioUrl)) {
            const rescued = await rescueViaAggregate();
            if (rescued) return rescued;
            startTrialToFullRescueInBackground();
        }
        cancelAggregateLookup();
        return {
            kind: 'ok',
            audioSrc: prefetched.audioUrl,
            replayGain: song.replayGain ?? prefetched.replayGain,
            preview: omni.isPreviewAudioSource(prefetched.audioUrl),
        };
    }

    // No address: what went wrong is logged, also where a copy of another level then plays.
    // A failure surfaced to the listener says which stage it died at ('link': the
    // address could not be had), so the prompt is not just "音频无法播放".
    const withLinkStage = (failure: OnlineFailure): OnlineFailure => {
        const stage: OnlineFailureStage = 'link';
        return { ...failure, facts: { ...failure.facts, stage } };
    };
    const unavailable = async (failure: OnlineFailure, error?: unknown) => {
        // No address from the own provider (a membership song signed out, a
        // preview-only refusal): the anonymous aggregate fallback gets its
        // capped chance before the song is given up on. Cooldowns and network
        // failures keep their existing route — the aggregate is not a retry.
        if (['no-audio', 'preview-only', 'no-full-track', 'subscription-required', 'purchase-required', 'entitlement-required'].includes(failure.case)) {
            const rescued = await rescueViaAggregate();
            if (rescued) return rescued;
            startTrialToFullRescueInBackground();
        }
        cancelAggregateLookup();
        if (prefetchedPreviewFallback?.audioUrl) {
            // The own provider could not be asked (or gave no address) and no
            // aggregate copy landed: the preview already in hand plays, as it
            // would have before the confirmed whole track sent us to ask.
            console.log(`[OnlinePlayback] Own provider gave no address for "${song.name}"; the prefetched preview plays instead`);
            return {
                kind: 'ok' as const,
                audioSrc: prefetchedPreviewFallback.audioUrl,
                replayGain: song.replayGain ?? prefetchedPreviewFallback.replayGain,
                preview: true,
            };
        }
        logOnlineFailure(failure, error);
        return await playCopyOfAnyLevel() ?? { kind: 'unavailable' as const, failure: withLinkStage(failure) };
    };
    const sleep = options.retry?.sleep ?? sleepBeforeRetry;
    for (let attempt = 0; ; attempt += 1) {
        // The platform asked to wait and the wait is not over: it is not asked again before then.
        const cooldown = providerId ? onlineRequestCooldown(providerId, 'play') : null;
        if (cooldown) {
            return await unavailable(onlineFailureOf(
                { operation: 'audio', providerId },
                { detail: { case: 'retry-later', retryAfterMs: cooldown.remainingMs } },
            ));
        }
        // Read before the request: a transport that is refused may drop the session it had, and
        // read after it, a sign-in that ran out would look like one there never was.
        const signedOut = providerId ? useOnlineProviderAccountStore.getState().accounts[providerId]?.status === 'anonymous' : false;
        // The own request races the early aggregate take: where a trial is
        // likely and this request is still unanswered past its grace, a ready
        // aggregate whole copy starts instead (earlyAggregateTake). The own
        // request then finishes in the background and is discarded; nothing
        // here writes its answer anywhere.
        const attemptStartedAtMs = Date.now();
        const ownRequest = (async (): Promise<{ source: ProviderAudioSource | null; thrown?: unknown }> => {
            try {
                return {
                    source: await omni.getAudioSource(
                        song,
                        audioQuality,
                        options.forceRefresh ? { forceRefresh: true } : undefined,
                    ),
                };
            } catch (error) {
                return { source: null, thrown: error ?? new Error('The audio source request failed') };
            }
        })();
        const raced = await Promise.race([
            ownRequest.then(answer => ({ kind: 'own' as const, answer })),
            earlyAggregateTake(attemptStartedAtMs).then(result => ({ kind: 'aggregate' as const, result })),
        ]);
        if (raced.kind === 'aggregate' && raced.result) return raced.result;
        // The early take answered null (not allowed, no copy, or cancelled):
        // the own answer is still the one that decides.
        const answer = raced.kind === 'own' ? raced.answer : await ownRequest;
        settleEarlyTake();
        const { source, thrown } = answer;
        const url = thrown === undefined ? toPlayableAudioUrl(source?.url) : null;
        if (url) {
            const replayGain = applyOnlineAudioSourceMetadata(song, source?.replayGain).replayGain;
            if (source?.preview !== true) {
                // The own whole track wins: the aggregate lookup, and any early
                // take still counting its grace, are cancelled on the spot.
                cancelAggregateLookup();
            }
            if (source?.preview === true) {
                // Only a trial clip came back: the fast anonymous aggregate
                // fallback gets a capped chance to supply the whole song for
                // this play; failing that, the trial plays and the slower
                // cross-provider look runs behind it (see above).
                const rescued = await rescueViaAggregate();
                if (rescued) return rescued;
                startTrialToFullRescueInBackground();
                cancelAggregateLookup();
            }
            updatePrefetchedAudioUrl(song, url, audioQuality, replayGain);
            return { kind: 'ok', audioSrc: url, replayGain, preview: omni.isPreviewAudioSource(url) };
        }
        const failure = thrown === undefined
            // A provider (a mod's) that answers null, or an address that may not be played.
            ? onlineFailureOf({ operation: 'audio', providerId, signedOut }, { detail: { case: 'no-audio' } })
            : onlineFailureOf({ operation: 'audio', providerId, signedOut }, { error: thrown });
        noteOnlineRequestCooldown(failure);

        const delays = autoRetryDelaysMs(failure);
        const retry = options.retry;
        if (retry && attempt < delays.length && retry.isCurrent()) {
            logOnlineFailure(failure, thrown);
            retry.onRetrying?.(failure, attempt + 1);
            // No early take during the retry wait: the own provider failed
            // transiently, not with a trial verdict, and its retry gets a
            // fresh grace of its own in the next attempt.
            await sleep(delays[attempt]);
            if (!retry.isCurrent()) {
                cancelAggregateLookup();
                return { kind: 'unavailable', failure };
            }
            continue;
        }
        return await unavailable(failure, thrown);
    }
}

export const applyOnlineAudioSourceMetadata = (
    song: SongResult,
    replayGain?: ReplayGainInfo,
): SongResult => replayGain
    ? { ...song, replayGain: { ...song.replayGain, ...replayGain } }
    : song;

export async function loadOnlineSongLyrics(
    song: SongResult,
    prefetched: PrefetchedSongData | null,
    userId: MediaId | null | undefined,
    callbacks: {
        isCurrent: () => boolean;
        onLyrics: (lyrics: LyricData | null) => void;
        onPureMusicChange?: (isPureMusic: boolean) => void;
        onStateChange?: (state: OnlineLyricsState | null) => void;
        onAutoMatchStart?: () => void;
        onDone: () => void;
    }
): Promise<void> {
    const { isCurrent, onLyrics, onPureMusicChange, onStateChange, onAutoMatchStart, onDone } = callbacks;
    const lyricCacheKey = getSongResourceCacheKey('lyric', song);
    const onlineLyricsState = await loadOnlineLyricsState(song);
  const initialSettingsLyricSettings = useLyricSettingsStore.getState();

    if (!isCurrent()) return;
    onStateChange?.(onlineLyricsState);

    // With the best-lyric search on, the cached entry is not what plays (only an imported or chosen lyric is, and the
    // reader leaves the entry alone under those): the lyrics are fetched below and written over it, so an entry saved
    // before chorus origins is not fetched a second time here, ahead of the audio.
    const cachedLyrics = await readCachedPlaybackLyrics(song, { refresh: !initialSettingsLyricSettings.autoUseBestLyric });
    if (!isCurrent()) return;
    const preferredCachedLyrics = resolveOnlineLyrics(onlineLyricsState, cachedLyrics);
    // An automatic line-only override is not authoritative: it is what an
    // earlier pick settled for, and the pick runs again below so a
    // word-by-word lyric can replace it (isAutoMatchedLineOnlyOverride).
    const autoLineOnlyOverride = isAutoMatchedLineOnlyOverride(onlineLyricsState);
    const hasAuthoritativeLyricsSelection = onlineLyricsState?.lyricsSource === 'imported'
        || (Boolean(onlineLyricsState?.hasOnlineOverride) && !autoLineOnlyOverride);
    // A platform whose own word timing is kept as it is (`prefersOwnWordByWord`) is not searched
    // for another source when it is also the preferred one: the automatic pick would replace the
    // timing the song actually has. Any other preferred source is still asked (issue #1127).
    const keepsOwnWordByWord = (candidate: LyricData | null | undefined) => {
        const lyricSettings = useLyricSettingsStore.getState();
        return settlesOnOwnWordTiming({
            ownSource: getPlatformLyricSource(song.sourceRef?.kind === 'online' ? song.sourceRef.providerId : null)?.id,
            prefersOwn: omni.prefersOwnWordByWordLyrics(song),
            lyrics: candidate,
            keepOwn: lyricSettings.keepProviderWordTiming,
        }, lyricSettings.preferredAlternativeLyricSource);
    };
    const structuralVersion = isStructuralVersionTitle(song.name);
    // Line lyrics already in hand (the stored automatic override, an import,
    // the cache) are shown at once and stand until a word-by-word lyric
    // actually replaces them. The upgrade path below asks the song's own
    // platform and then every source; neither a slow answer, a failed
    // request nor an empty search may leave the song with no lyrics while
    // those lines sit in hand (2026-12-17). The structural guard still
    // decides what may show: a DJ track's stored lines stay hidden.
    const lyricsInHand = guardStructuralVersionLyrics(structuralVersion, onlineLyricsState, preferredCachedLyrics);
    const showLyricsInHand = hasRenderableLyrics(lyricsInHand) ? lyricsInHand : null;
    // The base lyric cache holds the song's own platform lyric, nothing else:
    // a stored choice (override or import) lives in the state entry, and
    // writing it here would leave it standing as the base after the choice
    // is cleared and double-count it in export. A write also never downgrades
    // the entry: an empty candidate, or line lyrics over a cached
    // word-by-word lyric, leave the good entry alone. `mayBeStoredChoice`
    // is for prefetched lyrics, which prefetch resolved from a state this
    // load did not read, so identity cannot prove they are the base.
    const saveBaseLyricsToCache = (
        candidate: LyricData | null | undefined,
        state: OnlineLyricsState | null | undefined,
        mayBeStoredChoice = false,
    ): void => {
        const cachedRenderable = hasRenderableLyrics(cachedLyrics);
        if (hasRenderableLyrics(candidate)
            && candidate !== cachedLyrics
            && candidate !== state?.onlineOverrideLyrics
            && candidate !== state?.importedLyrics
            && !(mayBeStoredChoice && (state?.hasOnlineOverride || state?.lyricsSource === 'imported'))
            && !(cachedRenderable && cachedLyrics.isWordByWord && !candidate.isWordByWord)) {
            saveToCache(lyricCacheKey, candidate);
            saveLyricCacheSongMetadata(song);
        } else if (cachedRenderable) {
            // The entry already holds renderable base lyrics; only its
            // export names may still be missing.
            saveLyricCacheSongMetadata(song);
        }
    };
    if (preferredCachedLyrics && (hasAuthoritativeLyricsSelection || !initialSettingsLyricSettings.autoUseBestLyric
        || (!isAutoLyricMatchDue(onlineLyricsState, Date.now(), initialSettingsLyricSettings.preferredAlternativeLyricSource) && !(autoLineOnlyOverride && cachedLyrics?.isWordByWord)))) {
        const guardedCachedLyrics = guardStructuralVersionLyrics(structuralVersion, onlineLyricsState, preferredCachedLyrics);
        const cachedText = guardedCachedLyrics?.lines.map(line => line.fullText).join('\n') ?? '';
        onPureMusicChange?.(guardedCachedLyrics ? resolveOnlineLyricsPureMusic(onlineLyricsState, cachedText) : false);
        onLyrics(guardedCachedLyrics);
        onDone();
        return;
    }

    if (prefetched?.lyricRaw?.isPureMusic && !prefetched.lyrics
        && (hasAuthoritativeLyricsSelection || !initialSettingsLyricSettings.autoUseBestLyric)) {
        onPureMusicChange?.(true);
        onLyrics(null);
        onDone();
        return;
    }

    if (showLyricsInHand) {
        onPureMusicChange?.(isPureMusicLyricText(showLyricsInHand.lines.map(line => line.fullText).join('\n')));
        onLyrics(showLyricsInHand);
        onDone();
    }

    if (prefetched?.lyrics) {
        const preferredPrefetchedLyrics = resolveOnlineLyrics(onlineLyricsState, prefetched.lyrics);
        const effectiveLyrics = preferredPrefetchedLyrics ?? prefetched.lyrics;

  const settingsLyricSettings = useLyricSettingsStore.getState();
        const shouldAutoMatch = settingsLyricSettings.autoUseBestLyric && onlineLyricsState?.lyricsSource !== 'imported'
            && (!onlineLyricsState?.hasOnlineOverride || autoLineOnlyOverride)
            && isAutoLyricMatchDue(onlineLyricsState, Date.now(), settingsLyricSettings.preferredAlternativeLyricSource)
            && (!keepsOwnWordByWord(prefetched.lyrics) || autoLineOnlyOverride);

        if (!shouldAutoMatch && !(autoLineOnlyOverride && prefetched.lyrics.isWordByWord)) {
            const guarded = guardStructuralVersionLyrics(structuralVersion, onlineLyricsState, effectiveLyrics);
            const guardedEffectiveLyrics = hasRenderableLyrics(guarded) ? guarded : showLyricsInHand;
            const effectiveText = guardedEffectiveLyrics?.lines.map(line => line.fullText).join('\n') ?? '';
            onPureMusicChange?.(
                hasRenderableLyrics(guardedEffectiveLyrics) && effectiveText.trim() && !isPureMusicLyricText(effectiveText)
                    ? false
                    : onlineLyricsState?.lyricsSource === 'online' && typeof onlineLyricsState.matchedIsPureMusic === 'boolean'
                        ? onlineLyricsState.matchedIsPureMusic
                        : (prefetched.lyricRaw?.isPureMusic || isPureMusicLyricText(effectiveText) || isPureMusicLyricText(prefetched.lyricRaw?.mainLrc))
            );
            onLyrics(guardedEffectiveLyrics);
            saveBaseLyricsToCache(prefetched.lyrics, onlineLyricsState, true);
            onDone();
            return;
        }
    }

    const processed = prefetched?.lyrics
        ? {
            mainLrc: prefetched.lyricRaw?.mainLrc ?? null,
            yrcLrc: prefetched.lyricRaw?.yrcLrc ?? null,
            transLrc: prefetched.lyricRaw?.transLrc ?? null,
            isPureMusic: prefetched.lyricRaw?.isPureMusic ?? false,
            lyrics: prefetched.lyrics,
            chorusRanges: [],
          }
        : await (async () => {
            // A provider with no lyrics of its own has nothing to fetch: its "unsupported"
            // answer is an empty lyric set, not a failed load, so the automatic match below
            // still runs for the song. Any other failure still throws, and the caller reports
            // it as a failed load.
            let result;
            try {
                result = await omni.getLyrics(song, { userId });
            } catch (error) {
                if (error instanceof OnlineProviderError && error.code === 'unsupported') {
                    return {
                        mainLrc: null,
                        yrcLrc: null,
                        transLrc: null,
                        isPureMusic: false,
                        lyrics: null,
                        chorusRanges: [],
                    };
                }
                // Lines already in hand outrank this failure: the load goes
                // on with no base lyrics - the stored lines stay on screen
                // and the upgrade search still runs - instead of throwing
                // and leaving the song lyric-less. With nothing in hand the
                // failure still rejects, so the caller can offer a retry.
                if (hasRenderableLyrics(preferredCachedLyrics)) {
                    console.warn('[OnlinePlayback] Own lyric request failed; keeping the lyrics in hand:', error);
                    return {
                        mainLrc: null,
                        yrcLrc: null,
                        transLrc: null,
                        isPureMusic: false,
                        lyrics: null,
                        chorusRanges: [],
                    };
                }
                throw error;
            }
            return {
                mainLrc: result.mainText ?? null,
                yrcLrc: result.wordByWordText ?? null,
                transLrc: result.translationText ?? null,
                isPureMusic: result.isPureMusic,
                lyrics: result.lyrics,
                chorusRanges: result.chorusRanges || [],
            };
        })();
    const parsedLyrics = processed.lyrics;

    if (!isCurrent()) return;

    const existingLyrics = resolveOnlineLyrics(onlineLyricsState, parsedLyrics);
    let resolvedLyrics = guardStructuralVersionLyrics(structuralVersion, onlineLyricsState, existingLyrics);
    let finalState = onlineLyricsState;
    // Set where the write-time guard refused the search's answer because the
    // listener changed the choice while it ran: an empty result then is
    // their doing and stands, rather than the lines in hand returning.
    let respectFinalEmpty = false;

  const settingsLyricSettings = useLyricSettingsStore.getState();
    const shouldAutoMatch = settingsLyricSettings.autoUseBestLyric && onlineLyricsState?.lyricsSource !== 'imported'
        && (!onlineLyricsState?.hasOnlineOverride || autoLineOnlyOverride)
        && isAutoLyricMatchDue(onlineLyricsState, Date.now(), settingsLyricSettings.preferredAlternativeLyricSource)
        // The platform's own word timing settling the pick must not leave a
        // stored line override standing over it: with such an override the
        // pick still runs (and the own word lyric in hand is the fallback).
        && (!keepsOwnWordByWord(parsedLyrics) || autoLineOnlyOverride);

    // A DJ/remix/version track is only ever served a lyric timed to its own version. Its own
    // line-level lyric is often a stretched copy of the original's timeline (the database
    // never timed it to the DJ cut), so it is not handed over while the auto-match looks for
    // a word-by-word lyric for this version; when none turns up, there is no lyric rather
    // than a mistimed one. A word-by-word own lyric is trusted and shown as usual. This only
    // binds structural versions (a DJ cut, a remix); a live take keeps the song's words and
    // roughly its timing, so it is shown as before.

    if (shouldAutoMatch) {
        // The lyrics in hand are already displayable, so hand them over and report done BEFORE the
        // search below. `onDone` is what releases the audio: playback waits on it, and this search
        // asks every provider for a better lyric file - seconds when it finds none, which is
        // exactly what an instrumental interlude does. Holding the audio for an OPTIONAL upgrade
        // is what turned a song change into several seconds of silence, and with blended changes
        // the outgoing track has already ended by then, so the silence is all the listener gets.
        // A better match, if one turns up, replaces these below.
        if (hasRenderableLyrics(resolvedLyrics)) onLyrics(resolvedLyrics);
        onDone();

        let searchConcluded = false;
        try {
            onAutoMatchStart?.();
            const metadata = getProviderSongMetadata(song);
            const artistName = metadata.artists.map(a => a.name).join(', ');
            const ownProviderId = song.sourceRef?.kind === 'online' ? song.sourceRef.providerId : null;
            const ownLyricSource = getPlatformLyricSource(ownProviderId);
            let transientFailure = false;
            const bestMatch = await autoMatchBestLyric(song.name, artistName, metadata.durationMs, {
                album: metadata.album?.name,
                preferredSource: settingsLyricSettings.preferredAlternativeLyricSource,
                keepOwnWordTiming: settingsLyricSettings.keepProviderWordTiming,
                onTransientFailure: () => { transientFailure = true; },
                // A provider with no alternate name may still name the artist in the
                // title ("Artist - Title"): that prefix is the second attempt, only
                // asked when the provider's own artist found nothing.
                alternateArtist: async () => (await omni.getAlternateArtistName(song)) ?? getTitlePrefixArtist(song.name),
                searchAlias: () => omni.getLyricSearchAlias(song),
                providerCandidate: ownLyricSource
                    ? {
                        providerId: ownLyricSource.id,
                        song,
                        lyricsResult: {
                            lyrics: parsedLyrics,
                            mainText: processed.mainLrc,
                            wordByWordText: processed.yrcLrc,
                            translationText: processed.transLrc,
                            isPureMusic: processed.isPureMusic,
                            chorusRanges: processed.chorusRanges,
                        },
                    }
                    : undefined
            });
            // The platform's own word-by-word lyric in hand is already the
            // upgrade a stored line override waits for: where the search
            // found no word-by-word lyric elsewhere, it lands instead of
            // the line override standing (or a pure-music verdict deleting
            // it). decideAutoLyricMatch re-reads the stored state and the
            // setting before writing, and only accepts an upgrade.
            // The own platform need not be a lyric source for its own
            // word-by-word lyric to be the upgrade: a platform the pick
            // cannot search still hands this song its own timing, and
            // naming the platform is how the decision recognises the song
            // itself and clears the line override over it.
            searchConcluded = true;
            const ownWordFallback = autoLineOnlyOverride && parsedLyrics?.isWordByWord && ownProviderId
                ? {
                    lyrics: parsedLyrics,
                    source: ownLyricSource?.id ?? ownProviderId,
                    id: song.id,
                    isPureMusic: false as const,
                }
                : null;
            const answer = bestMatch && 'lyrics' in bestMatch && bestMatch.lyrics.isWordByWord
                ? bestMatch
                : (ownWordFallback ?? bestMatch);
            const persisted = decideAutoLyricMatch({
                song,
                initialState: onlineLyricsState,
                freshState: await loadOnlineLyricsState(song),
                answer,
                baseLyrics: parsedLyrics,
                lyricsInHand: showLyricsInHand,
                preferredSource: settingsLyricSettings.preferredAlternativeLyricSource,
                transientFailure,
                ownProviderId,
                isStructuralVersion: structuralVersion,
                autoUseBestLyric: () => useLyricSettingsStore.getState().autoUseBestLyric,
            });
            if (persisted.stateToSave) await saveOnlineLyricsState(song, persisted.stateToSave);
            resolvedLyrics = persisted.lyrics;
            finalState = persisted.state;
            respectFinalEmpty = persisted.selectionChanged;
            onStateChange?.(persisted.state);
        } catch (error) {
            console.warn('[OnlinePlayback] Failed to auto-match best lyric:', error);
            // A failed search is inconclusive, not a conclusion: stamp the
            // short transient retry marker (through the same write-time
            // guard, so a choice changed meanwhile still stands) instead of
            // leaving the song to pay the full search again on every play -
            // a DJ track whose line lyrics stay hidden most of all. Only a
            // search that never concluded earns the marker: a failure while
            // storing a concluded answer keeps that answer standing.
            if (!searchConcluded) try {
                const persisted = decideAutoLyricMatch({
                    song,
                    initialState: onlineLyricsState,
                    freshState: await loadOnlineLyricsState(song),
                    answer: null,
                    baseLyrics: parsedLyrics,
                    lyricsInHand: showLyricsInHand,
                    preferredSource: settingsLyricSettings.preferredAlternativeLyricSource,
                    transientFailure: true,
                    ownProviderId: song.sourceRef?.kind === 'online' ? song.sourceRef.providerId : null,
                    isStructuralVersion: structuralVersion,
                    autoUseBestLyric: () => useLyricSettingsStore.getState().autoUseBestLyric,
                });
                if (persisted.stateToSave) await saveOnlineLyricsState(song, persisted.stateToSave);
                resolvedLyrics = persisted.lyrics;
                finalState = persisted.state;
                respectFinalEmpty = persisted.selectionChanged;
                onStateChange?.(persisted.state);
            } catch (stampError) {
                console.warn('[OnlinePlayback] Failed to stamp the lyric search retry:', stampError);
            }
        }
    } else if (autoLineOnlyOverride && parsedLyrics?.isWordByWord && settingsLyricSettings.autoUseBestLyric) {
        // No search is due (negative cache, or the own timing settles the
        // pick), but the platform's own word-by-word lyric is in hand and
        // the stored line override must not stand over it.
        const ownProviderId = song.sourceRef?.kind === 'online' ? song.sourceRef.providerId : null;
        const ownLyricSource = getPlatformLyricSource(ownProviderId);
        if (ownProviderId) {
            const persisted = decideAutoLyricMatch({
                song,
                initialState: onlineLyricsState,
                freshState: await loadOnlineLyricsState(song),
                answer: { lyrics: parsedLyrics, source: ownLyricSource?.id ?? ownProviderId, id: song.id, isPureMusic: false },
                baseLyrics: parsedLyrics,
                lyricsInHand: showLyricsInHand,
                preferredSource: settingsLyricSettings.preferredAlternativeLyricSource,
                ownProviderId,
                isStructuralVersion: structuralVersion,
                autoUseBestLyric: () => useLyricSettingsStore.getState().autoUseBestLyric,
            });
            if (persisted.stateToSave) await saveOnlineLyricsState(song, persisted.stateToSave);
            resolvedLyrics = persisted.lyrics;
            finalState = persisted.state;
            respectFinalEmpty = persisted.selectionChanged;
            onStateChange?.(persisted.state);
        }
    }

    if (!isCurrent()) return;

    // Whatever the fetch and the search concluded - failure, timeout, no
    // word-by-word lyric, an empty answer, a pure-music verdict over lines
    // the decision could not see - the lines in hand are the floor: they
    // are only ever replaced by renderable lyrics, never cleared by an
    // empty result. A choice the listener changed mid-search is the one
    // exception (respectFinalEmpty).
    if (!hasRenderableLyrics(resolvedLyrics) && showLyricsInHand && !respectFinalEmpty) {
        resolvedLyrics = showLyricsInHand;
    }

    const resolvedText = resolvedLyrics?.lines.map(line => line.fullText).join('\n') ?? '';
    onPureMusicChange?.(
        hasRenderableLyrics(resolvedLyrics) && resolvedText.trim() && !isPureMusicLyricText(resolvedText)
            ? false
            : finalState?.lyricsSource === 'online' && typeof finalState.matchedIsPureMusic === 'boolean'
                ? finalState.matchedIsPureMusic
                : (resolvedLyrics ? isPureMusicLyricText(resolvedText) : processed.isPureMusic)
    );

    if (!resolvedLyrics) {
        onLyrics(null);
        onDone();
        return;
    }

    onLyrics(resolvedLyrics);
    saveBaseLyricsToCache(resolvedLyrics, finalState);
    onDone();
}
