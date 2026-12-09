import { useCallback, useRef } from 'react';
import type { LyricData } from '../../../types';
import type { MediaId } from '../../../types/onlineMusic';
import { getPlaybackSongKey } from '../../../utils/appPlaybackGuards';
import { loadOnlineSongLyrics } from '../../../services/onlinePlayback';
import { setCurrentSong, setIsLyricsLoadingState, setLyricsLoadFailed, usePlaybackStore } from '../../../stores/usePlaybackStore';
import { supplyLyricsAfterEmptyLoad } from './createLyricsSetter';

// src/components/app/playback/useRetryCurrentSongLyrics.ts

// Retries the lyric load for the song now playing, for the fullscreen lyric page's retry
// button: the same load the play flow runs, with the same setter, so a retried lyric renders
// exactly like one loaded at play time. Only an online song can be retried this way; a local
// song's lyrics come from its own load, so the button is not offered for one.
//
// Two guards keep a stale retry from writing over a newer song: the retry only writes while
// its song is still the one playing, and only while it is still the latest retry. The first
// matters because a load that throws never reaches the play flow's own "still current" check,
// so a retry that fails after the song changed would otherwise clear the new song's lyrics;
// the second matters because tapping retry twice runs two loads, and the slower one failing
// must not undo the faster one's lyrics.
export const useRetryCurrentSongLyrics = (options: {
    setLyrics: (nextLyrics: LyricData | null) => void;
    userId?: MediaId | null;
}): (() => void) => {
    const { setLyrics, userId } = options;
    const retryMarkRef = useRef(0);
    const run = useCallback(async () => {
        const song = usePlaybackStore.getState().currentSong;
        if (!song || song.sourceRef?.kind !== 'online') return;
        const songKey = getPlaybackSongKey(song);
        const mark = ++retryMarkRef.current;
        const isCurrent = () => {
            const current = usePlaybackStore.getState().currentSong;
            return current !== null && getPlaybackSongKey(current) === songKey;
        };
        const isLatest = () => retryMarkRef.current === mark;
        const stillMine = () => isLatest() && isCurrent();
        // A new load starts: a failure from the previous song no longer describes this one.
        setLyricsLoadFailed(false);
        setIsLyricsLoadingState(true);
        try {
            await loadOnlineSongLyrics(song, null, userId ?? null, {
                isCurrent,
                onLyrics: resolvedLyrics => { if (stillMine()) setLyrics(resolvedLyrics); },
                onPureMusicChange: isPureMusic => { if (stillMine()) setCurrentSong(prev => prev !== null && getPlaybackSongKey(prev) === songKey ? { ...prev, isPureMusic } : prev); },
                onStateChange: state => { if (stillMine()) setCurrentSong(prev => prev !== null && getPlaybackSongKey(prev) === songKey ? { ...prev, onlineLyricsState: state ?? undefined } : prev); },
                onDone: () => { if (stillMine()) setIsLyricsLoadingState(false); },
            });
            if (stillMine()) supplyLyricsAfterEmptyLoad();
        } catch (error) {
            console.warn('[RetryCurrentSongLyrics] Lyric retry failed', error);
            if (stillMine()) {
                setLyrics(null);
                setIsLyricsLoadingState(false);
                setLyricsLoadFailed(true);
            }
        }
    }, [setLyrics, userId]);
    // Fire-and-forget from the button's side: nothing awaits the retry.
    return useCallback(() => { void run(); }, [run]);
};
