// src/types/trackPlay.ts
//
// The shared shape of a resolved track: what `/api/track` returns on the wire
// (raw lyric strings) and what the app plays from (parsed `Line[]`).
//
// The wire keeps lyrics as raw LRC strings on purpose: api-ts cannot import src
// (its tsconfig rootDir is api-ts), so the server never parses lyrics — the
// frontend maps them once, through `parseLrc`, and nothing parses them twice.

import type { Line } from '../types';

/** A track resolved to something playable, with its lyrics already parsed. */
export interface TrackPlayPayload {
    trackId: string;
    providerId: string;
    title: string;
    artist: string;
    album?: string;
    coverUrl?: string;
    /** Full-track length in milliseconds, from the provider's detail call. */
    durationMs: number;
    /** Direct audio URL, or null when the provider has no playable source. */
    audioUrl: string | null;
    /** The quality the audio URL was asked for (provider vocabulary). */
    audioQuality?: string;
    /**
     * True when the audio is only a trial clip, never the full track. A preview
     * is always labelled as one and never presented as the full song.
     */
    preview: boolean;
    /** Where the trial clip starts inside the full track, in milliseconds. */
    clipStartMs?: number;
    lyrics: Line[];
    /** True when `lyrics` carries per-word timings (Luna/YRC), not just line times. */
    lyricsWordByWord: boolean;
    isPureMusic: boolean;
    fetchedAt: number;
}

/** Raw lyric strings as they travel over `/api/track`. */
export interface TrackPlayWireLyrics {
    lrc: string;
    translation?: string;
    wordByWord?: string;
    romanization?: string;
    /**
     * Which parser reads `lrc`: standard LRC/YRC (default) or the Luna
     * word-by-word format (`[startMs,durationMs]<offsetMs,durationMs,?>…`).
     */
    lyricFormat?: 'lrc' | 'luna';
    isPureMusic: boolean;
}

/** What `/api/track` returns: metadata + audio URL + raw lyric strings. */
export interface TrackPlayWirePayload {
    trackId: string;
    providerId: string;
    title: string;
    artist: string;
    album?: string;
    coverUrl?: string;
    durationMs: number;
    audioUrl: string | null;
    audioQuality?: string;
    preview: boolean;
    clipStartMs?: number;
    lyrics: TrackPlayWireLyrics;
    fetchedAt: number;
}
