import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnifiedSong } from '@/types';
import type * as zustandModule from 'zustand';
import type * as externalPlaybackModule from '@/services/onlineMusic/externalPlayback';
import type * as dbModule from '@/services/db';
import type * as playbackBlobUrlsModule from '@/services/playbackBlobUrls';

// test/unit/playback/searchPlayEnqueuesPage.test.ts
// Pins scheme A for Task A (first batch's preview auto-advance): playing a track from the
// search results enqueues the whole page of results and starts at the tapped track, so the
// next result follows when the preview ends. Before the fix the play only inserted the one
// tapped track (handleSearchResultPlay -> queueForPlayingNow), and the queue ended there.
// The hook runs once without a renderer, as in currentSongPlaySong.test.ts, so the callbacks
// it hands out are the ones a single render made; the stores are the real ones.

const env = vi.hoisted(() => ({
    blockedIds: new Set<string>(),
    external: false,
    externalPrepared: false,
    externalStarts: vi.fn(async (..._args: unknown[]) => { void _args; }),
    note: (_label: string) => { void _label; },
    lyricsStateFor: new Map<string, Promise<unknown>>(),
    /** Song ids whose audio address is held until the promise resolves. */
    audioGate: new Map<string, Promise<unknown>>(),
    /** An installed `beforePlay` hook that answers when this resolves, or none. */
    beforePlay: null as Promise<unknown> | null,
    detail: (_label: string) => { void _label; },
    /** What the audio source answers for a song id; a plain http address when nothing is set. */
    audioResultFor: new Map<string, unknown>(),
    prefetchedFor: new Map<string, unknown>(),
    coverFor: new Map<string, string>(),
    /** Song ids whose lyric load is held until the promise resolves. */
    lyricsGate: new Map<string, Promise<unknown>>(),
    /** How often a load that ended without lyrics asked a mod for some. */
    emptyLoadsSupplied: 0,
    lyricCallbacks: new Map<string, {
        isCurrent: () => boolean;
        onPureMusicChange: (isPureMusic: boolean) => void;
        onStateChange: (state: unknown) => void;
    }>(),
}));

vi.mock('react', () => ({
    useCallback: (callback: unknown) => callback,
    useMemo: (factory: () => unknown) => factory(),
    useRef: (current: unknown) => ({ current }),
    useState: (value: unknown) => [value, vi.fn()],
    useEffect: vi.fn(),
}));
// A store read as a hook answers from its state at the moment of the call; everything else about
// the stores is real.
vi.mock('zustand', async importOriginal => {
    const { createStore } = await import('zustand/vanilla');
    const build = (initializer: never) => {
        const api = createStore(initializer);
        return Object.assign((selector?: (state: unknown) => unknown) => (selector ? selector(api.getState()) : api.getState()), api);
    };
    return { ...await importOriginal<typeof zustandModule>(), create: (initializer?: never) => (initializer ? build(initializer) : build) };
});
vi.mock('react-i18next', () => ({
    initReactI18next: { type: '3rdParty', init: vi.fn() },
    useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/services/hostExtensionHooks', () => ({
    hasBeforePlayHook: () => Boolean(env.beforePlay),
    runBeforePlayHook: async (song: unknown) => { await env.beforePlay; return song; },
    lyricsForNoLyrics: () => { env.emptyLoadsSupplied += 1; return null; },
    // A play that fails tells the extensions (Folium playback.failed); nothing listens here.
    notifyPlaybackFailed: () => undefined,
}));
vi.mock('@/services/onlineMusic/omni', () => ({ omni: { canPlaySong: (song: { id: string }) => !env.blockedIds.has(song.id), canPlayExternally: () => env.external, isExternalPlaybackPrepared: () => env.externalPrepared, getProviderLabel: (id: string) => id } }));
vi.mock('@/services/onlineMusic/externalPlayback', async importOriginal => ({
    ...await importOriginal<typeof externalPlaybackModule>(),
    beginExternalPlayback: (...args: unknown[]) => env.externalStarts(...args),
    announceExternalPlayback: vi.fn(),
    isExternalRoute: () => env.external,
}));
vi.mock('@/services/onlineMusic/songAvailability', () => ({ askPlayedSong: () => null, isSongUnavailable: () => false }));
vi.mock('@/services/onlineMusic/resourceCache', () => ({
    hasCachedSongAudio: async () => null,
    getCachedSongCoverUrl: async (song: { id: string }) => { return env.coverFor.get(song.id) ?? null; },
}));
vi.mock('@/services/prefetchService', () => ({
    getPrefetchedData: (song: { id: string }) => env.prefetchedFor.get(song.id) ?? null,
    prefetchNearbySongs: vi.fn(),
    clearPrefetchRuntime: vi.fn(),
}));
vi.mock('@/services/automix/profileService', () => ({ clearTrackProfileRuntime: vi.fn() }));
// The saved session, as the emptying of the player forgets it.
vi.mock('@/services/db', async importOriginal => ({
    ...await importOriginal<typeof dbModule>(),
    removeFromCache: vi.fn(async () => undefined),
}));
// The real hand-over of blob URLs, with a line for each call.
vi.mock('@/services/playbackBlobUrls', async importOriginal => {
    const real = await importOriginal<typeof playbackBlobUrlsModule>();
    return { retireBlobUrl: (url: string | null) => { real.retireBlobUrl(url); } };
});
vi.mock('@/services/onlinePlayback', () => ({
    applyOnlineAudioSourceMetadata: (song: unknown) => song,
    loadOnlineSongAudioSource: async (song: { id: string }, _quality: unknown, prefetched: unknown) => {
        void _quality;
        void prefetched;
        await env.audioGate.get(song.id);
        return env.audioResultFor.get(song.id) ?? { kind: 'ok', audioSrc: `https://audio.test/${song.id}` };
    },
    loadOnlineSongLyrics: async (song: { id: string }, _prefetched: unknown, _userId: unknown, callbacks: never) => {
        void _prefetched;
        void _userId;
        env.lyricCallbacks.set(song.id, callbacks);
        await env.lyricsGate.get(song.id);
    },
}));
vi.mock('@/utils/onlineLyricsState', () => ({
    loadOnlineLyricsState: (song: { id: string }) => {
        return env.lyricsStateFor.get(song.id) ?? Promise.resolve(null);
    },
}));

const { usePlaybackQueueController } = await import('@/components/app/playback/start/usePlaybackQueueController');
const { usePlaybackRuntimeRefs } = await import('@/components/app/playback/usePlaybackRuntimeRefs');
const { usePlaybackStore } = await import('@/stores/usePlaybackStore');
const { useStatusMessageStore } = await import('@/stores/useStatusMessageStore');
const { resetPlaybackStore } = await import('./currentSongWatch');

const song = (id: string): UnifiedSong => ({
    id, name: `Song ${id}`, artists: [], album: { id: '', name: '' }, durationMs: 1000,
    sourceRef: { kind: 'online', providerId: 'deezer', mediaId: id },
});
const [a, b, c] = ['a', 'b', 'c'].map(song);
const idsOf = (queue: readonly { id: unknown }[] | undefined) => (queue ?? []).map(item => item.id);

beforeEach(() => {
    vi.stubGlobal('window', { setTimeout: vi.fn(() => 1), setInterval: vi.fn(() => 2), clearTimeout: vi.fn(), clearInterval: vi.fn() });
    resetPlaybackStore();
    env.blockedIds.clear();
    env.external = false;
    env.externalPrepared = false;
    env.externalStarts.mockClear();
    env.lyricsStateFor.clear();
    env.audioGate.clear();
    env.beforePlay = null;
    env.lyricCallbacks.clear();
    env.lyricsGate.clear();
    env.emptyLoadsSupplied = 0;
    env.audioResultFor.clear();
    env.prefetchedFor.clear();
    env.coverFor.clear();
    useStatusMessageStore.setState({ message: null });
});
afterEach(() => {
    vi.restoreAllMocks();
    resetPlaybackStore();
    vi.unstubAllGlobals();
});

function mount() {
    // eslint-disable-next-line react-hooks/rules-of-hooks -- the harness mounts the hook without a renderer, as in currentSongPlaySong.test.ts
    const refs = usePlaybackRuntimeRefs();
    // eslint-disable-next-line react-hooks/rules-of-hooks -- same harness: one render per test, callbacks are that render's
    const queue = usePlaybackQueueController({
        localSongs: [], localLibraryCatalog: {}, isNowPlayingStageActive: false,
        setLyrics: vi.fn(),
        setIsLyricsLoading: vi.fn(),
        navigateToPlaybackView: vi.fn(),
        persistLastPlaybackCache: vi.fn(async () => undefined),
        restoreCachedThemeForSong: vi.fn(async () => undefined),
        interruptStagePlaybackForMainTransition: vi.fn(),
        audioRef: refs.audioRef,
        blobUrlRef: refs.blobUrlRef,
        shouldAutoPlayRef: refs.shouldAutoPlay,
        mainPlaybackSnapshotRef: { current: null },
        playbackAutoSkipCountRef: refs.playbackAutoSkipCountRef,
        pendingResumeTimeRef: refs.pendingResumeTimeRef,
        currentOnlineAudioUrlFetchedAtRef: refs.currentOnlineAudioUrlFetchedAtRef,
        lastAudioRecoverySourceRef: refs.lastAudioRecoverySourceRef,
    } as never);
    return { refs, queue };
}

describe('search play enqueues the whole page (scheme A)', () => {
    it('puts the whole page in the queue and starts at the tapped track', async () => {
        const { queue } = mount();
        queue.handleSearchResultPlay(b, [a, b, c]);
        await vi.waitFor(() => expect(idsOf(usePlaybackStore.getState().playQueue)).toEqual(['a', 'b', 'c']));
        expect(usePlaybackStore.getState().currentSong?.id).toBe('b');
    });

    it('advances to the next result of the page when the track ends', async () => {
        const { queue } = mount();
        queue.handleSearchResultPlay(b, [a, b, c]);
        await vi.waitFor(() => expect(usePlaybackStore.getState().currentSong?.id).toBe('b'));
        // A fresh render reads the queue the play landed; this is what the audio
        // element's `ended` handler calls (via shouldAdvanceOnTrackEnd in App.tsx).
        const fresh = mount();
        await fresh.queue.handleNextTrack();
        await vi.waitFor(() => expect(usePlaybackStore.getState().currentSong?.id).toBe('c'));
        expect(idsOf(usePlaybackStore.getState().playQueue)).toEqual(['a', 'b', 'c']);
    });

    it('falls back to the single-track insert when no page is given', async () => {
        const { queue } = mount();
        queue.handleSearchResultPlay(b);
        await vi.waitFor(() => expect(idsOf(usePlaybackStore.getState().playQueue)).toEqual(['b']));
        expect(usePlaybackStore.getState().currentSong?.id).toBe('b');
    });

    it('falls back to the single-track insert when the tapped track is not on the page', async () => {
        const { queue } = mount();
        queue.handleSearchResultPlay(b, [a, c]);
        await vi.waitFor(() => expect(idsOf(usePlaybackStore.getState().playQueue)).toEqual(['b']));
        expect(usePlaybackStore.getState().currentSong?.id).toBe('b');
    });

    it('enqueues a full 30-track page and replaces a stale queue', async () => {
        // The search page is 30 tracks (DEFAULT_SEARCH_LIMIT); the browser's "15 rows"
        // was only the virtualized DOM window (react-window renders ~visible + overscan).
        // A stale queue left over from an earlier session must not survive the tap:
        // scheme A replaces the whole queue with the page.
        const { queue } = mount();
        const stale = ['x', 'y', 'z'].map(song);
        const page = Array.from({ length: 30 }, (_, i) => song(`p${i}`));
        usePlaybackStore.setState({ playQueue: stale, currentSong: stale[0] });
        queue.handleSearchResultPlay(page[5], page);
        await vi.waitFor(() => expect(idsOf(usePlaybackStore.getState().playQueue)).toEqual(page.map(item => item.id)));
        expect(usePlaybackStore.getState().currentSong?.id).toBe('p5');
    });

    it('advances to the next page track inside a full 30-track page', async () => {
        const { queue } = mount();
        const page = Array.from({ length: 30 }, (_, i) => song(`q${i}`));
        queue.handleSearchResultPlay(page[5], page);
        await vi.waitFor(() => expect(usePlaybackStore.getState().currentSong?.id).toBe('q5'));
        // A fresh render reads the queue the play landed; this is what the audio
        // element's `ended` handler calls (via shouldAdvanceOnTrackEnd in App.tsx).
        const fresh = mount();
        await fresh.queue.handleNextTrack();
        await vi.waitFor(() => expect(usePlaybackStore.getState().currentSong?.id).toBe('q6'));
        expect(usePlaybackStore.getState().playQueue).toHaveLength(30);
    });
});
