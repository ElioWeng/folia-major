// src/components/app/playback/bridges/seekStallClock.ts
// The deck clock, corrected for the time it may run while nothing is sounding.
//
// A seek into an unbuffered stretch (the aggregate full-track address is a remote
// MP3, so dragging the bar backwards can land outside the buffer) fires `seeking`
// and `waiting` while the browser fetches that stretch. The working hypothesis -
// not yet verified on a real device - is that on iOS Safari the element's
// `currentTime` keeps advancing through that silence while the audio itself
// resumes from the seek target once it arrives, leaving a lyric clock read
// straight off the element ahead of the song by however long the fetch took.
// That root cause is assumed, not proven: what this tracker does is measure the
// element clock's advance across a stall and subtract it, on the assumption the
// audio resumes from the anchor. If a browser instead freezes its clock during
// the stall, the measured advance is ~nothing and nothing is corrected; if the
// audio in fact resumes at the element's advanced position, this correction
// would put the lyrics behind by the measured advance. Real-device verification
// is still outstanding either way. The same measurement covers a mid-song
// rebuffer (`waiting` without a seek).
//
// Settlement does not wait for `playing` alone: a seek that lands in the buffer
// and a single-track loop wrap can fire `seeking` -> `seeked` with no `waiting`
// and no fresh `playing`, and a pending anchor held past those would freeze the
// lyric clock at the target. So `seeked` settles too, but only when nothing says
// a fetch is still silent: the element has future data (readyState >=
// HAVE_FUTURE_DATA), some of it buffered ahead of the position, and no `waiting`
// has fired for this stall. That last condition is the one that bites on a real
// device (reported 2026-12-17, lyrics still fast after a backward seek): the
// order seeking -> waiting -> seeked -> playing, with readyState never dropping
// below HAVE_FUTURE_DATA, settled the anchor at `seeked` with ~no advance
// measured, and the silent advance after it was never corrected - `playing`
// found no anchor left to settle. A `waiting` already seen means the stall is
// real, so only `playing` (or the expiry below) settles it.
//
// A pending anchor also cannot hold forever. It expires after
// PENDING_TIMEOUT_MS of wall time, or once the element clock has advanced
// MAX_DRIFT_SEC past the anchor, whichever comes first, settling with the
// measured advance capped at MAX_DRIFT_SEC so the corrected clock continues
// from the anchor instead of cliff-jumping to the raw position. Coordination
// with the stall watchdog (useAudioStallWatchdog.ts): it polls only the active
// deck and fires after 10 s (started) / 15 s (not started) with no progress in
// clock or buffer, handing the deck to recovery, whose reload resets this
// tracker via `loadedmetadata` or a source change. But a clock advancing
// through silence reads as progress to that watchdog, so it may never fire for
// exactly the stalls measured here - the expiry above is what ends the hold in
// that case. The cost, stated plainly: a genuine silent fetch longer than the
// cap releases the hold early and caps the correction, so the lyrics can sit
// ahead by the excess; that is bounded, where holding forever or dropping the
// whole correction at once was not.

/** Advance below this is event-delivery jitter, not drift worth correcting. */
const DRIFT_EPSILON_SEC = 0.05;
/** Cap on the silent advance corrected for one stall; past it the hold expires (see header). */
const MAX_DRIFT_SEC = 12;
/** Wall-clock limit on a pending anchor, between the watchdog's 10 s / 15 s waits. */
const PENDING_TIMEOUT_MS = 12_000;
/** HAVE_FUTURE_DATA: a `seeked` at or past this readyState can settle the anchor. */
const READY_FUTURE_DATA = 3;
/** Buffered data past the position below this is a range edge, not data in hand. */
const BUFFERED_AHEAD_EPSILON_SEC = 0.25;
/** A frame-to-frame step back past this is a jump (loop wrap, a seek whose events are still queued). */
const JUMP_SEC = 2;

export interface SeekStallClock {
    /** A seek was asked for: the audio resumes from `timeSec`, whatever the clock does meanwhile. */
    noteSeek: (src: string, timeSec: number, nowMs?: number) => void;
    /** Playback stalled without a seek (rebuffer): the audio resumes from `timeSec`. */
    noteWaiting: (src: string, timeSec: number, nowMs?: number) => void;
    /**
     * The seek finished at element position `timeSec`. Settles the anchor only when
     * future data is in hand (`readyState`, and `bufferedAheadSec` of it buffered
     * past the position when the caller can read the ranges) and no `waiting` has
     * fired for this stall; still fetching, the anchor stays pending for `playing`
     * (or the expiry in `correct`).
     */
    noteSeeked: (src: string, timeSec: number, readyState: number, bufferedAheadSec?: number) => void;
    /** Sound is coming out again at element position `timeSec`: settle the measured drift. */
    notePlaying: (src: string, timeSec: number) => void;
    /** The position the listener is actually hearing, for an element reading of `timeSec`. */
    correct: (src: string, timeSec: number, nowMs?: number) => number;
    /** A new source on the deck: nothing measured on the old one carries over. */
    reset: (src: string) => void;
}

export const createSeekStallClock = (): SeekStallClock => {
    let src: string | null = null;
    let driftSec = 0;
    // A seek anchor is a song position (the element clock was set to it, wiping any drift
    // measured before); a waiting anchor is an element reading (drift already included).
    let pendingAnchor: { timeSec: number; seek: boolean; sinceMs: number; waitingSeen: boolean } | null = null;
    let lastRawSec: number | null = null;

    const reset = (nextSrc: string) => {
        src = nextSrc;
        driftSec = 0;
        pendingAnchor = null;
        lastRawSec = null;
    };
    const ensureSrc = (nextSrc: string) => {
        if (nextSrc !== src) reset(nextSrc);
    };
    // Settle a pending anchor against the element reading `timeSec`: the advance past
    // the anchor, capped, becomes the drift. A seek re-based the element clock on the
    // song position, so its measured advance is the whole drift now; a rebuffer adds
    // to the drift already there.
    const settle = (timeSec: number) => {
        if (pendingAnchor === null) return;
        const advanceSec = timeSec - pendingAnchor.timeSec;
        const measuredSec = advanceSec > DRIFT_EPSILON_SEC
            ? Math.min(advanceSec, MAX_DRIFT_SEC)
            : 0;
        driftSec = pendingAnchor.seek ? measuredSec : driftSec + measuredSec;
        pendingAnchor = null;
        lastRawSec = timeSec;
    };

    return {
        reset,
        noteSeek: (nextSrc, timeSec, nowMs = Date.now()) => {
            ensureSrc(nextSrc);
            // A second seek during the same stall replaces the target the audio resumes from.
            pendingAnchor = { timeSec, seek: true, sinceMs: nowMs, waitingSeen: false };
            lastRawSec = timeSec;
        },
        noteWaiting: (nextSrc, timeSec, nowMs = Date.now()) => {
            ensureSrc(nextSrc);
            // `waiting` after a seek describes the same stall; the seek target stays the anchor,
            // and the stall is marked real so a later `seeked` cannot settle it early (header).
            if (pendingAnchor === null) pendingAnchor = { timeSec, seek: false, sinceMs: nowMs, waitingSeen: true };
            else pendingAnchor.waitingSeen = true;
        },
        noteSeeked: (nextSrc, timeSec, readyState, bufferedAheadSec) => {
            ensureSrc(nextSrc);
            // Buffered seek / loop wrap: no `playing` may follow, so settle here - but
            // only when nothing says a fetch is still silent. A `waiting` already seen
            // for this stall, a readyState short of future data, or no data buffered
            // ahead of the position all mean the silence may still be running, and
            // settling now would measure ~no advance and leave the rest uncorrected;
            // `playing` settles instead.
            const dataInHand = readyState >= READY_FUTURE_DATA
                && (bufferedAheadSec === undefined || bufferedAheadSec > BUFFERED_AHEAD_EPSILON_SEC);
            if (dataInHand && !pendingAnchor?.waitingSeen) settle(timeSec);
        },
        notePlaying: (nextSrc, timeSec) => {
            ensureSrc(nextSrc);
            settle(timeSec);
            lastRawSec = timeSec;
        },
        correct: (nextSrc, timeSec, nowMs = Date.now()) => {
            ensureSrc(nextSrc);
            if (pendingAnchor !== null) {
                const expired = timeSec - pendingAnchor.timeSec > MAX_DRIFT_SEC
                    || nowMs - pendingAnchor.sinceMs > PENDING_TIMEOUT_MS;
                if (!expired) {
                    // Silent fetch in progress: the heard position stands at the anchor.
                    return Math.max(0, pendingAnchor.seek ? pendingAnchor.timeSec : pendingAnchor.timeSec - driftSec);
                }
                // Expired (see header): settle with the capped advance, so the corrected
                // clock continues from the anchor rather than jumping to the raw reading.
                settle(timeSec);
            }
            if (lastRawSec !== null && timeSec < lastRawSec - JUMP_SEC) {
                // A loop wrap (no seek events) or a backward seek read before its `seeking`
                // event: the drift measured on the stretch before the jump does not describe
                // the one after it. A forward jump needs no reset here - a seek's own events
                // re-anchor and re-measure, and a long-hidden window resumes with one.
                driftSec = 0;
            }
            lastRawSec = timeSec;
            return Math.max(0, timeSec - driftSec);
        },
    };
};

/**
 * One stall clock per deck element. Keying by element, not by source: during an
 * automix blend the incoming deck can hold the same source as the outgoing one
 * (the same track again), and a source-keyed tracker would hand the outgoing
 * deck's measured drift - or its still-pending anchor - to the incoming deck.
 * The warm deck's own seek/waiting/playing events are fed to its clock before it
 * ever becomes the display deck, so a stall on the way in is measured too.
 */
export interface SeekStallClockRegistry {
    /** The clock belonging to this deck element, created on first sight of it. */
    forDeck: (deck: object) => SeekStallClock;
    /** This deck's corrected position, for the writers that read the element directly. */
    correctDeck: (deck: { currentSrc: string; currentTime: number }) => number;
}

export const createSeekStallClockRegistry = (): SeekStallClockRegistry => {
    const clocks = new WeakMap<object, SeekStallClock>();
    const forDeck = (deck: object): SeekStallClock => {
        let clock = clocks.get(deck);
        if (!clock) {
            clock = createSeekStallClock();
            clocks.set(deck, clock);
        }
        return clock;
    };
    return {
        forDeck,
        correctDeck: deck => forDeck(deck).correct(deck.currentSrc, deck.currentTime),
    };
};
