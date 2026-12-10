// Deterministic 3D brain-shaped force layout for the Brain's knowledge graph.
// Pure TypeScript (no Three.js or DOM imports) so it is fast, deterministic, and unit-testable.
//
// Every real node (projects, chats, docs, vault notes, changed files, memories, tags, folders) gets
// a stable 3D coordinate inside an anatomically proportioned two-hemisphere brain volume:
//   +X right hemisphere, -X left hemisphere, +Y superior crown, -Y base, +Z frontal, -Z occipital.
// Projects claim stable cortical anchors (Nightport/SwitchBoard in the thalamus), project members
// bloom into 3D constellations around their hub, and cross-project bridge nodes (shared notes,
// tags, folders, memories) float along the corpus callosum corridor between the projects they link.
import type { GraphEdgeKind, GraphNode, KnowledgeGraph } from '../../electron/shared/types';
import { analyzeBridges, type BridgeAnalysis } from '../../electron/shared/bridges';

export interface BrainNode3D {
  id: string;
  node: GraphNode;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Visual radius in normalized brain units. */
  r: number;
  /** Anatomical region name (for projects) or parent project's region. */
  region: string;
  /** Preferred 3D anchor coordinate. */
  ax: number;
  ay: number;
  az: number;
  /** Anchor pull strength. */
  anchorK: number;
  /** Hemisphere lock: -1 left, 1 right, 0 midline/corpus callosum. */
  hemi: -1 | 0 | 1;
  /** True when this node bridges 2+ projects. */
  isBridge: boolean;
}

export interface BrainEdge3D {
  index: number;
  s: number;
  t: number;
  kind: GraphEdgeKind;
  weight: number;
  crossProject: boolean;
  len: number;
  k: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Real anatomical surface hull (built from icbm152.bin) for exact interior containment. */
export interface BrainHull {
  /** Left-hemisphere centroid in brain space (right hemisphere uses -cx, cy, cz). */
  cx: number;
  cy: number;
  cz: number;
  /** Conservative radial distance from the hemisphere centroid to the real cortical surface. */
  maxRadius(side: -1 | 1, ux: number, uy: number, uz: number): number;
}

// ---------- deterministic hashing & smooth value noise ----------

export function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

export function hash3(x: number, y: number, z: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

// Quintic-interpolated smooth 3D noise in [-1, 1] for organic cortical folds.
export function smoothNoise3(x: number, y: number, z: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const u = fade(xf);
  const v = fade(yf);
  const w = fade(zf);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => hash3(xi + dx, yi + dy, zi + dz);
  return (
    lerp(
      lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v),
      lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v),
      w,
    ) *
      2 -
    1
  );
}

/**
 * Domain-warped organic cortical folds: smooth meandering gyral ridges (~1) separated by narrow
 * recessed sulci (~0). Far smoother and more anatomical than raw abs(valueNoise).
 */
export function corticalFold(x: number, y: number, z: number): number {
  // Low-frequency domain warp creates curving, serpentine gyri ribbons.
  const wx = smoothNoise3(x * 2.1 + 3.1, y * 2.1 + 1.7, z * 2.1 - 2.3) * 0.42;
  const wy = smoothNoise3(x * 2.1 - 5.4, y * 2.1 + 6.2, z * 2.1 + 1.1) * 0.42;
  const wz = smoothNoise3(x * 2.1 + 1.9, y * 2.1 - 4.3, z * 2.1 + 4.8) * 0.42;
  const px = x + wx;
  const py = y + wy;
  const pz = z + wz;
  const n1 = Math.abs(smoothNoise3(px * 4.4, py * 4.4, pz * 4.4));
  const n2 = Math.abs(smoothNoise3(px * 8.2 + 9.3, py * 8.2 - 3.7, pz * 8.2 + 2.1));
  // Soft rounded gyral crown, crisp narrow sulcus valley.
  const g1 = smoothstep(0.03, 0.44, n1);
  const g2 = smoothstep(0.02, 0.4, n2);
  return g1 * 0.78 + g2 * 0.22;
}

// ---------- shared anatomical hemisphere mapping ----------

const TANH_FLAT = Math.tanh(1.95);

/**
 * Maps a unit-sphere direction (ux, uy, uz) onto the anatomically shaped cortical surface of one
 * hemisphere (side = -1 left, +1 right). Returns position + fold depth [0..1] for shader shading.
 * Shared between NeuralCore (shell mesh) and BrainLayout3D (interior containment).
 */
export function hemisphereSurface(
  side: -1 | 1,
  ux: number,
  uy: number,
  uz: number,
  withFolds = true,
): { x: number; y: number; z: number; fold: number; sulcus: number } {
  // Lateral coordinate t in [-1, 1]: -1 faces the midline fissure, +1 faces the outer temple.
  const t = ux * side;
  const wOut = 0.37;
  const wIn = 0.3;
  // Flat medial wall facing the longitudinal fissure, full convex lateral wall.
  const asym = t >= 0 ? wOut * t : wIn * (Math.tanh(t * 1.95) / TANH_FLAT);

  // Longitudinal taper: narrower frontal pole (+Z), fullest temporo-parietal, tapered occipital (-Z).
  const frontPos = Math.max(0, uz);
  const backPos = Math.max(0, -uz - 0.14);
  const widthMod = 1.0 - 0.24 * Math.pow(frontPos, 1.55) - 0.18 * Math.pow(backPos, 1.55);

  // Keep a crisp, narrow longitudinal fissure (~0.028 per side = 0.056 total gap).
  let absX = 0.028 + Math.max(0, (0.34 + asym) * widthMod);
  let Z = uz * 0.96;

  // Sagittal profile: high arched parietal crown, orbital frontal floor, low temporal belly,
  // and upward-sloping occipital tentorial notch so the cerebellum tucks naturally underneath.
  const crownH = 0.66 - 0.11 * Math.pow(Math.max(0, uz - 0.08), 1.45) - 0.12 * Math.pow(Math.max(0, -uz - 0.18), 1.55);
  const tempMask = Math.exp(-((uz - 0.04) ** 2) / 0.17) * smoothstep(-0.2, 0.48, t);
  const occLift = Math.pow(Math.max(0, -uz - 0.15), 1.25) * 0.28;
  const frontLift = Math.pow(Math.max(0, uz - 0.22), 1.25) * 0.14;
  const baseD = Math.max(0.14, 0.31 + 0.17 * tempMask - occLift - frontLift);

  let Y = (uy >= 0 ? uy * crownH : uy * baseD) + 0.045 * (1 - uz * uz);

  // Temporal lobe lateral fullness beneath the Sylvian fissure.
  if (t > -0.05 && uy < 0.15) {
    const tempLat =
      Math.exp(-((uy + 0.28) ** 2) / 0.07) * Math.exp(-((uz - 0.04) ** 2) / 0.18) * smoothstep(-0.05, 0.45, t);
    absX += 0.062 * tempLat;
  }

  let X = side * absX;
  let fold = 0.6;
  let sulcus = 0;

  if (withFolds) {
    fold = corticalFold(X * 1.08, Y * 1.08, Z * 1.08);
    // Outward normal approximation from hemisphere center.
    const nx = X - side * 0.34;
    const ny = Y - 0.04;
    const nz = Z;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    // Gentle cortical relief so the silhouette stays crisp and sculptural.
    let disp = 0.024 * fold - 0.014;

    // Sylvian (lateral) fissure: oblique cleft separating temporal lobe from frontal/parietal.
    const sylvLine = uy + 0.04 - (-0.42 * uz + 0.02);
    const sylvMask = smoothstep(-0.36, -0.05, uz) * smoothstep(0.58, 0.24, uz) * smoothstep(0.08, 0.45, t);
    const sylv = Math.exp(-(sylvLine * sylvLine) / 0.0055) * sylvMask;

    // Central sulcus: gentle groove arching over the upper convexity.
    const centLine = uz + 0.04 + 0.24 * uy;
    const centMask = smoothstep(0.04, 0.32, uy) * smoothstep(-0.1, 0.35, t);
    const cent = Math.exp(-(centLine * centLine) / 0.0045) * centMask;

    sulcus = Math.min(1, sylv * 1.0 + cent * 0.65);
    disp -= 0.048 * sylv + 0.024 * cent;

    X += (nx / nLen) * disp;
    Y += (ny / nLen) * disp;
    Z += (nz / nLen) * disp;
  }

  return { x: X, y: Y, z: Z, fold, sulcus };
}

/**
 * Keeps a 3D point comfortably inside the brain volume. When the real ICBM152 hull is loaded,
 * clamps strictly against the actual MRI surface vertices so zero dots ever float outside the brain.
 */
export function clampInsideBrain(p: Vec3, hemi: -1 | 0 | 1, margin = 0.82, hull?: BrainHull | null): void {
  const side: -1 | 1 = hemi !== 0 ? hemi : p.x < 0 ? -1 : 1;
  // Center of the target hemisphere in brain space.
  const cx = hemi === 0 ? 0 : hull ? (side < 0 ? hull.cx : -hull.cx) : side * 0.34;
  const cy = hull ? hull.cy : 0.06;
  const cz = hull ? hull.cz : 0;

  const dx = p.x - cx;
  const dy = p.y - cy;
  const dz = p.z - cz;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-4) return;

  const ux = dx / len;
  const uy = dy / len;
  const uz = dz / len;
  let maxR: number;
  if (hull) {
    maxR = hull.maxRadius(side, ux, uy, uz) * margin;
  } else {
    const surf = hemisphereSurface(side, ux, uy, uz, false);
    maxR = Math.hypot(surf.x - cx, surf.y - cy, surf.z - cz) * margin;
  }
  if (len > maxR && maxR > 0.05) {
    const s = maxR / len;
    p.x = cx + dx * s;
    p.y = cy + dy * s;
    p.z = cz + dz * s;
  }

  // Keep lateral-hemisphere nodes cleanly on their side of the longitudinal fissure.
  if (hemi !== 0) {
    const minAbsX = 0.07;
    if (p.x * hemi < minAbsX) p.x = hemi * minAbsX;
  } else {
    // Midline / corpus callosum corridor stays neatly centered inside the real ICBM152 callosum.
    if (p.y > 0.42) p.y = 0.42;
    if (p.y < -0.14) p.y = -0.14;
    if (Math.abs(p.z) > 0.56) p.z = Math.sign(p.z) * 0.56;
  }
  // The stand-in shape has no real underside: keep nodes off its floor. The real hull has its own.
  if (!hull) {
    const floorY = p.z < -0.22 ? -0.14 : p.z > 0.32 ? -0.16 : -0.28;
    if (p.y < floorY) p.y = floorY;
  }
}

/** A hemisphere's centre in brain space, and how far its outer surface is in a direction. */
function hemisphereShape(hull: BrainHull | null | undefined, side: -1 | 1) {
  const cx = hull ? (side < 0 ? hull.cx : -hull.cx) : side * 0.34;
  const cy = hull ? hull.cy : 0.06;
  const cz = hull ? hull.cz : 0;
  const radius = (ux: number, uy: number, uz: number): number => {
    if (hull) return hull.maxRadius(side, ux, uy, uz);
    const surf = hemisphereSurface(side, ux, uy, uz, false);
    return Math.hypot(surf.x - cx, surf.y - cy, surf.z - cz);
  };
  return { cx, cy, cz, radius };
}

/**
 * Where a hemisphere's projects sit: `count` directions spread as far from each other as they go
 * over the side of the hemisphere that faces out (not into the gap between the halves, not
 * straight down, and leaving the far back for notes that belong to no project). Each project then
 * sits part of the way out along its direction, so together they fill the whole lobe instead of
 * crowding its middle.
 */
export function lobeSlots(count: number, side: -1 | 1, hull?: BrainHull | null): { region: string; pos: Vec3 }[] {
  if (count <= 0) return [];
  // The right half is the left one mirrored, exactly.
  if (side === 1)
    return lobeSlots(count, -1, hull).map((sl) => ({
      region: sl.region.replace(/^L-/, 'R-'),
      pos: { x: -sl.pos.x, y: sl.pos.y, z: sl.pos.z },
    }));
  const shape = hemisphereShape(hull, side);
  const candidates: { ux: number; uy: number; uz: number }[] = [];
  const N = 240;
  for (let i = 0; i < N; i++) {
    const uy = 1 - (2 * (i + 0.5)) / N;
    const r = Math.sqrt(Math.max(0, 1 - uy * uy));
    const a = i * 2.3999632;
    const ux = Math.cos(a) * r;
    const uz = Math.sin(a) * r;
    if (ux * side < -0.05 || uy < -0.55 || uz < -0.72) continue;
    candidates.push({ ux, uy, uz });
  }
  // Every direction at two depths is a place a project could sit. Pick them one at a time, always
  // the place farthest (in space, not just in direction) from all those picked: that spaces the
  // regions evenly through the lobe however long or shallow it is.
  const lobeOf = (d: { ux: number; uy: number; uz: number }) =>
    d.uz > 0.45
      ? 'FRONTAL'
      : d.uz < -0.4
        ? 'OCCIPITAL'
        : d.uy > 0.4
          ? 'PARIETAL'
          : d.uy < -0.15
            ? 'TEMPORAL'
            : 'CENTRAL';
  const places: { region: string; pos: Vec3 }[] = [];
  for (const d of candidates)
    for (const depth of [0.64, 0.4]) {
      const R = shape.radius(d.ux, d.uy, d.uz) * depth;
      places.push({
        region: `${side < 0 ? 'L' : 'R'}-${lobeOf(d)}`,
        pos: { x: shape.cx + d.ux * R, y: shape.cy + d.uy * R, z: shape.cz + d.uz * R },
      });
    }
  const dist = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  // Start at the front and side.
  const front: Vec3 = { x: shape.cx + side * 0.2, y: shape.cy + 0.1, z: shape.cz + 0.55 };
  let first = places[0]!;
  for (const p of places) if (dist(p.pos, front) < dist(first.pos, front)) first = p;
  const picked = [first];
  while (picked.length < count && picked.length < places.length) {
    let best = places[0]!;
    let bestGap = -1;
    for (const p of places) {
      let gap = Infinity;
      for (const q of picked) gap = Math.min(gap, dist(p.pos, q.pos));
      if (gap > bestGap) {
        bestGap = gap;
        best = p;
      }
    }
    picked.push(best);
  }
  return Array.from({ length: count }, (_, i) => {
    const p = picked[i % picked.length]!;
    return { region: p.region, pos: { ...p.pos } };
  });
}

/** Visual 3D radius per node type and weight: jewel-precision Obsidian synapse proportions. */
export function radius3DOf(n: GraphNode): number {
  switch (n.type) {
    case 'project':
      return 0.023 + Math.min(0.012, Math.log10(1 + n.size) * 0.006);
    case 'chat':
      return 0.0105 + Math.min(0.006, Math.sqrt(Math.max(0, n.size)) * 0.00007);
    case 'doc':
      return 0.009 + Math.min(0.0045, Math.log10(1 + n.size) * 0.0012);
    case 'note':
      return 0.0085 + Math.min(0.005, Math.log10(1 + n.size) * 0.0012 + (n.degree ?? 0) * 0.0004);
    case 'file':
      // Changed files are many: small, quiet dots around their project, never the main event.
      return 0.0042 + Math.min(0.0022, Math.sqrt(Math.max(0, n.size)) * 0.0005);
    case 'memory':
      return 0.0095;
    case 'tag':
      return 0.0085 + Math.min(0.004, Math.sqrt(Math.max(0, n.size)) * 0.0008);
    case 'folder':
      return 0.013;
  }
}

const EDGE_LEN: Record<GraphEdgeKind, number> = {
  in: 0.16,
  filed: 0.24,
  of: 0.085,
  links: 0.15,
  tagged: 0.16,
  about: 0.18,
  changed: 0.1,
  handoff: 0.22,
  compare: 0.14,
  helper: 0.12,
  taught: 0.11,
};

const EDGE_PULL: Partial<Record<GraphEdgeKind, number>> = {
  filed: 0.08,
  about: 0.22,
  handoff: 0.16,
  tagged: 0.14,
  links: 0.28,
};

// ---------- 3D brain force layout ----------

export class BrainLayout3D {
  nodes: BrainNode3D[] = [];
  edges: BrainEdge3D[] = [];
  index = new Map<string, number>();
  bridges: BridgeAnalysis;
  alpha = 1;
  private readonly gridHead = new Int32Array(4096);
  private gridNext = new Int32Array(0);
  private gridCellX = new Int32Array(0);
  private gridCellY = new Int32Array(0);
  private gridCellZ = new Int32Array(0);
  private hull: BrainHull | null = null;
  /** The graph last laid out, kept so the layout can be redone when the real hull arrives. */
  private graph: Pick<KnowledgeGraph, 'nodes' | 'edges'> | null = null;

  constructor(graph: Pick<KnowledgeGraph, 'nodes' | 'edges'>, prior?: Map<string, Vec3>, hull?: BrainHull | null) {
    this.hull = hull ?? null;
    this.bridges = analyzeBridges(graph);
    this.set(graph, prior);
  }

  /**
   * Attaches the real ICBM152 hull and lays the graph out again for the real shape: the stand-in
   * shape is smaller, so the regions are placed afresh and every node settles inside the surface.
   */
  setHull(hull: BrainHull): void {
    this.hull = hull;
    if (this.graph) this.set(this.graph, new Map());
    this.alpha = 1;
    this.settle(220);
  }

  /** Updates the layout with fresh graph data, preserving prior coordinates for stability. */
  set(graph: Pick<KnowledgeGraph, 'nodes' | 'edges'>, prior?: Map<string, Vec3>): void {
    const old = prior ?? new Map(this.nodes.map((n) => [n.id, { x: n.x, y: n.y, z: n.z }]));
    this.graph = graph;
    this.bridges = analyzeBridges(graph);
    const nodes = graph.nodes;
    const edges = graph.edges;
    this.index = new Map(nodes.map((n, i) => [n.id, i]));

    const adj = new Map<string, string[]>();
    for (const e of edges) {
      let a = adj.get(e.from);
      if (!a) adj.set(e.from, (a = []));
      a.push(e.to);
      let b = adj.get(e.to);
      if (!b) adj.set(e.to, (b = []));
      b.push(e.from);
    }

    // 1. Place projects in balanced bilateral cortical slots, keeping same-folder projects near each other.
    const projects = nodes.filter((n) => n.type === 'project').sort((a, b) => (a.project ?? 0) - (b.project ?? 0));

    const centerProject = projects.find((p) => /^(switchboard|nightport)$/i.test(p.label));
    const others = projects.filter((p) => p !== centerProject);

    // Group non-center projects by folder so folder-mates land in the same hemisphere when possible.
    const folderGroups = new Map<string, GraphNode[]>();
    for (const p of others) {
      const fk = p.folder !== undefined ? `fo:${p.folder}` : p.id;
      let list = folderGroups.get(fk);
      if (!list) folderGroups.set(fk, (list = []));
      list.push(p);
    }
    const orderedGroups = [...folderGroups.values()].sort(
      (a, b) =>
        b.reduce((s, p) => s + 1 + p.size, 0) - a.reduce((s, p) => s + 1 + p.size, 0) ||
        (a[0]!.project ?? 0) - (b[0]!.project ?? 0),
    );

    let leftWeight = 0;
    let rightWeight = 0;
    const leftProjects: GraphNode[] = [];
    const rightProjects: GraphNode[] = [];

    const projectAnchor = new Map<number, { pos: Vec3; region: string; hemi: -1 | 0 | 1 }>();
    if (centerProject?.project !== undefined) {
      projectAnchor.set(centerProject.project, {
        pos: { x: 0, y: 0.02, z: 0.06 },
        region: 'THALAMUS',
        hemi: 0,
      });
    }
    for (const grp of orderedGroups) {
      const hemi: -1 | 1 = leftWeight <= rightWeight ? -1 : 1;
      for (const p of grp) {
        if (p.project === undefined) continue;
        (hemi < 0 ? leftProjects : rightProjects).push(p);
        const w = 1 + Math.max(1, p.size);
        if (hemi < 0) leftWeight += w;
        else rightWeight += w;
      }
    }
    // Each hemisphere's projects get regions spread through its whole lobe (folder-mates are next
    // to each other in the list, so they land in neighbouring regions).
    for (const [list, hemi] of [
      [leftProjects, -1],
      [rightProjects, 1],
    ] as const) {
      const slots = lobeSlots(list.length, hemi, this.hull);
      list.forEach((p, i) => {
        const slot = slots[i]!;
        projectAnchor.set(p.project!, { pos: { ...slot.pos }, region: slot.region, hemi });
      });
    }
    // How much room a project's own nodes take: more of them, a wider cloud around its hub.
    const memberCount = new Map<number, number>();
    for (const n of nodes)
      if (n.type !== 'project' && n.project !== undefined)
        memberCount.set(n.project, (memberCount.get(n.project) ?? 0) + 1);
    const spread = (project: number) => Math.min(1.5, 0.8 + Math.sqrt(memberCount.get(project) ?? 0) * 0.045);

    // 2. Compute anchor + deterministic initial position for every node.
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const perProjectIndex = new Map<string, number>();
    const nextOrbit = (key: string) => {
      const k = perProjectIndex.get(key) ?? 0;
      perProjectIndex.set(key, k + 1);
      return k;
    };

    this.nodes = nodes.map((n) => {
      const r = radius3DOf(n);
      const isSharedBridge = this.bridges.sharedNodeIds.has(n.id);
      const isBridge = this.bridges.bridgeNodeIds.has(n.id);

      let ax = 0;
      let ay = 0.08;
      let az = 0;
      let hemi: -1 | 0 | 1 = 0;
      let region = 'CORTEX';
      let anchorK = 0.06;

      if (n.type === 'project' && n.project !== undefined) {
        const pa = projectAnchor.get(n.project);
        if (pa) {
          ax = pa.pos.x;
          ay = pa.pos.y;
          az = pa.pos.z;
          hemi = pa.hemi;
          region = pa.region;
          anchorK = 0.24;
        }
      } else if (isSharedBridge) {
        // Shared cross-project hub (note, tag, folder, memory): float along the bridge / corpus callosum.
        const ps = [...(this.bridges.nodeProjects.get(n.id) ?? [])];
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let cnt = 0;
        let hasL = false;
        let hasR = false;
        for (const pid of ps) {
          const pa = projectAnchor.get(pid);
          if (!pa) continue;
          sx += pa.pos.x;
          sy += pa.pos.y;
          sz += pa.pos.z;
          cnt++;
          if (pa.hemi < 0) hasL = true;
          if (pa.hemi > 0) hasR = true;
        }
        if (cnt > 0) {
          ax = sx / cnt;
          ay = sy / cnt;
          az = sz / cnt;
        }
        // Lift inter-hemispheric bridges gracefully into the corpus callosum arch.
        if (hasL && hasR) {
          hemi = 0;
          ay = Math.max(0.16, ay + 0.12);
          region = 'CORPUS CALLOSUM';
        } else {
          hemi = ax < -0.04 ? -1 : ax > 0.04 ? 1 : 0;
          ay += 0.06;
          region = 'ASSOCIATION TRACT';
        }
        // Subtle deterministic spread so multiple bridges between the same pair don't stack.
        const h1 = hashStr(`${n.id}:bx`) - 0.5;
        const h2 = hashStr(`${n.id}:by`) - 0.5;
        const h3 = hashStr(`${n.id}:bz`) - 0.5;
        ax += h1 * 0.14;
        ay += h2 * 0.1;
        az += h3 * 0.14;
        anchorK = 0.09;
      } else if (n.project !== undefined && projectAnchor.has(n.project)) {
        const pa = projectAnchor.get(n.project)!;
        hemi = pa.hemi;
        region = pa.region;
        const k = nextOrbit(`p:${n.project}`);
        // Fibonacci-sphere orbit around the project hub.
        const phi = Math.acos(1 - 2 * ((k * 0.6180339887 + hashStr(n.id) * 0.15) % 1 || 0.5));
        const theta = k * 2.3999632 + hashStr(`${n.id}:t`) * 0.5;
        // Chats closest to the hub, then docs and notes, and changed files as an outer halo: each
        // shell has some depth, so it reads as a cloud, not a ball's skin.
        const base = n.type === 'chat' ? 0.1 : n.type === 'doc' ? 0.15 : n.type === 'file' ? 0.215 : 0.18;
        const shellR = base * spread(n.project) * (0.82 + hashStr(`${n.id}:r`) * 0.36);
        ax = pa.pos.x + Math.sin(phi) * Math.cos(theta) * shellR;
        ay = pa.pos.y + Math.cos(phi) * shellR * 0.9;
        az = pa.pos.z + Math.sin(phi) * Math.sin(theta) * shellR;
        anchorK = n.type === 'chat' ? 0.06 : n.type === 'file' ? 0.05 : 0.045;
      } else {
        // Note, tag, memory, or folder tied to one project or standalone vault item.
        const ps = [...(this.bridges.nodeProjects.get(n.id) ?? [])];
        if (ps.length === 1 && projectAnchor.has(ps[0]!)) {
          const pa = projectAnchor.get(ps[0]!)!;
          hemi = pa.hemi;
          region = pa.region;
          const k = nextOrbit(`s:${ps[0]}`);
          const theta = k * 2.3999632 + hashStr(n.id);
          const phi = Math.acos(1 - 2 * (((k + 0.5) * 0.618034) % 1));
          const shellR = 0.22;
          ax = pa.pos.x + Math.sin(phi) * Math.cos(theta) * shellR;
          ay = pa.pos.y + Math.cos(phi) * shellR * 0.85;
          az = pa.pos.z + Math.sin(phi) * Math.sin(theta) * shellR;
          anchorK = 0.035;
        } else {
          // Check neighbors for a project fallback; otherwise place in the posterior/vault cortex.
          const nb = (adj.get(n.id) ?? []).map((id) => byId.get(id)).find((o) => o?.project !== undefined);
          if (nb?.project !== undefined && projectAnchor.has(nb.project)) {
            const pa = projectAnchor.get(nb.project)!;
            hemi = pa.hemi;
            region = pa.region;
            ax = pa.pos.x + (hashStr(`${n.id}:x`) - 0.5) * 0.28;
            ay = pa.pos.y + (hashStr(`${n.id}:y`) - 0.5) * 0.24;
            az = pa.pos.z + (hashStr(`${n.id}:z`) - 0.5) * 0.28;
            anchorK = 0.03;
          } else {
            hemi = hashStr(`${n.id}:h`) < 0.5 ? -1 : 1;
            region = 'VAULT CORTEX';
            // The back of the brain is theirs: a direction in the rear cone, at any depth.
            const shape = hemisphereShape(this.hull, hemi);
            const ux = hemi * (0.1 + hashStr(`${n.id}:vx`) * 0.75);
            const uy = (hashStr(`${n.id}:vy`) - 0.42) * 1.3;
            const uz = -(0.75 + hashStr(`${n.id}:vz`) * 0.6);
            const len = Math.hypot(ux, uy, uz) || 1;
            const out = shape.radius(ux / len, uy / len, uz / len) * (0.3 + hashStr(`${n.id}:vr`) * 0.5);
            ax = shape.cx + (ux / len) * out;
            ay = shape.cy + (uy / len) * out;
            az = shape.cz + (uz / len) * out;
            anchorK = 0.05;
          }
        }
      }

      const anchorVec: Vec3 = { x: ax, y: ay, z: az };
      clampInsideBrain(anchorVec, hemi, n.type === 'project' ? 0.78 : 0.9, this.hull);
      ax = anchorVec.x;
      ay = anchorVec.y;
      az = anchorVec.z;

      const start = old.get(n.id) ?? {
        x: ax + (hashStr(`${n.id}:sx`) - 0.5) * 0.02,
        y: ay + (hashStr(`${n.id}:sy`) - 0.5) * 0.02,
        z: az + (hashStr(`${n.id}:sz`) - 0.5) * 0.02,
      };
      clampInsideBrain(start, hemi, 0.9, this.hull);

      return {
        id: n.id,
        node: n,
        x: start.x,
        y: start.y,
        z: start.z,
        vx: 0,
        vy: 0,
        vz: 0,
        r,
        region,
        ax,
        ay,
        az,
        anchorK,
        hemi,
        isBridge,
      };
    });

    // 3. Build 3D edge list with spring rest lengths and cross-project tagging.
    const deg = new Map<string, number>();
    for (const e of edges) {
      deg.set(e.from, (deg.get(e.from) ?? 0) + 1);
      deg.set(e.to, (deg.get(e.to) ?? 0) + 1);
    }
    this.edges = [];
    edges.forEach((e, index) => {
      const s = this.index.get(e.from);
      const t = this.index.get(e.to);
      if (s === undefined || t === undefined) return;
      const crossProject = this.bridges.crossEdgeIndices.has(index);
      const ns = this.nodes[s]!;
      const nt = this.nodes[t]!;
      const len = EDGE_LEN[e.kind] + (ns.r + nt.r) * 1.1;
      const baseK = EDGE_PULL[e.kind] ?? 0.35;
      // Cross-project springs pull gently so lobes keep their distinct anatomical positions.
      const k = (baseK * (crossProject ? 0.22 : 1)) / Math.min(deg.get(e.from) ?? 1, deg.get(e.to) ?? 1, 6);
      this.edges.push({ index, s, t, kind: e.kind, weight: e.weight, crossProject, len, k });
    });

    const known = this.nodes.filter((n) => old.has(n.id)).length;
    this.alpha = known > this.nodes.length / 2 ? 0.32 : 1;
  }

  /** One step of the 3D force relaxation. Returns false when settled. */
  tick(): boolean {
    if (this.alpha < 0.004) return false;
    const a = this.alpha;
    const N = this.nodes;

    // 1. Edge springs.
    for (const e of this.edges) {
      const s = N[e.s]!;
      const t = N[e.t]!;
      const dx = t.x - s.x;
      const dy = t.y - s.y;
      const dz = t.z - s.z;
      const d = Math.hypot(dx, dy, dz) || 1e-4;
      const f = ((d - e.len) / d) * e.k * a;
      const fx = dx * f;
      const fy = dy * f;
      const fz = dz * f;
      const ws = s.node.type === 'project' ? s.r * s.r * 5 : s.r * s.r;
      const wt = t.node.type === 'project' ? t.r * t.r * 5 : t.r * t.r;
      const bt = ws / (ws + wt);
      t.vx -= fx * bt;
      t.vy -= fy * bt;
      t.vz -= fz * bt;
      s.vx += fx * (1 - bt);
      s.vy += fy * (1 - bt);
      s.vz += fz * (1 - bt);
    }

    // 2. Zero-allocation flat-hash 3D near-field repulsion & collision avoidance.
    const count = N.length;
    const cell = count > 900 ? 0.12 : count > 400 ? 0.16 : 0.22;
    const invCell = 1 / cell;
    const maxDist = cell * 1.45;
    const maxDist2 = maxDist * maxDist;
    const head = this.gridHead;
    head.fill(-1);
    if (this.gridNext.length < count) {
      this.gridNext = new Int32Array(count);
      this.gridCellX = new Int32Array(count);
      this.gridCellY = new Int32Array(count);
      this.gridCellZ = new Int32Array(count);
    }
    const next = this.gridNext;
    const gcx = this.gridCellX;
    const gcy = this.gridCellY;
    const gcz = this.gridCellZ;

    for (let i = 0; i < count; i++) {
      const n = N[i]!;
      const cx = Math.floor(n.x * invCell);
      const cy = Math.floor(n.y * invCell);
      const cz = Math.floor(n.z * invCell);
      gcx[i] = cx;
      gcy[i] = cy;
      gcz[i] = cz;
      const h = (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663) ^ Math.imul(cz, 83492791)) & 4095;
      next[i] = head[h]!;
      head[h] = i;
    }

    for (let i = 0; i < count; i++) {
      const n = N[i]!;
      const cx = gcx[i]!;
      const cy = gcy[i]!;
      const cz = gcz[i]!;
      for (let ox = -1; ox <= 1; ox++) {
        const tx = cx + ox;
        const hx = Math.imul(tx, 73856093);
        for (let oy = -1; oy <= 1; oy++) {
          const ty = cy + oy;
          const hxy = hx ^ Math.imul(ty, 19349663);
          for (let oz = -1; oz <= 1; oz++) {
            const tz = cz + oz;
            const h = (hxy ^ Math.imul(tz, 83492791)) & 4095;
            for (let j = head[h]!; j !== -1; j = next[j]!) {
              if (j <= i) continue;
              if (gcx[j] !== tx || gcy[j] !== ty || gcz[j] !== tz) continue;
              const m = N[j]!;
              let dx = m.x - n.x;
              let dy = m.y - n.y;
              let dz = m.z - n.z;
              let d2 = dx * dx + dy * dy + dz * dz;
              if (d2 > maxDist2) continue;
              if (d2 < 1e-8) {
                dx = (hashStr(n.id + m.id) - 0.5) * 0.008;
                dy = (hashStr(m.id + n.id) - 0.5) * 0.008;
                dz = (hashStr(`${n.id}:${m.id}`) - 0.5) * 0.008;
                d2 = dx * dx + dy * dy + dz * dz;
              }
              const d = Math.sqrt(d2);
              let f = (0.00052 * a) / Math.max(d2, 0.0018);
              const minD = (n.r + m.r) * 1.9;
              if (d < minD) f += ((minD - d) / d) * 0.42;
              const invD = f / d;
              const wx = dx * invD;
              const wy = dy * invD;
              const wz = dz * invD;
              n.vx -= wx;
              n.vy -= wy;
              n.vz -= wz;
              m.vx += wx;
              m.vy += wy;
              m.vz += wz;
            }
          }
        }
      }
    }

    // 3. Keep project hubs cleanly separated so lobes breathe.
    const hubs: BrainNode3D[] = [];
    for (const n of N) if (n.node.type === 'project') hubs.push(n);
    for (let i = 0; i < hubs.length; i++) {
      for (let j = i + 1; j < hubs.length; j++) {
        const p = hubs[i]!;
        const q = hubs[j]!;
        const dx = q.x - p.x;
        const dy = q.y - p.y;
        const dz = q.z - p.z;
        const d = Math.hypot(dx, dy, dz) || 0.01;
        const minGap = 0.3;
        if (d < minGap) {
          const f = ((minGap - d) / d) * 0.14 * a;
          p.vx -= dx * f;
          p.vy -= dy * f;
          p.vz -= dz * f;
          q.vx += dx * f;
          q.vy += dy * f;
          q.vz += dz * f;
        }
      }
    }

    // 4. Anchor springs + velocity integration + cortical containment.
    for (const n of N) {
      n.vx += (n.ax - n.x) * n.anchorK * a;
      n.vy += (n.ay - n.y) * n.anchorK * a;
      n.vz += (n.az - n.z) * n.anchorK * a;

      n.vx *= 0.58;
      n.vy *= 0.58;
      n.vz *= 0.58;
      const v = Math.hypot(n.vx, n.vy, n.vz);
      if (v > 0.06) {
        const s = 0.06 / v;
        n.vx *= s;
        n.vy *= s;
        n.vz *= s;
      }
      n.x += n.vx;
      n.y += n.vy;
      n.z += n.vz;
      clampInsideBrain(n, n.hemi, n.node.type === 'project' ? 0.78 : 0.9, this.hull);
    }

    this.alpha *= 0.972;
    return true;
  }

  /** Runs synchronously until settled (deterministic). */
  settle(maxSteps = 220): void {
    for (let i = 0; i < maxSteps && this.tick(); i++);
  }
}
