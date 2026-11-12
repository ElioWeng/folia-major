// src/components/visualizer/danmaku/danmakuLayout.ts
// Pure danmaku layout for the Danmaku lyric style: given a line's sung window and the
// current time, where its bullet comment is on screen. A line enters from the right a
// little before it starts being sung and drifts left until it stops being sung, so the
// next line is already flying in while the current one is still on screen. Lines ride
// separate vertical tracks (by line index), so they never stack on top of each other.
// The renderer only moves DOM nodes with these numbers; it never recomputes them.

/** How many vertical tracks the danmaku lanes are split into. */
export const DANMAKU_TRACK_COUNT = 5;

/** How long before a line starts being sung its danmaku starts flying in, in seconds. */
export const DANMAKU_TRAVEL_LEAD_SECONDS = 2;

/** The horizontal travel, in viewport widths: from just off the right edge to off the left. */
export const DANMAKU_TRAVEL_START_VW = 110;
export const DANMAKU_TRAVEL_END_VW = -120;

export interface DanmakuLineState {
    /** How far along its travel the line is, 0..1. */
    progress: number;
    /** Horizontal offset in viewport widths, from 110 (off the right edge) to -120 (off the left). */
    xVw: number;
    /** Vertical track, 0..DANMAKU_TRACK_COUNT - 1. */
    track: number;
    /** Top of the track, as a percentage of the lyric area height. */
    topPercent: number;
    /** Opacity, 0..1: fades in at entry, fades out as the line leaves. */
    opacity: number;
    /** Scale: the line being sung is enlarged, the rest stay at 1. */
    scale: number;
    /** True for the line currently being sung. */
    isCurrent: boolean;
}

/** Which vertical track a line rides: the line index spread across the tracks. */
export const danmakuTrackForLine = (lineIndex: number): number =>
    ((lineIndex % DANMAKU_TRACK_COUNT) + DANMAKU_TRACK_COUNT) % DANMAKU_TRACK_COUNT;

/** The top of a track, as a percentage of the lyric area height. */
export const danmakuTrackTopPercent = (track: number): number => 10 + track * 15;

/**
 * A line's danmaku state at `currentTime`, or null when it is off screen: before it
 * starts flying in, or after it has drifted out. A zero-length (or inverted) line still
 * gets a short flight instead of dividing by zero.
 */
export const danmakuLineState = (
    lineStartTime: number,
    lineEndTime: number,
    lineIndex: number,
    currentLineIndex: number,
    currentTime: number,
): DanmakuLineState | null => {
    const travelStart = lineStartTime - DANMAKU_TRAVEL_LEAD_SECONDS;
    const travelEnd = Math.max(lineEndTime, travelStart + 0.5);
    if (currentTime < travelStart || currentTime > travelEnd) return null;
    const progress = (currentTime - travelStart) / (travelEnd - travelStart);
    const isCurrent = lineIndex === currentLineIndex;
    const track = danmakuTrackForLine(lineIndex);
    // Fade in over the first 8% of the travel, fade out over the last 15%: the outgoing
    // line is already dissolving when the next line takes over.
    const fadeIn = Math.min(1, progress / 0.08);
    const fadeOut = Math.min(1, (1 - progress) / 0.15);
    const baseOpacity = isCurrent ? 1 : 0.55;
    return {
        progress,
        xVw: DANMAKU_TRAVEL_START_VW - progress * (DANMAKU_TRAVEL_START_VW - DANMAKU_TRAVEL_END_VW),
        track,
        topPercent: danmakuTrackTopPercent(track),
        opacity: baseOpacity * Math.min(fadeIn, fadeOut),
        scale: isCurrent ? 1.3 : 1,
        isCurrent,
    };
};

export interface DanmakuLineLike {
    startTime: number;
    endTime: number;
}

/** The indices of the lines with a danmaku on screen at `currentTime`, in line order.
 * `getLineEndTime` defaults to the raw `endTime`; the renderer passes
 * `getLineRenderEndTime` so the visible set and the flight share one end-of-line
 * clock (the render end can run past the raw end by the hold + exit tail). */
export const danmakuVisibleLineIndices = (
    lines: readonly DanmakuLineLike[],
    currentLineIndex: number,
    currentTime: number,
    getLineEndTime: (line: DanmakuLineLike) => number = line => line.endTime,
): number[] => {
    const visible: number[] = [];
    for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index]!;
        if (danmakuLineState(line.startTime, getLineEndTime(line), index, currentLineIndex, currentTime)) {
            visible.push(index);
        }
    }
    return visible;
};
