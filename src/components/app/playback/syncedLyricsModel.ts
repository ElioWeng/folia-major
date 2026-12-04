// src/components/app/playback/syncedLyricsModel.ts
//
// Pure logic behind SyncedLyrics: which line the clock is on, and when a
// manual scroll pauses the auto-centering. Kept free of React so the timing
// decisions are unit-testable without rendering.

import type { Line } from '../../../types';
import { findLatestActiveLineIndex } from '../../../utils/appPlaybackHelpers';

/** A manual scroll pauses auto-centering for this long (milliseconds). */
export const SYNCED_LYRICS_MANUAL_SCROLL_PAUSE_MS = 3000;

/** The instant (performance.now clock) auto-centering resumes after a manual scroll. */
export const nextManualScrollPauseUntil = (nowMs: number): number =>
    nowMs + SYNCED_LYRICS_MANUAL_SCROLL_PAUSE_MS;

/** True when auto-centering may run: no pause, or the pause has expired. */
export const shouldAutoScroll = (manualScrollPauseUntilMs: number | null, nowMs: number): boolean =>
    manualScrollPauseUntilMs === null || nowMs >= manualScrollPauseUntilMs;

/** The line sounding at `timeSec` (binary search; -1 before the first line). */
export const resolveActiveLineIndex = (lines: Line[], timeSec: number): number =>
    findLatestActiveLineIndex(lines, timeSec);
