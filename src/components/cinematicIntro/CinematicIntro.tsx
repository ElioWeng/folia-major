// src/components/cinematicIntro/CinematicIntro.tsx
// 电影级开场动画：全屏不透明覆盖层，盖在已渲染好的播放器之上，只做视觉覆盖。
// 播放器在下面照常初始化、预热照常跑；结束/跳过/异常时淡出并卸载，不闪白。
//
// 选型：相位是离散的 CSS transition（不在 React state 里跑逐帧值）；粒子是单 canvas +
// rAF 绘制，不进 React render；不用 framer-motion —— 这层动画不需要它的运行时，
// CSS + canvas 更轻，也不给主包加依赖。DPR 上限 2，切后台时 rAF 本来就不跑。

import React from 'react';
import { SkipForward } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isMainAppSurface } from '../../utils/appSurface';
import { readReducedMotion } from '../../stores/useMotionSettingsStore';
import {
    CINEMATIC_INTRO_ABSOLUTE_TIMEOUT_MS,
    DESKTOP_PARTICLE_COUNT,
    INTRO_PHASES,
    MOBILE_PARTICLE_COUNT,
    decideIntroVariant,
    markIntroSeen,
    phaseAtElapsedMs,
    readIntroSeen,
    shouldForceFullIntro,
    shouldMarkIntroSeen,
    shouldSkipCinematicIntro,
    totalMsForVariant,
} from './cinematicIntroTimeline';
import type { CinematicIntroPhase, CinematicIntroVariant } from './cinematicIntroTimeline';
import './CinematicIntro.css';

/** 跳过后淡出再卸载的时长，与 .is-exiting 的 400ms transition 对齐。 */
const SKIP_FADE_MS = 400;
/** 自然播完后多留的余量：揭示过渡走完、透明度确实到 0 再卸载，不从半透明层硬切。 */
const REVEAL_SETTLE_MS = 120;

type Particle = {
    angle: number;
    startRadius: number;
    endRadius: number;
    size: number;
    drift: number;
    alpha: number;
    twinkle: number;
    color: string;
};

const PARTICLE_COLORS = ['250,250,250', '182,186,243', '94,234,212'];

const smoothstep = (from: number, to: number, value: number): number => {
    const clamped = Math.min(1, Math.max(0, (value - from) / (to - from)));
    return clamped * clamped * (3 - 2 * clamped);
};

const makeParticles = (count: number, maxRadius: number): Particle[] => {
    const particles: Particle[] = [];
    for (let i = 0; i < count; i += 1) {
        particles.push({
            angle: Math.random() * Math.PI * 2,
            startRadius: maxRadius * (0.45 + Math.random() * 0.55),
            endRadius: maxRadius * (0.06 + Math.random() * 0.1),
            size: 0.8 + Math.random() * 1.8,
            drift: (Math.random() - 0.5) * 0.12,
            alpha: 0.15 + Math.random() * 0.35,
            twinkle: Math.random() * Math.PI * 2,
            color: PARTICLE_COLORS[i % PARTICLE_COLORS.length],
        });
    }
    return particles;
};

/**
 * 粒子画布：full 变体跑 rAF 动画，compact 只画一帧静态微光，reduced 不画。
 * progress 是 0–1 的归一化进度（相对各自变体的总时长），汇聚窗口与扩散窗口都按它算。
 */
const useIntroParticles = (
    canvasRef: React.RefObject<HTMLCanvasElement | null>,
    mode: 'animated' | 'static' | 'none',
    totalMs: number,
): void => {
    React.useEffect(() => {
        if (mode === 'none') return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const context = canvas.getContext('2d');
        if (!context) return;

        let rafId = 0;
        let cancelled = false;
        let particles: Particle[] = [];
        let width = 0;
        let height = 0;
        let maxRadius = 0;

        const draw = (progress: number, elapsedMs: number): void => {
            context.clearRect(0, 0, width, height);
            if (width === 0 || height === 0) return;
            const cx = width / 2;
            const cy = height / 2 - 20;
            // 汇聚 0.15–0.375、扩散 0.8125–1（与 full 时间线的 1200–3000 / 6500–8000 对齐）。
            const converge = smoothstep(0.15, 0.375, progress);
            const diffuse = smoothstep(0.8125, 1, progress);
            // 中央柔和光线：汇聚时亮起，扩散时散开变淡。
            const glowRadius = Math.min(width, height) * (0.16 + 0.14 * converge + 0.22 * diffuse);
            const glowAlpha = 0.1 + 0.12 * converge - 0.1 * diffuse;
            if (glowAlpha > 0) {
                const glow = context.createRadialGradient(cx, cy, 0, cx, cy, glowRadius);
                glow.addColorStop(0, `rgba(182,186,243,${glowAlpha.toFixed(3)})`);
                glow.addColorStop(1, 'rgba(182,186,243,0)');
                context.fillStyle = glow;
                context.fillRect(cx - glowRadius, cy - glowRadius, glowRadius * 2, glowRadius * 2);
            }
            for (const particle of particles) {
                const radius = particle.startRadius
                    + (particle.endRadius - particle.startRadius) * converge;
                const spreadRadius = radius * (1 + diffuse * 1.6);
                const angle = particle.angle + particle.drift * (elapsedMs / 1000);
                const x = cx + Math.cos(angle) * spreadRadius;
                const y = cy + Math.sin(angle) * spreadRadius * 0.82;
                const twinkle = 0.75 + 0.25 * Math.sin(elapsedMs / 700 + particle.twinkle);
                const alpha = particle.alpha * twinkle * (1 - diffuse * 0.9);
                if (alpha <= 0.01) continue;
                context.beginPath();
                context.arc(x, y, particle.size, 0, Math.PI * 2);
                context.fillStyle = `rgba(${particle.color},${alpha.toFixed(3)})`;
                context.fill();
            }
        };

        const resize = (): void => {
            const dpr = Math.min(2, window.devicePixelRatio || 1);
            width = canvas.clientWidth;
            height = canvas.clientHeight;
            canvas.width = Math.max(1, Math.floor(width * dpr));
            canvas.height = Math.max(1, Math.floor(height * dpr));
            context.setTransform(dpr, 0, 0, dpr, 0, 0);
            maxRadius = Math.max(width, height) * 0.55;
            const count = width < 640 ? MOBILE_PARTICLE_COUNT : DESKTOP_PARTICLE_COUNT;
            particles = makeParticles(count, maxRadius);
            // 静态帧没有 rAF 循环：窗口变尺寸会清空画布，这里补画一帧。
            if (mode === 'static') draw(0.25, 0);
        };
        resize();
        window.addEventListener('resize', resize);

        if (mode === 'static') {
            draw(0.25, 0);
        } else {
            const start = performance.now();
            const tick = (now: number): void => {
                if (cancelled) return;
                const elapsed = now - start;
                draw(Math.min(1, elapsed / totalMs), elapsed);
                if (elapsed < totalMs + 500) {
                    rafId = requestAnimationFrame(tick);
                }
            };
            rafId = requestAnimationFrame(tick);
        }

        return () => {
            cancelled = true;
            cancelAnimationFrame(rafId);
            window.removeEventListener('resize', resize);
        };
    }, [canvasRef, mode, totalMs]);
};

/** 异常兜底：Intro 自己的渲染/动画出错时直接不渲染，播放器照常在下面。 */
class CinematicIntroErrorBoundary extends React.Component<
    { children: React.ReactNode },
    { hasError: boolean }
> {
    constructor(props: { children: React.ReactNode }) {
        super(props);
        this.state = { hasError: false };
    }

    static getDerivedStateFromError(): { hasError: boolean } {
        return { hasError: true };
    }

    componentDidCatch(error: Error): void {
        console.warn('[CinematicIntro] intro failed, falling back to the player', error);
    }

    render(): React.ReactNode {
        if (this.state.hasError) return null;
        return this.props.children;
    }
}

const CinematicIntroInner: React.FC<{ onDone: () => void }> = ({ onDone }) => {
    const { t } = useTranslation();

    // 变体只在首次渲染时判定一次，写进 state：StrictMode 下 effect 跑两遍也不会重判。
    // seen 键只在自然播完/明确跳过时写（M1），判定这一刻读到的 seen 不会被污染。
    const [variant] = React.useState<CinematicIntroVariant>(() => {
        const skipped = shouldSkipCinematicIntro({
            search: window.location.search,
            pathname: window.location.pathname,
            isMainApp: isMainAppSurface,
        });
        return decideIntroVariant({
            seen: readIntroSeen(),
            // 减动态走动效面的开关（H1）：直接读裸 matchMedia 会绕过应用的动效设置体系，
            // 复现 issue #370（系统偏好强制降级、用户无覆盖入口）。readReducedMotion 读的是
            // store：自己的开关优先，系统偏好只在用户主动打开“跟随系统”时才参与。
            reducedMotion: readReducedMotion('cinematicIntro'),
            skipped,
            // ?intro=full 强制播完整版（验收、演示用）：已看过也不走精简版，
            // 但减动态和跳过仍优先——无障碍和 OBS 场景不被覆盖。
            forceFull: shouldForceFullIntro(window.location.search),
        });
    });
    const [phase, setPhase] = React.useState<CinematicIntroPhase>(() => (
        variant === 'skip' ? 'reveal' : phaseAtElapsedMs(variant, 0)
    ));
    const [exiting, setExiting] = React.useState(false);
    const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
    const finishedRef = React.useRef(false);
    const finishTimerRef = React.useRef(0);
    const onDoneRef = React.useRef(onDone);
    onDoneRef.current = onDone;

    const totalMs = variant === 'skip' ? 0 : totalMsForVariant(variant);
    useIntroParticles(
        canvasRef,
        variant === 'full' ? 'animated' : variant === 'compact' ? 'static' : 'none',
        totalMs,
    );

    // 淡出再卸载：跳过/自然播完/超时兜底都走 400ms 淡出，避免硬切；variant==='skip'
    // 时没有遮罩可淡，直接卸载。
    const finish = React.useCallback((withFade: boolean) => {
        if (finishedRef.current) return;
        finishedRef.current = true;
        if (withFade) {
            setExiting(true);
            finishTimerRef.current = window.setTimeout(() => onDoneRef.current(), SKIP_FADE_MS);
        } else {
            onDoneRef.current();
        }
    }, []);

    // 明确跳过：用户表示不想看，写“已看过”标记（M1：shouldMarkIntroSeen('skipped') 恒为真）。
    const skipIntro = React.useCallback(() => {
        if (shouldMarkIntroSeen(variant, 'skipped')) markIntroSeen();
        finish(true);
    }, [variant, finish]);

    React.useEffect(() => {
        if (variant === 'skip') {
            finish(false);
            return;
        }
        const timers: number[] = [];
        // 每一段结束时切到下一相位（不是重复设当前相位）。
        const phases = INTRO_PHASES[variant];
        for (let index = 0; index < phases.length - 1; index += 1) {
            const nextPhase = phases[index + 1].phase;
            const atMs = phases[index].endMs;
            timers.push(window.setTimeout(() => setPhase(nextPhase), atMs));
        }
        // 自然播完：揭示过渡落定后淡出卸载（M2：不再假设定时器准时，始终走 400ms 淡出——
        // 后台节流导致相位与完成在同一任务里触发时也不会硬切）。完整版自然播完才写“已看过”（M1）。
        // 纵深防御：若绝对超时已先触发（L-b），这里直接返回，不再写键。
        timers.push(window.setTimeout(() => {
            if (finishedRef.current) return;
            if (shouldMarkIntroSeen(variant, 'completed')) markIntroSeen();
            finish(true);
        }, totalMsForVariant(variant) + REVEAL_SETTLE_MS));
        // 绝对超时兜底：8600ms 触发 + 400ms 淡出，前台 9000ms 内必定卸载（M2；后台节流时
        // 定时器本身会被延迟）；超时不写“已看过”（M1）。
        timers.push(window.setTimeout(
            () => finish(true),
            CINEMATIC_INTRO_ABSOLUTE_TIMEOUT_MS,
        ));
        const onKeyDown = (event: KeyboardEvent): void => {
            if (event.key === 'Escape') skipIntro();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => {
            for (const timer of timers) window.clearTimeout(timer);
            window.clearTimeout(finishTimerRef.current);
            window.removeEventListener('keydown', onKeyDown);
        };
    }, [variant, finish, skipIntro]);

    // 无障碍（L3）：开场是 role="dialog"，挂载时把焦点移入跳过按钮，卸载时还给之前聚焦的元素。
    const skipButtonRef = React.useRef<HTMLButtonElement | null>(null);
    React.useEffect(() => {
        const previous = document.activeElement as HTMLElement | null;
        skipButtonRef.current?.focus({ preventScroll: true });
        return () => {
            if (previous && typeof previous.focus === 'function') previous.focus({ preventScroll: true });
        };
    }, []);

    if (variant === 'skip') return null;

    return (
        <div
            className={
                `cinematic-intro cinematic-intro--variant-${variant} cinematic-intro--phase-${phase}`
                + (exiting ? ' is-exiting' : '')
            }
            data-testid="cinematic-intro"
            data-variant={variant}
            data-phase={phase}
            role="dialog"
            aria-label={t('cinematicIntro.title')}
            onClick={skipIntro}
        >
            <canvas
                ref={canvasRef}
                className="cinematic-intro__particles"
                data-testid="cinematic-intro-particles"
                aria-hidden="true"
            />
            <div className="cinematic-intro__center">
                <img
                    src="/icon.svg"
                    className="cinematic-intro__logo"
                    data-testid="cinematic-intro-logo"
                    alt=""
                    draggable={false}
                />
                <p className="cinematic-intro__wordmark" data-testid="cinematic-intro-wordmark">Folia</p>
            </div>
            <button
                type="button"
                ref={skipButtonRef}
                className="cinematic-intro__skip"
                data-testid="cinematic-intro-skip"
                aria-label={t('cinematicIntro.skipIntro')}
                onClick={skipIntro}
            >
                <SkipForward className="cinematic-intro__skip-icon" aria-hidden="true" />
                {t('cinematicIntro.skip')}
            </button>
        </div>
    );
};

// src/components/cinematicIntro/CinematicIntro.tsx
// 电影级开场动画的入口：AppSplashGate 在它下面挂播放器，见上。
const CinematicIntro: React.FC<{ onDone: () => void }> = ({ onDone }) => (
    <CinematicIntroErrorBoundary>
        <CinematicIntroInner onDone={onDone} />
    </CinematicIntroErrorBoundary>
);

export default CinematicIntro;
