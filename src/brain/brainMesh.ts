// Real anatomical MNI ICBM152 cortical surface loader + indexed wireframe/plexus geometry builders.
// Source template: BrainMesh_ICBM152 (MNI ICBM152 pial cortex, BSD-licensed neuroimaging template
// from MRIcroS / BrainNet Viewer), baked into src/brain/icbm152.bin with exact hierarchical
// Level 5 (40,960 tris), Level 4 (10,240 tris), and Level 3 (2,560 tris) surfaces plus real
// Laplacian gyral/sulcal curvature.
//
// Performance: all cortical and subcortical wireframes use INDEXED LineSegments sharing vertex
// buffers (~6x fewer GPU vertex invocations and ~6x faster CPU lobe-color baking).
import * as THREE from 'three';
import icbmUrl from './icbm152.bin?url';
import type { BrainHull } from './brainLayout';

export interface LoadedBrainMeshes {
  /** Level 5 ultra-dense anatomical wireframe (both hemispheres, indexed, ~61k unique edges). */
  filigreeEdges: THREE.BufferGeometry;
  /** Level 4 detailed anatomical wireframe (both hemispheres, indexed, ~15k unique edges). */
  cortexEdges: THREE.BufferGeometry;
  /** Level 3 outer constellation plexus lifted slightly over the gyri (indexed, ~3.8k edges + tethers). */
  plexusEdges: THREE.BufferGeometry;
  /** Pinpoint cortical star vertices sitting on the outer plexus (~1.28k stars). */
  plexusStars: THREE.BufferGeometry;
  /** Subtle inner translucent sulcal depth veil. */
  innerVeil: THREE.BufferGeometry;
  /** High-detail indexed wireframe cerebellum + sculpted brainstem. */
  subcorticalEdges: THREE.BufferGeometry;
  /** Delicate indexed corpus callosum commissure wireframe. */
  corpusEdges: THREE.BufferGeometry;
  /** Real ICBM152 radial hull so every 3D graph node stays strictly inside the MRI surface. */
  hull: BrainHull;
}

const MAGIC = 0x42524e31; // 'BRN1'

interface DecodedIcbm {
  nv: number;
  /** Normalized, Frankfurt-aligned left-hemisphere positions [x,y,z,...]. */
  posL: Float32Array;
  /** Real MRI Laplacian curvature normalized [0..1] (0 = deep sulcus, 1 = gyral crest). */
  curv: Float32Array;
  trisL5: Uint16Array;
  trisL4: Uint16Array;
  trisL3: Uint16Array;
}

let cachedPromise: Promise<DecodedIcbm> | null = null;

export function decodeBinary(buf: ArrayBuffer): DecodedIcbm {
  const view = new DataView(buf);
  if (view.byteLength < 20 || view.getUint32(0, true) !== MAGIC) {
    throw new Error('Invalid ICBM152 brain mesh binary');
  }
  const nv = view.getUint32(4, true);
  const nt5 = view.getUint32(8, true);
  const nt4 = view.getUint32(12, true);
  const nt3 = view.getUint32(16, true);

  let off = 20;
  const posI16 = new Int16Array(buf, off, nv * 3);
  off += posI16.byteLength;
  const curvU8 = new Uint8Array(buf, off, nv);
  const pad = (4 - (nv % 4)) % 4;
  off += curvU8.byteLength + pad;
  const trisL5 = new Uint16Array(buf, off, nt5 * 3);
  off += trisL5.byteLength;
  const trisL4 = new Uint16Array(buf, off, nt4 * 3);
  off += trisL4.byteLength;
  const trisL3 = new Uint16Array(buf, off, nt3 * 3);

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

  return { nv, posL, curv, trisL5, trisL4, trisL3 };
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

/** Extracts deduplicated wireframe edge index pairs from a triangle index buffer. */
function uniqueEdges(tris: Uint16Array): [number, number][] {
  const seen = new Set<number>();
  const out: [number, number][] = [];
  for (let i = 0; i < tris.length; i += 3) {
    const a = tris[i]!;
    const b = tris[i + 1]!;
    const c = tris[i + 2]!;
    const pairs: [number, number][] = [
      [a, b],
      [b, c],
      [c, a],
    ];
    for (const [u, v] of pairs) {
      const lo = u < v ? u : v;
      const hi = u < v ? v : u;
      const key = lo * 65536 + hi;
      if (!seen.has(key)) {
        seen.add(key);
        out.push([lo, hi]);
      }
    }
  }
  return out;
}

/**
 * Builds an INDEXED bilateral (left + mirrored right) LineSegments geometry sharing vertices.
 * Attaches dynamic `aLobe` (vec4: rgb tint + w heat) initialized to zero for loop-free GPU shading.
 */
function bilateralIndexedEdges(
  posL: Float32Array,
  nrmL: Float32Array,
  curv: Float32Array,
  nvPerHemi: number,
  edges: [number, number][],
  lift = 0,
  addTethers = false,
): THREE.BufferGeometry {
  const tetherVerts: number[] = [];
  if (addTethers) {
    for (let i = 0; i < nvPerHemi; i += 3) {
      if (curv[i]! > 0.45) tetherVerts.push(i);
    }
  }

  const baseCount = nvPerHemi * 2;
  const totalVerts = baseCount + tetherVerts.length * 2;
  const pos = new Float32Array(totalVerts * 3);
  const nrm = new Float32Array(totalVerts * 3);
  const crv = new Float32Array(totalVerts);
  const fade = new Float32Array(totalVerts);
  const lobe = new Float32Array(totalVerts * 4);

  const writeVert = (dst: number, src: number, signX: 1 | -1, offset: number, f: number) => {
    const sk = src * 3;
    const dk = dst * 3;
    const nx = nrmL[sk]! * signX;
    const ny = nrmL[sk + 1]!;
    const nz = nrmL[sk + 2]!;
    pos[dk] = posL[sk]! * signX + nx * offset;
    pos[dk + 1] = posL[sk + 1]! + ny * offset;
    pos[dk + 2] = posL[sk + 2]! + nz * offset;
    nrm[dk] = nx;
    nrm[dk + 1] = ny;
    nrm[dk + 2] = nz;
    crv[dst] = curv[src]!;
    fade[dst] = f;
  };

  for (let i = 0; i < nvPerHemi; i++) {
    const off = lift * (0.4 + 0.8 * curv[i]!);
    writeVert(i, i, 1, off, 1.0);
    writeVert(nvPerHemi + i, i, -1, off, 1.0);
  }
  for (let t = 0; t < tetherVerts.length; t++) {
    const src = tetherVerts[t]!;
    writeVert(baseCount + t, src, 1, 0, 0.35);
    writeVert(baseCount + tetherVerts.length + t, src, -1, 0, 0.35);
  }

  const indexCount = (edges.length + tetherVerts.length) * 4;
  const indices = totalVerts > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
  let ic = 0;
  for (const [u, v] of edges) {
    indices[ic++] = u;
    indices[ic++] = v;
    indices[ic++] = nvPerHemi + u;
    indices[ic++] = nvPerHemi + v;
  }
  for (let t = 0; t < tetherVerts.length; t++) {
    const src = tetherVerts[t]!;
    indices[ic++] = src;
    indices[ic++] = baseCount + t;
    indices[ic++] = nvPerHemi + src;
    indices[ic++] = baseCount + tetherVerts.length + t;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('aCurv', new THREE.BufferAttribute(crv, 1));
  geo.setAttribute('aFade', new THREE.BufferAttribute(fade, 1));
  const lobeAttr = new THREE.BufferAttribute(lobe, 4);
  lobeAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aLobe', lobeAttr);
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

/** Pinpoint stars resting on the lifted outer Level-3 plexus vertices across both hemispheres. */
function buildPlexusStars(
  posL: Float32Array,
  nrmL: Float32Array,
  curv: Float32Array,
  countPerHemi: number,
  lift: number,
): THREE.BufferGeometry {
  const total = countPerHemi * 2;
  const pos = new Float32Array(total * 3);
  const seed = new Float32Array(total);
  const size = new Float32Array(total);
  const lobe = new Float32Array(total * 4);
  let cursor = 0;

  for (const signX of [1, -1] as const) {
    for (let i = 0; i < countPerHemi; i++) {
      const k = i * 3;
      const c = curv[i]!;
      const off = lift * (0.4 + 0.8 * c);
      const nx = nrmL[k]! * signX;
      const ny = nrmL[k + 1]!;
      const nz = nrmL[k + 2]!;
      pos[cursor * 3] = posL[k]! * signX + nx * off;
      pos[cursor * 3 + 1] = posL[k + 1]! + ny * off;
      pos[cursor * 3 + 2] = posL[k + 2]! + nz * off;
      const h = Math.sin(i * 12.9898 + signX * 78.233) * 43758.5453;
      const f = h - Math.floor(h);
      seed[cursor] = f;
      size[cursor] = (0.55 + 0.9 * Math.pow(f, 2.2)) * (0.7 + 0.55 * c);
      cursor++;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  const lobeAttr = new THREE.BufferAttribute(lobe, 4);
  lobeAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aLobe', lobeAttr);
  return geo;
}

/** Bilateral surface mesh (Level 4) for subtle dark-glass depth shading behind the wireframe. */
function buildInnerVeil(
  posL: Float32Array,
  nrmL: Float32Array,
  curv: Float32Array,
  trisL4: Uint16Array,
  nvL4: number,
): THREE.BufferGeometry {
  const totalV = nvL4 * 2;
  const pos = new Float32Array(totalV * 3);
  const nrm = new Float32Array(totalV * 3);
  const crv = new Float32Array(totalV);

  for (let i = 0; i < nvL4; i++) {
    const k = i * 3;
    pos[k] = posL[k]!;
    pos[k + 1] = posL[k + 1]!;
    pos[k + 2] = posL[k + 2]!;
    nrm[k] = nrmL[k]!;
    nrm[k + 1] = nrmL[k + 1]!;
    nrm[k + 2] = nrmL[k + 2]!;
    crv[i] = curv[i]!;
    const rk = (nvL4 + i) * 3;
    pos[rk] = -posL[k]!;
    pos[rk + 1] = posL[k + 1]!;
    pos[rk + 2] = posL[k + 2]!;
    nrm[rk] = -nrmL[k]!;
    nrm[rk + 1] = nrmL[k + 1]!;
    nrm[rk + 2] = nrmL[k + 2]!;
    crv[nvL4 + i] = curv[i]!;
  }

  const idx = new Uint16Array(trisL4.length * 2);
  idx.set(trisL4, 0);
  const base = trisL4.length;
  for (let i = 0; i < trisL4.length; i += 3) {
    idx[base + i] = nvL4 + trisL4[i]!;
    idx[base + i + 1] = nvL4 + trisL4[i + 2]!;
    idx[base + i + 2] = nvL4 + trisL4[i + 1]!;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('aCurv', new THREE.BufferAttribute(crv, 1));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  return geo;
}

/** Converts an indexed Three.js BufferGeometry into indexed LineSegments with shared vertices. */
function meshToIndexedWire(
  geo: THREE.BufferGeometry,
  curvFn: (x: number, y: number, z: number) => number,
  fadeFn: (x: number, y: number, z: number) => number,
): { pos: Float32Array; nrm: Float32Array; curv: Float32Array; fade: Float32Array; idx: number[] } {
  geo.computeVertexNormals();
  const pAttr = geo.attributes.position as THREE.BufferAttribute;
  const nAttr = geo.attributes.normal as THREE.BufferAttribute;
  const nv = pAttr.count;
  const pos = new Float32Array(nv * 3);
  const nrm = new Float32Array(nv * 3);
  const curv = new Float32Array(nv);
  const fade = new Float32Array(nv);
  for (let i = 0; i < nv; i++) {
    const x = pAttr.getX(i);
    const y = pAttr.getY(i);
    const z = pAttr.getZ(i);
    pos[i * 3] = x;
    pos[i * 3 + 1] = y;
    pos[i * 3 + 2] = z;
    nrm[i * 3] = nAttr.getX(i);
    nrm[i * 3 + 1] = nAttr.getY(i);
    nrm[i * 3 + 2] = nAttr.getZ(i);
    curv[i] = curvFn(x, y, z);
    fade[i] = fadeFn(x, y, z);
  }
  const idx: number[] = [];
  const seen = new Set<number>();
  const pushEdge = (a: number, b: number) => {
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    const key = lo * 65536 + hi;
    if (seen.has(key)) return;
    seen.add(key);
    idx.push(lo, hi);
  };
  const gIdx = geo.index;
  if (gIdx) {
    for (let i = 0; i < gIdx.count; i += 3) {
      const a = gIdx.getX(i);
      const b = gIdx.getX(i + 1);
      const c = gIdx.getX(i + 2);
      pushEdge(a, b);
      pushEdge(b, c);
      pushEdge(c, a);
    }
  }
  geo.dispose();
  return { pos, nrm, curv, fade, idx };
}

/** High-detail indexed wireframe cerebellum + sculpted pons/medulla brainstem + corpus callosum. */
function buildSubcorticalWireframe(): { subcortical: THREE.BufferGeometry; corpus: THREE.BufferGeometry } {
  const cer = new THREE.SphereGeometry(1, 32, 20);
  const cp = cer.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < cp.count; i++) {
    const vx = cp.getX(i);
    const vy = cp.getY(i);
    const vz = cp.getZ(i);
    const vermis = 1.0 - 0.2 * Math.exp(-(vx * vx) / 0.055);
    const folia = 0.5 + 0.5 * Math.cos(vy * 38 + vz * 9);
    const r = 1.0 + 0.018 * (folia - 0.5);
    const x = vx * 0.42 * r;
    const y = -0.49 + vy * 0.18 * vermis * r - 0.02 * Math.abs(vx);
    const z = -0.48 + vz * 0.25 * vermis * r;
    cp.setXYZ(i, x, y, z);
  }
  const cerW = meshToIndexedWire(
    cer,
    (_x, y, z) => 0.35 + 0.65 * Math.abs(Math.sin(y * 78 + z * 12)),
    () => 0.92,
  );

  const rings = 18;
  const segs = 16;
  const bsPos: number[] = [];
  const bsIdx: number[] = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const cy = -0.34 - t * 0.46;
    const cz = -0.18 - t * 0.12 - Math.sin(t * Math.PI) * 0.02;
    const pons = Math.exp(-((t - 0.32) ** 2) / 0.038);
    const rx = 0.095 * (1 - t * 0.56) + 0.028 * pons;
    const rz = 0.085 * (1 - t * 0.56) + 0.038 * pons;
    for (let j = 0; j <= segs; j++) {
      const a = (j / segs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const front = sa > 0 ? 1 + 0.26 * pons * sa : 1;
      bsPos.push(ca * rx, cy, cz + sa * rz * front);
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segs; j++) {
      const a = i * (segs + 1) + j;
      const b = a + segs + 1;
      bsIdx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const bsGeo = new THREE.BufferGeometry();
  bsGeo.setAttribute('position', new THREE.Float32BufferAttribute(bsPos, 3));
  bsGeo.setIndex(bsIdx);
  const bsW = meshToIndexedWire(
    bsGeo,
    () => 0.6,
    (_x, y) => Math.max(0.06, Math.min(0.85, (y + 0.84) / 0.42)),
  );

  const nCer = cerW.curv.length;
  const nTot = nCer + bsW.curv.length;
  const pos = new Float32Array(nTot * 3);
  const nrm = new Float32Array(nTot * 3);
  const curv = new Float32Array(nTot);
  const fade = new Float32Array(nTot);
  const lobe = new Float32Array(nTot * 4);
  pos.set(cerW.pos, 0);
  pos.set(bsW.pos, nCer * 3);
  nrm.set(cerW.nrm, 0);
  nrm.set(bsW.nrm, nCer * 3);
  curv.set(cerW.curv, 0);
  curv.set(bsW.curv, nCer);
  fade.set(cerW.fade, 0);
  fade.set(bsW.fade, nCer);
  const idx = new Uint16Array(cerW.idx.length + bsW.idx.length);
  idx.set(cerW.idx, 0);
  for (let i = 0; i < bsW.idx.length; i++) idx[cerW.idx.length + i] = nCer + bsW.idx[i]!;

  const subcortical = new THREE.BufferGeometry();
  subcortical.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  subcortical.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  subcortical.setAttribute('aCurv', new THREE.BufferAttribute(curv, 1));
  subcortical.setAttribute('aFade', new THREE.BufferAttribute(fade, 1));
  const subLobeAttr = new THREE.BufferAttribute(lobe, 4);
  subLobeAttr.setUsage(THREE.DynamicDrawUsage);
  subcortical.setAttribute('aLobe', subLobeAttr);
  subcortical.setIndex(new THREE.BufferAttribute(idx, 1));

  const ccCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.04, 0.36),
    new THREE.Vector3(0, 0.24, 0.22),
    new THREE.Vector3(0, 0.3, -0.04),
    new THREE.Vector3(0, 0.22, -0.32),
    new THREE.Vector3(0, 0.09, -0.42),
  ]);
  const ccGeo = new THREE.TubeGeometry(ccCurve, 22, 0.052, 10, false);
  const ccp = ccGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < ccp.count; i++) ccp.setX(i, ccp.getX(i) * 3.1);
  const ccW = meshToIndexedWire(
    ccGeo,
    () => 0.72,
    () => 0.75,
  );
  const corpus = new THREE.BufferGeometry();
  corpus.setAttribute('position', new THREE.BufferAttribute(ccW.pos, 3));
  corpus.setAttribute('normal', new THREE.BufferAttribute(ccW.nrm, 3));
  corpus.setAttribute('aCurv', new THREE.BufferAttribute(ccW.curv, 1));
  corpus.setAttribute('aFade', new THREE.BufferAttribute(ccW.fade, 1));
  const ccLobeAttr = new THREE.BufferAttribute(new Float32Array(ccW.curv.length * 4), 4);
  ccLobeAttr.setUsage(THREE.DynamicDrawUsage);
  corpus.setAttribute('aLobe', ccLobeAttr);
  corpus.setIndex(new THREE.BufferAttribute(new Uint16Array(ccW.idx), 1));

  return { subcortical, corpus };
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

/** Loads the real MNI ICBM152 brain mesh and constructs all indexed wireframe & plexus layers. */
export async function loadBrainMeshes(): Promise<LoadedBrainMeshes> {
  const data = await fetchIcbm();
  const nrmL = computeNormals(data.posL, data.trisL5, data.nv);

  const e5 = uniqueEdges(data.trisL5);
  const e4 = uniqueEdges(data.trisL4);
  const e3 = uniqueEdges(data.trisL3);

  const filigreeEdges = bilateralIndexedEdges(data.posL, nrmL, data.curv, data.nv, e5, 0, false);
  const cortexEdges = bilateralIndexedEdges(data.posL, nrmL, data.curv, 2562, e4, 0.002, false);
  const plexusEdges = bilateralIndexedEdges(data.posL, nrmL, data.curv, 642, e3, 0.028, true);
  const plexusStars = buildPlexusStars(data.posL, nrmL, data.curv, 642, 0.028);
  const innerVeil = buildInnerVeil(data.posL, nrmL, data.curv, data.trisL4, 2562);
  const { subcortical, corpus } = buildSubcorticalWireframe();
  const hull = buildBrainHull(data.posL, data.nv);

  return {
    filigreeEdges,
    cortexEdges,
    plexusEdges,
    plexusStars,
    innerVeil,
    subcorticalEdges: subcortical,
    corpusEdges: corpus,
    hull,
  };
}
