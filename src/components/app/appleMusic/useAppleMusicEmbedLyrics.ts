import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { findLatestActiveLineIndex, toPlayableAudioUrl } from '../../../utils/appPlaybackHelpers';
import { isSamePlaybackSong } from '../../../utils/appPlaybackGuards';
import type { AppleMusicEmbedTarget } from '../../../services/onlineMusic/appleMusic/appleMusicEmbed';
import {
    resolveAppleMusicLyrics,
    type AppleMusicLyricsProvider,
    type AppleMusicLyricsResolution,
    type AppleMusicTrackInfo,
} from '../../../services/onlineMusic/appleMusic/appleMusicLyrics';
import { omni } from '../../../services/onlineMusic/omni';
import { logOnlineFailure, onlineFailureOf } from '../../../services/onlineMusic/failure/onlineFailureCase';
import { onlineFailureMessage } from '../../../services/onlineMusic/failure/onlineFailureTexts';
import { updatePrefetchedAudioUrl } from '../../../services/prefetchService';
import { useAudioSettingsStore } from '../../../stores/useAudioSettingsStore';
import { useOnlineProviderAccountStore } from '../../../stores/useOnlineProviderAccountStore';
import { currentTime } from '../../../stores/motionSignals';
import { selectDisplayPlayerState, selectDisplaySong, usePlaybackStore } from '../../../stores/usePlaybackStore';
import { PlayerState, type LyricData, type UnifiedSong } from '../../../types';
import { appleMusicLyricsResolutionKey, useAppleMusicEmbedStore } from './appleMusicEmbedStore';

// src/components/app/appleMusic/useAppleMusicEmbedLyrics.ts
// The lyrics panel under the Apple Music embed: resolves the pasted link to
// timestamped words, then drives them with a local clock. The clock is local
// because the cross-origin embed never reports where the song is playing, so
// the panel starts paused and the listener lines it up by hand: tap Start when
// the song plays, tap any line to jump the clock to that line.
//
// The panel can also hand the matched NetEase copy to the player's own play
// path ("play on NetEase"): the words already came from that copy, and once it
// is playing in Folia's own player the panel stops its local clock and follows
// the player's real position instead — that is the only way these words ever
// follow a song by themselves. The play is probed first (ask NetEase for the
// audio address before starting anything): a song this account cannot play is
// told as such in the panel, with the Apple embed left usable, instead of the
// player silently dropping it.

export type AppleMusicEmbedLyricsStatus = 'idle' | 'loading' | 'ready' | 'no-info' | 'no-lyrics';

/** Where the "play on NetEase" button is: nothing asked yet, checking the address, waiting for the player, following it, or told why it could not play. */
export type AppleMusicNeteasePlayState = 'idle' | 'checking' | 'starting' | 'following' | 'failed';

export interface AppleMusicEmbedLyricsControls {
    status: AppleMusicEmbedLyricsStatus;
    track: AppleMusicTrackInfo | null;
    matchedSongName: string;
    matchedArtistName: string;
    /** The provider copy the words came from, so the panel can play that same copy. */
    matchedSong: UnifiedSong | null;
    lyrics: LyricData | null;
    lyricsProvider: AppleMusicLyricsProvider | '';
    elapsedSec: number;
    durationSec: number;
    running: boolean;
    autoScroll: boolean;
    activeLineIndex: number;
    toggleRunning: () => void;
    seekTo: (seconds: number) => void;
    toggleAutoScroll: () => void;
    retry: () => void;
    /** The button is only offered when the words came from NetEase and a play path was handed in. */
    canPlayOnNetease: boolean;
    playState: AppleMusicNeteasePlayState;
    /** Why the NetEase play failed, already worded for the panel; null unless it failed. */
    playFailure: { title: string; note?: string } | null;
    /** The NetEase copy is the song now playing, so the clock reads the player. */
    followingPlayer: boolean;
    /** The copy now playing is only a trial clip, so the panel says so. */
    playingPreview: boolean;
    playOnNetease: () => void;
}

export interface AppleMusicEmbedLyricsCallbacks {
    /** The app's own play path: the song is inserted into the queue and played on its own.
     * No results page is enqueued with it, so the song after it is whatever the queue already held. */
    onPlayTrack?: (track: UnifiedSong) => void;
    /** The app's own seek: moves the player, used for a line tap while following it. */
    onSeekTrack?: (seconds: number) => void;
}

// How often the local clock re-reads itself while it runs.
const TICK_MS = 250;

// The play was asked for but the player has not landed on the song yet: say so
// instead of leaving the panel on "opening" forever. The address probe already
// covers the usual failures (no login, membership, no copy); this only catches
// a play the player dropped after the probe said yes.
const PLAY_START_TIMEOUT_MS = 12000;

// A lyrics resolution remembered for a link, so coming back from the fullscreen
// player reuses it instead of resolving the link all over again.
export const rememberedResolution = (target: AppleMusicEmbedTarget | null): AppleMusicLyricsResolution | null => {
    if (!target) return null;
    return useAppleMusicEmbedStore.getState().lyricsResolutions[appleMusicLyricsResolutionKey(target)] ?? null;
};

export const useAppleMusicEmbedLyrics = (
    target: AppleMusicEmbedTarget | null,
    callbacks: AppleMusicEmbedLyricsCallbacks = {},
): AppleMusicEmbedLyricsControls => {
    const { t } = useTranslation();
    const { onPlayTrack, onSeekTrack } = callbacks;
    const displaySong = usePlaybackStore(selectDisplaySong);
    const displayPlayerState = usePlaybackStore(selectDisplayPlayerState);
    const audioSrc = usePlaybackStore((state) => state.audioSrc);
    const [resolution, setResolution] = useState<AppleMusicLyricsResolution | null>(() => rememberedResolution(target));
    const [loading, setLoading] = useState(() => target !== null && rememberedResolution(target) === null);
    const [attempt, setAttempt] = useState(0);
    const [elapsedSec, setElapsedSec] = useState(0);
    const [running, setRunning] = useState(false);
    const [autoScroll, setAutoScroll] = useState(true);
    const [playState, setPlayState] = useState<AppleMusicNeteasePlayState>('idle');
    const [playFailure, setPlayFailure] = useState<{ title: string; note?: string } | null>(null);
    /** Whether the probe said the copy now playing is only a trial clip. */
    const [playIsPreview, setPlayIsPreview] = useState(false);
    const elapsedRef = useRef(0);
    const lastTickRef = useRef(0);
    /** The link the panel is showing: a probe started for an older one is dropped. */
    const targetRef = useRef(target);

    // Synced in a layout effect, not the passive one below: it runs with the
    // commit, so a probe continuation can never slip in before the ref moves.
    useLayoutEffect(() => {
        targetRef.current = target;
    }, [target]);

    useEffect(() => {
        setPlayIsPreview(false);
        if (!target) {
            setResolution(null);
            setLoading(false);
            setElapsedSec(0);
            elapsedRef.current = 0;
            setRunning(false);
            setPlayState('idle');
            setPlayFailure(null);
            return;
        }
        let cancelled = false;
        // A resolution remembered for this link: reuse it, no loading flash.
        // A retry (attempt > 0) always asks again and replaces what is remembered.
        if (attempt === 0) {
            const remembered = rememberedResolution(target);
            if (remembered) {
                setResolution(remembered);
                setLoading(false);
                setElapsedSec(0);
                elapsedRef.current = 0;
                setRunning(false);
                setPlayState('idle');
                setPlayFailure(null);
                return;
            }
        }
        setLoading(true);
        setElapsedSec(0);
        elapsedRef.current = 0;
        setRunning(false);
        setPlayState('idle');
        setPlayFailure(null);
        void resolveAppleMusicLyrics(target).then(resolved => {
            if (cancelled) return;
            useAppleMusicEmbedStore.getState().setLyricsResolution(appleMusicLyricsResolutionKey(target), resolved);
            setResolution(resolved);
            setLoading(false);
        });
        return () => {
            cancelled = true;
        };
    }, [target, attempt]);

    const lines = resolution?.status === 'ready' ? resolution.lyrics.lines : null;
    const durationSec = useMemo(() => {
        if (resolution?.status !== 'ready') return 0;
        const fromTrack = resolution.track.durationMs / 1000;
        const lastEnd = resolution.lyrics.lines.reduce((max, line) => Math.max(max, line.endTime), 0);
        return Math.max(fromTrack, lastEnd);
    }, [resolution]);

    const matchedSong = resolution?.status === 'ready' ? resolution.matchedSong : null;
    const lyricsProvider = resolution?.status === 'ready' ? resolution.lyricsProvider : '';
    const canPlayOnNetease = resolution?.status === 'ready'
        && lyricsProvider === 'netease'
        && matchedSong !== null
        && onPlayTrack !== undefined;
    const following = playState === 'following';

    // The player landed on the NetEase copy: follow it. It left (the song ended,
    // the listener played something else): back to the manual clock. A slow start
    // that lands after the timeout already said it failed still counts as a start.
    // And a remount: the search page unmounts when the fullscreen player opens,
    // so the play state restarts at 'idle' while the song keeps playing — when
    // the player is already sounding this copy, follow it again instead of
    // showing the manual clock for a song that is playing. Only the display
    // state counts: a paused copy is not followed until it is actually playing.
    useEffect(() => {
        if (!matchedSong) return;
        const isIt = isSamePlaybackSong(displaySong, matchedSong);
        const resuming = playState === 'idle' && displayPlayerState === PlayerState.PLAYING && isIt;
        if (resuming || ((playState === 'starting' || playState === 'failed') && isIt)) {
            setPlayFailure(null);
            setPlayState('following');
            const next = Math.max(0, Math.min(durationSec, currentTime.get()));
            elapsedRef.current = next;
            setElapsedSec(next);
        } else if (playState === 'following' && !isIt) {
            setPlayState('idle');
        }
    }, [playState, displaySong, matchedSong, durationSec, displayPlayerState]);

    // While following, keep the trial flag honest: it is local state, so a remount
    // forgets it — read it back off the address the player is sounding, which the
    // probe registered when it handed it out. It only ever sets the flag, never
    // clears it: the address registry may have forgotten an old URL, and that
    // forgetfulness must not rename a trial clip as a whole song.
    useEffect(() => {
        if (playState !== 'following' || !audioSrc) return;
        if (omni.isPreviewAudioSource(audioSrc)) setPlayIsPreview(true);
    }, [playState, audioSrc]);

    // The play was asked for but the player has not landed on the song: say so.
    // Cleared when the state moves on (the song lands, or the listener retries).
    useEffect(() => {
        if (playState !== 'starting') return;
        const timer = window.setTimeout(() => {
            setPlayFailure({ title: t('appleMusicLyrics.playStartFailed') });
            setPlayState('failed');
        }, PLAY_START_TIMEOUT_MS);
        return () => window.clearTimeout(timer);
    }, [playState, t]);

    useEffect(() => {
        if ((!running && !following) || durationSec <= 0) return;
        lastTickRef.current = Date.now();
        const timer = setInterval(() => {
            if (following) {
                // The player is the clock now: read its position on the same
                // 250ms cadence as the manual clock, so the panel still
                // re-renders at most 4Hz (see skills/frontend-runtime-guardrails).
                const next = Math.max(0, Math.min(durationSec, currentTime.get()));
                elapsedRef.current = next;
                setElapsedSec(next);
                return;
            }
            const now = Date.now();
            const delta = (now - lastTickRef.current) / 1000;
            lastTickRef.current = now;
            const next = Math.min(elapsedRef.current + delta, durationSec);
            elapsedRef.current = next;
            setElapsedSec(next);
            if (next >= durationSec) setRunning(false);
        }, TICK_MS);
        return () => clearInterval(timer);
    }, [running, following, durationSec]);

    const activeLineIndex = useMemo(
        () => (lines ? findLatestActiveLineIndex(lines, elapsedSec) : -1),
        [lines, elapsedSec],
    );

    const toggleRunning = useCallback(() => {
        setRunning(previous => !previous);
    }, []);

    const seekTo = useCallback((seconds: number) => {
        const clamped = Math.max(0, Math.min(durationSec, seconds));
        // While following the player a line tap moves the player, not the local
        // clock: the next tick would overwrite a local jump at once. With no seek
        // path to move it, a tap does nothing instead.
        if (following) {
            if (onSeekTrack) onSeekTrack(clamped);
            return;
        }
        elapsedRef.current = clamped;
        lastTickRef.current = Date.now();
        setElapsedSec(clamped);
    }, [durationSec, following, onSeekTrack]);

    const toggleAutoScroll = useCallback(() => setAutoScroll(previous => !previous), []);
    const retry = useCallback(() => setAttempt(previous => previous + 1), []);

    // Ask NetEase for the audio address before starting anything: a song this
    // account cannot play is told in the panel instead of the player silently
    // dropping it. A good address is handed to the prefetch cache first, so the
    // play that follows does not ask for it a second time.
    const playOnNetease = useCallback(() => {
        if (!matchedSong || lyricsProvider !== 'netease' || !onPlayTrack) return;
        if (playState === 'checking' || playState === 'starting') return;
        const song = matchedSong;
        const play = onPlayTrack;
        // A new link pasted while the probe is running resolves a new song: the
        // probe's answer belongs to the old one, so it is dropped when the link
        // has moved on.
        const clickedTarget = target;
        setPlayFailure(null);
        setPlayIsPreview(false);
        setPlayState('checking');
        void (async () => {
            const audioQuality = useAudioSettingsStore.getState().audioQuality;
            // The account record starts empty and only gains an entry once the
            // platform has been touched: only read the status when NetEase has
            // an entry at all, the way the playback code reads it.
            const accounts = useOnlineProviderAccountStore.getState().accounts;
            const signedOut = 'netease' in accounts && accounts['netease'].status === 'anonymous';
            let source;
            try {
                source = await omni.getAudioSource(song, audioQuality);
            } catch (error) {
                if (targetRef.current !== clickedTarget) return;
                const failure = onlineFailureOf({ operation: 'audio', providerId: 'netease', signedOut }, { error });
                logOnlineFailure(failure, error);
                const message = onlineFailureMessage(failure, t);
                // A copy the account cannot play for want of a membership, asked
                // while signed out: the fix is signing in with the member account,
                // so the panel says that instead of only naming the membership.
                // A copy with no audio at all keeps its own wording — signing in
                // is not promised to help it.
                const note = failure.case === 'subscription-required' && signedOut
                    ? t('appleMusicLyrics.playSignInMember')
                    : message.note;
                setPlayFailure({ title: message.title, note });
                setPlayState('failed');
                return;
            }
            if (targetRef.current !== clickedTarget) return;
            const url = toPlayableAudioUrl(source?.url);
            if (!url || !source) {
                const failure = onlineFailureOf({ operation: 'audio', providerId: 'netease', signedOut }, { detail: { case: 'no-audio' } });
                logOnlineFailure(failure);
                const message = onlineFailureMessage(failure, t);
                setPlayFailure({ title: message.title, note: message.note });
                setPlayState('failed');
                return;
            }
            // A trial clip, not the whole song: the account may only hear a part
            // of it. The panel says so while it follows the player; the address
            // is still handed to the prefetch cache the same way.
            const isPreview = source.preview === true || omni.isPreviewAudioSource(url);
            setPlayIsPreview(isPreview);
            updatePrefetchedAudioUrl(song, url, audioQuality, source.replayGain);
            setPlayState('starting');
            play(song);
        })();
    }, [matchedSong, lyricsProvider, onPlayTrack, playState, t, target]);

    let status: AppleMusicEmbedLyricsStatus = 'loading';
    if (!target) status = 'idle';
    else if (loading) status = 'loading';
    else if (resolution) status = resolution.status;

    return {
        status,
        track: resolution && resolution.status !== 'no-info' ? resolution.track : null,
        matchedSongName: resolution?.status === 'ready' ? resolution.matchedSongName : '',
        matchedArtistName: resolution?.status === 'ready' ? resolution.matchedArtistName : '',
        matchedSong,
        lyrics: resolution?.status === 'ready' ? resolution.lyrics : null,
        lyricsProvider,
        elapsedSec,
        durationSec,
        running,
        autoScroll,
        activeLineIndex,
        toggleRunning,
        seekTo,
        toggleAutoScroll,
        retry,
        canPlayOnNetease,
        playState,
        playFailure,
        followingPlayer: following,
        playingPreview: following && playIsPreview,
        playOnNetease,
    };
};
