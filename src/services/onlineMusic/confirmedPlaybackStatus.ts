import type { SongResult } from '../../types';
import type { PlaybackStatus } from '../../types/onlineMusic';

// src/services/onlineMusic/confirmedPlaybackStatus.ts
// What audio this session actually got for a song — the only place a playback status
// may come from the audio answer instead of the song's own flags. A song's membership
// flag is the catalogue's attribute, not this session's permission: the backend hands
// out whole addresses for flagged songs, so the flag alone never labels a row. Only
// an audio answer for the current session, account and region may say the whole track
// plays here ('free-full'), that only a trial clip came back ('premium-required'), or
// that no address came back for want of a membership ('premium-required').
//
// The record is keyed by the song's identity, not the song object: any row showing the
// same song in this session reads the same verdict. It lives in memory only, for this
// session: it is never written onto the song, never persisted, and a fresh session starts
// empty. The next audio answer for the song re-notes it, so a changed account or region
// corrects the verdict the next time the song is played — one successful playback never
// permanently reclassifies the song for anyone.

// How many songs keep a session verdict before the oldest is forgotten.
const CONFIRMED_PLAYBACK_STATUS_LIMIT = 500;

const confirmedPlaybackStatuses = new Map<string, PlaybackStatus>();

const keyOf = (song: SongResult): string | null => {
    const sourceRef = song.sourceRef;
    if (sourceRef?.kind !== 'online') return null;
    return `${sourceRef.providerId}:${sourceRef.mediaId}`;
};

// Records what the audio answer for `song` said, for this session only.
export const noteConfirmedPlaybackStatus = (song: SongResult, status: PlaybackStatus): void => {
    const key = keyOf(song);
    if (!key) return;
    if (!confirmedPlaybackStatuses.has(key) && confirmedPlaybackStatuses.size >= CONFIRMED_PLAYBACK_STATUS_LIMIT) {
        const oldest = confirmedPlaybackStatuses.keys().next().value;
        if (oldest !== undefined) confirmedPlaybackStatuses.delete(oldest);
    }
    confirmedPlaybackStatuses.set(key, status);
};

// What this session's audio answer said for `song`, or null where no audio has been
// resolved for it yet in this session.
export const confirmedPlaybackStatusOf = (song: SongResult): PlaybackStatus | null => {
    const key = keyOf(song);
    return key === null ? null : confirmedPlaybackStatuses.get(key) ?? null;
};

// Empties the session record. Tests use it to start each case without a verdict; a fresh
// app session starts empty the same way.
export const clearConfirmedPlaybackStatuses = (): void => {
    confirmedPlaybackStatuses.clear();
};
