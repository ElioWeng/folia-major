// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlayerState, type LyricData, type UnifiedSong } from '@/types';
import type { AppleMusicLyricsResolution } from '@/services/onlineMusic/appleMusic/appleMusicLyrics';

// Stores read localStorage at import time; see foliumUiRegistries.test.ts.
const storage = vi.hoisted(() => {
    const items = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: {
            getItem: (key: string) => items.get(key) ?? null,
            setItem: (key: string, value: string) => { items.set(key, String(value)); },
            removeItem: (key: string) => { items.delete(key); },
            clear: () => items.clear(),
            key: (index: number) => Array.from(items.keys())[index] ?? null,
            get length() { return items.size; },
        },
    });
    return items;
});

const resolveMock = vi.hoisted(() => vi.fn());
const audioSourceMock = vi.hoisted(() => vi.fn());
const previewAudioMock = vi.hoisted(() => vi.fn(() => false));
const prefetchMock = vi.hoisted(() => ({ updatePrefetchedAudioUrl: vi.fn() }));

// The panel itself is real (words, clock, buttons); only the resolution behind it
// is stubbed, so no test here touches the network.
vi.mock('@/services/onlineMusic/appleMusic/appleMusicLyrics', () => ({
    resolveAppleMusicLyrics: resolveMock,
}));

// The play probe asks NetEase for the audio address through omni; the prefetch
// cache is told the answer so the play that follows does not ask again.
// The failure texts ask omni for the provider's display name too. A trial clip is
// told by the address itself or by the probe's preview flag.
vi.mock('@/services/onlineMusic/omni', () => ({ omni: { getAudioSource: audioSourceMock, getProviderLabel: () => 'NetEase Cloud Music', isPreviewAudioSource: previewAudioMock } }));
vi.mock('@/services/prefetchService', () => prefetchMock);

import i18n from '@/i18n/config';
import AppleMusicEmbedLyrics from '@/components/app/appleMusic/AppleMusicEmbedLyrics';
import { parseAppleMusicLink } from '@/services/onlineMusic/appleMusic/appleMusicEmbed';
import { noteOnlineFailure } from '@/services/onlineMusic/failure/onlineFailureCase';
import { usePlaybackStore } from '@/stores/usePlaybackStore';
import { useOnlineProviderAccountStore } from '@/stores/useOnlineProviderAccountStore';
import { useAppleMusicEmbedStore } from '@/components/app/appleMusic/appleMusicEmbedStore';
import { currentTime } from '@/stores/motionSignals';
import { OnlineProviderError } from '@/types/onlineMusic';

// test/unit/appleMusic/appleMusicEmbedLyrics.test.ts
// The lyrics panel under the Apple Music embed: loading, no-info, and no-lyrics
// states; the ready panel with its words, source line, and cover-backed
// background; and the manual clock — tapping a line jumps it there, Start runs it,
// Pause stops it, and the auto-scroll switch flips. The "play on NetEase" button
// appears only for a NetEase match with a play path: it probes the audio address
// and plays the matched copy, follows the player once it is playing, and says
// why when the copy cannot be played. A trial clip is named as one while it
// follows, and the panel tells the listener to pause the Apple Music playback
// above first; a probe whose link has moved on is dropped, and a line tap while
// following without a seek path does nothing. Coming back from the fullscreen
// player remounts the panel: the resolution is remembered instead of resolved
// again, and a copy still playing there is followed again without restarting it
// — a trial clip stays named as one. While the play is being checked or started
// the manual hint and the Start button stay hidden, and both come back if the
// play fails to start.

void i18n;
void storage;

const SONG_LINK = 'https://music.apple.com/us/album/shape-of-you/1193701079?i=1193701080';

const targetOf = (link: string) => {
    const parsed = parseAppleMusicLink(link);
    if (!parsed.ok) throw new Error(`test link did not parse: ${link}`);
    return parsed.target;
};

const timedLyrics = (): LyricData => ({
    lines: [
        { words: [], startTime: 0, endTime: 2, fullText: "The club isn't the best place to find a lover" },
        { words: [], startTime: 2, endTime: 5, fullText: 'So the bar is where I go' },
        { words: [], startTime: 5, endTime: 9, fullText: 'Me and my friends at the table doing shots' },
    ],
});

const track = {
    trackId: '1193701080',
    name: 'Shape of You',
    artist: 'Ed Sheeran',
    albumName: '÷ (Divide)',
    coverUrl: 'https://example.com/cover.jpg',
    durationMs: 233000,
};

const matchedSong: UnifiedSong = {
    id: '123456',
    name: 'Shape of You',
    durationMs: 233000,
    artists: [{ id: '1', name: 'Ed Sheeran' }],
    album: { id: '1', name: '÷ (Divide)', coverUrl: '' },
    sourceRef: { kind: 'online', providerId: 'netease', mediaId: '123456' },
};

const readyResolution: AppleMusicLyricsResolution = {
    status: 'ready',
    track,
    matchedSongName: 'Shape of You',
    matchedArtistName: 'Ed Sheeran',
    matchedSong,
    lyrics: timedLyrics(),
    lyricsProvider: 'netease',
};

describe('the Apple Music lyrics panel', () => {
    let root: Root;
    let place: HTMLElement;
    const draw = (target: ReturnType<typeof targetOf> | null) => {
        act(() => {
            root.render(React.createElement(AppleMusicEmbedLyrics, { target }));
        });
    };
    const drawWithPlay = (target: ReturnType<typeof targetOf> | null) => {
        const play = vi.fn();
        const seek = vi.fn();
        act(() => {
            root.render(React.createElement(AppleMusicEmbedLyrics, { target, onPlayTrack: play, onSeekTrack: seek }));
        });
        return { play, seek };
    };
    // The auto-scroll effect calls scrollIntoView on the active line; jsdom has none.
    const stubScrollIntoView = () => {
        Object.defineProperty(window.HTMLElement.prototype, 'scrollIntoView', {
            configurable: true,
            value: vi.fn(),
        });
    };
    const flush = async () => {
        for (let round = 0; round < 5; round += 1) {
            await act(async () => {
                await Promise.resolve();
            });
        }
    };
    const buttonNamed = (label: string) => Array.from(place.querySelectorAll('button'))
        .find(button => button.textContent?.includes(label)) ?? null;
    const lineButton = (text: string) => Array.from(place.querySelectorAll('button'))
        .find(button => button.textContent?.includes(text)) ?? null;
    const click = (button: HTMLElement) => {
        act(() => {
            button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        });
    };

    beforeEach(() => {
        vi.useFakeTimers();
        stubScrollIntoView();
        place = document.createElement('div');
        document.body.appendChild(place);
        root = createRoot(place);
        resolveMock.mockReset();
        audioSourceMock.mockReset();
        previewAudioMock.mockReset();
        previewAudioMock.mockReturnValue(false);
        prefetchMock.updatePrefetchedAudioUrl.mockClear();
        audioSourceMock.mockResolvedValue({ url: 'https://example.com/audio.mp3' });
        // The lyrics resolution is remembered in the embed store: start each case without it.
        useAppleMusicEmbedStore.setState({ lyricsResolutions: {} });
    });

    afterEach(() => {
        act(() => root.unmount());
        place.remove();
        // The follow tests put a song in the player; leave the store empty for the next test.
        act(() => {
            usePlaybackStore.setState({ currentSong: null, playerState: PlayerState.IDLE, audioSrc: null });
            useAppleMusicEmbedStore.setState({ lyricsResolutions: {} });
        });
        // The failure tests sign the account out; leave no account behind either.
        act(() => { useOnlineProviderAccountStore.setState({ accounts: {} }); });
        currentTime.set(0);
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('renders nothing without a target', () => {
        resolveMock.mockResolvedValue(readyResolution);
        draw(null);
        expect(place.textContent).toBe('');
        expect(resolveMock).not.toHaveBeenCalled();
    });

    it('shows the loading line while the words are being found', () => {
        resolveMock.mockReturnValueOnce(new Promise(() => {}));
        draw(targetOf(SONG_LINK));
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.loading'));
    });

    it('shows the words with their source once ready', async () => {
        resolveMock.mockResolvedValueOnce(readyResolution);
        draw(targetOf(SONG_LINK));
        await flush();
        expect(place.textContent).toContain('Shape of You — Ed Sheeran');
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.source', { song: 'Shape of You', artist: 'Ed Sheeran' }));
        expect(place.textContent).toContain("The club isn't the best place to find a lover");
        expect(place.textContent).toContain('So the bar is where I go');
        expect(place.textContent).toContain('Me and my friends at the table doing shots');
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.manualHint'));
        expect(buttonNamed(i18n.t('appleMusicLyrics.start'))).not.toBeNull();
        expect(buttonNamed(i18n.t('appleMusicLyrics.autoScroll'))).not.toBeNull();
        expect(place.querySelector('img')).not.toBeNull();
    });

    it('shows the fallback source line when the words came from the fallback provider', async () => {
        resolveMock.mockResolvedValueOnce({ ...readyResolution, lyricsProvider: 'qq' });
        draw(targetOf(SONG_LINK));
        await flush();
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.sourceQq', { song: 'Shape of You', artist: 'Ed Sheeran' }));
        expect(place.textContent).not.toContain(i18n.t('appleMusicLyrics.source', { song: 'Shape of You', artist: 'Ed Sheeran' }));
    });

    it('tapping a line jumps the clock to that line', async () => {
        resolveMock.mockResolvedValueOnce(readyResolution);
        draw(targetOf(SONG_LINK));
        await flush();
        click(lineButton('So the bar is where I go')!);
        expect(place.textContent).toContain('0:02 / 3:53');
    });

    it('Start runs the clock and Pause stops it', async () => {
        resolveMock.mockResolvedValueOnce(readyResolution);
        draw(targetOf(SONG_LINK));
        await flush();
        expect(place.textContent).toContain('0:00 / 3:53');
        click(buttonNamed(i18n.t('appleMusicLyrics.start'))!);
        act(() => {
            vi.advanceTimersByTime(1000);
        });
        expect(place.textContent).toContain('0:01 / 3:53');
        click(buttonNamed(i18n.t('appleMusicLyrics.pause'))!);
        act(() => {
            vi.advanceTimersByTime(2000);
        });
        expect(place.textContent).toContain('0:01 / 3:53');
    });

    it('flips the auto-scroll switch', async () => {
        resolveMock.mockResolvedValueOnce(readyResolution);
        draw(targetOf(SONG_LINK));
        await flush();
        const toggle = buttonNamed(i18n.t('appleMusicLyrics.autoScroll'))!;
        expect(toggle.getAttribute('aria-pressed')).toBe('true');
        click(toggle);
        expect(buttonNamed(i18n.t('appleMusicLyrics.autoScroll'))!.getAttribute('aria-pressed')).toBe('false');
    });

    it('shows the no-lyrics state with the track and a retry that asks again', async () => {
        resolveMock.mockResolvedValue({ status: 'no-lyrics', track });
        draw(targetOf(SONG_LINK));
        await flush();
        expect(place.textContent).toContain('Shape of You — Ed Sheeran');
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.noLyrics'));
        expect(resolveMock).toHaveBeenCalledTimes(1);
        click(buttonNamed(i18n.t('appleMusicLyrics.retry'))!);
        await flush();
        expect(resolveMock).toHaveBeenCalledTimes(2);
    });

    it('shows the no-info state with a retry', async () => {
        resolveMock.mockResolvedValue({ status: 'no-info' });
        draw(targetOf(SONG_LINK));
        await flush();
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.noInfo'));
        expect(buttonNamed(i18n.t('appleMusicLyrics.retry'))).not.toBeNull();
    });

    it('shows the play button only when the words came from NetEase and a play path was given', async () => {
        resolveMock.mockResolvedValueOnce(readyResolution);
        drawWithPlay(targetOf(SONG_LINK));
        await flush();
        expect(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))).not.toBeNull();
    });

    it('shows no play button when the words came from the fallback provider', async () => {
        resolveMock.mockResolvedValueOnce({ ...readyResolution, lyricsProvider: 'qq' });
        drawWithPlay(targetOf(SONG_LINK));
        await flush();
        expect(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))).toBeNull();
    });

    it('shows no play button without a play path', async () => {
        resolveMock.mockResolvedValueOnce(readyResolution);
        draw(targetOf(SONG_LINK));
        await flush();
        expect(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))).toBeNull();
    });

    it('shows no play button before the words are ready', async () => {
        resolveMock.mockResolvedValueOnce({ status: 'no-lyrics', track });
        drawWithPlay(targetOf(SONG_LINK));
        await flush();
        expect(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))).toBeNull();
    });

    it('tapping the button probes NetEase and plays the matched copy', async () => {
        resolveMock.mockResolvedValueOnce(readyResolution);
        const { play } = drawWithPlay(targetOf(SONG_LINK));
        await flush();
        click(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))!);
        await flush();
        expect(audioSourceMock).toHaveBeenCalledWith(matchedSong, expect.anything());
        expect(prefetchMock.updatePrefetchedAudioUrl).toHaveBeenCalledWith(matchedSong, 'https://example.com/audio.mp3', expect.anything(), undefined);
        expect(play).toHaveBeenCalledWith(matchedSong);
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.playStarting'));
    });

    it('says why when NetEase has no audio address for the song', async () => {
        audioSourceMock.mockResolvedValueOnce(null);
        resolveMock.mockResolvedValueOnce(readyResolution);
        const { play } = drawWithPlay(targetOf(SONG_LINK));
        await flush();
        click(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))!);
        await flush();
        expect(play).not.toHaveBeenCalled();
        expect(place.querySelector('[role="alert"]')).not.toBeNull();
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.playAppleFallback'));
        expect(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))).not.toBeNull();
    });

    it('says why when the audio lookup itself fails', async () => {
        audioSourceMock.mockRejectedValueOnce(new Error('boom'));
        resolveMock.mockResolvedValueOnce(readyResolution);
        const { play } = drawWithPlay(targetOf(SONG_LINK));
        await flush();
        click(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))!);
        await flush();
        expect(play).not.toHaveBeenCalled();
        expect(place.querySelector('[role="alert"]')).not.toBeNull();
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.playAppleFallback'));
    });

    it('tells a signed-out listener to sign in with a member account when the copy needs one', async () => {
        // The probe's answer for a membership-only song: the provider's own
        // -110 with fee 1, noted on the error the way omni notes it.
        const error = new OnlineProviderError('not-playable', 'NetEase gave no URL for this song', 'netease', { itemCode: -110, fee: 1 });
        noteOnlineFailure(error, { case: 'subscription-required', code: '-110' });
        audioSourceMock.mockRejectedValueOnce(error);
        act(() => {
            useOnlineProviderAccountStore.setState({ accounts: { netease: { status: 'anonymous', user: null, collections: [], likedSongIds: [], wantedLikes: {}, hydration: 'ready', freshness: 'fresh' } } });
        });
        resolveMock.mockResolvedValueOnce(readyResolution);
        const { play } = drawWithPlay(targetOf(SONG_LINK));
        await flush();
        click(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))!);
        await flush();
        expect(play).not.toHaveBeenCalled();
        expect(place.querySelector('[role="alert"]')).not.toBeNull();
        expect(place.textContent).toContain(i18n.t('status.songSubscriptionRequired', { provider: 'NetEase Cloud Music' }));
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.playSignInMember'));
    });

    it('does not promise a sign-in will help when the copy simply has no audio', async () => {
        // The answer an anonymous probe gets for a song with no audio address
        // at all: code 200, no URL, item code 404, fee 0 — no membership
        // signal in it, so the panel must not say signing in will fix it.
        const error = new OnlineProviderError('not-playable', 'NetEase gave no URL for this song', 'netease', { itemCode: 404, fee: 0 });
        noteOnlineFailure(error, { case: 'no-audio', code: '404' });
        audioSourceMock.mockRejectedValueOnce(error);
        act(() => {
            useOnlineProviderAccountStore.setState({ accounts: { netease: { status: 'anonymous', user: null, collections: [], likedSongIds: [], wantedLikes: {}, hydration: 'ready', freshness: 'fresh' } } });
        });
        resolveMock.mockResolvedValueOnce(readyResolution);
        const { play } = drawWithPlay(targetOf(SONG_LINK));
        await flush();
        click(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))!);
        await flush();
        expect(play).not.toHaveBeenCalled();
        expect(place.querySelector('[role="alert"]')).not.toBeNull();
        expect(place.textContent).toContain(i18n.t('failure.noAudio', { provider: 'NetEase Cloud Music' }));
        expect(place.textContent).not.toContain(i18n.t('appleMusicLyrics.playSignInMember'));
    });

    it('says so when the play never lands on the song', async () => {
        resolveMock.mockResolvedValueOnce(readyResolution);
        const { play } = drawWithPlay(targetOf(SONG_LINK));
        await flush();
        click(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))!);
        await flush();
        expect(play).toHaveBeenCalledWith(matchedSong);
        act(() => {
            vi.advanceTimersByTime(12000);
        });
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.playStartFailed'));
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.playAppleFallback'));
    });

    it('follows the player once the NetEase copy is playing', async () => {
        resolveMock.mockResolvedValueOnce(readyResolution);
        drawWithPlay(targetOf(SONG_LINK));
        await flush();
        click(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))!);
        await flush();
        act(() => {
            usePlaybackStore.setState({ currentSong: matchedSong });
            currentTime.set(60);
        });
        act(() => {
            vi.advanceTimersByTime(250);
        });
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.playingOnNetease'));
        expect(place.textContent).not.toContain(i18n.t('appleMusicLyrics.manualHint'));
        expect(buttonNamed(i18n.t('appleMusicLyrics.start'))).toBeNull();
        expect(place.textContent).toContain('1:00 / 3:53');
    });

    it('a line tap while following moves the player', async () => {
        resolveMock.mockResolvedValueOnce(readyResolution);
        const { seek } = drawWithPlay(targetOf(SONG_LINK));
        await flush();
        click(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))!);
        await flush();
        act(() => {
            usePlaybackStore.setState({ currentSong: matchedSong });
        });
        click(lineButton('So the bar is where I go')!);
        expect(seek).toHaveBeenCalledWith(2);
        expect(place.textContent).not.toContain('0:02 / 3:53');
    });

    it('says the copy is only a trial when the probe says the address is one', async () => {
        audioSourceMock.mockResolvedValueOnce({ url: 'https://example.com/audio.mp3', preview: true });
        resolveMock.mockResolvedValueOnce(readyResolution);
        drawWithPlay(targetOf(SONG_LINK));
        await flush();
        click(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))!);
        await flush();
        act(() => {
            usePlaybackStore.setState({ currentSong: matchedSong });
            currentTime.set(60);
        });
        act(() => {
            vi.advanceTimersByTime(250);
        });
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.playingOnNeteasePreview'));
        expect(place.textContent).not.toContain(i18n.t('appleMusicLyrics.playingOnNetease'));
        expect(place.textContent).not.toContain(i18n.t('appleMusicLyrics.manualHint'));
    });

    it('says the copy is only a trial when its address is a known trial clip', async () => {
        previewAudioMock.mockReturnValueOnce(true);
        resolveMock.mockResolvedValueOnce(readyResolution);
        drawWithPlay(targetOf(SONG_LINK));
        await flush();
        click(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))!);
        await flush();
        act(() => {
            usePlaybackStore.setState({ currentSong: matchedSong });
            currentTime.set(60);
        });
        act(() => {
            vi.advanceTimersByTime(250);
        });
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.playingOnNeteasePreview'));
    });

    it('tells the listener to pause the Apple Music playback first', async () => {
        resolveMock.mockResolvedValueOnce(readyResolution);
        drawWithPlay(targetOf(SONG_LINK));
        await flush();
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.pauseAppleMusicFirst'));
        click(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))!);
        await flush();
        act(() => {
            usePlaybackStore.setState({ currentSong: matchedSong });
            currentTime.set(60);
        });
        act(() => {
            vi.advanceTimersByTime(250);
        });
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.playingOnNetease'));
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.pauseAppleMusicFirst'));
    });

    it('drops the probe answer when a new link is pasted while it is running', async () => {
        let resolveProbe: (source: { url: string }) => void = () => {};
        audioSourceMock.mockReturnValueOnce(new Promise<{ url: string }>(resolve => {
            resolveProbe = resolve;
        }));
        resolveMock.mockResolvedValueOnce(readyResolution);
        const play = vi.fn();
        const seek = vi.fn();
        act(() => {
            root.render(React.createElement(AppleMusicEmbedLyrics, { target: targetOf(SONG_LINK), onPlayTrack: play, onSeekTrack: seek }));
        });
        await flush();
        click(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))!);
        await flush();
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.playChecking'));
        // A new link while the probe is still running: the panel resolves the new song.
        const otherSong: UnifiedSong = {
            ...matchedSong,
            id: '654321',
            name: 'Shape of You (Live)',
            sourceRef: { kind: 'online', providerId: 'netease', mediaId: '654321' },
        };
        resolveMock.mockResolvedValueOnce({ ...readyResolution, matchedSong: otherSong, matchedSongName: 'Shape of You (Live)' });
        act(() => {
            root.render(React.createElement(AppleMusicEmbedLyrics, { target: targetOf('https://music.apple.com/us/album/shape-of-you-live/1193701079?i=1193701081'), onPlayTrack: play, onSeekTrack: seek }));
        });
        await flush();
        expect(place.textContent).toContain('Shape of You (Live)');
        await act(async () => {
            resolveProbe({ url: 'https://example.com/audio.mp3' });
        });
        await flush();
        expect(play).not.toHaveBeenCalled();
        expect(place.querySelector('[role="alert"]')).toBeNull();
        expect(place.textContent).not.toContain(i18n.t('appleMusicLyrics.playStarting'));
    });

    it('a line tap while following without a seek path does nothing', async () => {
        resolveMock.mockResolvedValueOnce(readyResolution);
        const play = vi.fn();
        act(() => {
            root.render(React.createElement(AppleMusicEmbedLyrics, { target: targetOf(SONG_LINK), onPlayTrack: play }));
        });
        await flush();
        click(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))!);
        await flush();
        act(() => {
            usePlaybackStore.setState({ currentSong: matchedSong });
            currentTime.set(60);
        });
        act(() => {
            vi.advanceTimersByTime(250);
        });
        expect(place.textContent).toContain('1:00 / 3:53');
        click(lineButton('So the bar is where I go')!);
        expect(place.textContent).toContain('1:00 / 3:53');
        expect(place.textContent).not.toContain('0:02 / 3:53');
    });

    it('follows the player again after a remount without restarting it', async () => {
        resolveMock.mockResolvedValueOnce(readyResolution);
        const play = vi.fn();
        const seek = vi.fn();
        const renderPanel = () => {
            act(() => {
                root.render(React.createElement(AppleMusicEmbedLyrics, { target: targetOf(SONG_LINK), onPlayTrack: play, onSeekTrack: seek }));
            });
        };
        renderPanel();
        await flush();
        click(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))!);
        await flush();
        act(() => {
            usePlaybackStore.setState({ currentSong: matchedSong, playerState: PlayerState.PLAYING, audioSrc: 'https://example.com/audio.mp3' });
            currentTime.set(60);
        });
        act(() => {
            vi.advanceTimersByTime(250);
        });
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.playingOnNetease'));
        // The fullscreen player unmounts the search page; coming back remounts it
        // while the song is still playing there.
        act(() => {
            root.unmount();
        });
        root = createRoot(place);
        renderPanel();
        await flush();
        act(() => {
            vi.advanceTimersByTime(250);
        });
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.playingOnNetease'));
        expect(place.textContent).not.toContain(i18n.t('appleMusicLyrics.manualHint'));
        expect(buttonNamed(i18n.t('appleMusicLyrics.start'))).toBeNull();
        expect(place.textContent).toContain('1:00 / 3:53');
        // The song was not restarted from the beginning: the play path was asked once.
        expect(play).toHaveBeenCalledTimes(1);
        // And the link was not resolved again either.
        expect(resolveMock).toHaveBeenCalledTimes(1);
    });

    it('still names a trial clip after a remount', async () => {
        previewAudioMock.mockReturnValue(true);
        resolveMock.mockResolvedValueOnce(readyResolution);
        const play = vi.fn();
        const seek = vi.fn();
        const renderPanel = () => {
            act(() => {
                root.render(React.createElement(AppleMusicEmbedLyrics, { target: targetOf(SONG_LINK), onPlayTrack: play, onSeekTrack: seek }));
            });
        };
        renderPanel();
        await flush();
        click(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))!);
        await flush();
        act(() => {
            usePlaybackStore.setState({ currentSong: matchedSong, playerState: PlayerState.PLAYING, audioSrc: 'https://example.com/audio.mp3' });
            currentTime.set(60);
        });
        act(() => {
            vi.advanceTimersByTime(250);
        });
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.playingOnNeteasePreview'));
        act(() => {
            root.unmount();
        });
        root = createRoot(place);
        renderPanel();
        await flush();
        act(() => {
            vi.advanceTimersByTime(250);
        });
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.playingOnNeteasePreview'));
        expect(place.textContent).not.toContain(i18n.t('appleMusicLyrics.playingOnNetease'));
    });

    it('does not resolve the link again after a remount', async () => {
        resolveMock.mockResolvedValueOnce(readyResolution);
        draw(targetOf(SONG_LINK));
        await flush();
        expect(resolveMock).toHaveBeenCalledTimes(1);
        expect(place.textContent).toContain("The club isn't the best place");
        act(() => {
            root.unmount();
        });
        root = createRoot(place);
        draw(targetOf(SONG_LINK));
        // The words are there at once: no loading line, no second resolve.
        expect(place.textContent).not.toContain(i18n.t('appleMusicLyrics.loading'));
        expect(place.textContent).toContain("The club isn't the best place");
        await flush();
        expect(resolveMock).toHaveBeenCalledTimes(1);
    });

    it('hides the manual hint and the Start button while the play is starting', async () => {
        resolveMock.mockResolvedValueOnce(readyResolution);
        drawWithPlay(targetOf(SONG_LINK));
        await flush();
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.manualHint'));
        expect(buttonNamed(i18n.t('appleMusicLyrics.start'))).not.toBeNull();
        click(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))!);
        // The probe is still running: the panel is checking, not on the manual clock.
        expect(place.textContent).not.toContain(i18n.t('appleMusicLyrics.manualHint'));
        expect(buttonNamed(i18n.t('appleMusicLyrics.start'))).toBeNull();
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.playChecking'));
        await flush();
        // The probe answered and the play was asked for: still starting, still hidden.
        expect(place.textContent).not.toContain(i18n.t('appleMusicLyrics.manualHint'));
        expect(buttonNamed(i18n.t('appleMusicLyrics.start'))).toBeNull();
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.playStarting'));
    });

    it('shows the manual hint and the Start button again when the play fails to start', async () => {
        resolveMock.mockResolvedValueOnce(readyResolution);
        drawWithPlay(targetOf(SONG_LINK));
        await flush();
        click(buttonNamed(i18n.t('appleMusicLyrics.playOnNetease'))!);
        await flush();
        expect(place.textContent).not.toContain(i18n.t('appleMusicLyrics.manualHint'));
        act(() => {
            vi.advanceTimersByTime(12000);
        });
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.playStartFailed'));
        expect(place.textContent).toContain(i18n.t('appleMusicLyrics.manualHint'));
        expect(buttonNamed(i18n.t('appleMusicLyrics.start'))).not.toBeNull();
    });
});
