// node check_face.mjs FOLDER      Node 20 or newer, no packages.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** What the engine has to do every frame: `fix_a_b` is the product of a and b, each held to 0..1. */
export function withCorrectives(weights, names) {
  const held = (n) => {
    const v = weights[n] ?? 0;
    if (!Number.isFinite(v)) throw new Error(`${n} is not a number`);
    return Math.min(1, Math.max(0, v));
  };
  const out = {};
  for (const name of names) {
    if (!name.startsWith('fix_')) {
      out[name] = held(name);
      continue;
    }
    const parts = name.split('_').slice(1);
    const lost = parts.filter((p) => !names.includes(p));
    if (parts.length < 2 || lost.length) throw new Error(`${name} needs ${lost.join(', ') || 'two shapes'}`);
    out[name] = parts.reduce((all, p) => all * held(p), 1);
  }
  return out;
}

export function readFace(bytes) {
  if (bytes.length < 28 || bytes.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB file');
  const size = bytes.readUInt32LE(12);
  const gltf = JSON.parse(bytes.subarray(20, 20 + size).toString('utf8'));
  const bin = bytes.subarray(28 + size);
  const column = (index) => {
    const a = gltf.accessors[index];
    if (a.type !== 'VEC3' || a.componentType !== 5126) throw new Error('expected plain float triples');
    const out = new Float64Array(a.count * 3);
    const view = (i) => gltf.bufferViews[i];
    if (a.bufferView !== undefined) {
      const v = view(a.bufferView),
        start = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
      for (let i = 0; i < out.length; i++)
        out[i] = bin.readFloatLE(start + Math.floor(i / 3) * (v.byteStride ?? 12) + (i % 3) * 4);
    }
    if (a.sparse) {
      const { count, indices, values } = a.sparse;
      const [iv, vv] = [view(indices.bufferView), view(values.bufferView)];
      const wide = { 5121: 1, 5123: 2, 5125: 4 }[indices.componentType];
      for (let n = 0; n < count; n++) {
        const at = bin.readUIntLE((iv.byteOffset ?? 0) + (indices.byteOffset ?? 0) + n * wide, wide);
        for (let c = 0; c < 3; c++)
          out[at * 3 + c] = bin.readFloatLE((vv.byteOffset ?? 0) + (values.byteOffset ?? 0) + (n * 3 + c) * 4);
      }
    }
    return out;
  };
  const mesh = gltf.meshes.find((m) => m.primitives.some((p) => p.targets?.length));
  if (!mesh) throw new Error('no shapes in the file');
  const names = mesh.extras?.targetNames ?? [];
  if (names.length !== mesh.primitives[0].targets.length) throw new Error('shapes without names');
  const parts = mesh.primitives.map((p) => ({
    rest: column(p.attributes.POSITION),
    moves: p.targets.map((t) => (t.POSITION === undefined ? null : column(t.POSITION))),
  }));
  return { names, defaults: mesh.weights ?? names.map(() => 0), parts };
}

/** Largest distance in millimetres between the file and the poses saved from Blender. */
export function compare(face, poses) {
  const faults = [];
  if (face.defaults.some((w) => w !== 0)) faults.push('the face does not start at rest');
  const key = (a, i) => [0, 1, 2].map((c) => Math.round(a[i + c] * 1e5)).join();
  const home = new Map(); // lips touch at rest, so one place can hold two points
  poses[0].points.forEach((p, i) => {
    const k = key(p, 0);
    home.set(k, [...(home.get(k) ?? []), i]);
  });
  for (const { weights, points } of poses) {
    const label =
      Object.entries(weights)
        .map(([n, w]) => `${n}=${w}`)
        .join(' ') || 'rest';
    const missing = Object.keys(weights).filter((n) => !face.names.includes(n));
    if (missing.length) {
      faults.push(`${label}: no shape ${missing.join(', ')}`);
      continue;
    }
    const w = withCorrectives(weights, face.names);
    let worst = 0;
    for (const { rest, moves } of face.parts)
      for (let i = 0; i < rest.length; i += 3) {
        const at = [0, 1, 2].map(
          (c) => rest[i + c] + moves.reduce((s, m, n) => s + (m ? m[i + c] * w[face.names[n]] : 0), 0),
        );
        const same = home.get(key(rest, i));
        if (!same) {
          worst = Infinity;
          break;
        }
        worst = Math.max(worst, Math.min(...same.map((j) => Math.hypot(...at.map((v, c) => v - points[j][c])))));
      }
    if (worst > 0.0001) faults.push(`${label}: off by ${(worst * 1000).toFixed(1)} mm`);
  }
  return faults;
}

const folder = process.argv[2];
const poses = JSON.parse(readFileSync(join(folder, 'expected.json'), 'utf8'));
if (!Object.keys(poses).length) throw Error('No reference poses');
for (const file of ['good.glb', 'bad_group.glb', 'bad_relative.glb', 'bad_muted.glb']) {
  if (!readdirSync(folder).includes(file)) throw Error('Missing fixture ' + file);
}
let wrong = 0;
for (const file of readdirSync(folder)
  .filter((f) => f.endsWith('.glb'))
  .sort()) {
  let faults;
  try {
    faults = compare(readFace(readFileSync(join(folder, file))), poses);
  } catch (e) {
    faults = [e.message];
  }
  const asPlanned =
    file === 'bad_muted.glb'
      ? faults.some((f) => f.includes('no shape mouthSmileRight'))
      : file.startsWith('bad_')
        ? faults.some((f) => f.includes('off by'))
        : faults.length === 0;
  if (!asPlanned) wrong++;
  console.log(`${asPlanned ? 'as planned' : 'UNEXPECTED'}  ${file}  ${faults.join('; ') || 'matches Blender'}`);
}
process.exitCode = wrong ? 1 : 0;
