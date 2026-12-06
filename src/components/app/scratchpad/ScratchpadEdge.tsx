import React, { useRef } from 'react';
import type { ScratchpadHandleStyle } from '../../../stores/useScratchpadSettingsStore';
import ScratchpadHandleRest from './ScratchpadHandleRest';
import ScratchpadShape from './ScratchpadShape';
import { exceedsEdgeDragSlop, pointerYToEdgePosition } from './scratchpadEdgePosition';

// src/components/app/scratchpad/ScratchpadEdge.tsx
// 左缘的热区：常驻时只露一点点（ScratchpadHandleRest，样式在设置里选，小而半透明，不打扰页面）；指针进来或键盘聚焦时，
// 完整的标签从左边滑出来——一条竖着的米白小信息条：红顶边、圆形记号、竖排「速记簿」、红色计数斜块、网点纹理，方正的长方形。
// 位置是设置里的「悬浮标签高度」（左上 72px 起），滑块能挪，直接拖这条也能挪。收进新歌时常驻的那一点闪一下。展开与否全由 CSS 的 :hover / :focus-within 管。
//
// 高度能拖：按住左缘这条直接上下拖，松开就落在新高度（走设置里的「悬浮标签高度」，和设置页的滑块是同一个值）。
// 拖动只改高度，不离左缘。拖的时候不开关抽屉：挪过 6px 才算拖，松开那一下 click 吃掉；没挪过照常是点按。
// 手柄平时 pointer-events-none（只在 :hover / :focus-within 时可点），所以拖的手柄挂在外层这条热区上——
// 它常驻接指针，手指按在常驻那一点上也能直接拖，不用先点出来。

type ScratchpadEdgeProps = {
    handleStyle: ScratchpadHandleStyle;
    /** 0..1：设置里的「悬浮标签高度」。 */
    position: number;
    count: number;
    pulsing: boolean;
    title: string;
    label: string;
    /** 悬停提示（带开合的快捷键）。 */
    hint: string;
    onToggle: () => void;
    handleRef: React.Ref<HTMLButtonElement>;
    /** 拖动中实时报上来的高度（0..1）：宿主先拿它跟着手指走，松开才落盘。 */
    onDragPosition?: (position: number) => void;
    /** 拖完松开的高度（0..1）：宿主落盘。 */
    onDragEnd?: (position: number) => void;
    /** 拖一半被系统收走：宿主把拖动中的高度清掉，回到拖之前的位置。 */
    onDragCancel?: () => void;
};

/** 拖动途中的一笔：按下时那一点、按住处离把手顶的距离、把手当时的高度、指针捕获拿没拿到。 */
type EdgeDrag = {
    pointerId: number;
    startX: number;
    startY: number;
    grabOffsetY: number;
    edgeHeight: number;
    dragging: boolean;
    captured: boolean;
};

const ScratchpadEdge: React.FC<ScratchpadEdgeProps> = ({ handleStyle, position, count, pulsing, title, label, hint, onToggle, handleRef, onDragPosition, onDragEnd, onDragCancel }) => {
    const dragRef = useRef<EdgeDrag | null>(null);
    /** 拖完那一下 click：吃掉，别当成开关抽屉。键盘发的 click 没有按下，不会置上。 */
    const draggedRef = useRef(false);

    /** 按住的那一点（相对把手顶不动）换成 0..1 的高度：拖动中、松开时都按同一条算。 */
    const positionFromPointer = (event: React.PointerEvent, drag: EdgeDrag) => pointerYToEdgePosition(
        event.clientY,
        drag.grabOffsetY,
        window.innerHeight,
        drag.edgeHeight,
    );

    const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        // 只认主按键：右键拖左缘也会挪把手，桌面上没有意义。
        if (event.button !== 0) {
            return;
        }
        const rect = event.currentTarget.getBoundingClientRect();
        dragRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            grabOffsetY: event.clientY - rect.top,
            edgeHeight: rect.height,
            dragging: false,
            captured: false,
        };
    };

    const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) {
            return;
        }
        if (!drag.dragging) {
            if (!exceedsEdgeDragSlop(event.clientX - drag.startX, event.clientY - drag.startY)) {
                return;
            }
            drag.dragging = true;
            try {
                // 拖起来才捕获：点按那一下不捕获，松开的 click 照常以按钮为目标。
                // 捕获落在热区上，拖完的 click 以热区为目标，本来就到不了按钮的 onClick；
                // draggedRef 是第二道，只防捕获没拿到的情况（见松开那处）。
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.captured = true;
            } catch {
                // 捕获不到照常拖：手指只要还在热区上，move 就还会来。
            }
        }
        onDragPosition?.(positionFromPointer(event, drag));
    };

    const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        dragRef.current = null;
        if (!drag || drag.pointerId !== event.pointerId || !drag.dragging) {
            return;
        }
        // 拖完那一下 click 只在捕获没拿到时才要吃掉：捕获成功时它以热区为目标，
        // 到不了按钮的 onClick，立这面旗反而会吃掉下一次真正的点按（点按或键盘）。
        draggedRef.current = !drag.captured;
        onDragEnd?.(positionFromPointer(event, drag));
    };

    const handlePointerCancel = () => {
        const drag = dragRef.current;
        dragRef.current = null;
        if (!drag || !drag.dragging) {
            return;
        }
        onDragCancel?.();
    };

    return (
        <div
            className={`scratchpad-edge is-${handleStyle}${count > 0 ? ' has-entries' : ''}${pulsing ? ' is-pulsing' : ''}`}
            style={{ '--scratchpad-edge-position': position } as React.CSSProperties}
            data-ponder="scratchpad"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
        >
            <span className="scratchpad-edge-rest" aria-hidden="true">
                <ScratchpadHandleRest handleStyle={handleStyle} />
            </span>
            <button
                ref={handleRef}
                type="button"
                className="scratchpad-handle"
                data-testid="scratchpad-handle"
                title={hint}
                aria-label={label}
                aria-expanded={false}
                onClick={() => {
                    if (draggedRef.current) {
                        draggedRef.current = false;
                        return;
                    }
                    onToggle();
                }}
            >
                <span className="scratchpad-handle-paper">
                    <span className="scratchpad-handle-texture" aria-hidden="true" />
                    <span className="scratchpad-handle-body">
                        <ScratchpadShape kind="circle" size={14} fill="var(--scratchpad-mark)" />
                        <span className="scratchpad-handle-title">{title}</span>
                        {count > 0 && <span className="scratchpad-handle-count"><span>{count}</span></span>}
                        <ScratchpadShape kind="circle" size={12} fill="none" stroke="var(--scratchpad-ink)" strokeWidth={2} />
                    </span>
                </span>
            </button>
        </div>
    );
};

export default ScratchpadEdge;
