import { describe, expect, it } from 'vitest';
import type { GraphEdge, GraphNode } from '../../electron/shared/types';
import { Layout, radiusOf } from '../../src/graph/layout';

const node = (id: string, type: GraphNode['type'], project?: number, size = 100): GraphNode => ({
  id,
  type,
  label: id,
  project,
  time: 0,
  size,
});

function world(projects = 6, chats = 5) {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  for (let p = 1; p <= projects; p++) {
    nodes.push(node(`p:${p}`, 'project', p, chats + 2));
    for (let c = 0; c < chats; c++) {
      const id = `c:${p * 100 + c}`;
      nodes.push(node(id, 'chat', p, 2000 * (c + 1)));
      edges.push({ from: id, to: `p:${p}`, kind: 'in', weight: 1 });
      const f = `f:${p}:src/${c}.ts`;
      nodes.push(node(f, 'file', p, 3));
      edges.push({ from: id, to: f, kind: 'changed', weight: 3 });
    }
    nodes.push(node(`d:${p}:README.md`, 'doc', p, 800));
    edges.push({ from: `d:${p}:README.md`, to: `p:${p}`, kind: 'in', weight: 1 });
  }
  return { nodes, edges };
}

describe('the graph layout', () => {
  it('is the same every time', () => {
    const { nodes, edges } = world();
    const a = new Layout(nodes, edges);
    const b = new Layout(nodes, edges);
    a.settle();
    b.settle();
    expect(a.nodes.map((n) => [n.x, n.y])).toEqual(b.nodes.map((n) => [n.x, n.y]));
  });

  it('settles with nodes apart and each project nearer its own chats than any other hub', () => {
    const { nodes, edges } = world();
    const L = new Layout(nodes, edges);
    L.settle();
    let overlaps = 0;
    for (let i = 0; i < L.nodes.length; i++)
      for (let j = i + 1; j < L.nodes.length; j++) {
        const p = L.nodes[i]!;
        const q = L.nodes[j]!;
        if (Math.hypot(p.x - q.x, p.y - q.y) < (p.r + q.r) * 0.9) overlaps++;
      }
    expect(overlaps).toBe(0);
    const hubs = L.nodes.filter((n) => n.node.type === 'project');
    for (const c of L.nodes.filter((n) => n.node.type === 'chat')) {
      const nearest = hubs.reduce((best, h) =>
        Math.hypot(h.x - c.x, h.y - c.y) < Math.hypot(best.x - c.x, best.y - c.y) ? h : best,
      );
      expect(nearest.node.project).toBe(c.node.project);
    }
  });

  it('keeps where things were when the data changes', () => {
    const { nodes, edges } = world(3, 3);
    const L = new Layout(nodes, edges);
    L.settle();
    const before = new Map(L.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
    L.set([...nodes, node('c:999', 'chat', 1)], [...edges, { from: 'c:999', to: 'p:1', kind: 'in', weight: 1 }]);
    expect(L.alpha).toBeLessThan(1);
    const p1 = L.nodes[L.index.get('p:1')!]!;
    expect(p1.x).toBe(before.get('p:1')!.x);
    L.settle();
    const moved = Math.hypot(p1.x - before.get('p:1')!.x, p1.y - before.get('p:1')!.y);
    expect(moved).toBeLessThan(60);
  });

  it('sizes projects biggest and files smallest', () => {
    expect(radiusOf(node('p', 'project', 1, 10))).toBeGreaterThan(radiusOf(node('c', 'chat', 1, 5000)));
    expect(radiusOf(node('c', 'chat', 1, 5000))).toBeGreaterThan(radiusOf(node('f', 'file', 1, 2)));
  });
});
