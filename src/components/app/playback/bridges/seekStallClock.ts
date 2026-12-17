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
// But `playing` may never come: a transient `waiting` inside the buffer, or a seek
// landing at the buffered edge that continues seamlessly as the download extends
// it, resumes with no fresh `playing`. Holding for it froze the lyrics until the
// expiry, which then recorded the whole (real) playback advance as drift and left
// the lyrics behind by up to the cap for good. So `correct` also takes an
// observation of the element (readyState, how much is buffered ahead, paused /
// seeking): while an anchor is pending, a clock that keeps advancing with data
// in hand - the position inside a buffered range the whole time since `seeked`,
// or data arriving ahead of it after the silence - is real playback, not the
// silent advance above (that one runs with nothing buffered at the position).
// Sustained for RESUME_CONFIRM_SEC of advance, it settles with the drift measured
// up to where the data was in hand (the `seeked` position, or the first reading
// with data ahead), never up to the confirming reading, so the playback during
// the confirmation is not recorded as drift. The confirmation wait is the price
// of telling the two advances apart: a genuine silent stall shorter than it is
// still settled by its `playing`, and one longer than it with data claimed ahead
// the whole time would settle early - bounded by the stall, where the freeze and
// the permanent lag it replaced were not. The expiry likewise settles on that
// measured drift when an observation shows data in hand, not on the raw advance.
// The buffered edge is the remaining hole in that proof: a `waiting` that lands
// after `seeked` clears the buffered-since-seeked mark, and a rebuffer never had
// one, so at the edge (nothing, or under the epsilon, buffered ahead) neither
// proof could start - the anchor froze the lyrics until the expiry, which then
// recorded the real playback as drift and left them behind for good. A position
// inside a buffered range with current data, advancing, is sounding by the same
// reasoning as the buffered-since-seeked proof, so it starts the same candidate,
// with the drift measured up to that first inside reading. A silent advance runs
// with nothing buffered at the position, so it still starts no candidate. An
// edge candidate must also show the buffer extending while it confirms — the
// buffered end moving forward, or the amount ahead holding up as the position
// advances, which is the same fact read the other way. A static buffered end
// with the clock running through it is the silent advance wearing the edge's
// clothes, and confirms nothing.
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
/** Advance with data in hand that proves playback resumed without a `playing` (see header). */
const RESUME_CONFIRM_SEC = 0.75;
/** Wall time the same proof must span, so a queued clock jump cannot fake it in one frame. */
const RESUME_CONFIRM_MS = 600;
/** HAVE_CURRENT_DATA: inside a buffered range at or past this, the position can sound. */
const READY_CURRENT_DATA = 2;
/** A frame-to-frame step back past this is a jump (loop wrap, a seek whose events are still queued). */
const JUMP_SEC = 2;

/** What the element itself says at a `correct` reading, for telling the two advances apart (header). */
export interface SeekStallObservation {
    readyState?: number;
    /** Seconds buffered past the position (0 when the position is outside every range). */
    bufferedAheadSec?: number;
    /** End of the buffered range holding the position, when there is one. */
    bufferedEndSec?: number | null;
    paused?: boolean;
    seeking?: boolean;
}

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
    noteSeeked: (src: string, timeSec: number, readyState: number, bufferedAheadSec?: number, bufferedEndSec?: number | null, nowMs?: number) => void;
    /** Sound is coming out again at element position `timeSec`: settle the measured drift. */
    notePlaying: (src: string, timeSec: number) => void;
    /** The position the listener is actually hearing, for an element reading of `timeSec`. */
    correct: (src: string, timeSec: number, nowMs?: number, observation?: SeekStallObservation) => number;
    /** A new source on the deck: nothing measured on the old one carries over. */
    reset: (src: string) => void;
    /** Whether an anchor is pending, so callers only read the element's ranges then. */
    hasPendingAnchor: () => boolean;
}

export const createSeekStallClock = (): SeekStallClock => {
    let src: string | null = null;
    let driftSec = 0;
    // A seek anchor is a song position (the element clock was set to it, wiping any drift
    // measured before); a waiting anchor is an element reading (drift already included).
    interface PendingAnchor {
        timeSec: number;
        seek: boolean;
        sinceMs: number;
        waitingSeen: boolean;
        /** Advance past the anchor when `seeked` fired, and whether the position was buffered then. */
        seekedAdvanceSec: number | null;
        seekedInsideBuffer: boolean;
        seekedAtMs: number;
        /**
         * Playback apparently resumed without `playing`: the drift to settle with (the
         * advance up to where data was in hand), and where the confirmation started.
         */
        resumeCandidate: {
            driftAdvanceSec: number;
            startAdvanceSec: number;
            sinceMs: number;
            /** Started at the buffered edge: confirmation needs the buffer to extend (header). */
            edgeStarted: boolean;
            startBufferedEndSec: number | null;
            startBufferedAheadSec: number;
            latestBufferedEndSec: number | null;
            latestBufferedAheadSec: number;
        } | null;
    }
    let pendingAnchor: PendingAnchor | null = null;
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
    const settleWithAdvance = (timeSec: number, advanceSec: number) => {
        if (pendingAnchor === null) return;
        const measuredSec = advanceSec > DRIFT_EPSILON_SEC
            ? Math.min(advanceSec, MAX_DRIFT_SEC)
            : 0;
        driftSec = pendingAnchor.seek ? measuredSec : driftSec + measuredSec;
        pendingAnchor = null;
        lastRawSec = timeSec;
    };
    const settle = (timeSec: number) => {
        if (pendingAnchor === null) return;
        settleWithAdvance(timeSec, timeSec - pendingAnchor.timeSec);
    };

    return {
        reset,
        hasPendingAnchor: () => pendingAnchor !== null,
        noteSeek: (nextSrc, timeSec, nowMs = Date.now()) => {
            ensureSrc(nextSrc);
            // A second seek during the same stall replaces the target the audio resumes
            // from, but inherits the stall being real: dropping `waitingSeen` here let
            // the second seek's `seeked` settle early exactly as the first one's would
            // have, leaving the silent advance after it uncorrected (header).
            pendingAnchor = {
                timeSec,
                seek: true,
                sinceMs: nowMs,
                waitingSeen: pendingAnchor?.waitingSeen ?? false,
                seekedAdvanceSec: null,
                seekedInsideBuffer: false,
                seekedAtMs: nowMs,
                resumeCandidate: null,
            };
            lastRawSec = timeSec;
        },
        noteWaiting: (nextSrc, timeSec, nowMs = Date.now()) => {
            ensureSrc(nextSrc);
            // `waiting` after a seek describes the same stall; the seek target stays the anchor,
            // and the stall is marked real so a later `seeked` cannot settle it early (header).
            if (pendingAnchor === null) {
                pendingAnchor = {
                    timeSec,
                    seek: false,
                    sinceMs: nowMs,
                    waitingSeen: true,
                    seekedAdvanceSec: null,
                    seekedInsideBuffer: false,
                    seekedAtMs: nowMs,
                    resumeCandidate: null,
                };
            } else {
                pendingAnchor.waitingSeen = true;
                // Stalled again: any resume proof gathered so far describes the stretch
                // before this silence, and the position being buffered at `seeked` no
                // longer says it stayed that way. Data in hand from here re-proves it.
                pendingAnchor.resumeCandidate = null;
                pendingAnchor.seekedInsideBuffer = false;
            }
        },
        noteSeeked: (nextSrc, timeSec, readyState, bufferedAheadSec, bufferedEndSec, nowMs = Date.now()) => {
            ensureSrc(nextSrc);
            if (pendingAnchor !== null) {
                // Where the seek landed, for the resume proof in `correct`: inside a
                // buffered range (even at its very edge, nothing ahead yet) the audio
                // can continue seamlessly from here with no `playing` to settle on.
                pendingAnchor.seekedAdvanceSec = timeSec - pendingAnchor.timeSec;
                pendingAnchor.seekedInsideBuffer = (bufferedAheadSec ?? 0) > 0
                    || (bufferedEndSec != null && bufferedEndSec >= timeSec - DRIFT_EPSILON_SEC);
                pendingAnchor.seekedAtMs = nowMs;
            }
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
        correct: (nextSrc, timeSec, nowMs = Date.now(), observation) => {
            ensureSrc(nextSrc);
            if (pendingAnchor !== null) {
                const advanceSec = timeSec - pendingAnchor.timeSec;
                // Playback resumed with no `playing` to settle on (header): a clock
                // advancing with data in hand is sounding, where the silent advance
                // runs with nothing buffered at the position.
                if (observation && !observation.paused && !observation.seeking) {
                    const bufferedAheadSec = observation.bufferedAheadSec ?? 0;
                    const insideBuffer = bufferedAheadSec > 0
                        || (observation.bufferedEndSec != null
                            && observation.bufferedEndSec >= timeSec - DRIFT_EPSILON_SEC);
                    const dataInHand = (observation.readyState ?? 0) >= READY_FUTURE_DATA
                        && bufferedAheadSec > BUFFERED_AHEAD_EPSILON_SEC;
                    if (pendingAnchor.resumeCandidate !== null && !insideBuffer) {
                        // Ran off the buffered range again: that proof is spent, and the
                        // position having been buffered at `seeked` says nothing now.
                        pendingAnchor.resumeCandidate = null;
                        pendingAnchor.seekedInsideBuffer = false;
                    }
                    if (pendingAnchor.resumeCandidate === null) {
                        const anchor = pendingAnchor;
                        const startCandidate = (driftAdvanceSec: number, sinceMs: number) => {
                            anchor.resumeCandidate = {
                                driftAdvanceSec,
                                startAdvanceSec: driftAdvanceSec,
                                sinceMs,
                                edgeStarted: bufferedAheadSec <= BUFFERED_AHEAD_EPSILON_SEC,
                                startBufferedEndSec: observation.bufferedEndSec ?? null,
                                startBufferedAheadSec: bufferedAheadSec,
                                latestBufferedEndSec: observation.bufferedEndSec ?? null,
                                latestBufferedAheadSec: bufferedAheadSec,
                            };
                        };
                        if (pendingAnchor.seekedInsideBuffer && insideBuffer
                            && (observation.readyState ?? 0) >= READY_CURRENT_DATA
                            && pendingAnchor.seekedAdvanceSec !== null) {
                            // Buffered since `seeked` and advancing: sounding from there,
                            // so the drift is only the advance up to `seeked`. At the
                            // buffered edge this holds while the download extends the
                            // range ahead of the position, however little is ahead.
                            startCandidate(pendingAnchor.seekedAdvanceSec, pendingAnchor.seekedAtMs);
                        } else if (dataInHand
                            || (insideBuffer
                                && (observation.readyState ?? 0) >= READY_CURRENT_DATA)) {
                            // Data arrived ahead of the position after the silence (or was
                            // there at a rebuffer): sounding from here at the earliest,
                            // so the advance up to this reading is the silent part. The
                            // inside-buffer arm is the buffered edge: a `waiting` after
                            // `seeked` cleared the mark above and a rebuffer never had
                            // one, and with under the epsilon ahead the data-in-hand
                            // proof could never start (see header).
                            startCandidate(advanceSec, nowMs);
                        }
                    }
                    const candidate = pendingAnchor.resumeCandidate;
                    if (candidate !== null) {
                        candidate.latestBufferedEndSec = observation.bufferedEndSec ?? candidate.latestBufferedEndSec;
                        candidate.latestBufferedAheadSec = bufferedAheadSec;
                        // The edge proof needs the buffer extending under the advance:
                        // its end moved forward, or what is ahead held up while the
                        // position moved (only a moving end can do that). A static
                        // end confirms nothing, however far the clock ran.
                        const bufferExtended = !candidate.edgeStarted
                            || (candidate.startBufferedEndSec !== null
                                && candidate.latestBufferedEndSec !== null
                                && candidate.latestBufferedEndSec
                                    > candidate.startBufferedEndSec + BUFFERED_AHEAD_EPSILON_SEC)
                            || (candidate.startBufferedEndSec === null
                                && candidate.latestBufferedAheadSec
                                    >= candidate.startBufferedAheadSec - DRIFT_EPSILON_SEC);
                        if (bufferExtended
                            && advanceSec - candidate.startAdvanceSec >= RESUME_CONFIRM_SEC
                            && nowMs - candidate.sinceMs >= RESUME_CONFIRM_MS) {
                            settleWithAdvance(timeSec, candidate.driftAdvanceSec);
                        }
                    }
                }
            }
            if (pendingAnchor !== null) {
                const expired = timeSec - pendingAnchor.timeSec > MAX_DRIFT_SEC
                    || nowMs - pendingAnchor.sinceMs > PENDING_TIMEOUT_MS;
                if (!expired) {
                    // Silent fetch in progress: the heard position stands at the anchor.
                    return Math.max(0, pendingAnchor.seek ? pendingAnchor.timeSec : pendingAnchor.timeSec - driftSec);
                }
                // Expired (see header): settle with the capped advance, so the corrected
                // clock continues from the anchor rather than jumping to the raw reading.
                // Where an observation showed data in hand, the advance past it was real
                // playback, not silence: settle on the measured drift instead, or the
                // lyrics would sit behind by the whole expiry for good.
                if (pendingAnchor.resumeCandidate !== null) {
                    settleWithAdvance(timeSec, pendingAnchor.resumeCandidate.driftAdvanceSec);
                } else {
                    settle(timeSec);
                }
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
export interface SeekStallDeck {
    currentSrc: string;
    currentTime: number;
    readyState?: number;
    paused?: boolean;
    seeking?: boolean;
    buffered?: { length: number; start: (index: number) => number; end: (index: number) => number };
}

/**
 * How much data is buffered past the deck's position, and the end of the range
 * holding it: a position outside every range has nothing ahead of it, whatever
 * readyState claims. Undefined where the ranges cannot be read at all.
 */
export const bufferedObservationOf = (
    deck: SeekStallDeck,
): { bufferedAheadSec: number; bufferedEndSec: number | null } | undefined => {
    if (!deck.buffered) return undefined;
    try {
        for (let i = 0; i < deck.buffered.length; i += 1) {
            if (deck.buffered.start(i) <= deck.currentTime && deck.currentTime <= deck.buffered.end(i)) {
                return { bufferedAheadSec: deck.buffered.end(i) - deck.currentTime, bufferedEndSec: deck.buffered.end(i) };
            }
        }
        return { bufferedAheadSec: 0, bufferedEndSec: null };
    } catch {
        return undefined;
    }
};

export interface SeekStallClockRegistry {
    /** The clock belonging to this deck element, created on first sight of it. */
    forDeck: (deck: object) => SeekStallClock;
    /** This deck's corrected position, for the writers that read the element directly. */
    correctDeck: (deck: SeekStallDeck) => number;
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
        correctDeck: (deck) => {
            const clock = forDeck(deck);
            // The frame loop reads this every frame; the element's buffered ranges
            // are only worth reading while an anchor is pending on them.
            if (!clock.hasPendingAnchor()) return clock.correct(deck.currentSrc, deck.currentTime);
            return clock.correct(deck.currentSrc, deck.currentTime, Date.now(), {
                readyState: deck.readyState,
                paused: deck.paused,
                seeking: deck.seeking,
                ...bufferedObservationOf(deck),
            });
        },
    };
};
