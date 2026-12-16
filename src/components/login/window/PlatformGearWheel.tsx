import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';
import { useMotionValue, useMotionValueEvent, type MotionValue } from 'framer-motion';
import type { OnlineProviderId, ProviderAccountSummary } from '../../../types/onlineMusic';
import { omni } from '../../../services/onlineMusic/omni';
import { providerDisplayName } from '../../../i18n/providerName';
import { useKitReducedMotion } from '../../modal/settings/kit/motion';
import { AccountPicture, PlatformMark, platformMarkOf } from '../PlatformMark';
import { rowFallbackNoteKey, rowStatus, type RowStatus } from '../platformRows';
import { filterRows } from './loginView';
import {
    GEAR_ITEM_HEIGHT_PX,
    gearCenterIndex,
    gearItemPose,
    gearTapIndex,
    gearKeyboardIndex,
    gearOffsetFromDrag,
    gearRestIndex,
    gearSettleDurationMs,
    gearSettleEase,
    gearSnapIndex,
    nearestAvailableGearIndex,
    resolveGearLand,
    rubberBandGearOffset,
} from './platformGearModel';

// src/components/login/window/PlatformGearWheel.tsx
// 登录窗口左边的平台齿轮滚轮：平台竖着排成一圈齿，中间一项是选中的，
// 上下项随离中心的距离转开、缩小、淡下去（姿态规则在
// platformGearModel.ts）。上下拖动/划动像转齿轮，松手吸附到最近的
// 可用平台、落定才切换（拖动途中不开始登录、不取二维码）；轻点一项
// 滚到中间并选中；滚轮和方向键/Home/End 同样切换。够不着的平台
// （off）灰着转过去，不吸附选中。选中就是中间那道普通高亮框，内容
// 与框边留足内边距，不用液态玻璃。从 12 个平台起上面有搜索框，
// 筛出的平台照样成一圈齿。减动效时不转，直接落定。

/** 从这么多个平台起有搜索框。 */
const SEARCH_FROM = 12;

/** 一项名字下面那一句：登录着的是谁，或者这个平台此刻的状态。粘贴链接的行已绑定时说已绑定，不再说无需登录；掩码太长不放这一行，只在右边的那一幅里露。 */
const RowNote: React.FC<{ row: ProviderAccountSummary; status: RowStatus; bound?: boolean }> = ({ row, status, bound = false }) => {
    const { t } = useTranslation();
    if (status === 'signed-in') {
        return (
            <span className="flex min-w-0 items-center gap-1.5 text-[11.5px] leading-4 text-[color:var(--st-t3)]">
                <i aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--st-ok)]" />
                <span className="truncate">{row.user?.nickname || t('login.rowSignedIn')}</span>
            </span>
        );
    }
    if (status === 'link-paste' && bound) {
        return (
            <span className="flex min-w-0 items-center gap-1.5 text-[11.5px] leading-4 text-[color:var(--st-t3)]">
                <i aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--st-ok)]" />
                <span className="truncate">{t('login.rowLinkPasteBound')}</span>
            </span>
        );
    }
    const noteKey = rowFallbackNoteKey(row, status);
    const text = t(noteKey);
    return (
        <span className={`truncate text-[11.5px] leading-4 ${status === 'ran-out' || noteKey === 'login.rowSignInFailed' ? 'text-[color:var(--st-warn)]' : 'text-[color:var(--st-t3)]'}`}>{text}</span>
    );
};


type GearRowProps = {
    row: ProviderAccountSummary;
    index: number;
    offset: MotionValue<number>;
    status: RowStatus;
    bound: boolean;
    chosen: boolean;
    centered: boolean;
};

/** 齿轮的一项：位置/姿态由滚轮 MotionValue 直写 transform/opacity，
 *  拖动逐帧不重渲染 React；名字与状态只在行本身变化时重画。 */
const GearRow = React.memo(({ row, index, offset, status, bound, chosen, centered }: GearRowProps) => {
    const { t } = useTranslation();
    const name = providerDisplayName(t, row);
    const state = status === 'signed-in' ? t('login.rowSignedIn') : status === 'ran-out' ? t('login.rowRanOut') : status === 'off' ? t(row.availability.messageKey ?? 'home.providerNotConfigured') : status === 'link-paste' && bound ? t('login.rowLinkPasteBound') : null;
    const rowRef = useRef<HTMLDivElement>(null);
    const poseStyle = (value: number): React.CSSProperties => {
        const distance = index - value;
        const pose = gearItemPose(distance);
        return {
            opacity: pose.opacity * (status === 'off' ? 0.45 : 1),
            transform: `translateY(${distance * GEAR_ITEM_HEIGHT_PX}px) rotateX(${pose.rotateXDeg}deg) scale(${pose.scale})`,
        };
    };
    // 逐帧直写 DOM，不经 React 渲染，也不等 framer 的帧批处理。
    useMotionValueEvent(offset, 'change', value => {
        const node = rowRef.current;
        if (!node) return;
        const style = poseStyle(value);
        node.style.transform = style.transform as string;
        node.style.opacity = String(style.opacity);
    });
    return (
        <div
            ref={rowRef}
            id={`login-row-${row.providerId}`}
            data-row={row.providerId}
            role="option"
            aria-label={state ? `${name} · ${state}` : undefined}
            aria-selected={chosen}
            aria-disabled={status === 'off' || undefined}
            className={`pointer-events-none absolute inset-x-0 top-1/2 z-10 flex items-center gap-2.5 px-3 min-[560px]:px-4 ${centered ? 'text-[color:var(--st-t1)]' : 'text-[color:var(--st-t2)]'}`}
            style={{ height: GEAR_ITEM_HEIGHT_PX, marginTop: -GEAR_ITEM_HEIGHT_PX / 2, ...poseStyle(offset.get()) }}
        >
            <PlatformMark providerId={row.providerId} label={name} size={26} ranOut={status === 'ran-out'} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[13px] font-medium leading-[18px]">{name}</span>
                <RowNote row={row} status={status} bound={bound} />
            </span>
            {status === 'signed-in' && row.user && (
                <span className="hidden shrink-0 min-[560px]:inline-flex">
                    <AccountPicture user={row.user} size={22} />
                </span>
            )}
        </div>
    );
});

type PlatformGearWheelProps = {
    /** 排好顺序的平台。 */
    rows: ProviderAccountSummary[];
    chosenId: OnlineProviderId | null;
    onChoose: (provider: ProviderAccountSummary) => void;
};

type DragSession = {
    pointerId: number;
    startY: number;
    startOffset: number;
    moved: boolean;
    /** 按下时滚轮还没落定（吸附中/滚轮定时器中/停在半格）：轻点已选也要先回正落定再处理。 */
    wasUnsettled: boolean;
    samples: { at: number; offset: number }[];
};

export const PlatformGearWheel: React.FC<PlatformGearWheelProps> = ({ rows, chosenId, onChoose }) => {
    const { t } = useTranslation();
    const still = useKitReducedMotion();
    const [query, setQuery] = useState('');
    const shown = rows.length >= SEARCH_FROM ? filterRows(rows, query, row => providerDisplayName(t, row)) : rows;
    const disabled = shown.map(row => rowStatus(row) === 'off');
    const chosenIndex = shown.findIndex(row => row.providerId === chosenId);
    // 滚轮位置：第几项在中间，可以是小数。初值落在选中的平台上，
    // 没有选中就落在第一个可用平台上。
    // 最新的一份 shown/chosenId/onChoose 给动画与滚轮回调读：它们在
    // 定时器和帧回调里跑，闭包里那份可能已经旧了。
    const latestRef = useRef({ shown, chosenId, onChoose });
    latestRef.current = { shown, chosenId, onChoose };
    const [initialOffset] = useState(() => {
        const at = rows.findIndex(row => row.providerId === chosenId);
        return at >= 0 ? at : Math.max(nearestAvailableGearIndex(0, rows.map(row => rowStatus(row) === 'off')), 0);
    });
    // 逐帧位置走 MotionValue 直写各行 transform/opacity，不进 React
    // state（frontend-runtime-guardrails）；只有离散的中心项进 state，
    // 且只在它真变化时更新。
    const offsetMV = useMotionValue(initialOffset);
    const offsetRef = useRef(initialOffset);
    const [centerIndex, setCenterIndex] = useState(() => gearCenterIndex(initialOffset, rows.length));
    const applyOffset = (next: number) => {
        offsetRef.current = next;
        offsetMV.set(next);
        const center = gearCenterIndex(next, latestRef.current.shown.length);
        setCenterIndex(current => (current === center ? current : center));
    };
    const viewportRef = useRef<HTMLDivElement>(null);
    const dragRef = useRef<DragSession | null>(null);
    const settleRef = useRef<{ frame: number; target: number; targetId: OnlineProviderId | null; commit: boolean; rechoose: boolean; chosenAtStart: OnlineProviderId | null } | null>(null);
    const wheelTimerRef = useRef<number | null>(null);
    const wheelingRef = useRef(false);
    /** 减动效滚轮累积到的位置（还没落定）；null 是没在累积。 */
    const wheelAccumRef = useRef<number | null>(null);
    const [grabbing, setGrabbing] = useState(false);
    const stillRef = useRef(still);
    stillRef.current = still;

    const cancelSettle = () => {
        if (settleRef.current) cancelAnimationFrame(settleRef.current.frame);
        settleRef.current = null;
    };

    /** 清掉滚轮停手吸附的定时器：键盘、搜索、轻点、外部改选都先清它，不让它事后把滚轮拽走。 */
    const clearWheelTimer = () => {
        if (wheelTimerRef.current !== null) window.clearTimeout(wheelTimerRef.current);
        wheelTimerRef.current = null;
        wheelingRef.current = false;
        wheelAccumRef.current = null;
    };

    /** 滚轮落定了没有：不在吸附、不在滚轮定时器里、位置正好在一格上。 */
    const isSettled = (): boolean => (
        settleRef.current === null && wheelTimerRef.current === null && Number.isInteger(offsetRef.current)
    );

    /** 吸附落定才切换：落定的就是已选中的平台就不重复触发登录
     *  （rechoose 是用户明说再选一次：回正落定后照样触发）；
     *  吸附途中选中被外面改成了别的平台，也不反过来覆盖它。 */
    const commitIndex = (index: number, chosenAtStart: OnlineProviderId | null, rechoose: boolean) => {
        const { shown: current, chosenId: chosen, onChoose: choose } = latestRef.current;
        const row = current.at(index);
        if (row && chosen === chosenAtStart && (row.providerId !== chosen || rechoose)) choose(row);
    };

    /**
     * 把滚轮转到 index 项并停稳；commit 时落定那一刻才切换平台。
     * 目标按平台身份记：落定复核身份与可用性（resolveGearLand），
     * 途中列表重排/变短/目标被筛掉或变 off 就回正停稳、不选错。
     * index 为 -1（没有可用项可吸附）时回正到已选或最近整数格。
     */
    const settleTo = (index: number, commit: boolean, rechoose = false) => {
        const { shown: current, chosenId: chosen } = latestRef.current;
        const target = index >= 0 ? index : gearRestIndex(offsetRef.current, current.findIndex(row => row.providerId === chosen), current.length);
        const targetId = current.at(target)?.providerId ?? null;
        cancelSettle();
        const from = offsetRef.current;
        const chosenAtStart = chosen;
        const land = () => {
            const { shown: rowsNow, chosenId: chosenNow } = latestRef.current;
            const resolved = resolveGearLand(targetId, rowsNow.map(row => row.providerId), rowsNow.map(row => rowStatus(row) === 'off'), chosenNow, offsetRef.current);
            if (resolved.index !== target && Math.abs(offsetRef.current - resolved.index) > 0.001) {
                // 目标挪了位置或已不可用：转到复核出的那一格再停稳，
                // 能不能切换由那一格的落定再判（不可用时不切换）。
                settleTo(resolved.index, commit && resolved.usable, rechoose && resolved.usable);
                return;
            }
            applyOffset(resolved.index);
            if (commit && resolved.usable) commitIndex(resolved.index, chosenAtStart, rechoose);
        };
        const duration = gearSettleDurationMs(target - from, still);
        if (duration === 0 || Math.abs(target - from) < 0.001) {
            land();
            return;
        }
        const startedAt = performance.now();
        const step = (now: number) => {
            const progress = (now - startedAt) / duration;
            if (progress >= 1) {
                settleRef.current = null;
                land();
                return;
            }
            applyOffset(from + (target - from) * gearSettleEase(progress));
            if (settleRef.current) settleRef.current.frame = requestAnimationFrame(step);
        };
        settleRef.current = { frame: requestAnimationFrame(step), target, targetId, commit, rechoose, chosenAtStart };
    };

    // 选中被外面改掉（打开窗口落在某个平台、登录后顺序变了、搜索把
    // 选中的筛掉）：滚轮跟过去，不反过来触发切换。外部改选先清滚轮
    // 定时器；拖动中不插手——那时位置归手指管，松手吸附再复核身份。
    const shownKey = shown.map(row => row.providerId).join('\n');
    const prevChosenRef = useRef(chosenId);
    useEffect(() => {
        const externalChange = prevChosenRef.current !== chosenId;
        prevChosenRef.current = chosenId;
        if (externalChange) clearWheelTimer();
        if (dragRef.current || wheelingRef.current) return;
        if (settleRef.current?.commit && !externalChange) return;
        if (settleRef.current?.commit && externalChange) cancelSettle();
        const target = chosenIndex >= 0 ? chosenIndex : nearestAvailableGearIndex(offsetRef.current, disabled);
        if (target >= 0 && Math.abs(offsetRef.current - target) > 0.001 && settleRef.current?.target !== target) {
            settleTo(target, false);
        } else if (target < 0 && Math.abs(offsetRef.current - gearRestIndex(offsetRef.current, chosenIndex, shown.length)) > 0.001) {
            // 全 off/只筛出 off：回正到已选或最近整数格停稳，不停半格。
            settleTo(gearRestIndex(offsetRef.current, chosenIndex, shown.length), false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- shownKey 变了就是一圈齿换了人；disabled 随 shown 走，不单独盯。
    }, [chosenIndex, chosenId, shownKey]);

    // 减动效打开时（包括吸附/滚轮途中刚切换设置）：清定时器，吸附
    // 直接落定，不留半格。
    useEffect(() => {
        if (!still) return;
        clearWheelTimer();
        const settling = settleRef.current;
        if (settling) {
            cancelSettle();
            settleTo(settling.target, settling.commit, settling.rechoose);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在减动效开关变化时收尾，settleTo 读最新 ref。
    }, [still]);

    // 卸载时停掉吸附动画和滚轮定时器，不留帧回调。
    useEffect(() => () => {
        cancelSettle();
        if (wheelTimerRef.current !== null) window.clearTimeout(wheelTimerRef.current);
    }, []);

    // 鼠标滚轮/触控板：位置跟着滚，停手一小会儿吸附落定才切换。
    // 要拦下默认滚动（不让窗口跟着滚），所以是非 passive 监听。
    useEffect(() => {
        const viewport = viewportRef.current;
        if (!viewport) return undefined;
        const onWheel = (event: WheelEvent) => {
            const { shown: current } = latestRef.current;
            if (current.length <= 1 || dragRef.current) return;
            const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
            const delta = event.deltaY * unit;
            if (delta === 0) return;
            // 已到头还继续同向滚：放行给窗口滚动，不把滚轮困在列里。
            if ((delta < 0 && offsetRef.current <= 0) || (delta > 0 && offsetRef.current >= current.length - 1)) return;
            event.preventDefault();
            if (stillRef.current) {
                // 减动效：小步位移先累积（触控板一事件只有几 px，
                // 立即吸附会每次弹回原项、永远切不了），停手 150ms
                // 后直接落定切换，途中不转、不画中间位置。
                cancelSettle();
                wheelingRef.current = true;
                wheelAccumRef.current = rubberBandGearOffset((wheelAccumRef.current ?? offsetRef.current) + (delta / GEAR_ITEM_HEIGHT_PX) * 0.6, current.length);
                if (wheelTimerRef.current !== null) window.clearTimeout(wheelTimerRef.current);
                wheelTimerRef.current = window.setTimeout(() => {
                    wheelTimerRef.current = null;
                    wheelingRef.current = false;
                    const accumulated = wheelAccumRef.current ?? offsetRef.current;
                    wheelAccumRef.current = null;
                    const { shown: rowsNow } = latestRef.current;
                    settleTo(gearSnapIndex(accumulated, 0, rowsNow.map(row => rowStatus(row) === 'off')), true);
                }, 150);
                return;
            }
            cancelSettle();
            wheelingRef.current = true;
            applyOffset(rubberBandGearOffset(offsetRef.current + (delta / GEAR_ITEM_HEIGHT_PX) * 0.6, current.length));
            if (wheelTimerRef.current !== null) window.clearTimeout(wheelTimerRef.current);
            wheelTimerRef.current = window.setTimeout(() => {
                wheelTimerRef.current = null;
                wheelingRef.current = false;
                const { shown: rowsNow } = latestRef.current;
                settleTo(gearSnapIndex(offsetRef.current, 0, rowsNow.map(row => rowStatus(row) === 'off')), true);
            }, 150);
        };
        viewport.addEventListener('wheel', onWheel, { passive: false });
        return () => viewport.removeEventListener('wheel', onWheel);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- settleTo/applyOffset 只读 ref 与最新 props，挂一次就够。
    }, []);

    const visualCenter = shown.length === 0 ? -1 : Math.min(Math.max(centerIndex, 0), shown.length - 1);

    const handleKeyDown = (event: React.KeyboardEvent) => {
        // 输入法组字中的回车/方向键是选词用的，不切换平台。
        if (event.nativeEvent.isComposing || event.key === 'Process') return;
        // 搜索框里 Home/End 和空格是打字用的；上下键和回车照样切换。
        const inField = event.target instanceof HTMLInputElement;
        if (dragRef.current) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || (!inField && (event.key === 'Home' || event.key === 'End'))) {
            clearWheelTimer();
            const base = settleRef.current?.target ?? (visualCenter >= 0 ? visualCenter : chosenIndex);
            const target = gearKeyboardIndex(base, event.key, disabled);
            settleTo(target, true);
            event.preventDefault();
        } else if (event.key === 'Enter' || (!inField && event.key === ' ')) {
            clearWheelTimer();
            // 中间那一项再按一次就是再选一次（登录失效时靠它重来）。
            // 还没落定时不立即触发：先吸附回正，落定后再按结果处理。
            const row = shown.at(visualCenter);
            if (row && !disabled[visualCenter]) {
                if (row.providerId === chosenId && isSettled()) onChoose(row);
                else settleTo(visualCenter, true, row.providerId === chosenId);
            } else {
                settleTo(-1, false);
            }
            event.preventDefault();
        }
    };

    const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        if (dragRef.current || shown.length === 0) return;
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        const wasUnsettled = !isSettled();
        cancelSettle();
        clearWheelTimer();
        // 按下就把焦点给滚轮：之后方向键/回车直接管它，不用先 Tab。
        event.currentTarget.focus({ preventScroll: true });
        dragRef.current = {
            pointerId: event.pointerId,
            startY: event.clientY,
            startOffset: offsetRef.current,
            moved: false,
            wasUnsettled,
            samples: [{ at: performance.now(), offset: offsetRef.current }],
        };
        setGrabbing(true);
        // 鼠标/笔捕获到滚轮上，拖出列外也跟手；触摸本就隐式捕获到
        // 落点，落点是滚轮本身（各项不接指针），不用转移。
        if (event.pointerType !== 'touch' && typeof event.currentTarget.setPointerCapture === 'function') {
            try {
                event.currentTarget.setPointerCapture(event.pointerId);
            } catch {
                // 捕获不了就靠冒泡，拖出列外松手走 pointercancel 收尾。
            }
        }
    };

    const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag || event.pointerId !== drag.pointerId) return;
        const deltaY = event.clientY - drag.startY;
        if (Math.abs(deltaY) > 5) drag.moved = true;
        if (!drag.moved) return;
        const next = gearOffsetFromDrag(drag.startOffset, deltaY, shown.length);
        applyOffset(next);
        const now = performance.now();
        drag.samples.push({ at: now, offset: next });
        drag.samples = drag.samples.filter(sample => now - sample.at <= 120);
    };

    const endDrag = (event: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
        const drag = dragRef.current;
        if (!drag || event.pointerId !== drag.pointerId) return;
        dragRef.current = null;
        setGrabbing(false);
        if (cancelled) {
            // 系统收回手势：不切换，滚回选中的平台（没有就最近可用项）。
            settleTo(chosenIndex >= 0 ? chosenIndex : nearestAvailableGearIndex(offsetRef.current, disabled), false);
            return;
        }
        if (!drag.moved) {
            // 轻点：点中哪一项就滚到中间并选中；点中已选中的中间项
            // 就是再选一次。off 项不选，滚轮也不动。
            const box = event.currentTarget.getBoundingClientRect();
            const index = gearTapIndex(offsetRef.current, event.clientY - (box.top + box.height / 2), shown.length);
            const row = shown.at(index);
            if (row && !disabled[index]) {
                if (index === chosenIndex && !drag.wasUnsettled && Math.abs(offsetRef.current - index) < 0.5) onChoose(row);
                // 轻点已选但按下时还没落定：先回正落定，再触发再选。
                else settleTo(index, true, index === chosenIndex);
            } else {
                // 点中 off 项或滚轮之外：不选，滚回选中的平台停稳。
                settleTo(chosenIndex >= 0 ? chosenIndex : nearestAvailableGearIndex(offsetRef.current, disabled), false);
            }
            return;
        }
        const now = performance.now();
        const first = drag.samples.find(sample => now - sample.at <= 120);
        const elapsed = first ? (now - first.at) / 1000 : 0;
        const velocity = first && elapsed > 0.01 ? (offsetRef.current - first.offset) / elapsed : 0;
        settleTo(gearSnapIndex(offsetRef.current, velocity, disabled), true);
    };

    const centerRow = shown.at(visualCenter);
    const fade = 'linear-gradient(to bottom, transparent, #000 16%, #000 84%, transparent)';

    return (
        <div className="flex h-full min-h-0 w-full min-w-0 flex-col">
            {rows.length >= SEARCH_FROM && (
                <label className="st-t-fast mb-1.5 flex h-8 shrink-0 items-center gap-2 rounded-lg bg-[var(--st-fill)] px-2.5 text-[color:var(--st-t3)] transition-shadow focus-within:shadow-[inset_0_0_0_1.5px_var(--st-line2)]">
                    <Search size={14} className="shrink-0" />
                    <input
                        value={query}
                        onChange={event => {
                            const value = event.target.value;
                            setQuery(value);
                            // 先按新词算出新列表再决定吸附：setQuery 还没渲染，
                            // latestRef/闭包里都是筛选前的旧列表，拿旧下标续上
                            // 吸附会转到空白处、甚至选中已被筛掉的平台。
                            const nextShown = filterRows(rows, value, row => providerDisplayName(t, row));
                            const nextDisabled = nextShown.map(row => rowStatus(row) === 'off');
                            latestRef.current = { ...latestRef.current, shown: nextShown };
                            const settling = settleRef.current;
                            cancelSettle();
                            clearWheelTimer();
                            const restTarget = () => {
                                const at = nextShown.findIndex(row => row.providerId === chosenId);
                                return at >= 0 ? at : nearestAvailableGearIndex(offsetRef.current, nextDisabled);
                            };
                            if (settling) {
                                const targetAt = settling.targetId === null ? -1 : nextShown.findIndex(row => row.providerId === settling.targetId);
                                if (targetAt >= 0 && !nextDisabled[targetAt]) settleTo(targetAt, settling.commit, settling.rechoose);
                                else settleTo(restTarget(), false);
                            } else if (!Number.isInteger(offsetRef.current)) {
                                settleTo(restTarget(), false);
                            }
                        }}
                        onKeyDown={handleKeyDown}
                        placeholder={t('login.searchPlatforms')}
                        aria-label={t('login.searchPlatforms')}
                        className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-[13px] text-[color:var(--st-t1)] outline-none placeholder:text-[color:var(--st-t3)]"
                    />
                </label>
            )}
            <div
                ref={viewportRef}
                role="listbox"
                tabIndex={0}
                aria-label={t('home.onlineProvider')}
                aria-activedescendant={centerRow ? `login-row-${centerRow.providerId}` : undefined}
                onKeyDown={handleKeyDown}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={event => endDrag(event, false)}
                onPointerCancel={event => endDrag(event, true)}
                // 竖向手势全归齿轮（touch-action none），不滚窗口；
                // 上下淡出靠 mask，中间高亮框不受影响。
                style={{ touchAction: 'none', perspective: '640px', WebkitMaskImage: fade, maskImage: fade }}
                className={`relative min-h-0 flex-1 select-none overflow-hidden rounded-lg outline-none [-webkit-touch-callout:none] focus-visible:shadow-[inset_0_0_0_2px_var(--st-accent)] ${grabbing ? 'cursor-grabbing' : 'cursor-grab'}`}
            >
                {/* 中间那道普通高亮框：实色底 + 描边，左边一道中间平台
                    的颜色。框不动，齿从框里转过去；内容与框边留了
                    内边距（框 inset 6px + 内容 px-3/4），不贴字。 */}
                {shown.length > 0 && (
                    <div
                        aria-hidden
                        className="st-t-fast pointer-events-none absolute inset-x-1.5 top-1/2 rounded-[14px] bg-[var(--st-fill2)] shadow-[inset_0_0_0_1px_var(--st-line2)] transition-colors"
                        style={{ height: GEAR_ITEM_HEIGHT_PX, marginTop: -GEAR_ITEM_HEIGHT_PX / 2 }}
                    >
                        <i
                            className="st-t-fast absolute left-0 top-1/2 h-[38%] w-[3px] -translate-y-1/2 rounded-full transition-[background-color,opacity]"
                            style={{
                                background: centerRow ? platformMarkOf(centerRow.providerId, providerDisplayName(t, centerRow)).color : 'transparent',
                                opacity: centerRow && centerRow.providerId === chosenId ? 1 : 0.45,
                            }}
                        />
                    </div>
                )}
                {shown.map((row, index) => {
                    const status = rowStatus(row);
                    // 粘贴链接的行现问声明：已绑定就画已绑定；声明是每次画的时候现取的，绑完、退出清除后打开窗口都是新鲜的。
                    const bound = status === 'link-paste' && omni.getLinkPastePanel(row.providerId)?.bound !== undefined;
                    return (
                        <GearRow
                            key={row.providerId}
                            row={row}
                            index={index}
                            offset={offsetMV}
                            status={status}
                            bound={bound}
                            chosen={row.providerId === chosenId}
                            centered={index === visualCenter}
                        />
                    );
                })}
                {shown.length === 0 && (
                    <p className="absolute inset-x-0 top-1/2 -translate-y-1/2 px-2 text-center text-[13px] text-[color:var(--st-t3)]">{t('login.noPlatformMatch')}</p>
                )}
            </div>
        </div>
    );
};

export default PlatformGearWheel;
