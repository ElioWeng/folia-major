import { OnlineProviderError } from '../../../types/onlineMusic';
import type { OnlineFailureDetail, OnlineFailureOperation } from '../../../types/onlineMusic';

// src/services/onlineMusic/soda-web/sodaWebFailure.ts
// What a Soda Web request for a song's audio or a collection's tracks that failed hands to the shared
// rules (services/onlineMusic/failure/). What the backend's errors mean is said here only.
// No backend is deployed yet, so the only failure that can actually occur now is the
// missing one; the protected-audio and HTTP sentences below are the meanings the
// backend's answers will carry once one is configured, kept here so the mapping is
// written once and not invented per call site.

// The backend has not been deployed: every request fails here before any network is touched.
// Kept as a literal on purpose: the transport imports the other two sentences from this file,
// so importing its NEEDS_BACKEND here would make the two modules circular and read undefined.
const NEEDS_BACKEND = 'Soda Web needs a backend';
// The service gave only encrypted audio, which Folia does not decrypt.
export const SODA_WEB_PROTECTED_ONLY = 'Soda Web returned protected audio only; decryption is disabled';
// An account request made with no session at all.
export const SODA_WEB_SIGNED_OUT = 'Sign in to Soda Web first';
const PROTECTED_ONLY = SODA_WEB_PROTECTED_ONLY;
const SIGNED_OUT = SODA_WEB_SIGNED_OUT;

export const describeSodaWebFailure = (_operation: OnlineFailureOperation, error: unknown): OnlineFailureDetail | null => {
    if (!(error instanceof OnlineProviderError) || error.providerId !== 'soda-web') return null;
    // No backend is deployed: Soda Web cannot be used here at all.
    if (error.message === NEEDS_BACKEND) return { case: 'not-configured' };
    // Nobody is signed in: say "sign in to play", not "the sign-in ran out".
    if (error.code === 'auth-required' && error.message === SIGNED_OUT) return { signedOut: true };
    // Only encrypted audio came back: there is no address Folia can play, and asking again gives the same.
    if (error.code === 'unsupported' && error.message === PROTECTED_ONLY) return { case: 'no-audio' };
    // A status outside 2xx: "Soda Web HTTP 503" (429 comes as unavailable, 401/403 as auth-required).
    const status = /^Soda Web HTTP (\d{3})$/.exec(error.message)?.[1];
    if (status) return { httpStatus: Number(status) };
    return null;
};
