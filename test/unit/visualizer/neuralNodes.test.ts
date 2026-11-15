import { describe, expect, it } from 'vitest';
import {
    buildNeuralNodes,
    isMobileViewport,
    neuralPulse,
    NEURAL_NODE_COUNT_DESKTOP,
    NEURAL_NODE_COUNT_MOBILE,
    resolveNeuralNodeCount,
} from '@/components/visualizer/backgrounds/neural/neuralNodes';

// test/unit/visualizer/neuralNodes.test.ts
// Locks the Neural background's deterministic layout: the same seed always builds the same
// network, and mobile viewports get half the nodes.
describe('buildNeuralNodes', () => {
    it('is deterministic for the same seed', () => {
        expect(buildNeuralNodes('probe-song')).toEqual(buildNeuralNodes('probe-song'));
        expect(buildNeuralNodes(42)).toEqual(buildNeuralNodes(42));
    });

    it('changes with the seed', () => {
        expect(buildNeuralNodes('song-a')).not.toEqual(buildNeuralNodes('song-b'));
    });

    it('keeps every node inside the canvas and every edge inside the node list', () => {
        const { nodes, edges } = buildNeuralNodes('probe-song');
        expect(nodes).toHaveLength(NEURAL_NODE_COUNT_DESKTOP);
        for (const node of nodes) {
            expect(node.x).toBeGreaterThanOrEqual(0);
            expect(node.x).toBeLessThanOrEqual(1);
            expect(node.y).toBeGreaterThanOrEqual(0);
            expect(node.y).toBeLessThanOrEqual(1);
            expect(node.radius).toBeGreaterThanOrEqual(1.2);
            expect(node.radius).toBeLessThanOrEqual(2.6);
            expect(node.period).toBeGreaterThanOrEqual(3);
            expect(node.period).toBeLessThanOrEqual(7);
        }
        for (const edge of edges) {
            expect(edge.from).toBeGreaterThanOrEqual(0);
            expect(edge.from).toBeLessThan(nodes.length);
            expect(edge.to).toBeGreaterThanOrEqual(0);
            expect(edge.to).toBeLessThan(nodes.length);
            expect(edge.from).not.toBe(edge.to);
        }
        // No duplicate undirected edge, and no node is overloaded with links.
        const keys = edges.map(edge => `${Math.min(edge.from, edge.to)}-${Math.max(edge.from, edge.to)}`);
        expect(new Set(keys).size).toBe(keys.length);
        const linkCounts = new Array<number>(nodes.length).fill(0);
        for (const edge of edges) {
            linkCounts[edge.from] += 1;
            linkCounts[edge.to] += 1;
        }
        expect(Math.max(...linkCounts)).toBeLessThanOrEqual(3);
    });

    it('keeps links short and the network dense for the neural seed', () => {
        const { nodes, edges } = buildNeuralNodes('neural');
        expect(nodes).toHaveLength(54);
        expect(edges).toHaveLength(74);
        const linkCounts = new Array<number>(nodes.length).fill(0);
        let totalLength = 0;
        for (const edge of edges) {
            const from = nodes[edge.from];
            const to = nodes[edge.to];
            const length = Math.hypot(from.x - to.x, from.y - to.y);
            expect(length).toBeLessThanOrEqual(0.25);
            totalLength += length;
            linkCounts[edge.from] += 1;
            linkCounts[edge.to] += 1;
        }
        // Shorter links, denser mesh: no diagonal crossing half the screen, no isolated node.
        expect(totalLength / edges.length).toBeLessThan(0.13);
        expect(Math.min(...linkCounts)).toBeGreaterThanOrEqual(1);
    });

    it('marks about a fifth of the nodes as accent hubs', () => {
        const { nodes } = buildNeuralNodes('probe-song');
        const hubs = nodes.filter(node => node.hub).length;
        expect(hubs).toBeGreaterThan(0);
        expect(hubs / nodes.length).toBeCloseTo(0.2, 1);
    });

    it('keeps the pulse inside 0.3..1', () => {
        const { nodes, edges } = buildNeuralNodes('probe-song');
        for (let t = 0; t <= 20; t += 0.5) {
            for (const item of [...nodes, ...edges]) {
                const pulse = neuralPulse(item, t);
                expect(pulse).toBeGreaterThanOrEqual(0.3);
                expect(pulse).toBeLessThanOrEqual(1);
            }
        }
    });
});

describe('resolveNeuralNodeCount', () => {
    it('halves the node count on mobile', () => {
        expect(NEURAL_NODE_COUNT_MOBILE).toBe(NEURAL_NODE_COUNT_DESKTOP / 2);
        expect(resolveNeuralNodeCount(true)).toBe(NEURAL_NODE_COUNT_MOBILE);
        expect(resolveNeuralNodeCount(false)).toBe(NEURAL_NODE_COUNT_DESKTOP);
        expect(buildNeuralNodes('probe-song', resolveNeuralNodeCount(true)).nodes)
            .toHaveLength(NEURAL_NODE_COUNT_MOBILE);
    });

    it('reports desktop without a browser window', () => {
        expect(isMobileViewport()).toBe(false);
    });
});
