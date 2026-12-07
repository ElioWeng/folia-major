// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SearchCoverImage from '@/components/app/search/SearchCoverImage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// test/unit/app/searchCoverImage.test.ts
// The search-result cover never shows the browser's broken-image glyph: a direct CDN
// load that errors falls through to the same-origin cover proxy, and only when that
// fails too does the neutral placeholder appear (with no <img> left in the DOM).
// A load that hangs without erroring is advanced by the timeout as well.

const COVER = 'https://p4.music.126.net/abc/123.jpg';
const DIRECT = 'https://p4.music.126.net/abc/123.jpg?param=120y120';
const PROXY = '/api/lyric-proxy?coverUrl=' + encodeURIComponent(DIRECT);

describe('SearchCoverImage', () => {
    let root: Root | null;
    let place: HTMLElement;

    const draw = (coverUrl: string | undefined) => {
        act(() => {
            root!.render(React.createElement(SearchCoverImage, {
                coverUrl,
                size: 120,
                fallback: React.createElement('span', { 'data-testid': 'cover-fallback' }, 'no cover'),
            }));
        });
    };

    const img = () => place.querySelector('img');

    // 虚拟列表滑出可视区就卸载行：重新挂载一遍，看组件还记不记得上次走通的那一步。
    const remount = () => {
        act(() => root!.unmount());
        root = createRoot(place);
    };

    beforeEach(() => {
        vi.useFakeTimers();
        place = document.createElement('div');
        document.body.appendChild(place);
        root = createRoot(place);
    });

    afterEach(() => {
        if (root) {
            act(() => root!.unmount());
            root = null;
        }
        place.remove();
        vi.useRealTimers();
    });

    it('starts on the direct sized URL', () => {
        draw(COVER);
        expect(img()?.getAttribute('src')).toBe(DIRECT);
        // Visible rows load eagerly: the virtual list only mounts rows near the viewport.
        expect(img()?.getAttribute('loading')).toBe('eager');
        expect(place.querySelector('[data-testid="cover-fallback"]')).toBeNull();
    });

    it('falls through to the cover proxy when the direct load errors, then to the placeholder', () => {
        draw(COVER);
        act(() => {
            img()!.dispatchEvent(new Event('error'));
        });
        expect(img()?.getAttribute('src')).toBe(PROXY);
        act(() => {
            img()!.dispatchEvent(new Event('error'));
        });
        expect(place.querySelector('img')).toBeNull();
        expect(place.querySelector('[data-testid="cover-fallback"]')).not.toBeNull();
    });

    it('gives the proxy stage its own 9s budget instead of the 3s direct timeout', () => {
        draw(COVER);
        act(() => {
            img()!.dispatchEvent(new Event('error'));
        });
        expect(img()?.getAttribute('src')).toBe(PROXY);
        act(() => {
            vi.advanceTimersByTime(8999);
        });
        expect(img()?.getAttribute('src')).toBe(PROXY);
        act(() => {
            vi.advanceTimersByTime(1);
        });
        expect(place.querySelector('img')).toBeNull();
        expect(place.querySelector('[data-testid="cover-fallback"]')).not.toBeNull();
    });

    it('advances to the proxy when the direct load hangs without erroring', () => {
        draw(COVER);
        expect(img()?.getAttribute('src')).toBe(DIRECT);
        act(() => {
            vi.advanceTimersByTime(2999);
        });
        expect(img()?.getAttribute('src')).toBe(DIRECT);
        act(() => {
            vi.advanceTimersByTime(1);
        });
        expect(img()?.getAttribute('src')).toBe(PROXY);
    });

    it('renders the placeholder directly when there is no cover URL', () => {
        draw(undefined);
        expect(place.querySelector('img')).toBeNull();
        expect(place.querySelector('[data-testid="cover-fallback"]')).not.toBeNull();
    });

    it('starts over from the direct URL when the cover changes (virtualized row reuse)', () => {
        draw(COVER);
        act(() => {
            img()!.dispatchEvent(new Event('error'));
        });
        expect(img()?.getAttribute('src')).toBe(PROXY);
        draw('https://p3.music.126.net/def/456.jpg');
        expect(img()?.getAttribute('src')).toBe('https://p3.music.126.net/def/456.jpg?param=120y120');
    });

    it('remounting a cover that loaded through the proxy starts at the proxy', () => {
        const cover = 'https://p2.music.126.net/xyz/789.jpg';
        const direct = 'https://p2.music.126.net/xyz/789.jpg?param=120y120';
        const proxy = '/api/lyric-proxy?coverUrl=' + encodeURIComponent(direct);
        draw(cover);
        act(() => {
            img()!.dispatchEvent(new Event('error'));
        });
        expect(img()?.getAttribute('src')).toBe(proxy);
        act(() => {
            img()!.dispatchEvent(new Event('load'));
        });
        remount();
        draw(cover);
        // No timer advance: a remount must not sit on the hanging direct URL again.
        expect(img()?.getAttribute('src')).toBe(proxy);
    });

    it('remounting a cover that loaded directly starts at the direct URL', () => {
        const cover = 'https://p1.music.126.net/qrs/111.jpg';
        const direct = 'https://p1.music.126.net/qrs/111.jpg?param=120y120';
        draw(cover);
        act(() => {
            img()!.dispatchEvent(new Event('load'));
        });
        remount();
        draw(cover);
        expect(img()?.getAttribute('src')).toBe(direct);
    });

    it('a proxy failure on a remount falls back to direct in the same mount', () => {
        const cover = 'https://p3.music.126.net/mno/222.jpg';
        const direct = 'https://p3.music.126.net/mno/222.jpg?param=120y120';
        const proxy = '/api/lyric-proxy?coverUrl=' + encodeURIComponent(direct);
        draw(cover);
        act(() => {
            img()!.dispatchEvent(new Event('error'));
        });
        act(() => {
            img()!.dispatchEvent(new Event('load'));
        });
        remount();
        draw(cover);
        expect(img()?.getAttribute('src')).toBe(proxy);
        act(() => {
            img()!.dispatchEvent(new Event('error'));
        });
        // Same mount, no remount: back to direct instead of the placeholder.
        expect(img()?.getAttribute('src')).toBe(direct);
        act(() => {
            img()!.dispatchEvent(new Event('load'));
        });
        remount();
        draw(cover);
        expect(img()?.getAttribute('src')).toBe(direct);
    });

    it('a remount that starts at the proxy and loses both paths ends at the placeholder', () => {
        const cover = 'https://p4.music.126.net/both/444.jpg';
        const direct = 'https://p4.music.126.net/both/444.jpg?param=120y120';
        const proxy = '/api/lyric-proxy?coverUrl=' + encodeURIComponent(direct);
        draw(cover);
        act(() => {
            img()!.dispatchEvent(new Event('error'));
        });
        act(() => {
            img()!.dispatchEvent(new Event('load'));
        });
        remount();
        draw(cover);
        expect(img()?.getAttribute('src')).toBe(proxy);
        act(() => {
            img()!.dispatchEvent(new Event('error'));
        });
        expect(img()?.getAttribute('src')).toBe(direct);
        act(() => {
            img()!.dispatchEvent(new Event('error'));
        });
        expect(place.querySelector('img')).toBeNull();
        expect(place.querySelector('[data-testid="cover-fallback"]')).not.toBeNull();
    });

    it('one row failing direct does not erase another row\'s remembered proxy stage', () => {
        const cover = 'https://p1.music.126.net/shared/333.jpg';
        const direct = 'https://p1.music.126.net/shared/333.jpg?param=120y120';
        const proxy = '/api/lyric-proxy?coverUrl=' + encodeURIComponent(direct);
        const fallback = React.createElement('span', { 'data-testid': 'cover-fallback' }, 'no cover');
        act(() => {
            root!.render(React.createElement('div', null,
                React.createElement(SearchCoverImage, { coverUrl: cover, size: 120, fallback }),
                React.createElement(SearchCoverImage, { coverUrl: cover, size: 120, fallback }),
            ));
        });
        const imgs = () => Array.from(place.querySelectorAll('img'));
        expect(imgs()).toHaveLength(2);
        expect(imgs()[0]?.getAttribute('src')).toBe(direct);
        expect(imgs()[1]?.getAttribute('src')).toBe(direct);
        // First row: direct errors, proxy loads, proxy is remembered.
        act(() => {
            imgs()[0]!.dispatchEvent(new Event('error'));
        });
        expect(imgs()[0]?.getAttribute('src')).toBe(proxy);
        act(() => {
            imgs()[0]!.dispatchEvent(new Event('load'));
        });
        // Second row: direct hangs for 3s and times out. Its failure must not
        // delete the proxy stage the first row just remembered.
        act(() => {
            vi.advanceTimersByTime(3000);
        });
        expect(imgs()[1]?.getAttribute('src')).toBe(proxy);
        // A third mount still starts at the proxy, not back at direct.
        remount();
        draw(cover);
        expect(img()?.getAttribute('src')).toBe(proxy);
    });

    it('one row failing on the proxy does not erase another row\'s remembered proxy stage', () => {
        const cover = 'https://p2.music.126.net/shared2/555.jpg';
        const direct = 'https://p2.music.126.net/shared2/555.jpg?param=120y120';
        const proxy = '/api/lyric-proxy?coverUrl=' + encodeURIComponent(direct);
        draw(cover);
        act(() => {
            img()!.dispatchEvent(new Event('error'));
        });
        act(() => {
            img()!.dispatchEvent(new Event('load'));
        });
        remount();
        draw(cover);
        expect(img()?.getAttribute('src')).toBe(proxy);
        act(() => {
            img()!.dispatchEvent(new Event('error'));
        });
        // Same mount: falls back to direct, but this one-off error must not
        // delete the remembered proxy stage.
        expect(img()?.getAttribute('src')).toBe(direct);
        remount();
        draw(cover);
        expect(img()?.getAttribute('src')).toBe(proxy);
    });

    it('a proxy hang forgets the remembered proxy stage, so the next mount retries direct', () => {
        const cover = 'https://p1.music.126.net/hang/666.jpg';
        const direct = 'https://p1.music.126.net/hang/666.jpg?param=120y120';
        const proxy = '/api/lyric-proxy?coverUrl=' + encodeURIComponent(direct);
        draw(cover);
        act(() => {
            img()!.dispatchEvent(new Event('error'));
        });
        act(() => {
            img()!.dispatchEvent(new Event('load'));
        });
        remount();
        draw(cover);
        expect(img()?.getAttribute('src')).toBe(proxy);
        act(() => {
            vi.advanceTimersByTime(8999);
        });
        expect(img()?.getAttribute('src')).toBe(proxy);
        act(() => {
            vi.advanceTimersByTime(1);
        });
        expect(img()?.getAttribute('src')).toBe(direct);
        remount();
        draw(cover);
        expect(img()?.getAttribute('src')).toBe(direct);
    });
});
