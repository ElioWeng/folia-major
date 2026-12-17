import { LyricData, OnlineLyricsState, ReplayGainInfo, SongResult } from '../types';
import { saveToCache } from './db';
import { PrefetchedSongData, isUrlValid, updatePrefetchedAudioUrl } from './prefetchService';
import { isPureMusicLyricText } from '../utils/lyrics/pureMusic';
import { readCachedPlaybackLyrics } from './onlineMusic/cachedPlaybackLyrics';
import { loadOnlineLyricsState, markOnlineLyricsPureMusic, resolveOnlineLyrics, resolveOnlineLyricsPureMusic, saveOnlineLyricsState } from '../utils/onlineLyricsState';
import { autoMatchBestLyric } from '../utils/lyrics/autoMatchBestLyric';
import { isStructuralVersionTitle } from '../utils/lyrics/matchScore';
import { getPlatformLyricSource } from '../utils/lyrics/lyricSources';
import { settlesOnOwnWordTiming } from '../utils/lyrics/ownWordTiming';
import { createSafeObjectUrl } from '../utils/blobGuards';
import type { AudioQualityPreference, MediaId, OmniProviderId, OnlineFailureStage, ProviderAudioSource } from '../types/onlineMusic';
import { decideTrialToFullRescue, type CrossSourceAudioMatch } from './onlineMusic/crossSourceAudioMatch';
import { findAggregateFullTrack } from './onlineMusic/aggregateAudioFallback';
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
        updatePrefetchedAudioUrl(song, match.audioUrl, audioQuality, match.replayGain);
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
    // whole on this play, not just the next one. Unlike the cross-provider rescue
    // above it is one fast search+probe, so it is awaited — but capped: past the
    // cap the trial (or the failure) stands and the cross-provider rescue still
    // runs behind it. A signed-in member's whole track never reaches here: this
    // only runs where the own provider gave a trial or nothing.
    const AGGREGATE_RESCUE_CAP_MS = 12_000;
    const rescueViaAggregate = async (): Promise<OnlineAudioSourceResult | null> => {
        if (options.allowCrossSourceRescue === false) return null;
        if (options.isCurrent && !options.isCurrent()) return null;
        const metadata = getProviderSongMetadata(song);
        if (metadata.durationMs <= 0) return null;
        const match = await Promise.race([
            findAggregateFullTrack({
                title: song.name,
                artist: metadata.artists.map(artist => artist.name).join(', '),
                durationMs: metadata.durationMs,
                album: metadata.album.name || undefined,
            }).catch((error: unknown) => {
                console.warn('[OnlinePlayback] Aggregate fallback failed; keeping the original route', error);
                return null;
            }),
            new Promise<null>(resolve => { globalThis.setTimeout(() => resolve(null), AGGREGATE_RESCUE_CAP_MS); }),
        ]);
        if (!match) return null;
        if (options.isCurrent && !options.isCurrent()) return null;
        console.log(`[OnlinePlayback] Aggregate fallback found a whole copy of "${song.name}" from ${match.providerId} (score ${match.score})`);
        updatePrefetchedAudioUrl(song, match.audioUrl, audioQuality, undefined);
        return {
            kind: 'ok',
            audioSrc: match.audioUrl,
            preview: false,
            rescuedFrom: { providerId: match.providerId, matchedSongId: match.matchedSongId, score: match.score },
        };
    };

    if (prefetched?.audioUrl && prefetched.audioUrl !== 'CACHED_IN_DB' && isUrlValid(prefetched.audioUrlFetchedAt)) {
        if (omni.isPreviewAudioSource(prefetched.audioUrl)) {
            const rescued = await rescueViaAggregate();
            if (rescued) return rescued;
            startTrialToFullRescueInBackground();
        }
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
        if (['no-audio', 'preview-only', 'no-full-track'].includes(failure.case)) {
            const rescued = await rescueViaAggregate();
            if (rescued) return rescued;
            startTrialToFullRescueInBackground();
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
        let source: ProviderAudioSource | null = null;
        let thrown: unknown;
        try {
            source = await omni.getAudioSource(
                song,
                audioQuality,
                options.forceRefresh ? { forceRefresh: true } : undefined,
            );
        } catch (error) {
            thrown = error ?? new Error('The audio source request failed');
        }
        const url = thrown === undefined ? toPlayableAudioUrl(source?.url) : null;
        if (url) {
            const replayGain = applyOnlineAudioSourceMetadata(song, source?.replayGain).replayGain;
            if (source?.preview === true) {
                // Only a trial clip came back: the fast anonymous aggregate
                // fallback gets a capped chance to supply the whole song for
                // this play; failing that, the trial plays and the slower
                // cross-provider look runs behind it (see above).
                const rescued = await rescueViaAggregate();
                if (rescued) return rescued;
                startTrialToFullRescueInBackground();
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
            await sleep(delays[attempt]);
            if (!retry.isCurrent()) return { kind: 'unavailable', failure };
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
    const hasAuthoritativeLyricsSelection = onlineLyricsState?.lyricsSource === 'imported'
        || Boolean(onlineLyricsState?.hasOnlineOverride);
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
    if (preferredCachedLyrics && (hasAuthoritativeLyricsSelection || !initialSettingsLyricSettings.autoUseBestLyric)) {
        const cachedText = preferredCachedLyrics.lines.map(line => line.fullText).join('\n');
        onPureMusicChange?.(resolveOnlineLyricsPureMusic(onlineLyricsState, cachedText));
        onLyrics(preferredCachedLyrics);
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

    if (prefetched?.lyrics) {
        const preferredPrefetchedLyrics = resolveOnlineLyrics(onlineLyricsState, prefetched.lyrics);
        const effectiveLyrics = preferredPrefetchedLyrics ?? prefetched.lyrics;

  const settingsLyricSettings = useLyricSettingsStore.getState();
        const shouldAutoMatch = settingsLyricSettings.autoUseBestLyric && !onlineLyricsState?.hasOnlineOverride
            && !keepsOwnWordByWord(effectiveLyrics);

        if (!shouldAutoMatch) {
            const effectiveText = effectiveLyrics?.lines.map(line => line.fullText).join('\n') ?? '';
            onPureMusicChange?.(
                onlineLyricsState?.lyricsSource === 'online' && typeof onlineLyricsState.matchedIsPureMusic === 'boolean'
                    ? onlineLyricsState.matchedIsPureMusic
                    : (prefetched.lyricRaw?.isPureMusic || isPureMusicLyricText(effectiveText) || isPureMusicLyricText(prefetched.lyricRaw?.mainLrc))
            );
            onLyrics(effectiveLyrics);
            saveToCache(lyricCacheKey, prefetched.lyrics);
            saveLyricCacheSongMetadata(song);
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

    let resolvedLyrics = resolveOnlineLyrics(onlineLyricsState, parsedLyrics);
    let finalState = onlineLyricsState;

  const settingsLyricSettings = useLyricSettingsStore.getState();
    const shouldAutoMatch = settingsLyricSettings.autoUseBestLyric && !onlineLyricsState?.hasOnlineOverride
        && !keepsOwnWordByWord(parsedLyrics);

    // A DJ/remix/version track is only ever served a lyric timed to its own version. Its own
    // line-level lyric is often a stretched copy of the original's timeline (the database
    // never timed it to the DJ cut), so it is not handed over while the auto-match looks for
    // a word-by-word lyric for this version; when none turns up, there is no lyric rather
    // than a mistimed one. A word-by-word own lyric is trusted and shown as usual. This only
    // binds structural versions (a DJ cut, a remix); a live take keeps the song's words and
    // roughly its timing, so it is shown as before.
    if (shouldAutoMatch && isStructuralVersionTitle(song.name) && parsedLyrics && !parsedLyrics.isWordByWord) {
        resolvedLyrics = null;
    }

    if (shouldAutoMatch) {
        // The lyrics in hand are already displayable, so hand them over and report done BEFORE the
        // search below. `onDone` is what releases the audio: playback waits on it, and this search
        // asks every provider for a better lyric file - seconds when it finds none, which is
        // exactly what an instrumental interlude does. Holding the audio for an OPTIONAL upgrade
        // is what turned a song change into several seconds of silence, and with blended changes
        // the outgoing track has already ended by then, so the silence is all the listener gets.
        // A better match, if one turns up, replaces these below.
        if (resolvedLyrics) onLyrics(resolvedLyrics);
        onDone();

        try {
            onAutoMatchStart?.();
            const metadata = getProviderSongMetadata(song);
            const artistName = metadata.artists.map(a => a.name).join(', ');
            const ownProviderId = song.sourceRef?.kind === 'online' ? song.sourceRef.providerId : null;
            const ownLyricSource = getPlatformLyricSource(ownProviderId);
            const bestMatch = await autoMatchBestLyric(song.name, artistName, metadata.durationMs, {
                album: metadata.album?.name,
                preferredSource: settingsLyricSettings.preferredAlternativeLyricSource,
                keepOwnWordTiming: settingsLyricSettings.keepProviderWordTiming,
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
            if (bestMatch && 'lyrics' in bestMatch && bestMatch.source !== ownProviderId) {
                const overrideState: OnlineLyricsState = {
                    lyricsSource: 'online',
                    matchedSongId: bestMatch.id,
                    hasOnlineOverride: true,
                    onlineOverrideLyrics: bestMatch.lyrics,
                    matchedLyricsSource: bestMatch.source,
                    matchedLyricsProviderPlatform: bestMatch.matchedLyricsProviderPlatform,
                };
                await saveOnlineLyricsState(song, overrideState);
                resolvedLyrics = bestMatch.lyrics;
                finalState = overrideState;
                onStateChange?.(overrideState);
            } else if (bestMatch?.isPureMusic) {
                // Checked against `true`, not with `in`: a MATCH object also carries
                // `isPureMusic: false`, so `'isPureMusic' in bestMatch` was true for it too - and
                // a best match from the track's own provider (which fails the branch above) then
                // landed here and had its perfectly good lyrics thrown away as instrumental.
                const pureMusic = markOnlineLyricsPureMusic(onlineLyricsState);
                await saveOnlineLyricsState(song, pureMusic);
                resolvedLyrics = null;
                finalState = pureMusic;
                onStateChange?.(pureMusic);
            }
        } catch (error) {
            console.warn('[OnlinePlayback] Failed to auto-match best lyric:', error);
        }
    }

    if (!isCurrent()) return;

    const resolvedText = resolvedLyrics?.lines.map(line => line.fullText).join('\n') ?? '';
    onPureMusicChange?.(
        finalState?.lyricsSource === 'online' && typeof finalState.matchedIsPureMusic === 'boolean'
            ? finalState.matchedIsPureMusic
            : (resolvedLyrics ? isPureMusicLyricText(resolvedText) : processed.isPureMusic)
    );

    if (!resolvedLyrics) {
        onLyrics(null);
        onDone();
        return;
    }

    onLyrics(resolvedLyrics);
    saveToCache(lyricCacheKey, resolvedLyrics);
    saveLyricCacheSongMetadata(song);
    onDone();
}
