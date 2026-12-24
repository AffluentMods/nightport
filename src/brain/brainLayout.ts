// The Brain's 3D layout: every node gets a fixed place inside the brain shape.
// Pure TypeScript (no Three.js or DOM imports) so it is fast, deterministic and unit-testable.
//
// The brain's volume is filled with evenly spread points and split into regions, one per project
// (sized by how many of its nodes sit inside it: its chats, docs and notes, not its files), one for
// shared and loose notes low in the brain, and the cerebellum for Memory. Inside a region the
// project sits at the middle, its chats on a ring close around it, docs and notes further out.
// Files (changed by chats, or saved assets) are the earned cortex: dots on the brain's surface over
// their project's region, so the more is built the fuller the brain's surface gets.
// Everything is seeded by ids, so the same graph lands in the same places on every visit.
//   +X right hemisphere, -X left hemisphere, +Y up, -Y down, +Z front, -Z back.
import type { GraphEdgeKind, GraphNode, KnowledgeGraph } from '../../electron/shared/types';
import { analyzeBridges, type BridgeAnalysis } from '../../electron/shared/bridges';

export interface BrainNode3D {
  id: string;
  node: GraphNode;
  x: number;
  y: number;
  z: number;
  /** Constellation (universe) topology coordinates for smooth 3D morphing. */
  ux: number;
  uy: number;
  uz: number;
  vx: number;
  vy: number;
  vz: number;
  /** Visual radius in normalized brain units. */
  r: number;
  /** Anatomical region name (for projects) or parent project's region. */
  region: string;
  /** Region key matching BrainLayout3D.regions[].key (e.g. 'p:1', 'shared', 'memory'). */
  regionKey: string;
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

// ---------- the Brain's layout: a region per project ----------

/** The cerebellum's ellipsoid, as brainMesh.ts draws it: centre and radii in brain space. */
export const CEREBELLUM = { cx: 0, cy: -0.49, cz: -0.48, rx: 0.42, ry: 0.18, rz: 0.25 } as const;

/** How far inside the surface nodes stay: a share of the radius in their direction. */
const INSIDE = 0.86;

/** A file dot's size: 1x for one edit, up to 1.8x for many. */
export function cortexSizeOf(edits: number): number {
  return 1 + Math.min(0.8, Math.log2(Math.max(1, edits)) * 0.16);
}

/** How fresh a file is: 1 within 15 minutes of its change, easing to 0.25 by a day, and 0.25 after. */
export function cortexRecency(time: number, now: number): number {
  if (!time) return 0.25;
  const age = Math.max(0, now - time);
  if (age <= 15 * 60_000) return 1;
  const day = 24 * 3_600_000;
  if (age >= day) return 0.25;
  const t = (age - 15 * 60_000) / (day - 15 * 60_000);
  return 1 - 0.75 * Math.sqrt(t);
}

/** How far out a file's dot sits: just under the cortex (the hull's radius is already a little inside it), and within the 92% every node keeps to. */
export const CORTEX_DEPTH = 0.9;

/** How far (radians) a file's dot is turned off the region point it is over, so two never stack. */
export const CORTEX_JITTER = 0.06;

/**
 * Where a file's dot sits: on the cortex, in the direction of `toward` from the middle of its half
 * of the brain (a seeded point of its project's region, so a project's files cover its region's
 * part of the surface), turned off that direction by a seeded angle up to `spread`. Seeded by the
 * file's id, so a file always lands in the same place. Never on the inner wall between the halves.
 */
export function cortexSpot(id: string, toward: Vec3, hull: BrainHull | null | undefined, spread: number): Vec3 {
  const side: -1 | 1 = toward.x < 0 ? -1 : 1;
  const shape = hemisphereShape(hull, side);
  let dx = toward.x - shape.cx;
  let dy = toward.y - shape.cy;
  let dz = toward.z - shape.cz;
  let len = Math.hypot(dx, dy, dz);
  if (len < 1e-4) {
    dx = side;
    dy = 0;
    dz = 0;
    len = 1;
  }
  dx /= len;
  dy /= len;
  dz /= len;
  // Two directions at right angles to the project's, to turn round it.
  const ref = Math.abs(dy) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  let t1x = dy * ref.z - dz * ref.y;
  let t1y = dz * ref.x - dx * ref.z;
  let t1z = dx * ref.y - dy * ref.x;
  const t1l = Math.hypot(t1x, t1y, t1z) || 1;
  t1x /= t1l;
  t1y /= t1l;
  t1z /= t1l;
  const t2x = dy * t1z - dz * t1y;
  const t2y = dz * t1x - dx * t1z;
  const t2z = dx * t1y - dy * t1x;
  // Spread evenly over the cap round the direction (sqrt keeps the middle from crowding).
  const ang = Math.sqrt(hashStr(`cortex-a:${id}`)) * spread;
  const rot = hashStr(`cortex-r:${id}`) * Math.PI * 2;
  const c = Math.cos(ang);
  const sn = Math.sin(ang);
  let ux = c * dx + sn * (Math.cos(rot) * t1x + Math.sin(rot) * t2x);
  let uy = c * dy + sn * (Math.cos(rot) * t1y + Math.sin(rot) * t2y);
  let uz = c * dz + sn * (Math.cos(rot) * t1z + Math.sin(rot) * t2z);
  // Kept on the outer side of the half: the wall facing the other half is never seen.
  if (ux * side < 0.08) ux = side * 0.08;
  let spot: Vec3 = { x: 0, y: 0, z: 0 };
  // On the cerebrum, never the cerebellum below it (that is Memory's): a dot that would land there
  // is lifted a step at a time.
  for (let step = 0; step < 8; step++) {
    const ul = Math.hypot(ux, uy, uz);
    ux /= ul;
    uy /= ul;
    uz /= ul;
    const R = shape.radius(ux, uy, uz) * CORTEX_DEPTH;
    spot = { x: shape.cx + ux * R, y: shape.cy + uy * R, z: shape.cz + uz * R };
    if (!inCerebellum(spot, 1.15)) break;
    uy += 0.3;
  }
  return spot;
}

/** Seeded random numbers in [0, 1): the same seed gives the same sequence on every visit. */
export function seeded(seed: string): () => number {
  let a = Math.floor(hashStr(seed) * 4294967296) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Points spread through the outer part of both halves of the brain, a little inside the surface. */
export function interiorPoints(hull: BrainHull | null | undefined, perSide = 5200): Vec3[] {
  const out: Vec3[] = [];
  for (const side of [-1, 1] as const) {
    const shape = hemisphereShape(hull, side);
    const rand = seeded(`interior:${side}`);
    let made = 0;
    for (let tries = 0; made < perSide && tries < perSide * 6; tries++) {
      // A random direction, and a depth in the outer part of the brain, as the cortex is: filling
      // the volume evenly put most nodes in its middle, and the back and underside looked empty.
      const uy = rand() * 2 - 1;
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(1 - uy * uy);
      const ux = Math.cos(a) * r;
      const uz = Math.sin(a) * r;
      const depth = 0.45 + (INSIDE - 0.45) * Math.sqrt(rand());
      const R = shape.radius(ux, uy, uz) * depth;
      const p = { x: shape.cx + ux * R, y: shape.cy + uy * R, z: shape.cz + uz * R };
      // Each half keeps to its own side of the gap between them.
      if (p.x * side < 0.07) continue;
      out.push(p);
      made++;
    }
  }
  return out;
}

/** Evenly spread points inside the cerebellum, where Memory goes. */
export function cerebellumPoints(count = 600): Vec3[] {
  const rand = seeded('cerebellum');
  const out: Vec3[] = [];
  const c = CEREBELLUM;
  while (out.length < count) {
    const x = rand() * 2 - 1;
    const y = rand() * 2 - 1;
    const z = rand() * 2 - 1;
    if (x * x + y * y + z * z > 1) continue;
    out.push({ x: c.cx + x * c.rx * 0.8, y: c.cy + y * c.ry * 0.8, z: c.cz + z * c.rz * 0.8 });
  }
  return out;
}

/** Whether a point is inside the cerebellum (with a margin). */
export function inCerebellum(p: Vec3, margin = 0.86): boolean {
  const c = CEREBELLUM;
  const dx = (p.x - c.cx) / c.rx;
  const dy = (p.y - c.cy) / c.ry;
  const dz = (p.z - c.cz) / c.rz;
  return dx * dx + dy * dy + dz * dz <= margin * margin;
}

/** A region of the brain and the points that belong to it. */
export interface Region {
  key: string;
  name: string;
  points: Vec3[];
  /** Its middle: where its project node goes. */
  hub: Vec3;
  /** Typical distance from the hub to its points. */
  reach: number;
}

export interface RegionEntry {
  key: string;
  name: string;
  weight: number;
  /** Where the region would rather be: a bonus for a point (used for the first seed and shared notes). */
  prefer?: (p: Vec3) => number;
}

const dist3 = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/**
 * Splits the brain's points into regions, one per entry, sized by weight: the seeds are spread as
 * far apart as they go (so the back and the lower half are used as soon as there are a few
 * projects), and each point joins the nearest seed that still has room.
 */
export function splitRegions(
  points: Vec3[],
  entries: RegionEntry[],
  /** Where a region's middle should sit, given the middle of its points (the 3D brain: nearer the surface). */
  hubTarget?: (mid: Vec3) => Vec3,
): Region[] {
  if (!entries.length || !points.length) return [];
  const seeds: Vec3[] = [];
  // Each point's distance to its nearest seed so far, brought up to date with only the newest seed
  // (the same minimum as measuring against every seed again, for one pass over the points per seed).
  const gaps = new Float64Array(points.length).fill(Infinity);
  for (const e of entries) {
    const newest = seeds.at(-1);
    if (newest) for (let i = 0; i < points.length; i++) gaps[i] = Math.min(gaps[i]!, dist3(points[i]!, newest));
    let best = points[0]!;
    let bestScore = -Infinity;
    for (let i = 0; i < points.length; i++) {
      const p = points[i]!;
      // The first seed has nothing to keep away from: it goes where `prefer` says, or to the front.
      const score = (seeds.length ? gaps[i]! : 0) + (e.prefer ? e.prefer(p) : seeds.length ? 0 : p.z);
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    seeds.push(best);
  }
  const total = entries.reduce((s, e) => s + e.weight, 0);
  const floor = Math.floor(points.length / (entries.length * 3));
  const room = entries.map((e) => Math.max(floor, Math.round((points.length * e.weight) / total)));
  // Every (point, seed) pair, nearest first.
  const K = entries.length;
  const order = new Uint32Array(points.length * K);
  const d = new Float32Array(points.length * K);
  for (let i = 0; i < points.length; i++)
    for (let k = 0; k < K; k++) {
      order[i * K + k] = i * K + k;
      d[i * K + k] = dist3(points[i]!, seeds[k]!);
    }
  order.sort((a, b) => d[a]! - d[b]!);
  const owner = new Int32Array(points.length).fill(-1);
  const filled = Array.from({ length: K }, () => 0);
  for (const pair of order) {
    const i = Math.floor(pair / K);
    const k = pair % K;
    if (owner[i] !== -1 || filled[k]! >= room[k]!) continue;
    owner[i] = k;
    filled[k]!++;
  }
  // Points left over when every region is full go to their nearest seed.
  for (let i = 0; i < points.length; i++) {
    if (owner[i] !== -1) continue;
    let best = 0;
    for (let k = 1; k < K; k++) if (d[i * K + k]! < d[i * K + best]!) best = k;
    owner[i] = best;
  }
  return entries.map((e, k) => {
    const pts = points.filter((_, i) => owner[i] === k);
    if (!pts.length) pts.push(seeds[k]!);
    // The hub: the point nearest the middle of the region's points.
    const m = pts.reduce((a, p) => ({ x: a.x + p.x, y: a.y + p.y, z: a.z + p.z }), { x: 0, y: 0, z: 0 });
    const mid = { x: m.x / pts.length, y: m.y / pts.length, z: m.z / pts.length };
    const target = hubTarget ? hubTarget(mid) : mid;
    let hub = pts[0]!;
    for (const p of pts) if (dist3(p, target) < dist3(hub, target)) hub = p;
    const reach = pts.reduce((s, p) => s + dist3(p, hub), 0) / pts.length;
    return { key: e.key, name: e.name, points: pts, hub, reach };
  });
}

/** How far apart nodes of each kind stay, at most (it shrinks when a region is full). */
const SPACING: Record<GraphNode['type'], number> = {
  project: 0.12,
  chat: 0.085,
  doc: 0.07,
  note: 0.065,
  memory: 0.065,
  tag: 0.06,
  folder: 0.07,
  file: 0.04,
};

/** Where in a region each kind sits, as a share of its reach: chats round the project, docs and notes further out, files anywhere. */
const RING: Partial<Record<GraphNode['type'], number>> = { chat: 0.7, doc: 0.85, note: 0.95, memory: 0.6 };

/** Which kinds are placed first in a region. */
const KIND_ORDER: GraphNode['type'][] = ['project', 'chat', 'doc', 'note', 'memory', 'tag', 'folder', 'file'];

/** Placed nodes, bucketed in a grid so "is this spot free" stays fast for a big graph. */
class SpotGrid {
  // Number keys: a string key per lookup (27 per check, for every point of every node) was most of
  // the Brain's opening time.
  private cells = new Map<number, { p: Vec3; d: number }[]>();
  private readonly size = 0.12;
  private static key(x: number, y: number, z: number): number {
    return ((x + 1024) * 2048 + (y + 1024)) * 2048 + (z + 1024);
  }
  add(p: Vec3, d: number) {
    const k = SpotGrid.key(Math.floor(p.x / this.size), Math.floor(p.y / this.size), Math.floor(p.z / this.size));
    let list = this.cells.get(k);
    if (!list) this.cells.set(k, (list = []));
    list.push({ p, d });
  }
  free(p: Vec3, d: number): boolean {
    const cx = Math.floor(p.x / this.size);
    const cy = Math.floor(p.y / this.size);
    const cz = Math.floor(p.z / this.size);
    for (let x = cx - 1; x <= cx + 1; x++)
      for (let y = cy - 1; y <= cy + 1; y++)
        for (let z = cz - 1; z <= cz + 1; z++) {
          const list = this.cells.get(SpotGrid.key(x, y, z));
          if (list) for (const o of list) if (dist3(o.p, p) < (d + o.d) / 2) return false;
        }
    return true;
  }
}

/** Puts a region's nodes on its points: the project at the hub, the rest on rings around it. */
function placeRegion(
  region: Region,
  members: GraphNode[],
  grid: SpotGrid,
  out: Map<string, Vec3>,
  /** The other regions' hubs: a chat stays nearer its own project than any of these. */
  otherHubs: Vec3[] = [],
) {
  const rand = seeded(`region:${region.key}`);
  const used = new Set<Vec3>();
  // Which of the region's points are nearer its own project than any other: worked out once, not
  // for every point of every chat.
  // And each point's distance to the hub, which every placement below asks for.
  const hubDist = region.points.map((p) => dist3(p, region.hub));
  const nearOwn = region.points.map((p, i) => !otherHubs.some((h) => dist3(p, h) < hubDist[i]!));
  const sorted = [...members].sort(
    (a, b) => KIND_ORDER.indexOf(a.type) - KIND_ORDER.indexOf(b.type) || a.id.localeCompare(b.id),
  );
  for (const n of sorted) {
    if (n.type === 'project') {
      out.set(n.id, region.hub);
      used.add(region.hub);
      grid.add(region.hub, SPACING.project);
      continue;
    }
    const ring = RING[n.type];
    let spacing = SPACING[n.type];
    let spot: Vec3 | null = null;
    for (let attempt = 0; attempt < 8 && !spot; attempt++, spacing *= 0.75) {
      let bestScore = Infinity;
      for (let i = 0; i < region.points.length; i++) {
        const p = region.points[i]!;
        if (used.has(p)) continue;
        if (n.type === 'chat' && !nearOwn[i]) continue;
        const score =
          ring === undefined ? rand() : Math.abs(hubDist[i]! - ring * region.reach) + rand() * 0.25 * region.reach;
        // The grid check costs the most, so only a spot that would win is checked.
        if (score < bestScore && grid.free(p, spacing)) {
          bestScore = score;
          spot = p;
        }
      }
    }
    // A region with no free point left: any of its points (never outside the shape).
    spot ??= region.points[Math.floor(rand() * region.points.length)]!;
    used.add(spot);
    grid.add(spot, spacing);
    out.set(n.id, spot);
  }
}

export interface TimelineRange {
  min: number;
  max: number;
  count: number;
}

/** Computes the earliest and latest positive timestamps across a graph's nodes. */
export function computeTimelineRange(nodes: readonly GraphNode[]): TimelineRange | null {
  let min = Infinity;
  let max = -Infinity;
  let count = 0;
  for (const n of nodes) {
    if (n.time > 0 && Number.isFinite(n.time)) {
      if (n.time < min) min = n.time;
      if (n.time > max) max = n.time;
      count++;
    }
  }
  if (count < 2 || !Number.isFinite(min) || !Number.isFinite(max) || max <= min) return null;
  return { min, max, count };
}

/** Earliest positive timestamp belonging to each project (so timeless project hubs appear with their first node). */
export function earliestProjectTimes(nodes: readonly GraphNode[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const n of nodes) {
    if (n.project === undefined || n.time <= 0 || !Number.isFinite(n.time)) continue;
    const prev = out.get(n.project);
    if (prev === undefined || n.time < prev) out.set(n.project, n.time);
  }
  return out;
}

/** Whether a graph node is visible at a given timeline cutoff timestamp (null means show all). */
export function isNodeVisibleAtTime(
  node: GraphNode,
  cutoffMs: number | null,
  projectEarliest?: ReadonlyMap<number, number>,
): boolean {
  if (cutoffMs === null) return true;
  if (node.time > 0 && Number.isFinite(node.time)) return node.time <= cutoffMs;
  if (node.type === 'project' && node.project !== undefined && projectEarliest) {
    const first = projectEarliest.get(node.project);
    if (first !== undefined) return first <= cutoffMs;
  }
  return true;
}

/**
 * Computes deterministic separated 3D nebula cluster coordinates (Constellation view) for every
 * region and node. Each project gets its own floating cluster with clean dark space around it,
 * and cross-project bridge nodes sit along the corridors between connected clusters.
 */
function buildConstellationLayout(
  regions: readonly Region[],
  members: ReadonlyMap<string, GraphNode[]>,
  bridges: BridgeAnalysis,
  nodes: readonly GraphNode[],
): {
  centers: Map<string, { center: Vec3; radius: number }>;
  positions: Map<string, Vec3>;
} {
  const centers = new Map<string, { center: Vec3; radius: number }>();
  const positions = new Map<string, Vec3>();
  const nReg = regions.length;
  if (nReg === 0) return { centers, positions };

  const radii = regions.map((r) => {
    const count = members.get(r.key)?.length ?? 1;
    return 0.21 + Math.min(0.28, Math.sqrt(Math.max(1, count)) * 0.048);
  });

  // Initial panoramic 3D golden-spiral cluster positions: wide in X/Z, gently tiered in Y.
  const pts: Vec3[] = regions.map((r, i) => {
    if (nReg === 1) return { x: 0, y: 0, z: 0 };
    if (r.key === 'shared') return { x: 0, y: -0.52, z: 0.22 };
    if (r.key === 'memory') return { x: 0.14, y: -0.62, z: -0.58 };
    const t = (i + 0.5) / nReg;
    const angle = i * 2.399963229728653; // golden angle
    const ring = 0.72 + Math.sqrt(t) * Math.min(0.95, 0.36 + nReg * 0.085);
    const ySpan = nReg <= 3 ? 0.22 : 0.56;
    const y = (t * 2 - 1) * ySpan + (hashStr(`cy:${r.key}`) - 0.5) * 0.18;
    return {
      x: Math.cos(angle) * ring * 1.18,
      y,
      z: Math.sin(angle) * ring * 0.88,
    };
  });

  // Deterministic pairwise relaxation so clusters never overlap and keep readable dark corridors.
  const pad = 0.36;
  for (let iter = 0; iter < 32; iter++) {
    for (let i = 0; i < nReg; i++) {
      for (let j = i + 1; j < nReg; j++) {
        const a = pts[i]!;
        const b = pts[j]!;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dz = b.z - a.z;
        let d = Math.hypot(dx, dy, dz);
        const minD = radii[i]! + radii[j]! + pad;
        if (d < minD) {
          if (d < 1e-4) {
            dx = 1;
            dy = 0.2;
            dz = 0.1;
            d = Math.hypot(dx, dy, dz);
          }
          const push = ((minD - d) / d) * 0.52;
          a.x -= dx * push;
          a.y -= dy * push * 0.65;
          a.z -= dz * push;
          b.x += dx * push;
          b.y += dy * push * 0.65;
          b.z += dz * push;
        }
      }
    }
  }

  // Recenter galaxy around origin so camera framing is always balanced.
  let mx = 0;
  let my = 0;
  let mz = 0;
  for (const p of pts) {
    mx += p.x;
    my += p.y;
    mz += p.z;
  }
  mx /= nReg;
  my /= nReg;
  mz /= nReg;
  for (let i = 0; i < nReg; i++) {
    const p = pts[i]!;
    p.x -= mx;
    p.y -= my;
    p.z -= mz;
    centers.set(regions[i]!.key, { center: p, radius: radii[i]! });
  }

  // Place each region's nodes on luminous 3D concentric shells around its cluster center.
  for (let i = 0; i < nReg; i++) {
    const r = regions[i]!;
    const info = centers.get(r.key)!;
    const list = [...(members.get(r.key) ?? [])].sort(
      (a, b) => KIND_ORDER.indexOf(a.type) - KIND_ORDER.indexOf(b.type) || a.id.localeCompare(b.id),
    );
    const nonHub = list.filter((n) => n.type !== 'project');
    const rand = seeded(`constellation:${r.key}`);
    const total = Math.max(1, nonHub.length);

    let k = 0;
    for (const n of list) {
      if (n.type === 'project') {
        positions.set(n.id, { ...info.center });
        continue;
      }
      // Fibonacci sphere direction + subtle deterministic jitter for an organic star-cluster cloud.
      const u = (k + 0.5) / total;
      const phi = Math.acos(Math.max(-1, Math.min(1, 1 - 2 * u)));
      const theta = k * 2.399963229728653 + hashStr(n.id) * 0.65;
      const sx = Math.sin(phi) * Math.cos(theta);
      const sy = Math.cos(phi) * 0.78;
      const sz = Math.sin(phi) * Math.sin(theta);

      let shellMin = 0.56;
      let shellMax = 1.0;
      if (n.type === 'chat') {
        shellMin = 0.28;
        shellMax = 0.52;
      } else if (n.type === 'doc' || n.type === 'note') {
        shellMin = 0.48;
        shellMax = 0.82;
      } else if (n.type === 'memory') {
        shellMin = 0.25;
        shellMax = 0.78;
      }
      const rad = info.radius * (shellMin + (shellMax - shellMin) * (0.25 + 0.75 * rand()));
      let px = info.center.x + sx * rad;
      let py = info.center.y + sy * rad;
      let pz = info.center.z + sz * rad;

      // Gently pull cross-project bridge nodes toward the corridor between their projects.
      if (bridges.bridgeNodeIds.has(n.id)) {
        const ps = [...(bridges.nodeProjects.get(n.id) ?? [])];
        let bx = 0;
        let by = 0;
        let bz = 0;
        let bc = 0;
        for (const pid of ps) {
          const target = centers.get(`p:${pid}`);
          if (target) {
            bx += target.center.x;
            by += target.center.y;
            bz += target.center.z;
            bc++;
          }
        }
        if (bc >= 2) {
          const pull = r.key === 'shared' ? 0.45 : 0.24;
          px = px * (1 - pull) + (bx / bc) * pull;
          py = py * (1 - pull) + (by / bc) * pull;
          pz = pz * (1 - pull) + (bz / bc) * pull;
        }
      }

      positions.set(n.id, { x: px, y: py, z: pz });
      k++;
    }
  }

  // Fallback for any node not assigned to a region.
  for (const n of nodes) {
    if (!positions.has(n.id)) {
      const a = hashStr(n.id) * Math.PI * 2;
      positions.set(n.id, { x: Math.cos(a) * 0.25, y: 0, z: Math.sin(a) * 0.25 });
    }
  }

  return { centers, positions };
}

export class BrainLayout3D {
  nodes: BrainNode3D[] = [];
  edges: BrainEdge3D[] = [];
  index = new Map<string, number>();
  bridges: BridgeAnalysis;
  /** The layout is placed once, not simulated: nothing is left to settle. */
  alpha = 0;
  private hull: BrainHull | null = null;
  private graph: Pick<KnowledgeGraph, 'nodes' | 'edges'> | null = null;
  /** The regions of the last layout: their names, hubs, constellation centers and sizes. */
  regions: { key: string; name: string; hub: Vec3; clusterCenter: Vec3; clusterRadius: number; size: number }[] = [];

  // `prior` is still accepted from callers that pass old positions; the layout is seeded, so it doesn't need them.
  constructor(graph: Pick<KnowledgeGraph, 'nodes' | 'edges'>, _prior?: Map<string, Vec3>, hull?: BrainHull | null) {
    this.hull = hull ?? null;
    this.bridges = analyzeBridges(graph);
    this.set(graph);
  }

  /** Attaches the real ICBM152 hull and places the graph again for the real shape. */
  setHull(hull: BrainHull): void {
    this.hull = hull;
    if (this.graph) this.set(this.graph);
  }

  /**
   * Places the graph: one region of the brain per project (sized by how many nodes it has), one
   * for shared and loose notes low in the brain, and the cerebellum for Memory. Seeded by the
   * regions' keys and the nodes' ids, so the same graph always lands in the same places.
   */
  set(graph: Pick<KnowledgeGraph, 'nodes' | 'edges'>, _prior?: Map<string, Vec3>): void {
    this.graph = graph;
    this.bridges = analyzeBridges(graph);
    const nodes = graph.nodes;
    this.index = new Map(nodes.map((n, i) => [n.id, i]));

    // Which region each node belongs to.
    const projects = nodes.filter((n) => n.type === 'project' && n.project !== undefined);
    const projectKey = (p: number) => `p:${p}`;
    const members = new Map<string, GraphNode[]>();
    const join = (key: string, n: GraphNode) => {
      let list = members.get(key);
      if (!list) members.set(key, (list = []));
      list.push(n);
    };
    const known = new Set(projects.map((p) => p.project!));
    for (const n of nodes) {
      if (n.type === 'memory') join('memory', n);
      else if (n.type === 'project' && n.project !== undefined) join(projectKey(n.project), n);
      else if (this.bridges.sharedNodeIds.has(n.id)) join('shared', n);
      else if (n.project !== undefined && known.has(n.project)) join(projectKey(n.project), n);
      else {
        const ps = [...(this.bridges.nodeProjects.get(n.id) ?? [])].filter((p) => known.has(p));
        join(ps.length === 1 ? projectKey(ps[0]!) : 'shared', n);
      }
    }

    // The regions: projects largest first, then shared notes low in the brain (the temporal lobe).
    const cy = hemisphereShape(this.hull, -1).cy;
    const entries: RegionEntry[] = projects
      .map((p) => ({
        key: projectKey(p.project!),
        name: p.label,
        // Files sit on the cortex, not in the region: a project with 500 of them doesn't need the room.
        weight: 1 + (members.get(projectKey(p.project!))?.filter((n) => n.type !== 'file').length ?? 0),
      }))
      .sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key));
    const shared = members.get('shared') ?? [];
    if (shared.length)
      entries.push({ key: 'shared', name: 'Shared notes', weight: shared.length, prefer: (p) => -(p.y - cy) * 4 });
    // A region's project sits toward the outside of the brain, not deep in its middle: with a few
    // projects the regions are big, and their middles all crowded the centre of the brain.
    const hubTarget = (mid: Vec3): Vec3 => {
      const side: -1 | 1 = mid.x < 0 ? -1 : 1;
      const shape = hemisphereShape(this.hull, side);
      const dx = mid.x - shape.cx;
      const dy = mid.y - shape.cy;
      const dz = mid.z - shape.cz;
      const len = Math.hypot(dx, dy, dz);
      if (len < 1e-3) return mid;
      // Leaning to the outer side of the half, so the middle of a region by the gap between the
      // halves still lands where the brain is seen from.
      const ux = dx / len + side * 0.6;
      const uy = dy / len;
      const uz = dz / len;
      const ul = Math.hypot(ux, uy, uz);
      const R = shape.radius(ux / ul, uy / ul, uz / ul) * 0.74;
      return { x: shape.cx + (ux / ul) * R, y: shape.cy + (uy / ul) * R, z: shape.cz + (uz / ul) * R };
    };
    const regions = splitRegions(interiorPoints(this.hull), entries, hubTarget);
    if (members.get('memory')?.length)
      regions.push({
        key: 'memory',
        name: 'Memory',
        points: cerebellumPoints(),
        hub: { x: CEREBELLUM.cx, y: CEREBELLUM.cy, z: CEREBELLUM.cz },
        reach: 0.16,
      });

    const grid = new SpotGrid();
    const where = new Map<string, Vec3>();
    const regionOfNode = new Map<string, Region>();
    for (const r of regions) {
      const list = members.get(r.key) ?? [];
      // Files go on the cortex over their project, not into the region's inside.
      const files = list.filter((n) => n.type === 'file');
      placeRegion(
        r,
        files.length ? list.filter((n) => n.type !== 'file') : list,
        grid,
        where,
        regions.filter((o) => o !== r).map((o) => o.hub),
      );
      // Each file over a seeded point of its own region, so a project's files cover its region's
      // part of the surface (the back and the lower half too, not just round its hub).
      for (const f of files) {
        const toward = r.points.length ? r.points[Math.floor(hashStr(`cortex-p:${f.id}`) * r.points.length)]! : r.hub;
        where.set(f.id, cortexSpot(f.id, toward, this.hull, CORTEX_JITTER));
      }
      for (const n of list) regionOfNode.set(n.id, r);
    }
    const constellation = buildConstellationLayout(regions, members, this.bridges, nodes);
    this.regions = regions.map((r) => {
      const cluster = constellation.centers.get(r.key) ?? { center: r.hub, radius: 0.24 };
      return {
        key: r.key,
        name: r.name,
        hub: r.hub,
        clusterCenter: cluster.center,
        clusterRadius: cluster.radius,
        size: members.get(r.key)?.length ?? 0,
      };
    });

    this.nodes = nodes.map((n) => {
      const p = where.get(n.id) ?? { x: 0, y: 0.08, z: 0 };
      const u = constellation.positions.get(n.id) ?? p;
      const hemi: -1 | 0 | 1 = inCerebellum(p, 1.1) ? 0 : p.x < 0 ? -1 : 1;
      const reg = regionOfNode.get(n.id);
      return {
        id: n.id,
        node: n,
        x: p.x,
        y: p.y,
        z: p.z,
        ux: u.x,
        uy: u.y,
        uz: u.z,
        vx: 0,
        vy: 0,
        vz: 0,
        r: radius3DOf(n),
        region: reg?.name ?? '',
        regionKey: reg?.key ?? '',
        ax: p.x,
        ay: p.y,
        az: p.z,
        anchorK: 0,
        hemi,
        isBridge: this.bridges.bridgeNodeIds.has(n.id),
      };
    });

    this.edges = [];
    graph.edges.forEach((e, index) => {
      const s = this.index.get(e.from);
      const t = this.index.get(e.to);
      if (s === undefined || t === undefined) return;
      const crossProject = this.bridges.crossEdgeIndices.has(index);
      this.edges.push({ index, s, t, kind: e.kind, weight: e.weight, crossProject, len: 0, k: 0 });
    });
    this.alpha = 0;
  }

  /** Nothing to simulate: the layout is placed, not settled. Kept for callers that still tick. */
  tick(): boolean {
    return false;
  }

  settle(_maxSteps = 0): void {}
}
