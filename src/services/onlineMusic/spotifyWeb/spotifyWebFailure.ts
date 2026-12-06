import { OnlineProviderError } from '../../../types/onlineMusic';
import type { OnlineFailureDetail, OnlineFailureOperation } from '../../../types/onlineMusic';
import { SPOTIFY_WEB_NEEDS_CLIENT_ID } from './spotifyWebAuth';
import { SPOTIFY_WEB_SIGNED_OUT } from './spotifyWebTransport';

// src/services/onlineMusic/spotifyWeb/spotifyWebFailure.ts
// What a Spotify Web request for a song or a collection that failed hands to the shared
// rules (services/onlineMusic/failure/). What Spotify's answers mean is said here only.
// The browser talks to `api.spotify.com` directly (route B), so the HTTP sentences below
// are the meanings of the live API's answers, kept here so the mapping is written once
// and not invented per call site.

// No Client ID is configured: Spotify Web cannot be used here at all.
const NEEDS_CLIENT_ID = SPOTIFY_WEB_NEEDS_CLIENT_ID;
// An account request made with no session at all.
const SIGNED_OUT = SPOTIFY_WEB_SIGNED_OUT;

export const describeSpotifyWebFailure = (_operation: OnlineFailureOperation, error: unknown): OnlineFailureDetail | null => {
    if (!(error instanceof OnlineProviderError) || error.providerId !== 'spotifyWeb') return null;
    // No Client ID is configured: Spotify Web cannot be used here at all.
    if (error.message === NEEDS_CLIENT_ID) return { case: 'not-configured' };
    // Nobody is signed in: say "sign in to play", not "the sign-in ran out".
    if (error.code === 'auth-required' && error.message === SIGNED_OUT) return { signedOut: true };
    // The signed-in account has no Premium: full tracks will not play for it.
    if (error.code === 'subscription-required') return { case: 'subscription-required', likelyCause: 'subscription' };
    // A status outside 2xx: "Spotify Web HTTP 503" (429 comes as unavailable, 401 as
    // auth-required, 403 as invalid-response / not-registered / subscription-required).
    // The sentence may carry what came back after the status (the upstream's own message, or
    // a body preview where the answer was not JSON), so only the prefix is read here.
    const status = /^Spotify Web HTTP (\d{3})/.exec(error.message)?.[1];
    if (status) return { httpStatus: Number(status) };
    return null;
};
