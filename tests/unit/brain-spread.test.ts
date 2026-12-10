import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { GraphNode, KnowledgeGraph } from '../../electron/shared/types';
import { BrainLayout3D, inCerebellum, interiorPoints, lobeSlots, type BrainHull } from '../../src/brain/brainLayout';
import { labelWidth, placeLabels } from '../../src/brain/labelPlace';

vi.mock('../../src/brain/icbm152.bin?url', () => ({ default: 'icbm152.bin' }));

// The Brain's nodes fill the brain. They once sat packed in its middle: the boundary that keeps
// them inside was taken from the bottoms of the folds, at about 57% of the true radius.
async function realHull(): Promise<{ hull: BrainHull; pos: Float32Array; nv: number }> {
  const { buildBrainHull, decodeBinary } = await import('../../src/brain/brainMesh');
  const buf = readFileSync(path.join(__dirname, '../../src/brain/icbm152.bin'));
  const d = decodeBinary(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  return { hull: buildBrainHull(d.posL, d.nv), pos: d.posL, nv: d.nv };
}

/** A graph the size of a busy install: 19 projects with chats, docs and many changed files, and loose notes. */
function busyGraph(): KnowledgeGraph {
  const nodes: GraphNode[] = [];
  const edges: KnowledgeGraph['edges'] = [];
  for (let p = 1; p <= 19; p++) {
    nodes.push({ id: `p:${p}`, type: 'project', label: `Project ${p}`, project: p, time: 0, size: 5 + p });
    const add = (
      type: GraphNode['type'],
      prefix: string,
      count: number,
      kind: KnowledgeGraph['edges'][number]['kind'],
    ) => {
      for (let i = 0; i < count; i++) {
        const id = `${prefix}:${p}:${i}`;
        nodes.push({ id, type, label: `${prefix} ${i}`, project: p, time: 0, size: 3 });
        edges.push({ from: id, to: `p:${p}`, kind, weight: 1 });
      }
    };
    add('chat', 'c', 3, 'in');
    add('doc', 'd', 6, 'of');
    add('file', 'f', 27, 'changed');
  }
  for (let i = 0; i < 150; i++)
    nodes.push({ id: `n:loose-${i}.md`, type: 'note', label: `Note ${i}`, time: 0, size: 2 });
  return { generatedAt: 0, nodes, edges };
}

describe("the Brain's nodes fill the brain", () => {
  it('the boundary follows the outer surface, not the bottoms of the folds', async () => {
    const { hull, pos, nv } = await realHull();
    // In each direction sampled, compare the boundary with the farthest real vertex near it.
    let ratioSum = 0;
    let n = 0;
    for (let i = 0; i < nv; i += 37) {
      const dx = pos[i * 3]! - hull.cx;
      const dy = pos[i * 3 + 1]! - hull.cy;
      const dz = pos[i * 3 + 2]! - hull.cz;
      const r = Math.hypot(dx, dy, dz);
      if (r < 0.2) continue;
      ratioSum += hull.maxRadius(-1, dx / r, dy / r, dz / r) / r;
      n++;
    }
    // On average the boundary is about where the surface is (it was 0.57 of it).
    expect(ratioSum / n).toBeGreaterThan(0.9);
    expect(ratioSum / n).toBeLessThan(1.25);
    // The right half mirrors the left.
    expect(hull.maxRadius(1, 0.6, 0.3, 0.5)).toBeCloseTo(hull.maxRadius(-1, -0.6, 0.3, 0.5), 6);
  });

  it('spreads projects through each half, well apart from each other', async () => {
    const { hull } = await realHull();
    const left = lobeSlots(10, -1, hull);
    expect(left).toHaveLength(10);
    let nearest = Infinity;
    for (let i = 0; i < left.length; i++)
      for (let j = i + 1; j < left.length; j++)
        nearest = Math.min(
          nearest,
          Math.hypot(left[i]!.pos.x - left[j]!.pos.x, left[i]!.pos.y - left[j]!.pos.y, left[i]!.pos.z - left[j]!.pos.z),
        );
    expect(nearest).toBeGreaterThan(0.2);
    for (const s of left) expect(s.pos.x).toBeLessThan(-0.05);
    // Front to back, and top to bottom, the regions span most of the half.
    const zs = left.map((s) => s.pos.z);
    const ys = left.map((s) => s.pos.y);
    expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(0.75);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.45);
    // The same spread, mirrored, on the right.
    expect(lobeSlots(10, 1, hull).map((s) => -s.pos.x)).toEqual(left.map((s) => s.pos.x));
  });

  it('a busy graph uses the whole brain: wide, tall and deep, and nothing floats off it', async () => {
    const { hull, pos, nv } = await realHull();
    const layout = new BrainLayout3D(busyGraph());
    layout.settle(120);
    layout.setHull(hull);
    // The brain's own size (both halves).
    let bx = 0;
    let byMin = Infinity;
    let byMax = -Infinity;
    let bzMin = Infinity;
    let bzMax = -Infinity;
    for (let i = 0; i < nv; i++) {
      bx = Math.max(bx, Math.abs(pos[i * 3]!));
      byMin = Math.min(byMin, pos[i * 3 + 1]!);
      byMax = Math.max(byMax, pos[i * 3 + 1]!);
      bzMin = Math.min(bzMin, pos[i * 3 + 2]!);
      bzMax = Math.max(bzMax, pos[i * 3 + 2]!);
    }
    const xs = layout.nodes.map((n) => n.x);
    const ys = layout.nodes.map((n) => n.y);
    const zs = layout.nodes.map((n) => n.z);
    const span = (v: number[]) => Math.max(...v) - Math.min(...v);
    // The nodes span most of the brain in every direction (they used about 40% of it).
    expect(span(xs) / (2 * bx)).toBeGreaterThan(0.7);
    expect(span(ys) / (byMax - byMin)).toBeGreaterThan(0.55);
    expect(span(zs) / (bzMax - bzMin)).toBeGreaterThan(0.7);
    // And they are not a ball in the middle: half of them are more than a third of the way out.
    const far = layout.nodes.filter((n) => Math.hypot(n.x / bx, n.y / byMax, n.z / bzMax) > 0.33).length;
    expect(far / layout.nodes.length).toBeGreaterThan(0.5);
    // Nothing outside the surface.
    for (const n of layout.nodes) {
      const side: -1 | 1 = n.hemi !== 0 ? n.hemi : n.x < 0 ? -1 : 1;
      const cx = n.hemi === 0 ? 0 : side < 0 ? hull.cx : -hull.cx;
      const dx = n.x - cx;
      const dy = n.y - hull.cy;
      const dz = n.z - hull.cz;
      const r = Math.hypot(dx, dy, dz);
      if (r < 0.05) continue;
      expect(r).toBeLessThanOrEqual(hull.maxRadius(side, dx / r, dy / r, dz / r) * 0.92);
    }
    // Project hubs keep their distance.
    const hubs = layout.nodes.filter((n) => n.node.type === 'project');
    let nearest = Infinity;
    for (let i = 0; i < hubs.length; i++)
      for (let j = i + 1; j < hubs.length; j++)
        nearest = Math.min(
          nearest,
          Math.hypot(hubs[i]!.x - hubs[j]!.x, hubs[i]!.y - hubs[j]!.y, hubs[i]!.z - hubs[j]!.z),
        );
    expect(nearest).toBeGreaterThan(0.17);
    // Changed files are the small dots.
    const file = layout.nodes.find((n) => n.node.type === 'file')!;
    const chat = layout.nodes.find((n) => n.node.type === 'chat')!;
    expect(file.r).toBeLessThan(chat.r * 0.65);
  });

  it('is the same every time', async () => {
    const { hull } = await realHull();
    const a = new BrainLayout3D(busyGraph(), undefined, hull);
    const b = new BrainLayout3D(busyGraph(), undefined, hull);
    a.settle(60);
    b.settle(60);
    expect(a.nodes.map((n) => [n.x, n.y, n.z])).toEqual(b.nodes.map((n) => [n.x, n.y, n.z]));
  });
});

/** The demo graph the screenshots use: three made-up projects, loose notes and memory. */
function demoGraph(): KnowledgeGraph {
  const nodes: GraphNode[] = [];
  const edges: KnowledgeGraph['edges'] = [];
  const projects: [number, string, string[], string[], number][] = [
    [
      1,
      'skylark-weather',
      ['Radar layer is slow', 'Offline cache', 'Skylark support', 'Units follow the device'],
      ['cache', 'units', 'radar', 'overview'],
      14,
    ],
    [2, 'pantry-planner', ['Weekly meal plan', 'Shopping list by aisle'], ['shopping', 'pantry'], 6],
    [3, 'harbor-game', ['Runner', 'Builder'], ['harbor'], 9],
  ];
  let chatId = 1;
  for (const [p, name, chats, docs, files] of projects) {
    nodes.push({ id: `p:${p}`, type: 'project', label: name, project: p, time: 0, size: 10 });
    for (const c of chats) {
      const id = `c:${chatId}`;
      nodes.push({ id, type: 'chat', label: c, project: p, chatId: chatId++, time: 0, size: 40 });
      edges.push({ from: id, to: `p:${p}`, kind: 'in', weight: 1 });
    }
    for (const d of docs) {
      const id = `d:${p}:${d}.md`;
      nodes.push({ id, type: 'doc', label: `${d}.md`, project: p, time: 0, size: 3 });
      edges.push({ from: id, to: `p:${p}`, kind: 'of', weight: 1 });
    }
    for (let i = 0; i < files; i++) {
      const id = `f:${p}:src/file${i}.ts`;
      nodes.push({ id, type: 'file', label: `file${i}.ts`, project: p, time: 0, size: 2 });
      edges.push({ from: id, to: `p:${p}`, kind: 'changed', weight: 1 });
    }
  }
  for (const t of ['Release checklist', 'Writing style', 'Design rules', 'Test accounts', 'Handoff template'])
    nodes.push({ id: `n:${t}.md`, type: 'note', label: t, time: 0, size: 2 });
  for (const t of ['About me', 'My rules']) nodes.push({ id: `m:${t}`, type: 'memory', label: t, time: 0, size: 1 });
  return { generatedAt: 0, nodes, edges };
}

describe('a region per project, labels that never overlap', () => {
  it('gives every project its own region, shared notes theirs, and Memory the cerebellum', async () => {
    const { hull } = await realHull();
    const layout = new BrainLayout3D(demoGraph(), undefined, hull);
    expect(layout.regions.map((r) => r.name).sort()).toEqual(
      ['Memory', 'Shared notes', 'harbor-game', 'pantry-planner', 'skylark-weather'].sort(),
    );
    for (const r of layout.regions) expect(r.size).toBeGreaterThan(0);
    // Every node of a project is in that project's region.
    const label = new Map(
      layout.nodes.filter((n) => n.node.type === 'project').map((n) => [n.node.project, n.node.label]),
    );
    for (const n of layout.nodes) if (n.node.project !== undefined) expect(n.region).toBe(label.get(n.node.project));
    // Memory sits in the cerebellum, everything else inside the cortex.
    for (const n of layout.nodes) {
      if (n.node.type === 'memory') {
        expect(inCerebellum(n, 1)).toBe(true);
        continue;
      }
      const side: -1 | 1 = n.x < 0 ? -1 : 1;
      const cx = side < 0 ? hull.cx : -hull.cx;
      const r = Math.hypot(n.x - cx, n.y - hull.cy, n.z - hull.cz);
      expect(r).toBeLessThanOrEqual(
        hull.maxRadius(side, (n.x - cx) / r, (n.y - hull.cy) / r, (n.z - hull.cz) / r) * 0.92,
      );
    }
    // Project hubs are far apart: regions, not a clump.
    const hubs = layout.nodes.filter((n) => n.node.type === 'project');
    for (let i = 0; i < hubs.length; i++)
      for (let j = i + 1; j < hubs.length; j++)
        expect(Math.hypot(hubs[i]!.x - hubs[j]!.x, hubs[i]!.y - hubs[j]!.y, hubs[i]!.z - hubs[j]!.z)).toBeGreaterThan(
          0.3,
        );
  });

  it('uses the back and the lower half of the brain', async () => {
    const { hull, pos, nv } = await realHull();
    let yMin = Infinity;
    let yMax = -Infinity;
    let zMin = Infinity;
    let zMax = -Infinity;
    for (let i = 0; i < nv; i++) {
      yMin = Math.min(yMin, pos[i * 3 + 1]!);
      yMax = Math.max(yMax, pos[i * 3 + 1]!);
      zMin = Math.min(zMin, pos[i * 3 + 2]!);
      zMax = Math.max(zMax, pos[i * 3 + 2]!);
    }
    const isBack = (p: { z: number }) => p.z < zMin + (zMax - zMin) / 3;
    const isLower = (p: { y: number }) => p.y < (yMin + yMax) / 2;
    // How much of the brain's own volume is at the back and in the lower half (it tapers there).
    const room = interiorPoints(hull);
    const backRoom = room.filter(isBack).length / room.length;
    const lowerRoom = room.filter(isLower).length / room.length;
    for (const graph of [busyGraph(), demoGraph()]) {
      const layout = new BrainLayout3D(graph, undefined, hull);
      const cortex = layout.nodes.filter((n) => n.node.type !== 'memory');
      const back = cortex.filter(isBack).length / cortex.length;
      const lower = cortex.filter(isLower).length / cortex.length;
      // The back third and the lower half hold at least 60% of their fair share of the nodes
      // (in 1.2.49 both were empty).
      expect(back, `back third: ${back} of the nodes, ${backRoom} of the room`).toBeGreaterThan(backRoom * 0.6);
      expect(lower, `lower half: ${lower} of the nodes, ${lowerRoom} of the room`).toBeGreaterThan(lowerRoom * 0.6);
    }
    // With a busy graph, every one of its 19 project regions holds its own nodes.
    const busy = new BrainLayout3D(busyGraph(), undefined, hull);
    expect(busy.regions.filter((r) => r.key.startsWith('p:') && r.size > 0)).toHaveLength(19);
  });

  it('places the labels of the seeded demo graph with no overlap and none over a node', async () => {
    const { hull } = await realHull();
    const layout = new BrainLayout3D(demoGraph(), undefined, hull);
    // The brain seen from the side, as the Core opens: front to the right, 1200 by 800.
    const W = 1200;
    const H = 800;
    const toScreen = (n: { y: number; z: number }) => ({ x: W / 2 + n.z * 620, y: H / 2 - n.y * 620 });
    const rOf = (t: string) => (t === 'project' ? 10 : t === 'chat' ? 6 : t === 'file' ? 2.5 : 5);
    const obstacles = layout.nodes.map((n) => ({ id: n.id, ...toScreen(n), r: rOf(n.node.type) }));
    const items = layout.nodes
      .filter((n) => n.node.type !== 'file')
      .map((n) => ({
        id: n.id,
        ...toScreen(n),
        r: rOf(n.node.type),
        w: labelWidth(n.node.label, n.node.type === 'project'),
        h: n.node.type === 'project' ? 22 : 18,
        priority: n.node.type === 'project' ? 1 : n.node.type === 'chat' ? 4 : 5,
      }));
    const placed = placeLabels(items, obstacles, { left: 8, top: 52, right: W - 8, bottom: H - 16 }, 60);
    // Every project is named, and most of the rest.
    for (const p of layout.nodes.filter((n) => n.node.type === 'project'))
      expect(placed.some((l) => l.id === p.id)).toBe(true);
    expect(placed.length).toBeGreaterThan(items.length * 0.6);
    for (let i = 0; i < placed.length; i++) {
      const a = placed[i]!;
      for (let j = i + 1; j < placed.length; j++) {
        const b = placed[j]!;
        expect(a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y).toBe(false);
      }
      // No node under a label, its own included.
      for (const o of obstacles) {
        const nx = Math.max(a.x, Math.min(o.x, a.x + a.w));
        const ny = Math.max(a.y, Math.min(o.y, a.y + a.h));
        expect(Math.hypot(o.x - nx, o.y - ny)).toBeGreaterThanOrEqual(o.r);
      }
    }
    // The same graph lands in the same places every time.
    const again = new BrainLayout3D(demoGraph(), undefined, hull);
    expect(again.nodes.map((n) => [n.x, n.y, n.z])).toEqual(layout.nodes.map((n) => [n.x, n.y, n.z]));
  });
});

describe('a small graph fills the brain too', () => {
  it('three projects: their dots and chats span most of the brain, not its middle', async () => {
    const { hull, pos, nv } = await realHull();
    let yMin = Infinity;
    let yMax = -Infinity;
    let zMin = Infinity;
    let zMax = -Infinity;
    for (let i = 0; i < nv; i++) {
      yMin = Math.min(yMin, pos[i * 3 + 1]!);
      yMax = Math.max(yMax, pos[i * 3 + 1]!);
      zMin = Math.min(zMin, pos[i * 3 + 2]!);
      zMax = Math.max(zMax, pos[i * 3 + 2]!);
    }
    const layout = new BrainLayout3D(demoGraph(), undefined, hull);
    // What you see first: the projects and their chats (the files are small grey dots).
    const seen = layout.nodes.filter((n) => n.node.type === 'project' || n.node.type === 'chat');
    const span = (v: number[]) => Math.max(...v) - Math.min(...v);
    // In 1.2.52 they spanned about a quarter of the brain front to back and a fifth top to bottom.
    expect(span(seen.map((n) => n.z)) / (zMax - zMin)).toBeGreaterThan(0.45);
    expect(span(seen.map((n) => n.y)) / (yMax - yMin)).toBeGreaterThan(0.3);
    // Each project sits toward the outside of its half, not by the gap between the halves.
    for (const p of layout.nodes.filter((n) => n.node.type === 'project')) {
      const side: -1 | 1 = p.x < 0 ? -1 : 1;
      const cx = side < 0 ? hull.cx : -hull.cx;
      const r = Math.hypot(p.x - cx, p.y - hull.cy, p.z - hull.cz);
      const out = r / hull.maxRadius(side, (p.x - cx) / r, (p.y - hull.cy) / r, (p.z - hull.cz) / r);
      expect(out).toBeGreaterThan(0.5);
    }
  });
});
