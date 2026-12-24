// Fast, mathematically exact screen-space node picking for NeuralCore.
// Pure TypeScript (no Three.js or DOM imports) so it can be unit-tested in Node against brute-force projection.
import type { BrainNode3D } from './brainLayout';

export interface FilePickCluster {
  project: number | undefined;
  indices: number[];
  /** Bounding sphere in Brain topology coordinates. */
  bx: number;
  by: number;
  bz: number;
  br: number;
  /** Bounding sphere in Constellation topology coordinates. */
  ux: number;
  uy: number;
  uz: number;
  ur: number;
}

export interface PickPartition {
  nonFileIndices: number[];
  fileClusters: FilePickCluster[];
}

const CLUSTER_SPLIT_LIMIT = 64;
const MAX_SPLIT_DEPTH = 2;

function makeFileCluster(
  nodes: readonly BrainNode3D[],
  project: number | undefined,
  indices: number[],
): FilePickCluster {
  let bx = 0;
  let by = 0;
  let bz = 0;
  let ux = 0;
  let uy = 0;
  let uz = 0;
  const count = indices.length;
  for (let i = 0; i < count; i++) {
    const n = nodes[indices[i]!]!;
    bx += n.x;
    by += n.y;
    bz += n.z;
    ux += n.ux;
    uy += n.uy;
    uz += n.uz;
  }
  bx /= count;
  by /= count;
  bz /= count;
  ux /= count;
  uy /= count;
  uz /= count;

  let brSq = 0;
  let urSq = 0;
  for (let i = 0; i < count; i++) {
    const n = nodes[indices[i]!]!;
    const dbx = n.x - bx;
    const dby = n.y - by;
    const dbz = n.z - bz;
    const d1 = dbx * dbx + dby * dby + dbz * dbz;
    if (d1 > brSq) brSq = d1;

    const dux = n.ux - ux;
    const duy = n.uy - uy;
    const duz = n.uz - uz;
    const d2 = dux * dux + duy * duy + duz * duz;
    if (d2 > urSq) urSq = d2;
  }

  return {
    project,
    indices,
    bx,
    by,
    bz,
    br: Math.sqrt(brSq),
    ux,
    uy,
    uz,
    ur: Math.sqrt(urSq),
  };
}

function splitFileIndices(
  nodes: readonly BrainNode3D[],
  project: number | undefined,
  indices: number[],
  depth: number,
  out: FilePickCluster[],
): void {
  const cluster = makeFileCluster(nodes, project, indices);
  if (indices.length <= CLUSTER_SPLIT_LIMIT || depth >= MAX_SPLIT_DEPTH) {
    out.push(cluster);
    return;
  }
  const octants: number[][] = [[], [], [], [], [], [], [], []];
  for (let i = 0; i < indices.length; i++) {
    const idx = indices[i]!;
    const n = nodes[idx]!;
    const bit = (n.x >= cluster.bx ? 1 : 0) | (n.y >= cluster.by ? 2 : 0) | (n.z >= cluster.bz ? 4 : 0);
    octants[bit]!.push(idx);
  }
  // If all points fell into a single octant (e.g. identical coordinates), keep the cluster as-is.
  const nonEmpty = octants.filter((o) => o.length > 0);
  if (nonEmpty.length <= 1) {
    out.push(cluster);
    return;
  }
  for (const bucket of nonEmpty) {
    splitFileIndices(nodes, project, bucket, depth + 1, out);
  }
}

/** Pre-partitions nodes once per graph build into non-file nodes and spatially clustered file spheres. */
export function buildPickPartition(nodes: readonly BrainNode3D[]): PickPartition {
  const nonFileIndices: number[] = [];
  const byProject = new Map<number | undefined, number[]>();

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    if (n.node.type === 'file') {
      let list = byProject.get(n.node.project);
      if (!list) {
        list = [];
        byProject.set(n.node.project, list);
      }
      list.push(i);
    } else {
      nonFileIndices.push(i);
    }
  }

  const fileClusters: FilePickCluster[] = [];
  for (const [project, indices] of byProject) {
    splitFileIndices(nodes, project, indices, 0, fileClusters);
  }
  return { nonFileIndices, fileClusters };
}

export interface PickQuery {
  nodes: readonly BrainNode3D[];
  visible: readonly boolean[];
  partition: PickPartition;
  px: number;
  py: number;
  width: number;
  height: number;
  morphT: number;
  /** Column-major 4x4 projectionMatrix * matrixWorldInverse (16 numbers). */
  vp: readonly number[];
  camX: number;
  camY: number;
  camZ: number;
  /** Unit ray direction in world space passing through (px, py). */
  rayX: number;
  rayY: number;
  rayZ: number;
  /** Vertical field of view in degrees (e.g. 35). */
  fovDeg: number;
  near: boolean;
  focusProject: number | null;
}

export interface PickStats {
  id: string | null;
  testedNodes: number;
  testedClusters: number;
}

/**
 * Picks the best visible node under screen point (px, py), matching brute-force projection identically
 * while skipping file dots when zoomed out and culling distant file octants by bounding sphere.
 */
export function pickNodeFromPartition(q: PickQuery): PickStats {
  const {
    nodes,
    visible,
    partition,
    px,
    py,
    width,
    height,
    morphT,
    vp,
    camX,
    camY,
    camZ,
    rayX,
    rayY,
    rayZ,
    fovDeg,
    near,
    focusProject,
  } = q;

  const sm = morphT * morphT * (3 - 2 * morphT);
  const invSm = 1 - sm;
  const halfW = width * 0.5;
  const halfH = height * 0.5;

  const m0 = vp[0]!;
  const m1 = vp[1]!;
  const m2 = vp[2]!;
  const m3 = vp[3]!;
  const m4 = vp[4]!;
  const m5 = vp[5]!;
  const m6 = vp[6]!;
  const m7 = vp[7]!;
  const m8 = vp[8]!;
  const m9 = vp[9]!;
  const m10 = vp[10]!;
  const m11 = vp[11]!;
  const m12 = vp[12]!;
  const m13 = vp[13]!;
  const m14 = vp[14]!;
  const m15 = vp[15]!;

  let bestId: string | null = null;
  let bestScore = Infinity;
  let testedNodes = 0;
  let testedClusters = 0;

  const testIndices = (indices: readonly number[], isFile: boolean) => {
    for (let k = 0; k < indices.length; k++) {
      const idx = indices[k]!;
      if (!visible[idx]) continue;
      testedNodes++;
      const n = nodes[idx]!;
      const wx = n.x + (n.ux - n.x) * sm;
      const wy = n.y + (n.uy - n.y) * sm;
      const wz = n.z + (n.uz - n.z) * sm;

      const w = m3 * wx + m7 * wy + m11 * wz + m15;
      if (w === 0) continue;
      const invW = 1 / w;
      const ndcZ = (m2 * wx + m6 * wy + m10 * wz + m14) * invW;
      if (ndcZ < -1 || ndcZ > 1) continue;
      const ndcX = (m0 * wx + m4 * wy + m8 * wz + m12) * invW;
      const ndcY = (m1 * wx + m5 * wy + m9 * wz + m13) * invW;

      const sx = (ndcX + 1) * halfW;
      const sy = (1 - ndcY) * halfH;
      const dx = sx - px;
      const dy = sy - py;
      const distSq = dx * dx + dy * dy;
      const type = n.node.type;
      const hitR = isFile ? 8 : type === 'project' ? 22 : type === 'chat' ? 15 : 13;
      if (distSq > hitR * hitR) continue;

      const distPx = Math.sqrt(distSq);
      const score = distPx + ndcZ * 6 - (type === 'project' ? 2.5 : 0) + (isFile ? 5 : 0);
      if (score < bestScore) {
        bestScore = score;
        bestId = n.id;
      }
    }
  };

  // Always check projects, chats, docs, notes, memory, tags, folders.
  testIndices(partition.nonFileIndices, false);

  // Only consider file dots when zoomed in or when a project is focused/selected.
  if ((near || focusProject !== null) && partition.fileClusters.length > 0 && height > 0) {
    // Conservative world-space angular margin per pixel (1.5x covers perspective corner stretch).
    const pxToRad = ((2 * Math.tan((fovDeg * Math.PI) / 360)) / height) * 1.5;
    const fileConeFactor = 8 * pxToRad;

    for (let i = 0; i < partition.fileClusters.length; i++) {
      const c = partition.fileClusters[i]!;
      if (!near && c.project !== focusProject) continue;

      // Convex combination of brain and constellation bounding spheres is exact by triangle inequality.
      const cx = c.bx + (c.ux - c.bx) * sm;
      const cy = c.by + (c.uy - c.by) * sm;
      const cz = c.bz + (c.uz - c.bz) * sm;
      const cr = c.br * invSm + c.ur * sm;

      const ox = cx - camX;
      const oy = cy - camY;
      const oz = cz - camZ;
      const along = ox * rayX + oy * rayY + oz * rayZ;
      if (along + cr < 0) continue;

      const t = along > 0 ? along : 0;
      const rx = ox - rayX * t;
      const ry = oy - rayY * t;
      const rz = oz - rayZ * t;
      const perpSq = rx * rx + ry * ry + rz * rz;
      const maxDist = Math.sqrt(ox * ox + oy * oy + oz * oz) + cr;
      const boundR = cr + maxDist * fileConeFactor;
      if (perpSq > boundR * boundR) continue;

      testedClusters++;
      testIndices(c.indices, true);
    }
  }

  return { id: bestId, testedNodes, testedClusters };
}
