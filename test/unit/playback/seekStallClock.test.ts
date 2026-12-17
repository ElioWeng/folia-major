import { describe, expect, it } from 'vitest';
import { createSeekStallClock, createSeekStallClockRegistry } from '@/components/app/playback/bridges/seekStallClock';

// The element clock running through a silent seek fetch (iOS Safari on a remote
// full-track address): the corrected position stands at the seek target while the
// fetch lasts and stays behind the element clock by the measured advance after it,
// so the lyrics do not sit ahead of the song for the rest of the track.
describe('seek stall clock', () => {
    const src = 'https://audio.test/full-track.mp3';

    it('holds at the seek target during the fetch, then subtracts the measured advance', () => {
        const clock = createSeekStallClock();
        expect(clock.correct(src, 50)).toBe(50);
        // Dragged back to 40; the fetch takes 0.6 s of element-clock time.
        clock.noteSeek(src, 40);
        clock.noteWaiting(src, 40);
        expect(clock.correct(src, 40.3)).toBe(40);
        expect(clock.correct(src, 40.6)).toBe(40);
        clock.notePlaying(src, 40.6);
        // One second of audio later the element reads 41.6; the listener hears 41.
        expect(clock.correct(src, 41.6)).toBeCloseTo(41, 6);
        expect(clock.correct(src, 60.6)).toBeCloseTo(60, 6);
    });

    it('corrects nothing when the seek lands in the buffer', () => {
        const clock = createSeekStallClock();
        clock.correct(src, 50);
        clock.noteSeek(src, 40);
        clock.notePlaying(src, 40.02);
        expect(clock.correct(src, 41)).toBe(41);
    });

    it('measures a mid-song rebuffer the same way', () => {
        const clock = createSeekStallClock();
        clock.correct(src, 50);
        clock.noteWaiting(src, 50);
        expect(clock.correct(src, 50.8)).toBe(50);
        clock.notePlaying(src, 50.8);
        expect(clock.correct(src, 52.8)).toBeCloseTo(52, 6);
    });

    it('re-bases on a later seek and re-anchors on a second seek during one stall', () => {
        const clock = createSeekStallClock();
        clock.noteSeek(src, 40);
        clock.notePlaying(src, 40.5);
        expect(clock.correct(src, 41.5)).toBeCloseTo(41, 6);
        // A later seek re-bases the element clock on the song position: the target is
        // shown as-is during its fetch, and only this fetch's advance is corrected after.
        clock.noteSeek(src, 20);
        clock.noteSeek(src, 10);
        expect(clock.correct(src, 10.4)).toBe(10);
        clock.notePlaying(src, 10.4);
        expect(clock.correct(src, 12.4)).toBeCloseTo(12, 6);
    });

    it('drops the measured drift on a loop wrap and on a new source', () => {
        const clock = createSeekStallClock();
        clock.noteSeek(src, 40);
        clock.notePlaying(src, 40.6);
        expect(clock.correct(src, 41.6)).toBeCloseTo(41, 6);
        // Wrapped to the top: the old stretch's drift does not describe this one.
        expect(clock.correct(src, 0.2)).toBeCloseTo(0.2, 6);
        clock.noteSeek(src, 30);
        clock.notePlaying(src, 30.6);
        expect(clock.correct('https://audio.test/other.mp3', 5)).toBe(5);
    });

    it('settles a buffered seek on seeked, with no waiting and no playing after it', () => {
        const clock = createSeekStallClock();
        clock.correct(src, 50);
        // The real event order for a seek inside the buffer while already playing:
        // seeking -> seeked (future data in hand), and no fresh `playing` follows.
        clock.noteSeek(src, 40);
        clock.noteSeeked(src, 40.02, 4);
        // The clock runs on from the target; a pending anchor would freeze it at 40.
        expect(clock.correct(src, 41)).toBe(41);
        expect(clock.correct(src, 42)).toBe(42);
    });

    it('settles a single-track loop wrap on seeked, clearing the drift from before it', () => {
        const clock = createSeekStallClock();
        clock.noteSeek(src, 40);
        clock.notePlaying(src, 40.6);
        expect(clock.correct(src, 179.6)).toBeCloseTo(179, 6);
        // Native loop: seeking -> seeked back at the top, no `playing` after it.
        clock.noteSeek(src, 0);
        clock.noteSeeked(src, 0.02, 4);
        expect(clock.correct(src, 1)).toBe(1);
        expect(clock.correct(src, 2)).toBe(2);
    });

    it('does not settle on seeked after waiting, even with future data claimed', () => {
        const clock = createSeekStallClock();
        clock.correct(src, 120);
        // The device order behind "lyrics still fast after a backward seek":
        // seeking -> waiting -> seeked (readyState never dropped) -> playing.
        // Settling at seeked measured ~no advance and left the silent fetch
        // after it uncorrected; the anchor must hold for `playing`.
        clock.noteSeek(src, 40);
        clock.noteWaiting(src, 40);
        clock.noteSeeked(src, 40.05, 4, 30);
        expect(clock.correct(src, 40.6)).toBe(40);
        clock.notePlaying(src, 40.6);
        expect(clock.correct(src, 41.6)).toBeCloseTo(41, 6);
    });

    it('does not settle on seeked with nothing buffered ahead of the position', () => {
        const clock = createSeekStallClock();
        clock.correct(src, 120);
        // readyState claims future data, but the ranges hold nothing past the
        // seek target: the fetch is still silent and `playing` settles.
        clock.noteSeek(src, 40);
        clock.noteSeeked(src, 40.05, 4, 0);
        expect(clock.correct(src, 40.6)).toBe(40);
        clock.notePlaying(src, 40.6);
        expect(clock.correct(src, 41.6)).toBeCloseTo(41, 6);
    });

    it('settles without playing when a transient waiting inside the buffer resumes on its own', () => {
        const clock = createSeekStallClock();
        clock.correct(src, 120, 0);
        // seeking -> waiting -> seeked with plenty buffered, then the audio simply
        // continues: no `playing` ever fires. Holding for it froze the lyrics for
        // the whole expiry and then recorded the real playback as drift.
        clock.noteSeek(src, 40, 0);
        clock.noteWaiting(src, 40, 0);
        clock.noteSeeked(src, 40.05, 4, 30, 70.05, 50);
        const sounding = { readyState: 4, bufferedAheadSec: 29.5, bufferedEndSec: 70.05 };
        // Not yet proven: a short silent stall is still settled by its `playing`.
        expect(clock.correct(src, 40.5, 500, sounding)).toBe(40);
        // Sustained advance with data in hand settles on the advance up to `seeked`
        // alone; the playback since is heard, not drift.
        expect(clock.correct(src, 41, 1000, sounding)).toBe(41);
        expect(clock.correct(src, 42, 2000, sounding)).toBe(42);
    });

    it('settles without playing at the buffered edge, where little is ahead of the position', () => {
        const clock = createSeekStallClock();
        clock.correct(src, 120, 0);
        // The seek lands at the edge of the buffer (0.1 s ahead, under the settle
        // epsilon) and continues seamlessly as the download extends the range:
        // no `waiting`, no `playing`, and `seeked` alone must not settle it.
        clock.noteSeek(src, 40, 0);
        clock.noteSeeked(src, 40.02, 4, 0.1, 40.12, 20);
        expect(clock.correct(src, 40.4, 400, { readyState: 4, bufferedAheadSec: 0.15, bufferedEndSec: 40.55 })).toBe(40);
        expect(clock.correct(src, 41, 1000, { readyState: 4, bufferedAheadSec: 0.4, bufferedEndSec: 41.4 })).toBe(41);
        expect(clock.correct(src, 42, 2000, { readyState: 4, bufferedAheadSec: 1.4, bufferedEndSec: 43.4 })).toBe(42);
    });

    it('settles without playing when waiting lands after seeked at the buffered edge', () => {
        const clock = createSeekStallClock();
        clock.correct(src, 120, 0);
        // seeking -> seeked at the edge (0.1 s ahead) -> waiting -> the download
        // extends the range and the audio continues seamlessly: no `playing`.
        // The waiting clears the buffered-since-seeked mark, and with under the
        // epsilon ahead the data-in-hand proof could never start, so the anchor
        // froze the lyrics until the expiry and then left them behind.
        clock.noteSeek(src, 40, 0);
        clock.noteSeeked(src, 40.02, 4, 0.1, 40.12, 20);
        clock.noteWaiting(src, 40.05, 50);
        const edge = (timeSec: number) => ({
            readyState: 3, bufferedAheadSec: 0.1, bufferedEndSec: timeSec + 0.1,
        });
        expect(clock.correct(src, 40.4, 400, edge(40.4))).toBe(40);
        // Sustained advance inside the buffer settles on the advance up to the
        // first inside reading (0.4 s), not the whole advance since the seek.
        expect(clock.correct(src, 41.2, 1200, edge(41.2))).toBeCloseTo(40.8, 6);
        expect(clock.correct(src, 42.2, 2200, edge(42.2))).toBeCloseTo(41.8, 6);
    });

    it('settles without playing when a rebuffer waits at the buffered edge', () => {
        const clock = createSeekStallClock();
        clock.correct(src, 50, 0);
        // Mid-song rebuffer at the edge: no seek, so no buffered-since-seeked
        // mark ever existed, and little is buffered ahead while the download
        // keeps pace. Same freeze-then-lag as the seek case.
        clock.noteWaiting(src, 50, 0);
        const edge = (timeSec: number) => ({
            readyState: 2, bufferedAheadSec: 0.05, bufferedEndSec: timeSec + 0.05,
        });
        expect(clock.correct(src, 50.3, 300, edge(50.3))).toBe(50);
        expect(clock.correct(src, 51.1, 1100, edge(51.1))).toBeCloseTo(50.8, 6);
        expect(clock.correct(src, 52.1, 2100, edge(52.1))).toBeCloseTo(51.8, 6);
    });

    it('does not settle at the buffered edge while the buffered end stands still', () => {
        const clock = createSeekStallClock();
        clock.correct(src, 50, 0);
        clock.noteWaiting(src, 50, 0);
        // The clock runs through a static buffered end: the amount ahead is
        // claimed again at each reading, but the end never moves, so nothing
        // proves the download is extending under the advance. No settle.
        const statik = { readyState: 3, bufferedAheadSec: 0.05, bufferedEndSec: 50.35 };
        expect(clock.correct(src, 50.3, 300, statik)).toBe(50);
        expect(clock.correct(src, 51.1, 1100, statik)).toBe(50);
        expect(clock.correct(src, 52.1, 2100, statik)).toBe(50);
        // Once the end actually extends past where the candidate started, the
        // same sustained advance settles on the first inside reading (0.3 s).
        expect(clock.correct(src, 52.1, 2200, {
            readyState: 3, bufferedAheadSec: 0.05, bufferedEndSec: 52.15,
        })).toBeCloseTo(51.8, 6);
    });

    it('still holds while the position is outside every buffered range', () => {
        const clock = createSeekStallClock();
        clock.correct(src, 50, 0);
        clock.noteWaiting(src, 50, 0);
        // The silent advance: nothing buffered at the position, however long
        // the clock runs. No candidate starts; `playing` settles it.
        const silent = { readyState: 4, bufferedAheadSec: 0, bufferedEndSec: null };
        expect(clock.correct(src, 51, 1000, silent)).toBe(50);
        expect(clock.correct(src, 52, 2000, silent)).toBe(50);
        clock.notePlaying(src, 52);
        expect(clock.correct(src, 53, 3000, silent)).toBeCloseTo(51, 6);
    });

    it('measures the silent advance up to the data arriving, then settles without playing', () => {
        const clock = createSeekStallClock();
        clock.correct(src, 120, 0);
        // A real fetch: nothing buffered at the position while the clock runs
        // silently to 41, then the data lands ahead of it and the audio resumes
        // from the target with no `playing`.
        clock.noteSeek(src, 40, 0);
        clock.noteWaiting(src, 40, 0);
        clock.noteSeeked(src, 40.05, 4, 0, null, 50);
        const silent = { readyState: 4, bufferedAheadSec: 0, bufferedEndSec: null };
        expect(clock.correct(src, 40.6, 600, silent)).toBe(40);
        expect(clock.correct(src, 41, 1000, silent)).toBe(40);
        const arrived = { readyState: 4, bufferedAheadSec: 9, bufferedEndSec: 50 };
        expect(clock.correct(src, 41, 1000, arrived)).toBe(40);
        // Confirmed sounding: drift is the 1 s of silence, not the advance since.
        expect(clock.correct(src, 41.8, 1800, arrived)).toBeCloseTo(40.8, 6);
        expect(clock.correct(src, 42.8, 2800, arrived)).toBeCloseTo(41.8, 6);
    });

    it('does not record real playback as drift when the expiry finds data in hand', () => {
        const clock = createSeekStallClock();
        clock.noteSeek(src, 40, 0);
        clock.noteWaiting(src, 40, 0);
        clock.noteSeeked(src, 40.05, 4, 30, 70.05, 50);
        // No reading until past the expiry (a hidden window, say), but the seek
        // landed in the buffer and the position is still in it: the 12.5 s since
        // was playback, so the corrected clock stands there, not back at 40.5.
        const sounding = { readyState: 4, bufferedAheadSec: 17.55, bufferedEndSec: 70.05 };
        expect(clock.correct(src, 52.5, 12_500, sounding)).toBe(52.5);
    });

    it('keeps the waiting mark across a second seek during the same stall', () => {
        const clock = createSeekStallClock();
        clock.correct(src, 120);
        // The first seek stalls for real; dragged again mid-stall, the second
        // seek's `seeked` must not settle early just because the mark was reset
        // with the anchor - that was the original fast-lyrics bug, one seek later.
        clock.noteSeek(src, 40);
        clock.noteWaiting(src, 40);
        clock.noteSeeked(src, 40.05, 4, 30);
        clock.noteSeek(src, 20);
        clock.noteSeeked(src, 20.02, 4, 30);
        expect(clock.correct(src, 20.6)).toBe(20);
        clock.notePlaying(src, 20.6);
        expect(clock.correct(src, 21.6)).toBeCloseTo(21, 6);
    });

    it('does not settle on a seeked that arrives before future data', () => {
        const clock = createSeekStallClock();
        clock.noteSeek(src, 40);
        clock.noteWaiting(src, 40);
        // Seek finished, fetch still silent: the anchor holds until `playing`.
        clock.noteSeeked(src, 40.3, 2);
        expect(clock.correct(src, 40.6)).toBe(40);
        clock.notePlaying(src, 40.6);
        expect(clock.correct(src, 41.6)).toBeCloseTo(41, 6);
    });

    it('expires a pending anchor instead of holding it forever or dropping the correction', () => {
        const clock = createSeekStallClock();
        clock.noteSeek(src, 40, 0);
        expect(clock.correct(src, 40.6, 600)).toBe(40);
        // Past the wall-clock limit with no `playing`: settle on the measured advance,
        // so the corrected clock continues from the anchor and then runs with the deck.
        expect(clock.correct(src, 40.6, 12_001)).toBeCloseTo(40, 6);
        expect(clock.correct(src, 41.6, 13_000)).toBeCloseTo(41, 6);
    });

    it('caps a very long silent advance at the limit, with no cliff at the cap', () => {
        const clock = createSeekStallClock();
        clock.noteSeek(src, 40, 0);
        expect(clock.correct(src, 52, 12_000)).toBe(40);
        // One step past the cap the hold expires: the corrected clock continues from
        // the anchor (40.5), it does not jump to the raw reading (52.5).
        expect(clock.correct(src, 52.5, 12_500)).toBeCloseTo(40.5, 6);
        // A `playing` after the expiry does not re-settle: the correction stays capped.
        clock.notePlaying(src, 55);
        expect(clock.correct(src, 56)).toBe(44);
    });

    it('caps the correction when playing finally fires after a very long stall', () => {
        const clock = createSeekStallClock();
        clock.noteSeek(src, 40);
        clock.notePlaying(src, 70);
        expect(clock.correct(src, 71)).toBe(59);
    });

    it('keeps one clock per deck, so the same source on two decks does not cross over', () => {
        const registry = createSeekStallClockRegistry();
        const outgoing = { currentSrc: src, currentTime: 50 };
        const incoming = { currentSrc: src, currentTime: 3 };
        // The incoming deck stalls on its way in, before it is the display deck.
        registry.forDeck(incoming).noteWaiting(src, 3);
        incoming.currentTime = 3.6;
        expect(registry.correctDeck(incoming)).toBe(3);
        registry.forDeck(incoming).notePlaying(src, 3.6);
        incoming.currentTime = 4.6;
        expect(registry.correctDeck(incoming)).toBeCloseTo(4, 6);
        // The outgoing deck, same source, never measured that stall.
        expect(registry.correctDeck(outgoing)).toBe(50);
    });
});
