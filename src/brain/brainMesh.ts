// The brain's shape: the real MNI ICBM152 cortical surface, plus the dust that rests on it.
// Source: BrainMesh_ICBM152, the ICBM152 surface by Alan C. Evans (Montreal Neurological Institute),
// as MRIcroS and BrainNet Viewer distribute it (THIRD_PARTY_NOTICES.md). Baked into
// src/brain/icbm152.bin as one hemisphere (10,242
// vertices, 20,480 triangles) with its real gyral and sulcal curvature. The other is its mirror.
import * as THREE from 'three';
import icbmUrl from './icbm152.bin?url';
import type { BrainHull } from './brainLayout';

export interface LoadedBrainMeshes {
  /** The cortex, cerebellum and brainstem as one shaded surface (about 27,000 vertices). */
  surface: THREE.BufferGeometry;
  /** The dust resting on that surface (about 21,000 points). */
  cortexCloud: THREE.BufferGeometry;
  /** The faint stars around it all. */
  spaceDust: THREE.BufferGeometry;
  /** The surface as a radial hull, so every node stays inside it. */
  hull: BrainHull;
}

const MAGIC = 0x42524e31; // 'BRN1'

interface DecodedIcbm {
  nv: number;
  /** Normalized, Frankfurt-aligned left-hemisphere positions [x,y,z,...]. */
  posL: Float32Array;
  /** Real MRI Laplacian curvature normalized [0..1] (0 = deep sulcus, 1 = gyral crest). */
  curv: Float32Array;
  tris: Uint16Array;
}

let cachedPromise: Promise<DecodedIcbm> | null = null;

export function decodeBinary(buf: ArrayBuffer): DecodedIcbm {
  const view = new DataView(buf);
  if (view.byteLength < 20 || view.getUint32(0, true) !== MAGIC) {
    throw new Error('Invalid ICBM152 brain mesh binary');
  }
  const nv = view.getUint32(4, true);
  const nt5 = view.getUint32(8, true);

  let off = 20;
  const posI16 = new Int16Array(buf, off, nv * 3);
  off += posI16.byteLength;
  const curvU8 = new Uint8Array(buf, off, nv);
  const pad = (4 - (nv % 4)) % 4;
  off += curvU8.byteLength + pad;
  // Two coarser triangle lists follow in the file; nothing draws them any more.
  const tris = new Uint16Array(buf, off, nt5 * 3);

  const posL = new Float32Array(nv * 3);
  // Align raw MNI152 coordinates (~9 deg nose-down) onto the horizontal anatomical Frankfurt plane.
  const cosT = Math.cos(-0.16);
  const sinT = Math.sin(-0.16);
  for (let i = 0; i < nv; i++) {
    const x = posI16[i * 3]! / 16000;
    const y = posI16[i * 3 + 1]! / 16000;
    const z = posI16[i * 3 + 2]! / 16000;
    posL[i * 3] = x;
    posL[i * 3 + 1] = y * cosT - z * sinT;
    posL[i * 3 + 2] = y * sinT + z * cosT;
  }
  const curv = new Float32Array(nv);
  for (let i = 0; i < nv; i++) curv[i] = curvU8[i]! / 255;

  return { nv, posL, curv, tris };
}

function fetchIcbm(): Promise<DecodedIcbm> {
  if (!cachedPromise) {
    cachedPromise = fetch(icbmUrl)
      .then((r) => {
        if (!r.ok) throw new Error(`Failed to load brain mesh (${r.status})`);
        return r.arrayBuffer();
      })
      .then(decodeBinary);
  }
  return cachedPromise;
}

/** Smooth outward vertex normals for one hemisphere. */
function computeNormals(pos: Float32Array, tris: Uint16Array, nv: number): Float32Array {
  const nrm = new Float32Array(nv * 3);
  for (let i = 0; i < tris.length; i += 3) {
    const a = tris[i]! * 3;
    const b = tris[i + 1]! * 3;
    const c = tris[i + 2]! * 3;
    const ex = pos[b]! - pos[a]!;
    const ey = pos[b + 1]! - pos[a + 1]!;
    const ez = pos[b + 2]! - pos[a + 2]!;
    const fx = pos[c]! - pos[a]!;
    const fy = pos[c + 1]! - pos[a + 1]!;
    const fz = pos[c + 2]! - pos[a + 2]!;
    const nx = ey * fz - ez * fy;
    const ny = ez * fx - ex * fz;
    const nz = ex * fy - ey * fx;
    for (const idx of [a, b, c]) {
      nrm[idx] = nrm[idx]! + nx;
      nrm[idx + 1] = nrm[idx + 1]! + ny;
      nrm[idx + 2] = nrm[idx + 2]! + nz;
    }
  }
  for (let i = 0; i < nv; i++) {
    const k = i * 3;
    const l = Math.hypot(nrm[k]!, nrm[k + 1]!, nrm[k + 2]!) || 1;
    nrm[k] = nrm[k]! / l;
    nrm[k + 1] = nrm[k + 1]! / l;
    nrm[k + 2] = nrm[k + 2]! / l;
  }
  return nrm;
}

/** One closed part of the brain, ready to be merged or sprinkled with dust. */
interface Part {
  pos: Float32Array;
  nrm: Float32Array;
  curv: Float32Array;
  /** 0 to 1: the brainstem fades out toward its lower end. */
  fade: Float32Array;
  tris: ArrayLike<number>;
}

/** The cerebellum (with its fine folds) and the brainstem, which the cortex template leaves out. */
function buildSubcortex(around: number, down: number): Part {
  const cer = new THREE.SphereGeometry(1, around, down);
  const cp = cer.attributes.position as THREE.BufferAttribute;
  const cerCurv: number[] = [];
  for (let i = 0; i < cp.count; i++) {
    const vx = cp.getX(i);
    const vy = cp.getY(i);
    const vz = cp.getZ(i);
    const vermis = 1.0 - 0.2 * Math.exp(-(vx * vx) / 0.055);
    const folia = 0.5 + 0.5 * Math.cos(vy * 38 + vz * 9);
    const r = 1.0 + 0.03 * (folia - 0.5);
    cp.setXYZ(i, vx * 0.42 * r, -0.49 + vy * 0.18 * vermis * r - 0.02 * Math.abs(vx), -0.48 + vz * 0.25 * vermis * r);
    cerCurv.push(0.12 + 0.6 * folia);
  }
  cer.computeVertexNormals();
  // The sphere's first and last columns are the same points: one shared normal, so no seam shows.
  const cn = cer.attributes.normal as THREE.BufferAttribute;
  for (let j = 0; j <= down; j++) {
    const a = j * (around + 1);
    const b = a + around;
    const n = new THREE.Vector3(cn.getX(a) + cn.getX(b), cn.getY(a) + cn.getY(b), cn.getZ(a) + cn.getZ(b)).normalize();
    cn.setXYZ(a, n.x, n.y, n.z);
    cn.setXYZ(b, n.x, n.y, n.z);
  }

  const rings = 18;
  const segs = 24;
  const stem: number[] = [];
  const stemIdx: number[] = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const cy = -0.34 - t * 0.46;
    const cz = -0.18 - t * 0.12 - Math.sin(t * Math.PI) * 0.02;
    const pons = Math.exp(-((t - 0.32) ** 2) / 0.038);
    const rx = 0.095 * (1 - t * 0.56) + 0.028 * pons;
    const rz = 0.085 * (1 - t * 0.56) + 0.038 * pons;
    for (let j = 0; j <= segs; j++) {
      const a = (j / segs) * Math.PI * 2;
      const sa = Math.sin(a);
      const front = sa > 0 ? 1 + 0.26 * pons * sa : 1;
      stem.push(Math.cos(a) * rx, cy, cz + sa * rz * front);
    }
  }
  for (let i = 0; i < rings; i++)
    for (let j = 0; j < segs; j++) {
      const a = i * (segs + 1) + j;
      const b = a + segs + 1;
      stemIdx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  const bs = new THREE.BufferGeometry();
  bs.setAttribute('position', new THREE.Float32BufferAttribute(stem, 3));
  bs.setIndex(stemIdx);
  bs.computeVertexNormals();

  const nCer = cp.count;
  const nStem = stem.length / 3;
  const part: Part = {
    pos: new Float32Array((nCer + nStem) * 3),
    nrm: new Float32Array((nCer + nStem) * 3),
    curv: new Float32Array(nCer + nStem).fill(0.6),
    fade: new Float32Array(nCer + nStem).fill(0.92),
    tris: [...(cer.index!.array as Uint16Array), ...stemIdx.map((i) => i + nCer)],
  };
  part.pos.set(cp.array, 0);
  part.pos.set(stem, nCer * 3);
  part.nrm.set(cn.array, 0);
  part.nrm.set(bs.attributes.normal!.array, nCer * 3);
  part.curv.set(cerCurv, 0);
  for (let i = 0; i < nStem; i++) part.fade[nCer + i] = Math.max(0, Math.min(0.85, (stem[i * 3 + 1]! + 0.8) / 0.4));
  cer.dispose();
  bs.dispose();
  return part;
}

/** Both hemispheres, the cerebellum and the brainstem as one indexed surface. */
export function buildSurface(
  posL: Float32Array,
  nrmL: Float32Array,
  curv: Float32Array,
  tris: Uint16Array,
  nv: number,
): THREE.BufferGeometry {
  const sub = buildSubcortex(64, 96);
  const nSub = sub.curv.length;
  const total = nv * 2 + nSub;
  const pos = new Float32Array(total * 3);
  const nrm = new Float32Array(total * 3);
  const crv = new Float32Array(total);
  const fade = new Float32Array(total).fill(1);
  for (let i = 0; i < nv; i++) {
    const k = i * 3;
    const m = (nv + i) * 3;
    pos[k] = posL[k]!;
    nrm[k] = nrmL[k]!;
    pos[m] = -posL[k]!;
    nrm[m] = -nrmL[k]!;
    for (const a of [1, 2]) {
      pos[k + a] = pos[m + a] = posL[k + a]!;
      nrm[k + a] = nrm[m + a] = nrmL[k + a]!;
    }
    crv[i] = crv[nv + i] = curv[i]!;
  }
  pos.set(sub.pos, nv * 6);
  nrm.set(sub.nrm, nv * 6);
  crv.set(sub.curv, nv * 2);
  fade.set(sub.fade, nv * 2);

  const idx = new Uint16Array(tris.length * 2 + sub.tris.length);
  idx.set(tris, 0);
  // The mirrored half turns the other way round, so its outside still faces out.
  for (let i = 0; i < tris.length; i += 3) {
    idx[tris.length + i] = nv + tris[i]!;
    idx[tris.length + i + 1] = nv + tris[i + 2]!;
    idx[tris.length + i + 2] = nv + tris[i + 1]!;
  }
  for (let i = 0; i < sub.tris.length; i++) idx[tris.length * 2 + i] = nv * 2 + sub.tris[i]!;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('aCurv', new THREE.BufferAttribute(crv, 1));
  geo.setAttribute('aFade', new THREE.BufferAttribute(fade, 1));
  const lobe = new THREE.BufferAttribute(new Float32Array(total * 4), 4);
  lobe.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aLobe', lobe);
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  return geo;
}

/**
 * The brain's outer envelope as a radial lookup, from the real ICBM152 left-hemisphere vertices
 * (mirrored for the right): for each direction from the hemisphere's centre, how far the cortex's
 * outer surface is. It follows the gyral crowns, not the bottoms of the sulci: taking the deepest
 * vertex in each direction (as this once did) gave a shell at about 57% of the true radius, and
 * every node was packed into the middle of the brain. The layout keeps nodes inside this by a
 * margin, so they fill the whole shape and none floats off it.
 */
export function buildBrainHull(posL: Float32Array, nv: number): BrainHull {
  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (let i = 0; i < nv; i++) {
    sx += posL[i * 3]!;
    sy += posL[i * 3 + 1]!;
    sz += posL[i * 3 + 2]!;
  }
  const cx = sx / Math.max(1, nv);
  const cy = sy / Math.max(1, nv);
  const cz = sz / Math.max(1, nv);

  const AZ = 48;
  const EL = 24;
  const cells: number[][] = Array.from({ length: AZ * EL }, () => []);
  const cellOf = (ux: number, uy: number, uz: number) => {
    const az = Math.atan2(uz, ux); // [-PI, PI]
    const el = Math.asin(Math.max(-1, Math.min(1, uy))); // [-PI/2, PI/2]
    const ia = Math.min(AZ - 1, Math.max(0, Math.floor(((az + Math.PI) / (2 * Math.PI)) * AZ)));
    const ie = Math.min(EL - 1, Math.max(0, Math.floor(((el + Math.PI / 2) / Math.PI) * EL)));
    return ie * AZ + ia;
  };
  for (let i = 0; i < nv; i++) {
    const dx = posL[i * 3]! - cx;
    const dy = posL[i * 3 + 1]! - cy;
    const dz = posL[i * 3 + 2]! - cz;
    const r = Math.hypot(dx, dy, dz);
    if (r < 1e-4) continue;
    cells[cellOf(dx / r, dy / r, dz / r)]!.push(r);
  }
  // Each direction's outer surface: the 80th percentile of its radii (the crowns, without one
  // stray far vertex deciding it). Empty cells are filled from their neighbours.
  const grid = new Float32Array(AZ * EL).fill(NaN);
  for (let c = 0; c < cells.length; c++) {
    const list = cells[c]!;
    if (!list.length) continue;
    list.sort((a, b) => a - b);
    grid[c] = list[Math.min(list.length - 1, Math.floor(list.length * 0.8))]!;
  }
  const around = (src: Float32Array, ie: number, ia: number) => {
    let sum = 0;
    let cnt = 0;
    for (let de = -1; de <= 1; de++) {
      const ne = Math.max(0, Math.min(EL - 1, ie + de));
      for (let da = -1; da <= 1; da++) {
        const v = src[ne * AZ + ((ia + da + AZ) % AZ)]!;
        if (Number.isFinite(v)) {
          sum += v;
          cnt++;
        }
      }
    }
    return cnt ? sum / cnt : NaN;
  };
  for (let pass = 0; pass < 6; pass++)
    for (let ie = 0; ie < EL; ie++)
      for (let ia = 0; ia < AZ; ia++) {
        const idx = ie * AZ + ia;
        if (!Number.isFinite(grid[idx]!)) grid[idx] = around(grid, ie, ia);
      }
  // One gentle smoothing pass, so the boundary has no steps between neighbouring directions.
  const smooth = new Float32Array(AZ * EL);
  for (let ie = 0; ie < EL; ie++)
    for (let ia = 0; ia < AZ; ia++) {
      const v = around(grid, ie, ia);
      smooth[ie * AZ + ia] = Number.isFinite(v) ? v : 0.35;
    }

  return {
    cx,
    cy,
    cz,
    maxRadius(side: -1 | 1, ux: number, uy: number, uz: number): number {
      // Mirror right-hemisphere directions into left-hemisphere space.
      return smooth[cellOf(side > 0 ? -ux : ux, uy, uz)]!;
    },
  };
}

/** Fast deterministic hash in [0, 1) for particle cloud jitter and starlight twinkle. */
function cloudRand(i: number, salt: number): number {
  let h = Math.imul(i ^ salt, 2654435761) ^ Math.imul(salt + 17, 1597334677);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Builds the ~23k-point luminous cortical + cerebellar + brainstem point cloud directly from the
 * real MNI ICBM152 pial surface and subcortical geometry. Each particle also carries a smooth
 * outward constellation scatter target (`aScatter`) so switching from Brain to Constellation
 * dissolves the cortical silhouette into ambient deep-space nebula dust.
 */
export function buildCortexCloud(
  posL: Float32Array,
  nrmL: Float32Array,
  curv: Float32Array,
  nv: number,
  subcorticalPos?: Float32Array,
  subcorticalFade?: Float32Array,
): THREE.BufferGeometry {
  const nSub = subcorticalPos ? Math.floor(subcorticalPos.length / 3) : 0;
  const total = nv * 2 + nSub;

  const pos = new Float32Array(total * 3);
  const scatter = new Float32Array(total * 3);
  const aCurv = new Float32Array(total);
  const aSize = new Float32Array(total);
  const aSeed = new Float32Array(total);
  const aFade = new Float32Array(total);
  const aLobe = new Float32Array(total * 4);

  let ptr = 0;
  const pushPoint = (
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    c: number,
    fade: number,
    sizeBoost: number,
  ) => {
    const idx = ptr++;
    const r0 = cloudRand(idx, 1);
    const r1 = cloudRand(idx, 2);
    const r2 = cloudRand(idx, 3);
    const r3 = cloudRand(idx, 4);

    // Tiny organic jitter along the normal so the MRI vertex grid reads as luminous dust.
    const j = (r0 - 0.5) * 0.009;
    const px = x + nx * j;
    const py = y + ny * j;
    const pz = z + nz * j;
    pos[idx * 3] = px;
    pos[idx * 3 + 1] = py;
    pos[idx * 3 + 2] = pz;

    // Outward cosmic scatter target used when morphing into Constellation view.
    const len = Math.hypot(px, py, pz) || 0.25;
    const spread = 2.15 + r1 * 2.1;
    scatter[idx * 3] = (px / len) * spread * 1.25 + (r2 - 0.5) * 0.85;
    scatter[idx * 3 + 1] = (py / len) * spread * 0.85 + (r3 - 0.5) * 0.65;
    scatter[idx * 3 + 2] = (pz / len) * spread * 1.05 + (r0 - 0.5) * 0.85;

    aCurv[idx] = c;
    // Varied starlight sizes: most points are crisp fine dust, ~10% are slightly brighter motes.
    const accent = r2 > 0.9 ? 1.55 : 1.0;
    aSize[idx] = (1.55 + r1 * 1.95) * (0.78 + c * 0.42) * accent * sizeBoost;
    aSeed[idx] = r3;
    aFade[idx] = fade;
  };

  for (const side of [-1, 1] as const) {
    for (let i = 0; i < nv; i++) {
      const x = side < 0 ? posL[i * 3]! : -posL[i * 3]!;
      const y = posL[i * 3 + 1]!;
      const z = posL[i * 3 + 2]!;
      const nx = side < 0 ? nrmL[i * 3]! : -nrmL[i * 3]!;
      const ny = nrmL[i * 3 + 1]!;
      const nz = nrmL[i * 3 + 2]!;
      pushPoint(x, y, z, nx, ny, nz, curv[i]!, 1.0, 1.0);
    }
  }

  for (let i = 0; i < nSub; i++) {
    const x = subcorticalPos![i * 3]!;
    const y = subcorticalPos![i * 3 + 1]!;
    const z = subcorticalPos![i * 3 + 2]!;
    const f = subcorticalFade ? subcorticalFade[i]! : 0.72;
    const len = Math.hypot(x, y, z) || 1;
    pushPoint(x, y, z, x / len, y / len, z / len, 0.58, f * 0.88, 0.88);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aScatter', new THREE.BufferAttribute(scatter, 3));
  geo.setAttribute('aCurv', new THREE.BufferAttribute(aCurv, 1));
  geo.setAttribute('aSize', new THREE.BufferAttribute(aSize, 1));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(aSeed, 1));
  geo.setAttribute('aFade', new THREE.BufferAttribute(aFade, 1));
  const lobeAttr = new THREE.BufferAttribute(aLobe, 4);
  lobeAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aLobe', lobeAttr);
  return geo;
}

/** Builds a subtle deep-space background starfield so the cosmos feels alive while orbiting. */
export function buildSpaceDust(count = 1400): THREE.BufferGeometry {
  const pos = new Float32Array(count * 3);
  const aSize = new Float32Array(count);
  const aSeed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const u = cloudRand(i, 11) * 2 - 1;
    const theta = cloudRand(i, 12) * Math.PI * 2;
    const r = 3.2 + cloudRand(i, 13) * 4.8;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    pos[i * 3] = s * Math.cos(theta) * r;
    pos[i * 3 + 1] = u * r * 0.78;
    pos[i * 3 + 2] = s * Math.sin(theta) * r;
    aSize[i] = 1.0 + cloudRand(i, 14) * 2.1;
    aSeed[i] = cloudRand(i, 15);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(aSize, 1));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(aSeed, 1));
  return geo;
}

/** Loads the brain's shape and builds the surface, its dust and the hull the nodes stay inside. */
export async function loadBrainMeshes(): Promise<LoadedBrainMeshes> {
  const { posL, curv, tris, nv } = await fetchIcbm();
  const nrmL = computeNormals(posL, tris, nv);
  const sub = buildSubcortex(32, 20);
  return {
    surface: buildSurface(posL, nrmL, curv, tris, nv),
    cortexCloud: buildCortexCloud(posL, nrmL, curv, nv, sub.pos, sub.fade),
    spaceDust: buildSpaceDust(1400),
    hull: buildBrainHull(posL, nv),
  };
}
