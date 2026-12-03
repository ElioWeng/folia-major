// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LyricData } from '@/types';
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

// The panel itself is real (words, clock, buttons); only the resolution behind it
// is stubbed, so no test here touches the network.
vi.mock('@/services/onlineMusic/appleMusic/appleMusicLyrics', () => ({
    resolveAppleMusicLyrics: resolveMock,
}));

import i18n from '@/i18n/config';
import AppleMusicEmbedLyrics from '@/components/app/appleMusic/AppleMusicEmbedLyrics';
import { parseAppleMusicLink } from '@/services/onlineMusic/appleMusic/appleMusicEmbed';

// test/unit/appleMusic/appleMusicEmbedLyrics.test.ts
// The lyrics panel under the Apple Music embed: loading, no-info, and no-lyrics
// states; the ready panel with its words, source line, and cover-backed
// background; and the manual clock — tapping a line jumps it there, Start runs it,
// Pause stops it, and the auto-scroll switch flips.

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

const readyResolution: AppleMusicLyricsResolution = {
    status: 'ready',
    track,
    matchedSongName: 'Shape of You',
    matchedArtistName: 'Ed Sheeran',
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
    });

    afterEach(() => {
        act(() => root.unmount());
        place.remove();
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
});
