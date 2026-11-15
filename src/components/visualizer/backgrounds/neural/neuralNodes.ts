// src/components/visualizer/backgrounds/neural/neuralNodes.ts
// Deterministic node layout for the Neural background: the same seed always lays out the
// same network, so a resize or a remount does not reshuffle it. Positions are fractions of
// the canvas until the renderer scales them to pixels. Edges link each node to its nearest
// neighbours, capped so the per-frame draw stays cheap on mobile.

export interface NeuralNode {
    /** Horizontal position, 0..1 of the canvas width. */
    x: number;
    /** Vertical position, 0..1 of the canvas height. */
    y: number;
    /** Core radius in CSS px at 1x, 1.2..2.6. */
    radius: number;
    /** Pulse phase, 0..2π. */
    phase: number;
    /** Pulse period in seconds, 3..7 (slow, so the network feels calm). */
    period: number;
    /** True for the ~20% of hub nodes drawn in the theme accent colour instead of primary. */
    hub: boolean;
}

export interface NeuralEdge {
    /** Index of one endpoint in the nodes array. */
    from: number;
    /** Index of the other endpoint in the nodes array. */
    to: number;
    /** Pulse phase, 0..2π. */
    phase: number;
    /** Pulse period in seconds, 3..7. */
    period: number;
}

export interface NeuralLayout {
    nodes: NeuralNode[];
    edges: NeuralEdge[];
}

/** Desktop node count; mobile halves it (resolveNeuralNodeCount). */
export const NEURAL_NODE_COUNT_DESKTOP = 54;
/** Mobile node count: half the desktop layout, so the draw stays cheap on small screens. */
export const NEURAL_NODE_COUNT_MOBILE = 27;

/** How many nodes the layout builds: mobile gets half the desktop count. */
export const resolveNeuralNodeCount = (isMobile: boolean): number => (
    isMobile ? NEURAL_NODE_COUNT_MOBILE : NEURAL_NODE_COUNT_DESKTOP
);

/**
 * Whether this viewport counts as mobile for the node budget: a coarse pointer, or a
 * narrow viewport. Guarded for non-browser runtimes, where it reports desktop.
 */
export const isMobileViewport = (): boolean => {
    if (typeof window === 'undefined') return false;
    if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) return true;
    return window.innerWidth < 768;
};

const TAU = Math.PI * 2;
/** Fractional distance under which two nodes may link; each node keeps at most this many links. */
const LINK_DISTANCE = 0.25;
const MAX_LINKS_PER_NODE = 3;

const hash = (value: number): number => {
    const v = Math.sin(value * 127.1 + 311.7) * 43758.5453123;
    return v - Math.floor(v);
};

const seedNumber = (seed: string | number | undefined): number => {
    if (typeof seed === 'number' && Number.isFinite(seed)) return seed;
    if (typeof seed === 'string') {
        let total = 0;
        for (let i = 0; i < seed.length; i += 1) total += seed.charCodeAt(i) * (i + 1);
        return total;
    }
    return 0;
};

/** Lays out `count` nodes and their links; pure and deterministic for a given seed. */
export const buildNeuralNodes = (
    seed: string | number | undefined,
    count: number = NEURAL_NODE_COUNT_DESKTOP,
): NeuralLayout => {
    const base = seedNumber(seed);
    const nodes: NeuralNode[] = [];
    for (let i = 0; i < count; i += 1) {
        const slot = base + i * 7.13;
        nodes.push({
            x: hash(slot + 1.1),
            y: hash(slot + 2.2),
            radius: 1.2 + hash(slot + 3.3) * 1.4,
            phase: hash(slot + 4.4) * TAU,
            period: 3 + hash(slot + 5.5) * 4,
            hub: i % 5 === 0,
        });
    }
    const edges: NeuralEdge[] = [];
    const seen = new Set<string>();
    const linkCounts = new Array<number>(count).fill(0);
    for (let i = 0; i < count; i += 1) {
        const origin = nodes[i];
        const neighbours = nodes
            .map((node, index) => ({ index, distance: Math.hypot(node.x - origin.x, node.y - origin.y) }))
            .filter(candidate => candidate.index !== i && candidate.distance <= LINK_DISTANCE)
            .sort((left, right) => left.distance - right.distance);
        for (const candidate of neighbours) {
            if (linkCounts[i] >= MAX_LINKS_PER_NODE || linkCounts[candidate.index] >= MAX_LINKS_PER_NODE) continue;
            const key = `${Math.min(i, candidate.index)}-${Math.max(i, candidate.index)}`;
            if (seen.has(key)) continue;
            seen.add(key);
            linkCounts[i] += 1;
            linkCounts[candidate.index] += 1;
            const slot = base + i * 13.7 + candidate.index * 3.1;
            edges.push({
                from: i,
                to: candidate.index,
                phase: hash(slot + 6.6) * TAU,
                period: 3 + hash(slot + 7.7) * 4,
            });
        }
    }
    return { nodes, edges };
};

/** A node's (or edge's) pulse multiplier at `timeSec`, 0.3..1: slow sine, never fully out. */
export const neuralPulse = (
    item: Pick<NeuralNode, 'phase' | 'period'> | Pick<NeuralEdge, 'phase' | 'period'>,
    timeSec: number,
): number => (
    0.65 + 0.35 * Math.sin((timeSec / item.period) * TAU + item.phase)
);
