import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { BrainNode3D } from '../../src/brain/brainLayout';
import { buildPickPartition, pickNodeFromPartition } from '../../src/brain/pickHelper';

function makeNode(
  id: string,
  type: BrainNode3D['node']['type'],
  project: number | undefined,
  x: number,
  y: number,
  z: number,
  ux: number,
  uy: number,
  uz: number,
): BrainNode3D {
  return {
    id,
    node: { id, type, label: id, project, time: 0, size: 1 },
    x,
    y,
    z,
    ux,
    uy,
    uz,
    vx: 0,
    vy: 0,
    vz: 0,
    r: type === 'project' ? 0.06 : 0.02,
    region: `r:${project ?? 'shared'}`,
    regionKey: project !== undefined ? `p:${project}` : 'shared',
    ax: x,
    ay: y,
    az: z,
    anchorK: 1,
    hemi: x >= 0 ? 1 : -1,
    isBridge: false,
  };
}

/** Exact brute-force reference matching the original NeuralCore.pickNodeLocal implementation. */
function bruteForcePick(
  nodes: readonly BrainNode3D[],
  visible: readonly boolean[],
  camera: THREE.PerspectiveCamera,
  px: number,
  py: number,
  width: number,
  height: number,
  morphT: number,
  near: boolean,
  focusProject: number | null,
): string | null {
  const sm = morphT * morphT * (3 - 2 * morphT);
  const v = new THREE.Vector3();
  let bestId: string | null = null;
  let bestScore = Infinity;

  for (let i = 0; i < nodes.length; i++) {
    if (!visible[i]) continue;
    const n = nodes[i]!;
    const isFile = n.node.type === 'file';
    if (isFile && !near && n.node.project !== focusProject) continue;
    v.set(n.x + (n.ux - n.x) * sm, n.y + (n.uy - n.y) * sm, n.z + (n.uz - n.z) * sm).project(camera);
    if (v.z < -1 || v.z > 1) continue;
    const sx = (v.x * 0.5 + 0.5) * width;
    const sy = (-v.y * 0.5 + 0.5) * height;
    const distPx = Math.hypot(sx - px, sy - py);
    const hitR = n.node.type === 'project' ? 22 : n.node.type === 'chat' ? 15 : isFile ? 8 : 13;
    if (distPx > hitR) continue;
    const score = distPx + v.z * 6 - (n.node.type === 'project' ? 2.5 : 0) + (isFile ? 5 : 0);
    if (score < bestScore) {
      bestScore = score;
      bestId = n.id;
    }
  }
  return bestId;
}

function buildTestGraph(): BrainNode3D[] {
  const nodes: BrainNode3D[] = [];
  const centers: [number, number, number][] = [
    [-0.9, 0.3, 0.4],
    [0.9, 0.3, 0.4],
    [-0.8, -0.2, -0.6],
    [0.8, -0.2, -0.6],
    [0.0, 0.6, -0.2],
  ];

  // Deterministic LCG for reproducible positions.
  let seed = 1337;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let p = 0; p < centers.length; p++) {
    const [cx, cy, cz] = centers[p]!;
    const ucx = cx * 2.2;
    const ucy = cy * 2.0;
    const ucz = cz * 2.2;
    nodes.push(makeNode(`proj:${p}`, 'project', p, cx, cy, cz, ucx, ucy, ucz));
    for (let c = 0; c < 6; c++) {
      nodes.push(
        makeNode(
          `chat:${p}:${c}`,
          'chat',
          p,
          cx + (rand() - 0.5) * 0.3,
          cy + (rand() - 0.5) * 0.3,
          cz + (rand() - 0.5) * 0.3,
          ucx + (rand() - 0.5) * 0.4,
          ucy + (rand() - 0.5) * 0.4,
          ucz + (rand() - 0.5) * 0.4,
        ),
      );
    }
    // 400 file dots per project = 2,000 file dots total.
    for (let f = 0; f < 400; f++) {
      nodes.push(
        makeNode(
          `file:${p}:${f}`,
          'file',
          p,
          cx + (rand() - 0.5) * 0.5,
          cy + (rand() - 0.5) * 0.5,
          cz + (rand() - 0.5) * 0.5,
          ucx + (rand() - 0.5) * 0.6,
          ucy + (rand() - 0.5) * 0.6,
          ucz + (rand() - 0.5) * 0.6,
        ),
      );
    }
  }
  return nodes;
}

describe('brain pickHelper', () => {
  const width = 1280;
  const height = 720;
  const nodes = buildTestGraph();
  const visible = nodes.map((_, i) => i % 17 !== 0);
  const partition = buildPickPartition(nodes);

  const queryWithCamera = (
    camera: THREE.PerspectiveCamera,
    px: number,
    py: number,
    morphT: number,
    near: boolean,
    focusProject: number | null,
  ) => {
    camera.updateMatrixWorld();
    const vp = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const ndcX = (px / width) * 2 - 1;
    const ndcY = -(py / height) * 2 + 1;
    const ray = new THREE.Vector3(ndcX, ndcY, 0.5).unproject(camera).sub(camera.position).normalize();
    return pickNodeFromPartition({
      nodes,
      visible,
      partition,
      px,
      py,
      width,
      height,
      morphT,
      vp: vp.elements,
      camX: camera.position.x,
      camY: camera.position.y,
      camZ: camera.position.z,
      rayX: ray.x,
      rayY: ray.y,
      rayZ: ray.z,
      fovDeg: camera.fov,
      near,
      focusProject,
    });
  };

  it('skips all file dots when zoomed out with no focused project', () => {
    const cam = new THREE.PerspectiveCamera(35, width / height, 0.02, 40);
    cam.position.set(0, 0.4, 3.6);
    cam.lookAt(0, 0, 0);

    const res = queryWithCamera(cam, 640, 360, 0, false, null);
    const expected = bruteForcePick(nodes, visible, cam, 640, 360, width, height, 0, false, null);
    expect(res.id).toBe(expected);
    expect(res.testedClusters).toBe(0);
    expect(res.testedNodes).toBeLessThanOrEqual(partition.nonFileIndices.length);
  });

  it('only tests focused project clusters when zoomed out with focusProject set', () => {
    const cam = new THREE.PerspectiveCamera(35, width / height, 0.02, 40);
    cam.position.set(0.9, 0.3, 3.4);
    cam.lookAt(0.9, 0.3, 0.4);

    // Project a known visible file dot in project 1 onto screen.
    const targetIdx = nodes.findIndex((n, i) => visible[i] && n.node.type === 'file' && n.node.project === 1);
    const target = nodes[targetIdx]!;
    cam.updateMatrixWorld();
    const proj = new THREE.Vector3(target.x, target.y, target.z).project(cam);
    const px = (proj.x * 0.5 + 0.5) * width;
    const py = (-proj.y * 0.5 + 0.5) * height;

    const res = queryWithCamera(cam, px, py, 0, false, 1);
    const expected = bruteForcePick(nodes, visible, cam, px, py, width, height, 0, false, 1);
    expect(res.id).toBe(expected);
    expect(res.testedNodes).toBeLessThan(450);
  });

  it('matches brute-force picking identically across morph states while culling most file dots', () => {
    const cam = new THREE.PerspectiveCamera(35, width / height, 0.02, 40);
    cam.position.set(-0.3, 0.35, 1.8);
    cam.lookAt(-0.6, 0.2, 0.2);
    cam.updateMatrixWorld();

    let totalTested = 0;
    let totalQueries = 0;

    for (const morphT of [0, 0.5, 1]) {
      const sm = morphT * morphT * (3 - 2 * morphT);
      // Sample 40 projected nodes + 16 grid points across the screen.
      const points: [number, number][] = [];
      for (let i = 0; i < nodes.length; i += Math.floor(nodes.length / 40)) {
        const n = nodes[i]!;
        const v = new THREE.Vector3(n.x + (n.ux - n.x) * sm, n.y + (n.uy - n.y) * sm, n.z + (n.uz - n.z) * sm).project(
          cam,
        );
        if (v.z >= -1 && v.z <= 1) {
          const sx = (v.x * 0.5 + 0.5) * width;
          const sy = (-v.y * 0.5 + 0.5) * height;
          if (sx >= 0 && sx <= width && sy >= 0 && sy <= height) {
            points.push([sx + 2, sy - 1]);
          }
        }
      }
      for (let gx = 0; gx < 4; gx++) {
        for (let gy = 0; gy < 4; gy++) {
          points.push([(gx + 0.5) * (width / 4), (gy + 0.5) * (height / 4)]);
        }
      }

      for (const [px, py] of points) {
        const res = queryWithCamera(cam, px, py, morphT, true, null);
        const expected = bruteForcePick(nodes, visible, cam, px, py, width, height, morphT, true, null);
        expect(res.id).toBe(expected);
        totalTested += res.testedNodes;
        totalQueries++;
      }
    }

    // Spatial octant sphere culling should skip the vast majority of the 2,000+ file dots.
    const avgTested = totalTested / totalQueries;
    expect(avgTested).toBeLessThan(nodes.length * 0.35);
  });
});
