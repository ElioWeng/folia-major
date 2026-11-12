// src/components/cinematicIntro/cinematicIntroTimeline.ts
// 开场动画的纯逻辑：变体判定、时间线、粒子数、跳过条件。不碰 DOM、不读 store，单测直接覆盖。
// 时间线数值就是实际跑的值（见 CinematicIntro.tsx 里按同一份表排定时器）。

/** 首次/后续判定的独立键：只记“看过一次完整开场”，不复用任何现有键。 */
export const CINEMATIC_INTRO_SEEN_KEY = 'folia.cinematicIntro.seen.v1';

/** 前台 6 秒内必定卸载、进入播放器（定时器、rAF、异常的兜底）。超时定时器在 5600ms
 * 触发，留出 400ms 的淡出，卸载不晚于 6000ms。后台标签页的定时器会被节流，届时卸载相应延后。 */
export const CINEMATIC_INTRO_ABSOLUTE_TIMEOUT_MS = 5600;

/** 首次完整动画总时长 4500ms；精简动画 1300ms；减动态 600ms。 */
export const FULL_INTRO_TOTAL_MS = 4500;
export const COMPACT_INTRO_TOTAL_MS = 1300;
export const REDUCED_INTRO_TOTAL_MS = 600;

/** 粒子数：桌面 40、窄屏 18，分档点 640px。 */
export const DESKTOP_PARTICLE_COUNT = 40;
export const MOBILE_PARTICLE_COUNT = 18;
export const MOBILE_PARTICLE_MAX_WIDTH_PX = 640;

export type CinematicIntroVariant = 'full' | 'compact' | 'reduced' | 'skip';

export type CinematicIntroPhase = 'particles' | 'converge' | 'logo' | 'wordmark' | 'reveal';

/**
 * 各变体的时间线：每一段的结束时刻（毫秒，相对开场开始）。
 * full：0–800 黑场+微弱粒子；800–1800 粒子向中心汇聚；1800–2800 Logo 由模糊到清晰；
 * 2800–3500 品牌文字淡入；3500–4500 光线扩散、背景淡出、播放器显现。
 * compact：0–700 Logo 快闪；700–1300 快速淡出。reduced：0–300 Logo 淡入；300–600 淡出进入。
 */
export const INTRO_PHASES: Record<
    Exclude<CinematicIntroVariant, 'skip'>,
    ReadonlyArray<{ phase: CinematicIntroPhase; endMs: number }>
> = {
    full: [
        { phase: 'particles', endMs: 800 },
        { phase: 'converge', endMs: 1800 },
        { phase: 'logo', endMs: 2800 },
        { phase: 'wordmark', endMs: 3500 },
        { phase: 'reveal', endMs: 4500 },
    ],
    compact: [
        { phase: 'logo', endMs: 700 },
        { phase: 'reveal', endMs: 1300 },
    ],
    reduced: [
        { phase: 'logo', endMs: 300 },
        { phase: 'reveal', endMs: 600 },
    ],
};

export const totalMsForVariant = (variant: Exclude<CinematicIntroVariant, 'skip'>): number => {
    const phases = INTRO_PHASES[variant];
    return phases[phases.length - 1].endMs;
};

/** 某个已流逝时刻所处的相位；超过总时长时停在 reveal。 */
export const phaseAtElapsedMs = (
    variant: Exclude<CinematicIntroVariant, 'skip'>,
    elapsedMs: number,
): CinematicIntroPhase => {
    for (const entry of INTRO_PHASES[variant]) {
        if (elapsedMs < entry.endMs) return entry.phase;
    }
    return 'reveal';
};

/**
 * 整个 Intro 是否直接跳过：OBS 浏览器源（obs=1 或 /obs）、splash=0 的透明窗口、
 * 远程控制窗口都不是主应用窗口，不播开场。纯函数，调用方把 window.location 传进来。
 */
export const shouldSkipCinematicIntro = (input: {
    search: string;
    pathname: string;
    isMainApp: boolean;
}): boolean => {
    if (!input.isMainApp) return true;
    if (input.pathname === '/obs') return true;
    const params = new URLSearchParams(input.search);
    return params.get('obs') === '1' || params.get('splash') === '0';
};

/** 读“已看过”标记：localStorage 抛错（隐私模式等）时按没看过处理，照常播完整动画。 */
export const readIntroSeen = (): boolean => {
    try {
        if (typeof window === 'undefined') return false;
        return window.localStorage.getItem(CINEMATIC_INTRO_SEEN_KEY) === '1';
    } catch {
        return false;
    }
};

/** 写“已看过”标记：抛错时静默吞掉，下次启动再播一次完整动画，不卡住。 */
export const markIntroSeen = (): void => {
    try {
        if (typeof window === 'undefined') return;
        window.localStorage.setItem(CINEMATIC_INTRO_SEEN_KEY, '1');
    } catch {
        // 隐私模式 / 存储被禁：下次再播完整动画即可，不影响这次进入播放器。
    }
};

/**
 * 这次启动要不要写“已看过”标记。规则（审查 M1）：
 * - 自然播完：只有完整版算“看过一次完整开场”。精简版来时键本来就是 1，减动态版不写——
 *   减动态用户以后关掉减动态，还能看到完整版。
 * - 明确跳过（按钮/Esc/点遮罩）：用户已表示不想看，写键。
 * - 绝对超时兜底：定时器被节流才走到这里，用户未必看完，不写。
 */
export type IntroFinishOutcome = 'completed' | 'skipped' | 'timed-out';

export const shouldMarkIntroSeen = (
    variant: CinematicIntroVariant,
    outcome: IntroFinishOutcome,
): boolean => {
    if (outcome === 'skipped') return true;
    if (outcome === 'completed') return variant === 'full';
    return false;
};

/** 变体判定：跳过 > 减动态 > 已看过（精简）> 首次（完整）。 */
export const decideIntroVariant = (input: {
    seen: boolean;
    reducedMotion: boolean;
    skipped: boolean;
}): CinematicIntroVariant => {
    if (input.skipped) return 'skip';
    if (input.reducedMotion) return 'reduced';
    if (input.seen) return 'compact';
    return 'full';
};

/** 按视口宽度分档粒子数；宽度取不到时按移动档（最保守）。 */
export const particleCountForWidth = (width: number): number => (
    width <= 0 || width < MOBILE_PARTICLE_MAX_WIDTH_PX ? MOBILE_PARTICLE_COUNT : DESKTOP_PARTICLE_COUNT
);
