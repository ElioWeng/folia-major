import type { ReplayGainInfo, SongResult, UnifiedSong } from '../../types';
import type { AudioQualityPreference, MediaId, OmniProviderId } from '../../types/onlineMusic';
import { omni } from './omni';
import { calculateMatchScoreDetails, getVersionKinds, stripTitleTrailingDashNote } from '../../utils/lyrics/matchScore';
import { buildLyricSearchQuery } from '../../utils/lyrics/searchQuery';
import { getOnlineProviderIdForSong, getPlaybackSourceRef } from '../../utils/appPlaybackGuards';
import { toPlayableAudioUrl } from '../../utils/appPlaybackHelpers';
import { getProviderSongMetadata } from './songMetadata';
import {
    deleteCachedCrossSourceAudioMatch,
    readCachedCrossSourceAudioMatch,
    writeCachedCrossSourceAudioMatch,
} from '../repositories/crossSourceAudioMatchRepository';

// src/services/onlineMusic/crossSourceAudioMatch.ts
// A full-track copy of a song on another provider: for songs whose own provider hands out no
// audio — whether it sounds them in a player of its own, or has no player at all — the
// catalogue of a provider that opts in is searched by title and artist, the best hit is
// scored the way the lyric match scores, and its address is probed — only a whole song
// counts, never a trial clip. No provider is named here: sources arrive as ids (ranked by
// each provider's own declared priority), and the caller decides which songs take this route.

export interface CrossSourceAudioMatchInput {
    title: string;
    artist: string;
    durationMs: number;
    album?: string;
    sourceProviderId: OmniProviderId;
    sourceMediaId: MediaId;
    quality?: AudioQualityPreference;
}

export interface CrossSourceAudioMatch {
    song: UnifiedSong;
    providerId: OmniProviderId;
    score: number;
    audioUrl: string;
    replayGain?: ReplayGainInfo;
}

export type CrossSourceAudioPlayDecision =
    | { kind: 'not-eligible' }
    | { kind: 'matched'; match: CrossSourceAudioMatch }
    | { kind: 'no-full-track' }
    | { kind: 'external' };

// Stricter than the lyric match (floor 75 there): a wrong song played aloud is worse than
// wrong words on screen, so the floor is 80, the length must agree within 3 seconds, and
// there is no judge to appeal to — the deterministic score decides alone.
const CROSS_SOURCE_AUDIO_MIN_SCORE = 80;

// The whole match — the remembered copy and every provider tried live — shares one
// budget: a tap on play must not hang for minutes while slow providers answer one after
// another. 25 seconds is long enough for several ordinary searches and probes (each
// normally well under a couple of seconds) and short enough that a stalled network still
// answers the listener in a reasonable time; a provider's own request limit (60-70 s)
// still bounds the request left running behind the race.
export const CROSS_SOURCE_AUDIO_TOTAL_BUDGET_MS = 25_000;

const BUDGET_EXCEEDED = Symbol('cross-source-audio-budget-exceeded');

/**
 * The task, or the budget marker when the deadline passes first. The task itself is not
 * cancelled — the providers offer no cancellation — but its answer is dropped, and the
 * caller stops asking anyone else.
 */
const raceWithBudget = async <T>(task: Promise<T>, deadlineMs: number): Promise<T | typeof BUDGET_EXCEEDED> => {
    const remaining = deadlineMs - Date.now();
    if (remaining <= 0) return BUDGET_EXCEEDED;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            task,
            new Promise<typeof BUDGET_EXCEEDED>(resolve => {
                timer = setTimeout(() => resolve(BUDGET_EXCEEDED), remaining);
            }),
        ]);
    } finally {
        if (timer !== undefined) clearTimeout(timer);
    }
};

/** Whether two titles name the same set of version kinds. All markers count, not just the first: a word in the song's own name ("Cover Me", "Live") can mask the marker that matters, and a title can carry more than one ("Live (DJ Mix)" is a live DJ cut). */
const sameVersionKinds = (a: string, b: string): boolean => {
    const kindsA = getVersionKinds(a);
    const kindsB = getVersionKinds(b);
    return kindsA.length === kindsB.length && kindsA.every(kind => kindsB.includes(kind));
};

/** Whether a candidate clears the floor, on length, and on naming the song. */
const isEligibleCrossSourceCandidate = (
    details: ReturnType<typeof calculateMatchScoreDetails>,
    wantedTitle: string,
    candidateTitle: string,
): boolean => (
    details.score >= CROSS_SOURCE_AUDIO_MIN_SCORE
    && details.durationMatched === true
    && details.titleMatched
    && (details.artistMatched || details.albumMatched === true)
    // Strictly version-matched, on every marker: a DJ cut, remix, live take or cover of a song is another
    // version of it, never the song itself — it must never stand in for the original,
    // however high it scores (a same-duration DJ cut scores 89). Two originals share
    // no kind (both empty sets); a version rescues only from the same set of kinds.
    && sameVersionKinds(wantedTitle, candidateTitle)
);

// The search asks for a few answers so the best-scoring one wins, not just the first.
const SEARCH_LIMIT = 5;

/**
 * The address a candidate actually plays from, or null: no address, a refused request, or a
 * trial clip. A provider only ever marks trial clips (`preview: true`) and leaves the field
 * out for whole songs, so "not marked a clip" is the observable form of a whole song here.
 */
const probeFullTrackAudio = async (
    song: UnifiedSong,
    quality: AudioQualityPreference,
): Promise<{ audioUrl: string; replayGain?: ReplayGainInfo } | null> => {
    let source;
    try {
        source = await omni.getAudioSource(song, quality);
    } catch (error) {
        console.warn('[CrossSourceAudio] Probe failed for a candidate; trying the next one', error);
        return null;
    }
    if (!source) return null;
    const audioUrl = toPlayableAudioUrl(source.url);
    if (!audioUrl) return null;
    if (source.preview === true || omni.isPreviewAudioSource(audioUrl)) return null;
    return { audioUrl, ...(source.replayGain ? { replayGain: source.replayGain } : {}) };
};

/**
 * One provider's best answer for a song: searched by title and artist, scored, and probed.
 * The eligible candidates are probed best first, one after another, until one plays a
 * whole song: a best hit that turns out to be a trial clip must not condemn the provider
 * when the next hit on the same page is the whole song. A miss, a failed request, or a
 * probe that answers with a clip reads as no match on this provider — never another
 * song's audio standing in for this one.
 */
const findFullTrackOnProvider = async (
    providerId: OmniProviderId,
    wanted: { title: string; artist: string; durationMs: number; album?: string },
    quality: AudioQualityPreference,
): Promise<CrossSourceAudioMatch | null> => {
    // The search reads the song's core title: a trailing " - From ..." note names where the
    // song is from, not the song, and the long form makes some catalogues answer with other
    // songs by the same artist instead of this one.
    const query = buildLyricSearchQuery(stripTitleTrailingDashNote(wanted.title), wanted.artist, wanted.album);
    let page;
    try {
        page = await omni.searchProviderSongs(providerId, query, { limit: SEARCH_LIMIT, offset: 0 });
    } catch (error) {
        console.warn('[CrossSourceAudio] Search failed on a candidate provider; trying the next one', error);
        return null;
    }
    const eligible = page.items
        .map(song => ({ song, details: calculateMatchScoreDetails(wanted, song) }))
        .filter(item => isEligibleCrossSourceCandidate(item.details, wanted.title, item.song.name))
        .sort((a, b) => b.details.score - a.details.score);
    for (const candidate of eligible) {
        const probed = await probeFullTrackAudio(candidate.song, quality);
        if (!probed) continue;
        return {
            song: candidate.song,
            providerId,
            score: candidate.details.score,
            audioUrl: probed.audioUrl,
            ...(probed.replayGain ? { replayGain: probed.replayGain } : {}),
        };
    }
    return null;
};

/**
 * The full-track copy of a song, from the first provider that has one, in declared priority
 * order. A remembered match is re-resolved, re-scored and re-probed on every play: the row
 * holds only the identity, so a copy that lost its whole audio — or whose catalogue entry
 * changed into another version since it was stored — is noticed here instead of playing a
 * clip or the wrong song. A song with no match anywhere is not cached: a catalogue may
 * gain the song tomorrow, and a cached miss would hide it until the row expired.
 */
export const findCrossSourceFullTrack = async (
    input: CrossSourceAudioMatchInput,
    options: { providers?: OmniProviderId[] } = {},
): Promise<CrossSourceAudioMatch | null> => {
    const quality = input.quality ?? 'standard';
    const wanted = {
        title: input.title,
        artist: input.artist,
        durationMs: input.durationMs,
        ...(input.album ? { album: input.album } : {}),
    };
    const sourceTrackId = String(input.sourceMediaId);
    const deadlineMs = Date.now() + CROSS_SOURCE_AUDIO_TOTAL_BUDGET_MS;
    try {
        const cached = await readCachedCrossSourceAudioMatch(input.sourceProviderId, sourceTrackId, input.durationMs);
        if (cached) {
            const song = await raceWithBudget(
                omni.getSongDetail(cached.matchedProviderId, cached.matchedTrackId),
                deadlineMs,
            );
            if (song !== BUDGET_EXCEEDED && song) {
                const details = calculateMatchScoreDetails(wanted, song);
                if (isEligibleCrossSourceCandidate(details, wanted.title, song.name)) {
                    const probed = await raceWithBudget(probeFullTrackAudio(song, quality), deadlineMs);
                    if (probed !== BUDGET_EXCEEDED && probed) {
                        return {
                            song,
                            providerId: cached.matchedProviderId,
                            score: details.score,
                            audioUrl: probed.audioUrl,
                            ...(probed.replayGain ? { replayGain: probed.replayGain } : {}),
                        };
                    }
                    if (probed === BUDGET_EXCEEDED) {
                        console.log(`[CrossSourceAudio] Search budget exhausted while re-probing the remembered copy of "${wanted.title}" by ${wanted.artist}`);
                        return null;
                    }
                }
            } else if (song === BUDGET_EXCEEDED) {
                console.log(`[CrossSourceAudio] Search budget exhausted while re-reading the remembered copy of "${wanted.title}" by ${wanted.artist}`);
                return null;
            }
            // The remembered copy is gone, only a clip now, or another song under the
            // same id: forget it and match live below.
            await deleteCachedCrossSourceAudioMatch(input.sourceProviderId, sourceTrackId, input.durationMs);
        }
    } catch (error) {
        console.warn('[CrossSourceAudio] Cached match unreadable; matching live instead', error);
    }
    const providers = options.providers ?? omni.getCrossSourceAudioProviders();
    const triedProviders: OmniProviderId[] = [];
    for (const providerId of providers) {
        if (providerId === input.sourceProviderId) continue;
        triedProviders.push(providerId);
        const match = await raceWithBudget(findFullTrackOnProvider(providerId, wanted, quality), deadlineMs);
        if (match === BUDGET_EXCEEDED) {
            console.log(`[CrossSourceAudio] Search budget exhausted for "${wanted.title}" by ${wanted.artist} (tried: ${triedProviders.join(', ')})`);
            return null;
        }
        if (!match) continue;
        try {
            await writeCachedCrossSourceAudioMatch({
                sourceProviderId: input.sourceProviderId,
                sourceTrackId,
                sourceDurationMs: input.durationMs,
                matchedProviderId: match.providerId,
                matchedTrackId: String(match.song.id),
                score: match.score,
            });
        } catch (error) {
            console.warn('[CrossSourceAudio] Match found but not cached; playing it anyway', error);
        }
        return match;
    }
    // No provider had a free whole copy of the same song: the caller plays the trial.
    // Logged, so a trial that plays is distinguishable from a rescue that never ran.
    console.log(`[CrossSourceAudio] No free whole copy found for "${wanted.title}" by ${wanted.artist} (tried: ${triedProviders.join(', ') || 'none'})`);
    return null;
};

/**
 * What a play of `song` should do where its own provider hands out no audio — it either
 * sounds the song in a player of its own, or has no player at all. Only songs whose
 * provider opts into matching first are considered: any other song keeps its existing
 * route untouched.
 */
export const decideCrossSourceAudioPlay = async (
    song: SongResult,
    quality: AudioQualityPreference,
): Promise<CrossSourceAudioPlayDecision> => {
    const providerId = getOnlineProviderIdForSong(song);
    if (!providerId) return { kind: 'not-eligible' };
    const capabilities = omni.getProviderCapabilities(providerId);
    if (!capabilities.crossSourceAudioFirst || capabilities.playback) {
        return { kind: 'not-eligible' };
    }
    const metadata = getProviderSongMetadata(song);
    const sourceRef = getPlaybackSourceRef(song);
    const match = await findCrossSourceFullTrack({
        title: song.name,
        artist: metadata.artists.map(artist => artist.name).join(', '),
        durationMs: metadata.durationMs,
        album: metadata.album.name || undefined,
        sourceProviderId: providerId,
        sourceMediaId: sourceRef.kind === 'online' ? sourceRef.mediaId : song.id,
        quality,
    });
    if (match) return { kind: 'matched', match };
    // No copy anywhere: where the external player is known not to play whole songs for this
    // account (a tier that excludes them, or one not read yet), say so and let the caller skip
    // on — the player is never started for a song it cannot sound. Otherwise the existing
    // route runs: the external player may still sound it, or, where there is no player at
    // all, the usual load reports the song has no audio.
    if (!omni.canPlayFullTrackExternally(song)) return { kind: 'no-full-track' };
    return { kind: 'external' };
};

/**
 * What a play of `song` should do where its own provider hands out only a trial clip
 * of it: before the clip plays, look for a free whole copy of the same song — same name,
 * same artist, same version — on another provider, and play that instead. Only the
 * trial-to-full rescue is allowed here: a provider that already hands out whole tracks
 * (its `playback` capability) is the only kind this covers, and the existing
 * `decideCrossSourceAudioPlay` path above is untouched. A song whose own provider gives
 * it whole never reaches this; a song with no match anywhere plays its trial as before.
 * The match itself is `findCrossSourceFullTrack`'s: the 80-point floor, the ±3 s duration
 * guard, and the strict version-kind equality, with the trial probe refusing clips.
 */
export const decideTrialToFullRescue = async (
    song: SongResult,
    quality: AudioQualityPreference,
): Promise<CrossSourceAudioMatch | null> => {
    const providerId = getOnlineProviderIdForSong(song);
    if (!providerId) return null;
    const capabilities = omni.getProviderCapabilities(providerId);
    // The inversion of the old gate, and the whole point: only a provider that plays
    // its own songs can hand out a trial of one. A provider without `playback` fails
    // here, so it can never double-run through the loader — it also never produces a
    // trial, since it has no `playback` member for `omni.getAudioSource` to ask.
    if (!capabilities.playback) return null;
    const metadata = getProviderSongMetadata(song);
    // With no length the duration guard can never pass (`calculateDurationScore` answers
    // `matched: null`), so no search could match: fail fast without burning any.
    if (metadata.durationMs <= 0) return null;
    const sourceRef = getPlaybackSourceRef(song);
    return findCrossSourceFullTrack({
        title: song.name,
        artist: metadata.artists.map(artist => artist.name).join(', '),
        durationMs: metadata.durationMs,
        album: metadata.album.name || undefined,
        sourceProviderId: providerId,
        sourceMediaId: sourceRef.kind === 'online' ? sourceRef.mediaId : song.id,
        quality,
    });
};
