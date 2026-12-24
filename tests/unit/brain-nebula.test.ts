import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { KnowledgeGraph } from '../../electron/shared/types';
import {
  BrainLayout3D,
  computeTimelineRange,
  earliestProjectTimes,
  isNodeVisibleAtTime,
} from '../../src/brain/brainLayout';
import { buildCortexCloud, buildSpaceDust, buildSurface, decodeBinary } from '../../src/brain/brainMesh';

function multiProjectGraph(): KnowledgeGraph {
  return {
    generatedAt: 1_750_000_000_000,
    nodes: [
      { id: 'p:1', type: 'project', label: 'Alpha', project: 1, time: 0, size: 12 },
      { id: 'p:2', type: 'project', label: 'Beta', project: 2, time: 0, size: 10 },
      { id: 'p:3', type: 'project', label: 'Gamma', project: 3, time: 0, size: 8 },
      { id: 'c:1', type: 'chat', label: 'Build core', project: 1, chatId: 1, time: 1_700_000_000_000, size: 4 },
      { id: 'c:2', type: 'chat', label: 'Design UI', project: 2, chatId: 2, time: 1_710_000_000_000, size: 4 },
      { id: 'c:3', type: 'chat', label: 'Ship release', project: 3, chatId: 3, time: 1_720_000_000_000, size: 4 },
      { id: 'd:1:README.md', type: 'doc', label: 'README.md', project: 1, time: 1_705_000_000_000, size: 3 },
      { id: 'f:1:app.ts', type: 'file', label: 'app.ts', project: 1, time: 1_715_000_000_000, size: 2 },
      { id: 'n:shared', type: 'note', label: 'Shared plan', time: 1_718_000_000_000, size: 3 },
      { id: 'm:1', type: 'memory', label: 'Remember rule', time: 0, size: 2 },
    ],
    edges: [
      { from: 'c:1', to: 'p:1', kind: 'in', weight: 1 },
      { from: 'c:2', to: 'p:2', kind: 'in', weight: 1 },
      { from: 'c:3', to: 'p:3', kind: 'in', weight: 1 },
      { from: 'd:1:README.md', to: 'p:1', kind: 'in', weight: 1 },
      { from: 'f:1:app.ts', to: 'c:1', kind: 'changed', weight: 1 },
      { from: 'n:shared', to: 'p:1', kind: 'about', weight: 1 },
      { from: 'n:shared', to: 'p:2', kind: 'about', weight: 1 },
      { from: 'm:1', to: 'p:1', kind: 'about', weight: 1 },
    ],
  };
}

describe('Brain Nebula: Constellation layout, cortical point cloud, and timeline', () => {
  it('places separated deterministic Constellation clusters with zero overlap between project regions', () => {
    const g = multiProjectGraph();
    const a = new BrainLayout3D(g);
    const b = new BrainLayout3D(g);

    // Deterministic across runs for both Brain and Constellation coordinates.
    expect(a.nodes.length).toBe(b.nodes.length);
    for (let i = 0; i < a.nodes.length; i++) {
      expect(a.nodes[i]!.ux).toBe(b.nodes[i]!.ux);
      expect(a.nodes[i]!.uy).toBe(b.nodes[i]!.uy);
      expect(a.nodes[i]!.uz).toBe(b.nodes[i]!.uz);
      expect(Number.isFinite(a.nodes[i]!.ux)).toBe(true);
      expect(Number.isFinite(a.nodes[i]!.uy)).toBe(true);
      expect(Number.isFinite(a.nodes[i]!.uz)).toBe(true);
    }

    // Every pair of Constellation clusters stays separated beyond the sum of their radii.
    expect(a.regions.length).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < a.regions.length; i++) {
      for (let j = i + 1; j < a.regions.length; j++) {
        const ra = a.regions[i]!;
        const rb = a.regions[j]!;
        const d = Math.hypot(
          ra.clusterCenter.x - rb.clusterCenter.x,
          ra.clusterCenter.y - rb.clusterCenter.y,
          ra.clusterCenter.z - rb.clusterCenter.z,
        );
        expect(d).toBeGreaterThan(ra.clusterRadius + rb.clusterRadius + 0.2);
      }
    }

    // Every project hub sits directly at its cluster center.
    for (const p of a.nodes.filter((n) => n.node.type === 'project')) {
      const reg = a.regions.find((r) => r.key === p.regionKey);
      expect(reg).toBeDefined();
      expect(p.ux).toBeCloseTo(reg!.clusterCenter.x, 5);
      expect(p.uy).toBeCloseTo(reg!.clusterCenter.y, 5);
      expect(p.uz).toBeCloseTo(reg!.clusterCenter.z, 5);
    }
  });

  it('builds a bilateral cortical point cloud from real ICBM152 geometry plus scatter targets', () => {
    const raw = readFileSync(path.resolve(__dirname, '../../src/brain/icbm152.bin'));
    const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    const decoded = decodeBinary(ab);
    const dummyNormals = new Float32Array(decoded.nv * 3);
    for (let i = 0; i < decoded.nv; i++) dummyNormals[i * 3 + 1] = 1;

    const cloud = buildCortexCloud(decoded.posL, dummyNormals, decoded.curv, decoded.nv);
    const pos = cloud.attributes.position!;
    const scatter = cloud.attributes.aScatter!;
    const curv = cloud.attributes.aCurv!;
    const lobe = cloud.attributes.aLobe!;

    expect(pos.count).toBe(decoded.nv * 2);
    expect(scatter.count).toBe(decoded.nv * 2);
    expect(curv.count).toBe(decoded.nv * 2);
    expect(lobe.count).toBe(decoded.nv * 2);

    // Check bilateral coverage (left and right hemispheres) and finite outward scatter coordinates.
    let leftCount = 0;
    let rightCount = 0;
    let avgBrainR = 0;
    let avgScatterR = 0;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      expect(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)).toBe(true);
      if (x < 0) leftCount++;
      else rightCount++;
      avgBrainR += Math.hypot(x, y, z);
      avgScatterR += Math.hypot(scatter.getX(i), scatter.getY(i), scatter.getZ(i));
    }
    expect(leftCount).toBeGreaterThan(decoded.nv * 0.8);
    expect(rightCount).toBeGreaterThan(decoded.nv * 0.8);
    expect(avgScatterR / pos.count).toBeGreaterThan((avgBrainR / pos.count) * 2.5);
    cloud.dispose();

    const dust = buildSpaceDust(600);
    expect(dust.attributes.position!.count).toBe(600);
    dust.dispose();
  });

  it('builds one closed surface whose every part faces out, so only the near folds are drawn', () => {
    const raw = readFileSync(path.resolve(__dirname, '../../src/brain/icbm152.bin'));
    const { posL, curv, tris, nv } = decodeBinary(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
    const nrm = new Float32Array(nv * 3).fill(0.577);
    const surface = buildSurface(posL, nrm, curv, tris, nv);
    const pos = surface.attributes.position!;
    const idx = surface.index!;
    // 16-bit indices: past 65,535 vertices they would wrap round and draw nonsense.
    expect(pos.count).toBeLessThan(65_536);
    expect(Math.max(...(idx.array as Uint16Array).filter((_, i) => i % 97 === 0))).toBeLessThan(pos.count);
    // The volume its triangles enclose, part by part: positive only when they face outward.
    const volume = (from: number, to: number) => {
      let sum = 0;
      for (let i = from; i < to; i += 3) {
        const [a, b, c] = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)];
        sum +=
          pos.getX(a) * (pos.getY(b) * pos.getZ(c) - pos.getZ(b) * pos.getY(c)) +
          pos.getY(a) * (pos.getZ(b) * pos.getX(c) - pos.getX(b) * pos.getZ(c)) +
          pos.getZ(a) * (pos.getX(b) * pos.getY(c) - pos.getY(b) * pos.getX(c));
      }
      return sum / 6;
    };
    const stem = 18 * 24 * 6;
    const left = volume(0, tris.length);
    expect(left).toBeGreaterThan(0.1);
    expect(volume(tris.length, tris.length * 2)).toBeCloseTo(left, 4);
    expect(volume(tris.length * 2, idx.count - stem)).toBeGreaterThan(0.01);
    expect(volume(idx.count - stem, idx.count)).not.toBeLessThan(0);
    surface.dispose();
  });

  it('computes timeline range and grows visible node counts monotonically as cutoff advances', () => {
    const g = multiProjectGraph();
    const range = computeTimelineRange(g.nodes);
    expect(range).not.toBeNull();
    expect(range!.min).toBe(1_700_000_000_000);
    expect(range!.max).toBe(1_720_000_000_000);

    const earliest = earliestProjectTimes(g.nodes);
    expect(earliest.get(1)).toBe(1_700_000_000_000);
    expect(earliest.get(3)).toBe(1_720_000_000_000);

    const steps = [0, 0.25, 0.5, 0.75, 1];
    let prevCount = 0;
    for (const s of steps) {
      const cutoff = range!.min + (range!.max - range!.min) * s;
      const visible = g.nodes.filter((n) => isNodeVisibleAtTime(n, cutoff, earliest)).length;
      expect(visible).toBeGreaterThanOrEqual(prevCount);
      prevCount = visible;
    }
    expect(prevCount).toBe(g.nodes.length);

    // At the earliest timestamp, Project 3 (whose only chat is at max) is not yet visible, while null cutoff shows all.
    const p3 = g.nodes.find((n) => n.id === 'p:3')!;
    expect(isNodeVisibleAtTime(p3, range!.min, earliest)).toBe(false);
    expect(isNodeVisibleAtTime(p3, null, earliest)).toBe(true);
  });
});
