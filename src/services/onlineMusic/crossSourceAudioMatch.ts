import type { ReplayGainInfo, SongResult, UnifiedSong } from '../../types';
import type { AudioQualityPreference, MediaId, OmniProviderId } from '../../types/onlineMusic';
import { omni } from './omni';
import { calculateMatchScoreDetails } from '../../utils/lyrics/matchScore';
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
// audio and sounds them in a player of its own instead, the catalogue of a provider that opts
// in is searched by title and artist, the best hit is scored the way the lyric match scores,
// and its address is probed — only a whole song counts, never a trial clip. No provider is
// named here: sources arrive as ids (ranked by each provider's own declared priority), and
// the caller decides which songs take this route.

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
 * Only the best-scoring candidate is probed, and only when it clears the floor, agrees on
 * length, and names the song (title, plus artist or album). A miss, a failed request, or a
 * probe that answers with a clip reads as no match on this provider — never another song's
 * audio standing in for this one.
 */
const findFullTrackOnProvider = async (
    providerId: OmniProviderId,
    wanted: { title: string; artist: string; durationMs: number; album?: string },
    quality: AudioQualityPreference,
): Promise<CrossSourceAudioMatch | null> => {
    const query = buildLyricSearchQuery(wanted.title, wanted.artist, wanted.album);
    let page;
    try {
        page = await omni.searchProviderSongs(providerId, query, { limit: SEARCH_LIMIT, offset: 0 });
    } catch (error) {
        console.warn('[CrossSourceAudio] Search failed on a candidate provider; trying the next one', error);
        return null;
    }
    const scored = page.items
        .map(song => ({ song, details: calculateMatchScoreDetails(wanted, song) }))
        .sort((a, b) => b.details.score - a.details.score);
    const best = scored.find(item =>
        item.details.score >= CROSS_SOURCE_AUDIO_MIN_SCORE
        && item.details.durationMatched === true
        && item.details.titleMatched
        && (item.details.artistMatched || item.details.albumMatched === true));
    if (!best) return null;
    const probed = await probeFullTrackAudio(best.song, quality);
    if (!probed) return null;
    return {
        song: best.song,
        providerId,
        score: best.details.score,
        audioUrl: probed.audioUrl,
        ...(probed.replayGain ? { replayGain: probed.replayGain } : {}),
    };
};

/**
 * The full-track copy of a song, from the first provider that has one, in declared priority
 * order. A remembered match is re-resolved and re-probed on every play: the row holds only
 * the identity, so a copy that lost its whole audio is noticed here instead of playing a
 * clip. A song with no match anywhere is not cached: a catalogue may gain the song tomorrow,
 * and a cached miss would hide it until the row expired.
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
    try {
        const cached = await readCachedCrossSourceAudioMatch(input.sourceProviderId, sourceTrackId, input.durationMs);
        if (cached) {
            const song = await omni.getSongDetail(cached.matchedProviderId, cached.matchedTrackId);
            if (song) {
                const probed = await probeFullTrackAudio(song, quality);
                if (probed) {
                    return {
                        song,
                        providerId: cached.matchedProviderId,
                        score: cached.score,
                        audioUrl: probed.audioUrl,
                        ...(probed.replayGain ? { replayGain: probed.replayGain } : {}),
                    };
                }
            }
            // The remembered copy is gone, or only a clip now: forget it and match live below.
            await deleteCachedCrossSourceAudioMatch(input.sourceProviderId, sourceTrackId, input.durationMs);
        }
    } catch (error) {
        console.warn('[CrossSourceAudio] Cached match unreadable; matching live instead', error);
    }
    const providers = options.providers ?? omni.getCrossSourceAudioProviders();
    for (const providerId of providers) {
        if (providerId === input.sourceProviderId) continue;
        const match = await findFullTrackOnProvider(providerId, wanted, quality);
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
    return null;
};

/**
 * What a play of `song` should do where its own provider sounds it in a player of its own
 * instead of handing out audio. Only songs whose provider opts into matching first are
 * considered: any other external song keeps its existing route untouched.
 */
export const decideCrossSourceAudioPlay = async (
    song: SongResult,
    quality: AudioQualityPreference,
): Promise<CrossSourceAudioPlayDecision> => {
    const providerId = getOnlineProviderIdForSong(song);
    if (!providerId) return { kind: 'not-eligible' };
    const capabilities = omni.getProviderCapabilities(providerId);
    if (!capabilities.crossSourceAudioFirst || capabilities.playback || !omni.canPlayExternally(song)) {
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
    // on — the player is never started for a song it cannot sound. Otherwise the player may
    // still sound it, so the existing external route runs.
    if (!omni.canPlayFullTrackExternally(song)) return { kind: 'no-full-track' };
    return { kind: 'external' };
};
