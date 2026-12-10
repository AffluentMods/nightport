import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { GraphEdge, GraphNode, KnowledgeGraph } from '../../electron/shared/types';
import { analyzeBridges, describeBridgeItems } from '../../electron/shared/bridges';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { History } from '../../electron/store/history';
import { invalidateGraph } from '../../electron/graph/build';
import { graphMapTool, projectBriefTool } from '../../electron/graph/tools';
import { BrainLayout3D, hemisphereSurface } from '../../src/brain/brainLayout';

const mkNode = (id: string, type: GraphNode['type'], extra: Partial<GraphNode> = {}): GraphNode => ({
  id,
  type,
  label: extra.label ?? id,
  time: 0,
  size: 100,
  ...extra,
});

function sampleGraph(): KnowledgeGraph {
  const nodes: GraphNode[] = [
    mkNode('p:1', 'project', { label: 'Nightport', project: 1, size: 12 }),
    mkNode('p:2', 'project', { label: 'Skylark', project: 2, size: 8 }),
    mkNode('p:3', 'project', { label: 'DemoApp', project: 3, size: 6 }),
    mkNode('c:10', 'chat', { label: 'Core chat', project: 1, provider: 'claude', chatId: 10 }),
    mkNode('c:11', 'chat', { label: 'Core review', project: 1, provider: 'codex', chatId: 11 }),
    mkNode('c:20', 'chat', { label: 'SSH reconnect', project: 2, provider: 'claude', chatId: 20 }),
    mkNode('c:30', 'chat', { label: 'Story parser', project: 3, provider: 'gemini', chatId: 30 }),
    mkNode('d:1:README.md', 'doc', { label: 'README.md', project: 1 }),
    mkNode('d:2:README.md', 'doc', { label: 'README.md', project: 2 }),
    mkNode('f:1:src/core.ts', 'file', { label: 'core.ts', project: 1, size: 4 }),
    mkNode('f:2:src/ssh.ts', 'file', { label: 'ssh.ts', project: 2, size: 3 }),
    mkNode('n:library/shared.md', 'note', { label: 'Shared architecture' }),
    mkNode('t:networking', 'tag', { label: '#networking', size: 2 }),
    mkNode('fo:1', 'folder', { label: 'Work', folder: 1, color: '#38d9e8' }),
  ];
  const edges: GraphEdge[] = [
    { from: 'c:10', to: 'p:1', kind: 'in', weight: 1 },
    { from: 'c:11', to: 'p:1', kind: 'in', weight: 1 },
    { from: 'c:20', to: 'p:2', kind: 'in', weight: 1 },
    { from: 'c:30', to: 'p:3', kind: 'in', weight: 1 },
    { from: 'd:1:README.md', to: 'p:1', kind: 'in', weight: 1 },
    { from: 'd:2:README.md', to: 'p:2', kind: 'in', weight: 1 },
    { from: 'c:10', to: 'f:1:src/core.ts', kind: 'changed', weight: 4 },
    { from: 'c:20', to: 'f:2:src/ssh.ts', kind: 'changed', weight: 3 },
    // Cross-project shared note between p:1 and p:2.
    { from: 'n:library/shared.md', to: 'p:1', kind: 'about', weight: 1 },
    { from: 'n:library/shared.md', to: 'p:2', kind: 'about', weight: 1 },
    // Cross-project shared folder between p:2 and p:3.
    { from: 'c:20', to: 'fo:1', kind: 'filed', weight: 1 },
    { from: 'c:30', to: 'fo:1', kind: 'filed', weight: 1 },
    // Direct cross-project handoff between p:1 and p:2.
    { from: 'c:10', to: 'c:20', kind: 'handoff', weight: 1 },
    // Shared tag bridging p:2 and p:3 via a note.
    { from: 'n:library/shared.md', to: 't:networking', kind: 'tagged', weight: 1 },
    { from: 'c:30', to: 't:networking', kind: 'tagged', weight: 1 },
  ];
  return { nodes, edges, generatedAt: 0 };
}

describe('cross-project bridge analysis', () => {
  it('identifies shared notes, folders, tags, and direct handoffs across projects', () => {
    const g = sampleGraph();
    const res = analyzeBridges(g);
    expect(res.bridges.length).toBeGreaterThanOrEqual(2);
    const p12 = res.bridges.find((b) => b.key === '1|2');
    expect(p12).toBeDefined();
    expect(p12!.items.map((i) => i.kind)).toContain('handoff');
    expect(p12!.items.map((i) => i.kind)).toContain('note');
    expect(res.sharedNodeIds.has('n:library/shared.md')).toBe(true);
    expect(res.sharedNodeIds.has('fo:1')).toBe(true);
    expect(res.sharedNodeIds.has('t:networking')).toBe(true);
    expect(res.crossEdgeIndices.size).toBeGreaterThanOrEqual(5);
    expect(describeBridgeItems(p12!.items)).toContain('n:library/shared.md');
  });
});

describe('BrainLayout3D', () => {
  it('produces identical deterministic 3D coordinates across runs', () => {
    const g = sampleGraph();
    const a = new BrainLayout3D(g);
    const b = new BrainLayout3D(g);
    a.settle();
    b.settle();
    expect(a.nodes.map((n) => [n.x, n.y, n.z])).toEqual(b.nodes.map((n) => [n.x, n.y, n.z]));
  });

  it('places every node inside the anatomical brain envelope and clusters chats near their projects', () => {
    const g = sampleGraph();
    const L = new BrainLayout3D(g);
    L.settle();
    for (const n of L.nodes) {
      expect(Number.isFinite(n.x) && Number.isFinite(n.y) && Number.isFinite(n.z)).toBe(true);
      expect(Math.abs(n.x)).toBeLessThan(0.92);
      expect(Math.abs(n.y)).toBeLessThan(0.8);
      expect(Math.abs(n.z)).toBeLessThan(1.1);
    }
    const hubs = L.nodes.filter((n) => n.node.type === 'project');
    for (const c of L.nodes.filter((n) => n.node.type === 'chat')) {
      const nearest = hubs.reduce((best, h) =>
        Math.hypot(h.x - c.x, h.y - c.y, h.z - c.z) < Math.hypot(best.x - c.x, best.y - c.y, best.z - c.z) ? h : best,
      );
      expect(nearest.node.project).toBe(c.node.project);
    }
    // Shared bridge node is marked as a bridge.
    const shared = L.nodes[L.index.get('n:library/shared.md')!]!;
    expect(shared.isBridge).toBe(true);
  });

  it('keeps existing coordinates warm on refresh when a node is added', () => {
    const g = sampleGraph();
    const L = new BrainLayout3D(g);
    L.settle();
    const before = L.nodes[L.index.get('p:2')!]!;
    const bx = before.x;
    const by = before.y;
    const bz = before.z;
    L.set({
      nodes: [...g.nodes, mkNode('c:99', 'chat', { label: 'New chat', project: 2 })],
      edges: [...g.edges, { from: 'c:99', to: 'p:2', kind: 'in', weight: 1 }],
    });
    expect(L.alpha).toBeLessThan(1);
    L.settle();
    const after = L.nodes[L.index.get('p:2')!]!;
    expect(Math.hypot(after.x - bx, after.y - by, after.z - bz)).toBeLessThan(0.15);
  });

  it('hemisphereSurface keeps the longitudinal fissure separated cleanly on left and right sides', () => {
    const leftMedial = hemisphereSurface(-1, 1, 0, 0, false);
    const rightMedial = hemisphereSurface(1, -1, 0, 0, false);
    expect(leftMedial.x).toBeLessThan(-0.02);
    expect(rightMedial.x).toBeGreaterThan(0.02);
    const leftLateral = hemisphereSurface(-1, -1, 0, 0, false);
    expect(leftLateral.x).toBeLessThan(-0.65);
  });
});

describe('cross-project bridges in MCP graph tools', () => {
  let db: DatabaseSync;
  let dir: string;
  let p1: number;
  let p2: number;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'np-bridge-'));
    mkdirSync(path.join(dir, 'one'), { recursive: true });
    mkdirSync(path.join(dir, 'two'), { recursive: true });
    db = openDatabase(':memory:');
    const store = new Store(db);
    const history = new History(db);
    p1 = store.addProject(path.join(dir, 'one'), 'AlphaApp').id;
    p2 = store.addProject(path.join(dir, 'two'), 'BetaLib').id;
    const c1 = store.createChat(p1, 'Alpha chat', 'claude').id;
    const c2 = store.createChat(p2, 'Beta chat', 'codex').id;
    history.addMessage({ chatId: c1, author: 'affluent', kind: 'text', text: 'Wire BetaLib into AlphaApp' });
    history.addMessage({ chatId: c2, author: 'affluent', kind: 'text', text: 'Export API from BetaLib' });
    db.prepare(
      'INSERT INTO vault_files (path, kind, title, chat_id, url, mtime_ms, size, text) VALUES (?, ?, ?, NULL, NULL, ?, ?, ?)',
    ).run(
      'library/cross.md',
      'library',
      'Cross-project spec',
      Date.UTC(2026, 11, 1),
      80,
      '---\ntags:\n  - project/alphaapp\n  - project/betalib\n---\nShared protocol spec.',
    );
    invalidateGraph(db);
  });

  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('surfaces cross-project connections in graph_map and project_brief', () => {
    const map = graphMapTool(db);
    expect(map).toContain('Cross-project connections');
    expect(map).toContain(`p:${p1} "AlphaApp"`);
    expect(map).toContain(`p:${p2} "BetaLib"`);
    expect(map).toContain('n:library/cross.md');

    const brief = projectBriefTool(db, { project: 'AlphaApp' });
    expect(brief).toContain('## Connected projects (cross-project bridges)');
    expect(brief).toContain(`p:${p2} "BetaLib"`);
    expect(brief).toContain('n:library/cross.md');
  });
});
