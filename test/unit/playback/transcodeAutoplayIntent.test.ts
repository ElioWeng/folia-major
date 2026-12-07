import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlayerState } from '../../../src/types';

// test/unit/playback/transcodeAutoplayIntent.test.ts
// 仓库的 vitest 跑在 node 环境，没有 jsdom，也没有 testing-library：按 usePersonalFmModeController
// 的做法就地复刻 useRef/useEffect/useCallback，直接驱动 usePlaybackAudioBridge 的真实实现，
// 只断言自动播放 effect 对「这一路 source 已经失败、转码正在进行中」的处理；以及 play() 被拒时
// （iOS 上源放不了的那种拒绝）有没有说清原因、歌有没有留在原地，和悬着的 AudioContext 有没有被唤醒。

const reactHooks = vi.hoisted(() => {
    const refs: { current: unknown }[] = [];
    const effects: Array<() => unknown> = [];
    let cursor = 0;
    return {
        refs,
        effects,
        startRender() {
            cursor = 0;
            effects.length = 0;
        },
        useRef(initial: unknown) {
            refs[cursor] ??= { current: initial };
            return refs[cursor++];
        },
        flush() {
            effects.forEach(effect => { effect(); });
        },
    };
});

vi.mock('react', () => ({
    useCallback: (callback: unknown) => callback,
    useMemo: (factory: () => unknown) => factory(),
    useRef: (initial: unknown) => reactHooks.useRef(initial),
    useEffect: (effect: () => unknown) => { reactHooks.effects.push(effect); },
}));

const playbackState = vi.hoisted(() => ({
    audioSrc: null as string | null,
    currentSong: null,
    replayGainMode: 'off',
}));
const setPlayerStateMock = vi.hoisted(() => vi.fn());
vi.mock('../../../src/stores/usePlaybackStore', () => ({
    usePlaybackStore: (selector: (state: typeof playbackState) => unknown) => selector(playbackState),
    setPlayerState: setPlayerStateMock,
}));
vi.mock('../../../src/stores/useAudioSettingsStore', () => ({
    useAudioSettingsStore: (selector: (state: Record<string, unknown>) => unknown) => selector({
        enableMediaCache: false,
        audioEqualizerSettings: { enabled: false, effects: {}, bands: [] },
        // No mod's curve: what is heard is the settings above (utils/audioEqualizerModCurve.ts).
        audioEqualizerModCurve: null,
    }),
}));
vi.mock('../../../src/stores/useAppViewStore', () => ({
    useAppViewStore: (selector: (state: Record<string, unknown>) => unknown) => selector({
        isPanelOpen: false,
        panelTab: 'queue',
    }),
}));
vi.mock('../../../src/stores/useStatusMessageStore', () => ({ setStatusMessage: vi.fn() }));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
    initReactI18next: { type: '3rdParty', init: vi.fn() },
}));
vi.mock('../../../src/utils/appPlaybackGuards', () => ({
    resolveNavidromePlaybackCarrier: () => null,
    getOnlineProviderIdForSong: (song: { sourceRef?: { providerId?: string } }) => song?.sourceRef?.providerId ?? null,
}));
vi.mock('../../../src/utils/replayGain', () => ({ calculateReplayGain: () => ({ linearGain: 1 }) }));
vi.mock('../../../src/services/audioEqualizerGraph', () => ({
    applyAudioEqualizerSettings: vi.fn(),
    planAudioEqualizerApply: () => ({ defer: false, timeConstant: 0.015 }),
}));
vi.mock('../../../src/services/playbackGraph', () => ({ buildPlaybackGraph: vi.fn() }));
vi.mock('../../../src/services/playedTrackCache', () => ({ cachePlayedTrackAssets: vi.fn() }));
vi.mock('../../../src/services/automix/crossfadeGraph', () => ({ rampGain: vi.fn() }));
vi.mock('../../../src/services/automix/profileService', () => ({ onTrackProfile: () => () => undefined }));
vi.mock('../../../src/services/volumeBalance/balancePlay', () => ({ createBalancePlay: () => ({ apply: () => null, reset: () => undefined }) }));
vi.mock('../../../src/services/volumeBalance/balanceRecords', () => ({ onBalanceRecord: () => () => undefined }));

const { usePlaybackAudioBridge } = await import('../../../src/components/app/playback/bridges/usePlaybackAudioBridge');
const { setStatusMessage: setStatusMessageMock } = await import('../../../src/stores/useStatusMessageStore');

const FAILED_SRC = 'blob:folia/undecodable-track';

const createDeck = (error: { code: number } | null, playImpl?: () => Promise<void>) => ({
    error,
    paused: true,
    ended: false,
    getAttribute: (name: string) => (name === 'src' ? FAILED_SRC : null),
    play: vi.fn(playImpl ?? (() => Promise.resolve())),
    pause: vi.fn(),
    load: vi.fn(),
});

const renderBridge = (
    deck: ReturnType<typeof createDeck>,
    shouldAutoPlayRef: { current: boolean },
    audioContextRef: { current: unknown } = { current: null },
) => {
    playbackState.audioSrc = FAILED_SRC;
    reactHooks.startRender();
    usePlaybackAudioBridge({
        audioRef: { current: deck as unknown as HTMLAudioElement },
        localSongs: [],
        isLyricsLoading: false,
        shouldAutoPlayRef,
        audioContextRef: audioContextRef as never,
        analyserRef: { current: null },
        gainNodeRef: { current: null },
        connectDecks: () => true,
        getActiveChain: () => null,
        suppressAutoplayRef: { current: false },
        isAutoplayHeld: false,
        syncOutputGain: vi.fn(),
        getTargetPlaybackVolume: () => 1,
        getCoverUrl: () => null,
    } as never);
    reactHooks.flush();
};

describe('autoplay intent while a failed source is being transcoded', () => {
    beforeEach(() => {
        reactHooks.refs.length = 0;
        setPlayerStateMock.mockClear();
        vi.mocked(setStatusMessageMock).mockClear();
        (playbackState as { currentSong: unknown }).currentSong = null;
        // node 环境下没有可写的 localStorage，被测 hook 会往里写 replaygain 模式。
        globalThis.localStorage = { setItem: () => {}, getItem: () => null } as never;
    });

    it('keeps the intent instead of spending it on a deck that already errored', () => {
        const deck = createDeck({ code: 4 });
        const shouldAutoPlayRef = { current: true };

        renderBridge(deck, shouldAutoPlayRef);

        expect(deck.play).not.toHaveBeenCalled();
        // The transcode fallback re-points this deck once FFmpeg is done; that commit is the one
        // meant to start it, and it can only do so if the intent is still standing.
        expect(shouldAutoPlayRef.current).toBe(true);
    });

    it('still starts a healthy deck', () => {
        const deck = createDeck(null);
        const shouldAutoPlayRef = { current: true };

        renderBridge(deck, shouldAutoPlayRef);

        expect(deck.play).toHaveBeenCalledTimes(1);
        expect(shouldAutoPlayRef.current).toBe(false);
    });
});

describe('a play() the deck refuses, and the audio context on iOS', () => {
    beforeEach(() => {
        reactHooks.refs.length = 0;
        setPlayerStateMock.mockClear();
        vi.mocked(setStatusMessageMock).mockClear();
        (playbackState as { currentSong: unknown }).currentSong = null;
        globalThis.localStorage = { setItem: () => {}, getItem: () => null } as never;
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    const djSong = {
        id: '3445535362', name: '光年之外 (DJ版)', artists: [], album: { id: '', name: '' }, durationMs: 229000,
        sourceRef: { kind: 'online', providerId: 'netease', mediaId: '3445535362' },
    };

    it('a refusal with no element error says the audio cannot be played, and the song stays shown', async () => {
        (playbackState as { currentSong: unknown }).currentSong = djSong;
        const deck = createDeck(null, () => Promise.reject(new DOMException('The element has no supported sources.', 'NotSupportedError')));
        const shouldAutoPlayRef = { current: true };

        renderBridge(deck, shouldAutoPlayRef);
        await vi.waitFor(() => expect(vi.mocked(setStatusMessageMock)).toHaveBeenCalledWith(
            expect.objectContaining({ type: 'error', text: 'failure.audioUnplayable', providerId: 'netease' }),
        ));

        expect(setPlayerStateMock).toHaveBeenCalledWith(PlayerState.PAUSED);
        // The failed song stays visible; the queue is untouched by this bridge.
        expect((playbackState as { currentSong: unknown }).currentSong).toBe(djSong);
    });

    it('a refusal where the element itself failed stays silent here: the error path owns it', async () => {
        (playbackState as { currentSong: unknown }).currentSong = djSong;
        const deck = createDeck(null);
        deck.play.mockImplementation(() => {
            (deck as { error: { code: number } | null }).error = { code: 3 };
            return Promise.reject(new DOMException('The media could not be loaded.', 'NotSupportedError'));
        });
        const shouldAutoPlayRef = { current: true };

        renderBridge(deck, shouldAutoPlayRef);
        // Let the rejection's catch run: it must not toast — the element's own error event
        // runs the recovery, which says why.
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(vi.mocked(setStatusMessageMock)).not.toHaveBeenCalledWith(
            expect.objectContaining({ text: 'failure.audioUnplayable' }),
        );
        expect(setPlayerStateMock).not.toHaveBeenCalled();
    });

    it('resumes a suspended audio context when the analyser is set up, so iOS can sound', async () => {
        const resume = vi.fn(async () => undefined);
        class FakeAudioContext {
            state = 'suspended';
            resume = resume;
            createAnalyser = () => ({ fftSize: 0, smoothingTimeConstant: 0 });
        }
        vi.stubGlobal('window', { AudioContext: FakeAudioContext });
        const deck = createDeck(null);
        const shouldAutoPlayRef = { current: true };

        renderBridge(deck, shouldAutoPlayRef, { current: null });
        await vi.waitFor(() => expect(resume).toHaveBeenCalled());
    });
});
