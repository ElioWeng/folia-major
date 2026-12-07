import { useOnlineProviderAccountStore } from '../../stores/useOnlineProviderAccountStore';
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
// The record is keyed by the song's identity and the account the audio answer was given
// to, not the song object: any row showing the same song under the same account in this
// session reads the same verdict. It lives in memory only, for this session: it is never
// written onto the song, never persisted, and a fresh session starts empty. The next audio
// answer for the song under the same account re-notes it, and a changed account starts
// without a verdict — one successful playback never permanently reclassifies the song for
// anyone, and a verdict noted anonymously never labels the song for a signed-in member.
// There is no region state in the app to key on: a region or VPN change is picked up the
// same way, by the next audio answer re-noting the verdict for the song.

// How many songs keep a session verdict before the oldest is forgotten.
const CONFIRMED_PLAYBACK_STATUS_LIMIT = 500;

const confirmedPlaybackStatuses = new Map<string, PlaybackStatus>();

// The account the verdict belongs to: the user id of the account signed in to this song's
// provider now, or 'anonymous' where none is. Keyed in, not cleared on sign-in or sign-out:
// no single account-change path covers every provider's login, and a verdict noted under
// one account must simply not apply under another.
const keyOf = (song: SongResult): string | null => {
    const sourceRef = song.sourceRef;
    if (sourceRef?.kind !== 'online') return null;
    // The record holds an entry only for a provider whose account was read, so the lookup
    // is guarded by `in`: an unlisted provider has no account, and its verdicts are anonymous.
    const accounts = useOnlineProviderAccountStore.getState().accounts;
    const accountId = sourceRef.providerId in accounts ? accounts[sourceRef.providerId].user?.id : undefined;
    return `${sourceRef.providerId}:${sourceRef.mediaId}:${accountId ?? 'anonymous'}`;
};

// Records what the audio answer for `song` said, for this session only.
export const noteConfirmedPlaybackStatus = (song: SongResult, status: PlaybackStatus): void => {
    const key = keyOf(song);
    if (!key) return;
    if (!confirmedPlaybackStatuses.has(key) && confirmedPlaybackStatuses.size >= CONFIRMED_PLAYBACK_STATUS_LIMIT) {
        const oldest = confirmedPlaybackStatuses.keys().next().value;
        if (oldest !== undefined) confirmedPlaybackStatuses.delete(oldest);
    }
    if (confirmedPlaybackStatuses.get(key) === status) return;
    confirmedPlaybackStatuses.set(key, status);
    notifyConfirmedPlaybackStatusListeners();
};

// Listeners are told whenever a verdict is recorded (or the record is cleared), so a
// mounted row can re-read the tag it shows: the record is a plain Map with no store
// behind it, and without this a row keeps the tag it computed before the verdict
// existed until a fresh search re-mounts it.
const confirmedPlaybackStatusListeners = new Set<() => void>();

const notifyConfirmedPlaybackStatusListeners = (): void => {
    // One listener throwing must not silence the rest, nor throw back into the
    // provider audio path that recorded the verdict: each is told on its own.
    confirmedPlaybackStatusListeners.forEach(listener => {
        try {
            listener();
        } catch (error) {
            console.warn('[PlaybackStatus] A playback-status listener failed', error);
        }
    });
};

/** Calls `listener` whenever a verdict is recorded or the record is cleared. Returns an unsubscribe function. */
export const subscribeConfirmedPlaybackStatus = (listener: () => void): (() => void) => {
    confirmedPlaybackStatusListeners.add(listener);
    return () => { confirmedPlaybackStatusListeners.delete(listener); };
};

// What this session's audio answer said for `song` under the account signed in now, or
// null where no audio has been resolved for it yet under that account in this session.
export const confirmedPlaybackStatusOf = (song: SongResult): PlaybackStatus | null => {
    const key = keyOf(song);
    return key === null ? null : confirmedPlaybackStatuses.get(key) ?? null;
};

// Empties the session record. Tests use it to start each case without a verdict; a fresh
// app session starts empty the same way.
export const clearConfirmedPlaybackStatuses = (): void => {
    if (confirmedPlaybackStatuses.size === 0) return;
    confirmedPlaybackStatuses.clear();
    notifyConfirmedPlaybackStatusListeners();
};
