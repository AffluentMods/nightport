import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { GraphNode, KnowledgeGraph } from '../../electron/shared/types';
import { BrainLayout3D, lobeSlots, type BrainHull } from '../../src/brain/brainLayout';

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
