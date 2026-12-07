// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetYoutubeEmbedPlayerForTests, youtubeExternalPlayback } from '@/services/onlineMusic/youtube/youtubeEmbedPlayer';
import { normalizeYoutubeSong } from '@/services/onlineMusic/youtube/youtubeNormalize';

// The official embed player steering, with a stubbed `window.YT` player: no
// real API script is loaded, no real video plays.
describe('YouTube embed player', () => {
    type PlayerEvents = {
        onReady: () => void;
        onStateChange: (event: { data: number }) => void;
        onError: (event: { data: number }) => void;
    };

    class FakeYoutubePlayer {
        static instances: FakeYoutubePlayer[] = [];
        events: PlayerEvents;
        loadCalls: Array<{ videoId: string; startSeconds?: number }> = [];
        playCalls = 0;
        pauseCalls = 0;
        seekCalls: number[] = [];
        volumes: number[] = [];
        currentTime = 0;
        duration = 0;
        destroyed = false;

        constructor(_element: HTMLElement, options: { events: PlayerEvents }) {
            this.events = options.events;
            FakeYoutubePlayer.instances.push(this);
            options.events.onReady();
        }

        loadVideoById(args: { videoId: string; startSeconds?: number }): void {
            this.loadCalls.push(args);
        }

        playVideo(): void { this.playCalls += 1; }

        pauseVideo(): void { this.pauseCalls += 1; }

        seekTo(seconds: number): void { this.seekCalls.push(seconds); }

        setVolume(volume: number): void { this.volumes.push(volume); }

        getCurrentTime(): number { return this.currentTime; }

        getDuration(): number { return this.duration; }

        destroy(): void { this.destroyed = true; }

        emitState(state: number): void { this.events.onStateChange({ data: state }); }

        emitError(code: number): void { this.events.onError({ data: code }); }
    }

    const song = normalizeYoutubeSong('dQw4w9WgXcQ', {
        title: 'Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)',
        authorName: 'Rick Astley',
        authorUrl: 'https://www.youtube.com/@RickAstleyYT',
        thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
    });
    const otherSong = { ...song, id: 'kJQP7kiw5Fk', sourceRef: { ...song.sourceRef, mediaId: 'kJQP7kiw5Fk' } };
    const playerOf = () => FakeYoutubePlayer.instances[FakeYoutubePlayer.instances.length - 1]!;

    beforeEach(() => {
        FakeYoutubePlayer.instances = [];
        (window as unknown as { YT?: unknown }).YT = { Player: FakeYoutubePlayer };
    });

    afterEach(() => {
        __resetYoutubeEmbedPlayerForTests();
        delete (window as unknown as { YT?: unknown }).YT;
        vi.restoreAllMocks();
    });

    it('loads the video in the official player and starts it', async () => {
        await youtubeExternalPlayback.play(song, 12);
        const player = playerOf();
        expect(player.loadCalls).toEqual([{ videoId: 'dQw4w9WgXcQ', startSeconds: 12 }]);
        expect(player.playCalls).toBe(1);
    });

    it('replays the same video by seeking instead of reloading it', async () => {
        await youtubeExternalPlayback.play(song, 0);
        await youtubeExternalPlayback.play(song, 30);
        const player = playerOf();
        expect(player.loadCalls).toHaveLength(1);
        expect(player.seekCalls).toEqual([30]);
        expect(player.playCalls).toBe(2);
    });

    it('reports the player clock: playing, position, duration, end and buffering', async () => {
        await youtubeExternalPlayback.play(song, 0);
        const player = playerOf();
        player.currentTime = 42.5;
        player.duration = 212;
        player.emitState(1);
        const playing = await youtubeExternalPlayback.getStatus(song);
        expect(playing).toMatchObject({ mediaId: 'dQw4w9WgXcQ', isPlaying: true, positionMs: 42_500, durationMs: 212_000, ended: false });

        player.emitState(3);
        expect((await youtubeExternalPlayback.getStatus(song)).starting).toBe(true);

        player.emitState(0);
        const ended = await youtubeExternalPlayback.getStatus(song);
        expect(ended.isPlaying).toBe(false);
        expect(ended.ended).toBe(true);
    });

    it('reports a player embedding refusal as a failure, never as a playing track', async () => {
        await youtubeExternalPlayback.play(song, 0);
        playerOf().emitError(101);
        await expect(youtubeExternalPlayback.getStatus(song)).rejects.toThrow('YouTube player error 101');
        playerOf().emitError(150);
        await expect(youtubeExternalPlayback.getStatus(song)).rejects.toThrow('YouTube player error 150');
    });

    it('pauses, resumes, seeks and sets the volume on the player', async () => {
        await youtubeExternalPlayback.play(song, 0);
        const player = playerOf();
        await youtubeExternalPlayback.pause();
        expect(player.pauseCalls).toBe(1);
        await youtubeExternalPlayback.resume();
        expect(player.playCalls).toBe(2);
        await youtubeExternalPlayback.seek(90);
        expect(player.seekCalls).toEqual([90]);
        await youtubeExternalPlayback.setVolume?.(0.5);
        expect(player.volumes).toEqual([50]);
    });

    it('tells its own song from another video', async () => {
        await youtubeExternalPlayback.play(song, 0);
        expect(youtubeExternalPlayback.isStatusForSong(song, {
            mediaId: 'dQw4w9WgXcQ', isPlaying: true, positionMs: 0, durationMs: 0, ended: false,
        })).toBe(true);
        expect(youtubeExternalPlayback.isStatusForSong(otherSong, {
            mediaId: 'dQw4w9WgXcQ', isPlaying: true, positionMs: 0, durationMs: 0, ended: false,
        })).toBe(false);
    });

    it('shows the floating video window while the video sounds, and hides it when it stops', async () => {
        await youtubeExternalPlayback.play(song, 0);
        const box = document.getElementById('folia-youtube-player');
        expect(box).not.toBeNull();
        // Playing: shown.
        expect(box?.style.display).toBe('');
        // Paused: hidden; resuming brings it back.
        await youtubeExternalPlayback.pause();
        expect(box?.style.display).toBe('none');
        await youtubeExternalPlayback.resume();
        expect(box?.style.display).toBe('');
        // Seeking while paused still shows it: the listener is looking at it.
        await youtubeExternalPlayback.pause();
        await youtubeExternalPlayback.seek(90);
        expect(box?.style.display).toBe('');
        // The player refusing the video hides it at once.
        playerOf().emitError(101);
        expect(box?.style.display).toBe('none');
    });

    it('hides the floating video window when the video ends', async () => {
        await youtubeExternalPlayback.play(song, 0);
        const box = document.getElementById('folia-youtube-player');
        expect(box?.style.display).toBe('');
        playerOf().emitState(0);
        const ended = await youtubeExternalPlayback.getStatus(song);
        expect(ended.ended).toBe(true);
        expect(box?.style.display).toBe('none');
    });

    it('does not start a song that is not a YouTube video', () => {
        expect(youtubeExternalPlayback.canPlay?.({ ...song, sourceRef: { kind: 'online', providerId: 'ytm', mediaId: 'dQw4w9WgXcQ' } })).toBe(false);
        expect(youtubeExternalPlayback.canPlay?.(song)).toBe(true);
    });
});
