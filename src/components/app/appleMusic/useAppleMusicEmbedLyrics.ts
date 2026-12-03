import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { findLatestActiveLineIndex } from '../../../utils/appPlaybackHelpers';
import type { AppleMusicEmbedTarget } from '../../../services/onlineMusic/appleMusic/appleMusicEmbed';
import {
    resolveAppleMusicLyrics,
    type AppleMusicLyricsProvider,
    type AppleMusicLyricsResolution,
    type AppleMusicTrackInfo,
} from '../../../services/onlineMusic/appleMusic/appleMusicLyrics';
import type { LyricData } from '../../../types';

// src/components/app/appleMusic/useAppleMusicEmbedLyrics.ts
// The lyrics panel under the Apple Music embed: resolves the pasted link to
// timestamped words, then drives them with a local clock. The clock is local
// because the cross-origin embed never reports where the song is playing, so
// the panel starts paused and the listener lines it up by hand: tap Start when
// the song plays, tap any line to jump the clock to that line.

export type AppleMusicEmbedLyricsStatus = 'idle' | 'loading' | 'ready' | 'no-info' | 'no-lyrics';

export interface AppleMusicEmbedLyricsControls {
    status: AppleMusicEmbedLyricsStatus;
    track: AppleMusicTrackInfo | null;
    matchedSongName: string;
    matchedArtistName: string;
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
}

// How often the local clock re-reads itself while it runs.
const TICK_MS = 250;

export const useAppleMusicEmbedLyrics = (target: AppleMusicEmbedTarget | null): AppleMusicEmbedLyricsControls => {
    const [resolution, setResolution] = useState<AppleMusicLyricsResolution | null>(null);
    const [loading, setLoading] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [elapsedSec, setElapsedSec] = useState(0);
    const [running, setRunning] = useState(false);
    const [autoScroll, setAutoScroll] = useState(true);
    const elapsedRef = useRef(0);
    const lastTickRef = useRef(0);

    useEffect(() => {
        if (!target) {
            setResolution(null);
            setLoading(false);
            setElapsedSec(0);
            elapsedRef.current = 0;
            setRunning(false);
            return;
        }
        let cancelled = false;
        setLoading(true);
        setElapsedSec(0);
        elapsedRef.current = 0;
        setRunning(false);
        void resolveAppleMusicLyrics(target).then(resolved => {
            if (cancelled) return;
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

    useEffect(() => {
        if (!running || durationSec <= 0) return;
        lastTickRef.current = Date.now();
        const timer = setInterval(() => {
            const now = Date.now();
            const delta = (now - lastTickRef.current) / 1000;
            lastTickRef.current = now;
            const next = Math.min(elapsedRef.current + delta, durationSec);
            elapsedRef.current = next;
            setElapsedSec(next);
            if (next >= durationSec) setRunning(false);
        }, TICK_MS);
        return () => clearInterval(timer);
    }, [running, durationSec]);

    const activeLineIndex = useMemo(
        () => (lines ? findLatestActiveLineIndex(lines, elapsedSec) : -1),
        [lines, elapsedSec],
    );

    const toggleRunning = useCallback(() => {
        setRunning(previous => !previous);
    }, []);

    const seekTo = useCallback((seconds: number) => {
        const clamped = Math.max(0, Math.min(durationSec, seconds));
        elapsedRef.current = clamped;
        lastTickRef.current = Date.now();
        setElapsedSec(clamped);
    }, [durationSec]);

    const toggleAutoScroll = useCallback(() => setAutoScroll(previous => !previous), []);
    const retry = useCallback(() => setAttempt(previous => previous + 1), []);

    let status: AppleMusicEmbedLyricsStatus = 'loading';
    if (!target) status = 'idle';
    else if (loading) status = 'loading';
    else if (resolution) status = resolution.status;

    return {
        status,
        track: resolution && resolution.status !== 'no-info' ? resolution.track : null,
        matchedSongName: resolution?.status === 'ready' ? resolution.matchedSongName : '',
        matchedArtistName: resolution?.status === 'ready' ? resolution.matchedArtistName : '',
        lyrics: resolution?.status === 'ready' ? resolution.lyrics : null,
        lyricsProvider: resolution?.status === 'ready' ? resolution.lyricsProvider : '',
        elapsedSec,
        durationSec,
        running,
        autoScroll,
        activeLineIndex,
        toggleRunning,
        seekTo,
        toggleAutoScroll,
        retry,
    };
};
