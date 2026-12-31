// What the JavaScript of each guide has to do. ../../knowledge-examples.test.ts takes the code out of the pack and hands it to these.
// Made-up data only: no network, no paid service, no key. Each case also feeds in what must be refused.
import assert from 'node:assert/strict';

const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what ?? 'value'}: ${a}, wanted ${b}`);
const range = (n) => Array.from({ length: n }, (_, i) => i);
const no = (f, like) => assert.throws(f, like);

/** A cube of 1 m, triangles counter-clockwise from outside. */
export const CUBE = {
  points: range(8).map((i) => [i & 1, (i >> 1) & 1, (i >> 2) & 1]),
  triangles: [
    [0, 2, 3],
    [0, 3, 1],
    [4, 5, 7],
    [4, 7, 6],
    [0, 1, 5],
    [0, 5, 4],
    [2, 6, 7],
    [2, 7, 3],
    [0, 4, 6],
    [0, 6, 2],
    [1, 3, 7],
    [1, 7, 5],
  ],
};
const flipped = (t) => t.map(([a, b, c]) => [a, c, b]);

/** A small GLB with one box of the given bounds. */
export function box({ min, max, node = {}, extra = {} }) {
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, ...node }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ componentType: 5126, count: 2, type: 'VEC3', min, max, bufferView: 0 }],
    bufferViews: [{ buffer: 0, byteLength: 24 }],
    buffers: [{ byteLength: 24 }],
    ...extra,
  };
  let text = JSON.stringify(json);
  text = text.padEnd(Math.ceil(text.length / 4) * 4);
  const out = Buffer.alloc(20 + text.length + 8 + 24);
  [0x46546c67, 2, out.length, text.length, 0x4e4f534a].forEach((v, i) => out.writeUInt32LE(v, i * 4));
  out.write(text, 20);
  out.writeUInt32LE(24, 20 + text.length);
  out.writeUInt32LE(0x004e4942, 24 + text.length);
  [...min, ...max].forEach((v, i) => out.writeFloatLE(v, 28 + text.length + i * 4));
  return new Uint8Array(out);
}

export const CASES = {
  'game/mesh-preparation/faults-that-matter': ({ auditMesh, blockers }) => {
    const flat = CUBE.points.flat();
    const whole = auditMesh(flat, CUBE.triangles.flat());
    assert.deepEqual(whole, { triangles: 12, empty: 0, open: 0, crowded: 0, turned: 0, volume: whole.volume });
    near(whole.volume, 1, 1e-9);
    // Split for shading, as exporters do: 36 points, still closed.
    const split = auditMesh(
      CUBE.triangles.flat().flatMap((i) => CUBE.points[i]),
      range(36),
    );
    assert.equal(split.open, 0);
    const hole = auditMesh(flat, CUBE.triangles.slice(2).flat());
    assert.equal(hole.open, 4);
    assert.deepEqual(blockers(hole, 'seen'), []);
    assert.deepEqual(blockers(hole, 'solid'), ['open: 4']);
    const inside = auditMesh(flat, flipped(CUBE.triangles).flat());
    near(inside.volume, -1, 1e-9);
    assert.deepEqual(blockers(inside, 'solid'), ['inside out']);
    const one = auditMesh(flat, [...flipped(CUBE.triangles.slice(0, 1)), ...CUBE.triangles.slice(1)].flat());
    assert.equal(one.turned, 3);
    assert.deepEqual(blockers(one, 'seen'), ['turned: 3']);
    const wall = auditMesh([...flat, 0.5, 0.5, 0.5], [...CUBE.triangles.flat(), 0, 1, 8]);
    assert.equal(wall.crowded, 1);
    assert.equal(auditMesh(flat, [...CUBE.triangles.flat(), 0, 1, 1]).empty, 1);
    no(() => blockers(whole, 'pretty'), /no such job/);
    no(() => auditMesh([0, 0, NaN], [0, 0, 0]), /not a number/);
    no(() => auditMesh(flat, [0, 1, 8]), /nowhere/);
    no(() => auditMesh([], []), /threes/);
    no(() => auditMesh(flat, [0, 1]), /threes/);
    assert.deepEqual(blockers({ open: 0, crowded: 0, turned: 0, empty: 0 }, 'solid'), ['inside out']);
    assert.equal(blockers({}, 'seen').length, 2); // a report with nothing in it is no pass
  },

  'game/mesh-preparation/hard-edges-and-vertex-count': ({ cornerNormals, storedPoints }) => {
    const { points, triangles } = CUBE;
    const uvs = triangles.map((t) => t.map(() => [0, 0]));
    const hard = cornerNormals(points, triangles, 30);
    assert.equal(storedPoints(triangles, hard, uvs), 24);
    const soft = cornerNormals(points, triangles, 180);
    assert.equal(storedPoints(triangles, soft, uvs), 8);
    hard.flat().forEach((n) => near(Math.max(...n.map(Math.abs)), 1, 1e-9));
    assert.equal(storedPoints(triangles, cornerNormals(points, triangles, 90), uvs), 8);
    triangles.forEach((t, i) => {
      const middle = [0, 1, 2].map((k) => (points[t[0]][k] + points[t[1]][k] + points[t[2]][k]) / 3 - 0.5);
      assert.ok(hard[i][0].reduce((s, v, k) => s + v * middle[k], 0) > 0.4, 'normals look outwards');
    });
    no(() => cornerNormals(points, triangles, 200), /angle/);
    // A seam on a smooth cube splits as well.
    const seam = triangles.map((t, i) => t.map(() => [i < 2 ? 0 : 1, 0]));
    assert.equal(storedPoints(triangles, soft, seam), 12);
    // Weighted by area: a large face wins over a small neighbour.
    const bent = cornerNormals(
      [
        [0, 0, 0],
        [10, 0, 0],
        [0, 10, 0],
        [0, -0.1, -0.1],
      ],
      [
        [0, 1, 2],
        [0, 3, 1],
      ],
      90,
    );
    assert.ok(bent[0][0][2] > 0.99);
    no(() => cornerNormals(points, triangles, NaN), /angle/);
    no(() => cornerNormals(points, [[0, 1, 9]], 30), /nowhere/);
    no(() => cornerNormals(points, [[0, 0, 1]], 30), /no area/);
    no(() => storedPoints(triangles, hard), /one UV/);
  },

  'game/mesh-preparation/collision-shapes-beside-the-model': ({ dent, volume, pieceNames }) => {
    near(dent(CUBE.points, CUBE.triangles), 0, 1e-12);
    near(volume(CUBE.points, CUBE.triangles), 1, 1e-9);
    const pushed = [...CUBE.points, [0.5, 0.5, 0.7]]; // a dent of 0.3 in the side at z = 1
    const roof = [...CUBE.triangles.filter((_, i) => i !== 2 && i !== 3), [4, 5, 8], [5, 7, 8], [7, 6, 8], [6, 4, 8]];
    assert.ok(dent(pushed, roof) > 0.2);
    assert.ok(dent(CUBE.points, flipped(CUBE.triangles)) > 0.9);
    assert.deepEqual(pieceNames('unreal', 'Tree_01', 2), ['UCX_Tree_01_00', 'UCX_Tree_01_01']);
    assert.deepEqual(pieceNames('godot', 'Arch', 1), ['Arch_00-convcolonly']);
    no(() => pieceNames('unity', 'Arch', 1), /prefab/);
    no(() => pieceNames('unreal', 'My tree', 1), /letters/);
    no(() => pieceNames('unreal', undefined, 1), /letters/);
    no(() => pieceNames('unreal', 'Tree', 0), /pieces/);
    no(() => dent(CUBE.points, []), /4 triangles/);
    no(() => dent(CUBE.points, Array(4).fill([0, 0, 1])), /no face/); // no face, no dent, and still not convex
    no(
      () =>
        dent(
          [
            [0, 0, 0],
            [1, 0, 0],
            [0, 1, 0],
            [0, 0, NaN],
          ],
          [
            [0, 1, 2],
            [0, 1, 3],
            [0, 2, 3],
            [1, 2, 3],
          ],
        ),
      /missing/,
    );
  },

  'game/uv-layout/seams-and-even-detail': ({ layoutReport }) => {
    const floor = [
      [0, 0, 0],
      [2, 0, 0],
      [2, 0, 2],
      [0, 0, 2],
    ];
    const full = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    const two = [
      [0, 1, 2],
      [0, 2, 3],
    ];
    const even = layoutReport(floor, full, two, 1024);
    near(even.middle, 512, 1e-6);
    assert.deepEqual([even.noRoom, even.uneven, even.stretched, even.mirrored], [[], [], [], []]);
    const squashed = layoutReport(
      floor,
      full.map(([u, v]) => [u, v / 4]),
      two,
      1024,
    );
    assert.deepEqual(squashed.stretched, [0, 1]);
    near(squashed.middle, 256, 1e-6);
    assert.deepEqual(
      layoutReport(
        floor,
        full.map(([u, v]) => [1 - u, v]),
        two,
        1024,
      ).mirrored,
      [0, 1],
    );
    // A small part with four times the detail, and one that never got a place.
    const points = [...floor, [0, 1, 0], [0.1, 1, 0], [0, 1, 0.1], [5, 0, 0], [6, 0, 0], [5, 0, 1]];
    const uvs = [...full, [0, 0], [0.2, 0], [0, 0.2], [0.5, 0.5], [0.5, 0.5], [0.5, 0.5]];
    const odd = layoutReport(points, uvs, [...two, [4, 5, 6], [7, 8, 9]], 1024);
    assert.deepEqual([odd.uneven, odd.noRoom], [[2], [3]]);
    near(odd.middle, 512, 1e-6);
    const slope = layoutReport(
      [
        [0, 0, 0],
        [3, 0, 0],
        [3, 3, 4],
        [0, 3, 4],
      ],
      full.map(([u, v]) => [u * 0.6, v]),
      two,
      1000,
    );
    near(slope.middle, 200, 1e-6);
    assert.deepEqual(slope.stretched, []);
    const wide = layoutReport(
      [
        [0, 0, 0],
        [5, 0, 0],
        [5, 3, 4],
        [0, 3, 4],
      ],
      full.map(([u, v]) => [u / 2, v]),
      two,
      1000,
    );
    assert.deepEqual(wide.stretched, [0, 1]);
    no(() => layoutReport(floor, full, two), /size/);
    no(() => layoutReport(floor, full, two, 0), /size/);
    // The large face decides what is normal, in whatever order they come.
    const mixed = layoutReport(points, uvs, [[4, 5, 6], ...two], 1024);
    assert.deepEqual([mixed.uneven, Math.round(mixed.middle)], [[0], 512]);
    no(() => layoutReport(floor, full.slice(1), two, 1024), /each point/);
    no(
      () =>
        layoutReport(
          floor,
          [
            [0, 0],
            [1, NaN],
            [1, 1],
            [0, 1],
          ],
          two,
          1024,
        ),
      /not a number/,
    );
  },

  'game/uv-layout/packing-and-a-second-channel': ({ layoutOnGrid, masterGap }) => {
    const square = (x, y, s) => [
      [x, y],
      [x + s, y],
      [x + s, y + s],
      [x, y + s],
    ];
    const faces = (n) =>
      range(n).flatMap((i) =>
        [
          [0, 1, 2],
          [0, 2, 3],
        ].map((t) => t.map((v) => v + i * 4)),
      );
    const apart = layoutOnGrid([...square(0, 0, 0.25), ...square(0.5, 0, 0.25)], faces(2), 64);
    assert.deepEqual([apart.outside, apart.overlap, apart.gap], [0, 0, 16]);
    near(apart.used, 0.125, 1e-9);
    const close = layoutOnGrid([...square(0, 0, 0.25), ...square(0.28125, 0, 0.25)], faces(2), 64);
    assert.equal(close.gap, 2);
    assert.equal(layoutOnGrid([...square(0, 0, 0.25), ...square(0.25, 0, 0.25)], faces(2), 64).gap, 0);
    const stacked = layoutOnGrid([...square(0, 0, 0.25), ...square(0.125, 0, 0.25)], faces(2), 64);
    assert.equal(stacked.overlap, 8 * 16);
    // The right end of one row is no neighbour of the left end of the next.
    const far = layoutOnGrid([...square(0, 0.5, 0.25), ...square(0.75, 0, 0.25)], faces(2), 16);
    assert.ok(far.gap >= 8, `${far.gap}`);
    assert.equal(layoutOnGrid(square(0.9, 0.9, 0.25), faces(1), 64).outside, 2);
    assert.equal(layoutOnGrid(square(0, 0, 1), faces(1), 64).overlap, 0); // shared edges are no overlap
    // Turned the other way round it's drawn just the same.
    near(layoutOnGrid(square(0, 0, 0.5), flipped(faces(1)), 64).used, 0.25, 0.01);
    assert.deepEqual([masterGap(2048, 256), masterGap(2048, 512, 4)], [16, 16]);
    no(() => layoutOnGrid([], [], 64), /nothing/);
    no(() => layoutOnGrid(square(0, 0, NaN), faces(1), 64), /missing/);
    no(() => layoutOnGrid(square(0, 0, 1), faces(1)), /grid/);
    no(() => masterGap(256, 2048), /larger/);
    no(() => masterGap(2048, 0), /larger/);
    no(() => masterGap(2048, undefined), /larger/);
  },

  'game/rigging/joints-tested-before-animating': ({ linearTwist, thickness, twistSteps, POSES }) => {
    for (const [d, left] of [
      [45, 0.92],
      [90, 0.71],
      [120, 0.5],
      [180, 0],
    ]) {
      near(thickness(d), left, 0.005);
      const p = linearTwist(
        [0.3, 0, 1],
        [
          { weight: 0.5, degrees: 0 },
          { weight: 0.5, degrees: d },
        ],
      );
      near(Math.hypot(p[1], p[2]), thickness(d), 1e-9, 'the formula and the mix agree');
      near(p[0], 0.3, 1e-9);
    }
    linearTwist(
      [0, 1, 0],
      [
        { weight: 1, degrees: 30 },
        { weight: 0, degrees: 9 },
      ],
    ).forEach((v, i) => near(v, [0, Math.cos(Math.PI / 6), 0.5][i], 1e-12));
    linearTwist([0, 0, 1], [{ weight: 1, degrees: 30 }]).forEach((v, i) =>
      near(v, [0, -0.5, Math.cos(Math.PI / 6)][i], 1e-12),
    );
    no(() => twistSteps(90, 1), /between/);
    assert.deepEqual(twistSteps(120, 0.9), { steps: 3, extraBones: 2, each: 40 });
    near(thickness(40), 0.94, 0.001);
    assert.equal(twistSteps(0, 0.9).steps, 1);
    assert.ok(thickness(twistSteps(160, 0.95).each) >= 0.95);
    assert.equal(POSES.length, 8);
    no(() => linearTwist([0, 0, 1], [{ weight: 0.5, degrees: 10 }]), /add up/);
    no(() => linearTwist([0, 0, 1], []), /add up/);
    no(() => linearTwist([0, 0, 1], [{ weight: 1 }]), /add up/);
    no(() => thickness(NaN), /degrees/);
    no(() => twistSteps(90), /between/);
    no(() => twistSteps(undefined, 0.9), /degrees/);
  },

  'game/animation/fewer-keys-with-a-measured-error': ({ between, offBy, keysToKeep }) => {
    const about = (deg) => [0, 0, Math.sin((deg * Math.PI) / 360), Math.cos((deg * Math.PI) / 360)];
    near(offBy(about(0), about(1), 0.9), 0.0157, 0.0002);
    near(
      offBy(
        about(10),
        about(10).map((v) => -v),
        1,
      ),
      0,
      1e-9,
      'the same turn with the signs reversed',
    );
    near(offBy(about(0), about(180), 1), 2, 1e-6);
    between(about(0), about(90), 0.5).forEach((v, i) => near(v, about(45)[i], 1e-9));
    between(
      about(0),
      about(90).map((v) => -v),
      0.5,
    ).forEach((v, i) => near(v, about(45)[i], 1e-9));
    const steady = range(31).map((i) => ({ time: i / 30, turn: about(i * 2) }));
    assert.deepEqual(keysToKeep(steady, 1, 0.0001), [0, 30]);
    assert.deepEqual(keysToKeep(steady, 1, 0.0001, [12]), [0, 12, 30]);
    const wave = range(61).map((i) => ({ time: i / 60, turn: about(20 * Math.sin((i / 60) * 2 * Math.PI)) }));
    const [fine, rough] = [keysToKeep(wave, 0.5, 0.0001), keysToKeep(wave, 0.5, 0.001)];
    assert.ok(fine.length > rough.length && rough.length < 35, `${fine.length} and ${rough.length}`);
    for (const [kept, tolerance] of [
      [fine, 0.0001],
      [rough, 0.001],
    ])
      wave.forEach((k, i) => {
        const b = kept.findIndex((v) => v >= i);
        const [from, to] = [wave[kept[Math.max(0, b - 1)]], wave[kept[b]]];
        const t = to.time === from.time ? 0 : (k.time - from.time) / (to.time - from.time);
        assert.ok(offBy(k.turn, between(from.turn, to.turn, t), 0.5) <= tolerance + 1e-12);
      });
    assert.deepEqual(keysToKeep(wave, 0.5, 9, [50, 9, 20]), [0, 9, 20, 50, 60]);
    between(about(5), about(5.001), 0.5).forEach((v, i) => near(v, about(5.0005)[i], 1e-9));
    near(Math.hypot(...between(about(0), about(150), 0.3)), 1, 1e-12);
    between(about(0), about(180), 1).forEach((v, i) => near(v, about(180)[i], 1e-9));
    no(() => keysToKeep(steady, 0, 0.001), /reach/);
    no(() => keysToKeep([steady[0], { ...steady[1], time: 0 }], 1, 0.001), /rise/);
    no(() => keysToKeep(steady, 1), /tolerance/);
    no(() => keysToKeep(steady, NaN, 0.001), /reach/);
    no(() => keysToKeep([steady[0]], 1, 0.001), /2 keys/);
    no(() => keysToKeep([steady[1], steady[0]], 1, 0.001), /rise/);
    no(() => keysToKeep([steady[0], { time: 1, turn: [0, 0, 0, 0] }], 1, 0.001), /not a turn/);
    no(() => keysToKeep(steady, 1, 0.001, [99]), /protected/);
  },

  'game/generated-models/low-poly-request-within-limits': ({ lowPolyRequest }) => {
    const image = { url: 'https://example.com/crate.png', type: 'image/png', bytes: 9e5, width: 1024, height: 1024 };
    const ask = (more) => lowPolyRequest({ service: 'tripo', budget: 5000, quads: false, pbr: true, image, ...more });
    assert.deepEqual(ask().body, {
      input: image.url,
      model: 'P1-20260311',
      face_limit: 5000,
      texture: true,
      pbr: true,
    });
    assert.equal(ask({ budget: 30000 }).body.model, 'P2-20260801');
    const quads = ask({ budget: 10000, quads: true }).body;
    assert.deepEqual([quads.model, quads.face_limit, quads.quad], ['P2-20260801', 5000, true]);
    no(() => ask({ budget: 60000 }), /no tripo model/);
    const meshy = ask({ service: 'meshy', pbr: false });
    assert.equal(meshy.url, 'https://api.meshy.ai/openapi/v2/image-to-3d');
    assert.deepEqual(
      [meshy.body.ai_model, meshy.body.texture_model, meshy.body.enable_pbr],
      ['meshy-t2.5', 'meshy-n1', undefined],
    );
    const both = ask({ service: 'meshy', quads: true, budget: 30000 }).body;
    assert.deepEqual(
      [both.ai_model, both.target_polycount, both.topology, both.texture_model],
      ['meshy-t3-preview', 15000, 'quad', 'meshy-7'],
    );
    assert.ok(both.target_formats.includes('fbx'));
    no(() => ask({ service: 'meshy', quads: true, budget: 30002 }), /no meshy model/);
    assert.equal(ask({ budget: 50 }).body.face_limit, 50);
    no(() => ask({ budget: 40 }), /no tripo model/);
    assert.ok(ask({ image: { ...image, bytes: 20e6, width: 256, height: 256 } }));
    no(() => ask({ image: { ...image, bytes: 0 } }), /20 MB/);
    no(() => ask({ budget: undefined }), /whole number/);
    no(() => ask({ quads: undefined }), /yes or no/);
    no(() => ask({ image: undefined }), /https/);
    no(() => ask({ image: { ...image, url: 'http://example.com/a.png' } }), /https/);
    no(() => ask({ image: { ...image, bytes: undefined } }), /20 MB/);
    no(() => ask({ image: { ...image, bytes: 21e6 } }), /20 MB/);
    no(() => ask({ image: { ...image, width: undefined } }), /pixels/);
    no(() => ask({ image: { ...image, height: 200 } }), /256/);
    assert.ok(ask({ service: 'meshy', image: { ...image, height: 200 } }));
    no(() => ask({ image: { ...image, type: 'image/gif' } }), /PNG/);
    no(() => ask({ service: 'other' }), /unknown service/);
  },

  'game/generated-models/known-size-and-floor': ({ openGlb, bounds, stand }) => {
    const file = box({ min: [-1, 2, 0], max: [3, 6, 2] });
    const after = (bytes) => bounds(openGlb(bytes).json);
    const same = (made, low, high) => {
      made.low.forEach((v, i) => near(v, low[i], 1e-6, `low ${i}`));
      made.high.forEach((v, i) => near(v, high[i], 1e-6, `high ${i}`));
    };
    const placed = stand(file, 1.8);
    same(after(placed), [-0.9, 0, -0.45], [0.9, 1.8, 0.45]);
    assert.deepEqual([...openGlb(placed).rest], [...openGlb(file).rest]);
    assert.equal(placed.length % 4, 0);
    same(after(stand(file, 1.8, -1)), [-0.45, 0, -0.9], [0.45, 1.8, 0.9]);
    // A front at +X has to look towards +Z after minus one quarter turn: a nose far out on +X.
    const nose = openGlb(stand(box({ min: [0, 0, 0], max: [4, 1, 1] }), 1, -1)).json.nodes.at(-1);
    const [, y, , w] = nose.rotation;
    near(-2 * y * w, 1, 1e-9, 'where +X ends on Z');
    // Node transforms count: scaled by 100 and turned onto its side.
    const lying = box({
      min: [0, 0, 0],
      max: [1, 1, 2],
      node: { scale: [100, 100, 100], rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2] },
    });
    near(after(lying).high[1], 200, 1e-3);
    same(after(stand(lying, 2)), [-0.5, 0, -0.5], [0.5, 2, 0.5]);
    const third = box({
      min: [0, 0, 0],
      max: [1, 2, 3],
      node: { rotation: [0.5, 0.5, 0.5, 0.5], translation: [7, 0, 0] },
    });
    same(after(third), [7, 0, 0], [10, 1, 2]); // x to y, y to z, z to x
    const tenth = box({ min: [0, 0, 0], max: [1, 0, 0], node: { rotation: [0.1, 0.5, 0.7, 0.5], scale: [2, 3, 4] } });
    // Worked out by hand from the quaternion: the first column, times 2.
    same(after(tenth), [-0.96, 0, -0.72], [0, 1.6, 0]);
    assert.ok(stand(file, 1).length < file.length + 300);
    same(after(stand(stand(file, 5), 1.8)), [-0.9, 0, -0.45], [0.9, 1.8, 0.45]);
    for (const h of [0, -1, NaN, undefined, 1e6]) no(() => stand(file, h), /metres/);
    no(() => stand(file, 1, 0.5), /quarter/);
    no(() => stand(box({ min: [0, 1, 0], max: [1, 1, 1] }), 1), /flat/);
    no(() => stand(box({ min: [0, 0, 0], max: [1, 1, 1], extra: { skins: [{ joints: [0] }] } }), 1), /skeleton/);
    no(() => stand(box({ min: [0, 0, 0], max: [1, 1, 1], extra: { scenes: [{ nodes: [] }] } }), 1), /no mesh/);
    no(() => openGlb(file.slice(0, -4)), /cut short/);
    no(() => openGlb(new Uint8Array(30)), /not a GLB/);
  },

  'game/generated-models/rig-service-there-and-back': ({ notReady, nextStep, changedOnTheWay }) => {
    const m = {
      plan: 'biped',
      triangles: 20000,
      bytes: 9e6,
      facing: '+z',
      height: 1.8,
      characters: 1,
      limbsClear: true,
      hasSkeleton: false,
    };
    assert.deepEqual([notReady('tripo', m), notReady('meshy', m)], [[], []]);
    assert.equal(notReady('meshy', {}).length, 8);
    assert.equal(notReady('tripo', {}).length, 7);
    assert.equal(notReady('tripo', { ...m, triangles: 100001 }).length, 1);
    assert.deepEqual(notReady('meshy', { ...m, triangles: 100001 }), []);
    assert.match(notReady('meshy', { ...m, plan: 'avian' })[0], /no skeleton for avian/);
    assert.match(notReady('meshy', { ...m, facing: '+x' })[0], /\+Z/);
    assert.deepEqual(notReady('meshy', { ...m, triangles: 380000, bytes: 400e6 }), []);
    assert.deepEqual(notReady('meshy', { ...m, triangles: 0 }), ['triangles: 1 to 380000']);
    assert.deepEqual(notReady('tripo', { ...m, bytes: 151e6 }), ['file size: up to 150 MB']);
    no(() => notReady('other', m), /unknown/);
    const now = Date.parse('2026-12-30T12:00:00Z');
    const at = (days) => now - days * 86400000;
    const step = (o) => nextStep({ service: 'meshy', ...o }, now);
    assert.equal(step({}), 'order');
    assert.match(step({ sent: true }), /list of tasks/);
    assert.equal(step({ id: 'a', state: 'IN_PROGRESS' }), 'ask again later');
    assert.match(step({ id: 'a', state: 'FAILED' }), /reason/);
    assert.match(step({ id: 'a', state: 'SUCCEEDED', finished: at(2) }), /save the file/);
    assert.match(step({ id: 'a', state: 'SUCCEEDED', finished: at(3) }), /own copy/);
    assert.match(step({ service: 'tripo', id: 'a', state: 'success', finished: at(6) }), /save the file/);
    assert.match(step({ service: 'tripo', id: 'a', state: 'success', finished: at(8) }), /own copy/);
    assert.equal(step({ id: 'a', state: 'SUCCEEDED' }), 'ask for the state');
    assert.equal(step({ id: 'a' }), 'ask for the state');
    assert.equal(step({ id: 'a', state: 'SUCCEEDED', savedFile: 'hero.glb' }), 'done');
    no(() => nextStep({ service: 'meshy' }), /time/);
    const sent = { triangles: 20000, height: 1.8, facing: '+z', materials: 2 };
    const back = { ...sent, triangles: 19900, bones: 65, pointsWithoutBone: 0 };
    assert.deepEqual(changedOnTheWay(sent, back), []);
    assert.deepEqual(changedOnTheWay(sent, { ...back, facing: '+x', height: 180 }), ['height', 'front']);
    assert.deepEqual(changedOnTheWay(sent, { ...back, bones: 0 }), ['no skeleton']);
    assert.equal(changedOnTheWay(sent, {}).length, 6);
    no(() => changedOnTheWay({ ...sent, facing: undefined }, { ...back, facing: undefined }), /before sending/);
    no(() => changedOnTheWay({ ...sent, materials: undefined }, { ...back, materials: undefined }), /before sending/);
  },

  'game/materials/texture-memory-before-painting': ({ textureBytes, fitBudget }) => {
    const bytes = (size, format, more) => textureBytes({ width: size, height: size, format, ...more });
    assert.equal(bytes(4096, 'bc7'), 22369648);
    assert.equal(bytes(4096, 'bc7', { mips: false }), 4096 * 4096);
    assert.equal(bytes(1024, 'bc1', { mips: false }), 524288);
    assert.equal(bytes(1024, 'rgba8', { mips: false }), 4194304);
    near((bytes(3072, 'astc6', { mips: false }) * 8) / 3072 ** 2, 3.56, 0.01);
    near((bytes(1024, 'astc8', { mips: false }) * 8) / 1024 ** 2, 2, 0.001);
    assert.equal(textureBytes({ width: 5, height: 1, format: 'bc7' }), 32 + 16 + 16);
    assert.equal(bytes(64, 'bc7', { layers: 6 }), 6 * bytes(64, 'bc7'));
    near((3 * bytes(2048, 'bc7')) / 1e6, 16.8, 0.05);
    const map = (name, size, screen) => ({ name, width: size, height: size, format: 'bc7', screen });
    const maps = [map('hero', 4096, 2000), map('crate', 4096, 300), map('floor', 2048, 2048)];
    const fit = fitBudget(maps, 30e6);
    assert.equal(fit.fits, true);
    assert.ok(fit.bytes <= 30e6);
    assert.deepEqual(fit.halved, ['hero', 'crate']);
    assert.equal(maps[0].width, 4096); // what was handed in stays as it was
    const never = fitBudget(maps, 1e6);
    assert.equal(never.fits, false);
    assert.ok(never.maps.every((m) => m.width >= m.screen));
    no(() => fitBudget(maps, 0), /budget/);
    no(() => fitBudget([{ ...maps[0], screen: 0 }], 1e6), /screen/);
    no(() => fitBudget(maps), /budget/);
    no(() => fitBudget([{ ...maps[0], screen: undefined }], 1e6), /screen/);
    // Odd sizes go down as mips do, and the rounded size is what the screen is held against.
    const odd = { name: 'wall', width: 1023, height: 511, screen: 128, format: 'rgba8' };
    const wall = fitBudget([odd], 1e6);
    assert.deepEqual([wall.fits, wall.halved, wall.maps[0].width, wall.maps[0].height], [true, ['wall'], 511, 255]);
    assert.equal(wall.bytes, textureBytes({ width: 511, height: 255, format: 'rgba8' }));
    assert.equal(textureBytes(odd) - wall.bytes, 1023 * 511 * 4); // exactly the level that was dropped
    const least = fitBudget([odd], 1);
    assert.deepEqual([least.fits, least.maps[0].width, least.maps[0].height], [false, 255, 127]); // 127 would be under 128
    assert.equal(fitBudget([{ ...odd, screen: 511 }], 1).maps[0].width, 511);
    assert.equal(fitBudget([{ ...odd, screen: 511.5 }], 1).maps[0].width, 1023);
    assert.equal(fitBudget([{ ...odd, width: 511, height: 1023 }], 1).maps[0].height, 255);
    assert.equal(fitBudget([{ ...odd, height: 7, screen: 1 }], 1).maps[0].height, 7); // half of 7 is under 4
    assert.equal(fitBudget([{ ...odd, height: 9, screen: 1 }], 1).maps[0].height, 4);
    no(() => fitBudget([{ ...odd, width: 1022.5 }], 1e6), /whole/);
    no(() => fitBudget([odd], Infinity), /budget/);
    no(() => fitBudget([{ ...odd, screen: Infinity }], 1), /screen/);
    no(() => bytes(1024, 'webp'), /unknown format/);
    no(() => bytes(undefined, 'bc7'), /whole/);
    no(() => bytes(0, 'bc7'), /whole/);
  },

  'game/materials/ktx2-for-each-map': ({ ktxArgs, readKtx2, ktxProblems }) => {
    const file = { width: 1024, height: 1024, alpha: false, input: 'a.png', output: 'a.ktx2' };
    const colour = ktxArgs({ role: 'baseColor', ...file }).join(' ');
    assert.match(colour, /R8G8B8_SRGB --assign-tf srgb --assign-primaries bt709 .*basis-lz/);
    assert.match(colour, /--no-sse/);
    assert.doesNotMatch(colour, /zstd/); // Basis-LZ can't be packed twice
    assert.match(
      ktxArgs({ role: 'normal', ...file }).join(' '),
      /R8G8B8_UNORM --assign-tf linear --assign-primaries none .*uastc.*zstd/,
    );
    assert.match(ktxArgs({ role: 'baseColor', ...file, alpha: true }).join(' '), /R8G8B8A8_SRGB/);
    // A header by hand. check-media.mjs reads files of the real tool.
    const head = ({ codec = 163, primaries = 1, curve = 2, levels = 11, size = 1024 } = {}) => {
      const b = Buffer.alloc(124);
      Buffer.from([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
      for (const [at, v] of [
        [20, size],
        [24, size],
        [40, levels],
        [44, 1],
        [48, 80],
      ])
        b.writeUInt32LE(v, at);
      [codec, primaries, curve].forEach((v, i) => (b[92 + i] = v));
      return new Uint8Array(b);
    };
    assert.deepEqual(ktxProblems(head(), 'baseColor'), []);
    assert.equal(ktxProblems(head(), 'normal').length, 3);
    assert.match(ktxProblems(head({ levels: 1 }), 'baseColor')[0], /levels/);
    assert.match(ktxProblems(head({ curve: 1 }), 'baseColor')[0], /curve is linear/);
    assert.ok(ktxProblems(head({ size: 1022 }), 'baseColor').some((p) => /multiple of 4/.test(p)));
    no(() => readKtx2(new Uint8Array(200)), /not a KTX2/);
    no(() => readKtx2(head().slice(0, 90)), /cut short/);
    no(() => ktxArgs({ role: 'normal', ...file, width: 1022 }), /multiple/);
    no(() => ktxArgs({ role: 'normal', ...file, width: 0 }), /multiple/);
    no(() => ktxArgs({ role: 'normal', ...file, input: '' }), /a file in/);
    no(() => ktxArgs({ role: 'normal', ...file, output: 'a.png' }), /a file in/);
    no(() => ktxArgs({ role: 'normal', ...file, height: undefined }), /multiple/);
    no(() => ktxArgs({ role: 'normal', ...file, alpha: undefined }), /alpha/);
    no(() => ktxArgs({ role: 'gloss', ...file }), /role/);
    no(() => ktxProblems(head(), 'gloss'), /role/);
  },

  'game/materials/base-colour-and-metal-in-range': ({ materialReport, materialProblems, leaning }) => {
    const fill = (n, c) => Uint8Array.from(range(n).flatMap(() => c));
    const metal = (n, v) => new Uint8Array(n).fill(v);
    assert.deepEqual(materialProblems(fill(100, [120, 90, 60, 255]), metal(100, 0)), []);
    assert.deepEqual(materialProblems(fill(100, [250, 220, 160, 255]), metal(100, 255)), []);
    assert.match(materialProblems(fill(100, [5, 5, 5, 255]), metal(100, 0))[0], /too dark/);
    assert.match(materialProblems(fill(100, [255, 255, 255, 255]), metal(100, 0))[0], /snow/);
    assert.match(materialProblems(fill(100, [80, 80, 80, 255]), metal(100, 255))[0], /dark base/);
    assert.match(materialProblems(fill(100, [200, 200, 200, 255]), metal(100, 128))[0], /half metal/);
    const mixed = fill(100, [120, 90, 60, 255]);
    mixed.set([0, 0, 0, 255], 0); // 1 of 100 is allowed
    assert.deepEqual(materialProblems(mixed, metal(100, 0)), []);
    const hidden = fill(100, [120, 90, 60, 255]);
    range(50).forEach((i) => hidden.set([0, 0, 0, 0], i * 4));
    assert.equal(materialReport(hidden, metal(100, 0)).seen, 50);
    assert.deepEqual(materialProblems(hidden, metal(100, 0)), []);
    near(leaning(fill(64, [120, 120, 120, 255]), 8), 0, 1e-12);
    const lit = Uint8Array.from(range(64).flatMap((i) => [0, 80 + (i % 8) * 10, 0, 255]));
    assert.ok(leaning(lit, 8) > 0.1);
    const above = Uint8Array.from(range(64).flatMap((i) => [0, 150 - (i >> 3) * 10, 0, 255]));
    assert.ok(leaning(above, 8) > 0.1);
    near(leaning(Uint8Array.from(range(16).flatMap((i) => [0, i % 4 < 2 ? 188 : 0, 0, 255])), 4), 2, 1e-9);
    near(leaning(Uint8Array.from(range(16).flatMap((i) => [0, i % 4 < 2 ? 188 : 137, 0, 255])), 4), 0.667, 0.01);
    no(() => materialReport(fill(4, [0, 0, 0, 0]), metal(4, 0)), /visible/);
    no(() => materialReport(new Uint8Array(0), metal(0, 0)), /RGBA/);
    no(() => materialReport(fill(4, [1, 1, 1, 255]), metal(3, 0)), /metal value/);
    no(() => materialProblems(mixed, metal(100, 0), NaN), /share/);
    no(() => leaning(lit, 7), /width/);
    no(() => leaning(lit, 2.5), /width/); // would read between the pixels and find it even
    no(() => leaning(lit, -8), /width/);
  },

  'game/materials/leaves-that-keep-their-edges': ({ coverage, keepCoverage, alphaMips }) => {
    const size = 256;
    // Thin leaves: strips of 3 pixels in every 12, with a soft edge.
    const alpha = Float32Array.from(range(size * size), (i) => [0.4, 1, 1, 1, 0.4][(i % size) % 12] ?? 0);
    const mips = alphaMips(alpha, size, 0.5);
    assert.deepEqual(
      mips.map((m) => m.size),
      [256, 128, 64, 32, 16, 8, 4, 2, 1],
    );
    near(mips[0].share, 0.25, 0.01);
    for (const m of mips.filter((x) => x.size >= 64)) near(m.share, mips[0].share, 0.1, `share at ${m.size}`);
    // Without the correction the leaves are gone.
    const plain = mips[0].alpha;
    const third = Float32Array.from(range(32 * 32), (i) => {
      const [x, y] = [(i % 32) * 8, Math.floor(i / 32) * 8];
      return range(64).reduce((s, k) => s + plain[(y + (k >> 3)) * size + x + (k % 8)], 0) / 64;
    });
    assert.ok(coverage(third, 0.5) < mips[0].share / 2);
    // Leaves in all sizes, as on a real picture: here the promise of 0.03 holds.
    let seed = 7;
    const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const leaves = new Float32Array(size * size);
    range(420).forEach(() => {
      const [x, y, r] = [next() * size, next() * size, 1 + next() * 5];
      range(size * size).forEach((i) => {
        const d = Math.hypot((i % size) - x, ((i / size) | 0) - y);
        if (d < r + 1) leaves[i] = Math.max(leaves[i], Math.min(1, r + 1 - d));
      });
    });
    const real = alphaMips(leaves, size, 0.5);
    real.filter((m) => m.size >= 64).forEach((m) => near(m.share, real[0].share, 0.03, `leaves at ${m.size}`));
    const corner = alphaMips([1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0], 4, 0.5);
    assert.deepEqual([...corner[1].alpha.map((a) => +(a > 0.5))], [1, 0, 1, 0]);
    const factor = keepCoverage([0.1, 0.2, 0.3, 0.4], 0.5, 0.5);
    assert.equal(coverage([0.1, 0.2, 0.3, 0.4], 0.5, factor), 0.5);
    assert.ok(factor > 1.6 && factor <= 2.5);
    assert.equal(coverage([0.5, 0.6], 0.5), 0.5);
    assert.equal(alphaMips(new Float32Array(16), 4, 0.5)[1].share, 0);
    assert.equal(alphaMips(new Float32Array(16).fill(1), 4, 0.5)[2].share, 1);
    no(() => alphaMips(alpha, 255, 0.5), /power of two/);
    no(() => alphaMips([0, 0, NaN, 1], 2, 0.5), /between/);
    no(() => alphaMips(new Float32Array(4), 2), /between/);
    no(() => keepCoverage([0.5], 0.5, NaN), /between/);
  },

  'game/lighting/lights-in-real-units': (g) => {
    const { pointCandela, spotCandela, luxAt, evFor, exposure, pictureValue, fromBlender, blenderWatts } = g;
    near(pointCandela(800), 63.66, 0.01);
    near(pointCandela(13), 1.03, 0.01);
    near(luxAt(pointCandela(800), 2), 15.9, 0.1);
    near(spotCandela(800, 90), 2 * pointCandela(800), 1e-6);
    assert.ok(spotCandela(800, 15) > 10 * pointCandela(800));
    near(evFor(81920), 15, 1e-9);
    near(evFor(640), 8, 1e-9);
    near(evFor(80), 5, 1e-9);
    near(exposure(0), 1 / 1.2, 1e-12);
    const card = (lux) => pictureValue({ lux, reflects: 0.18, ev: evFor(lux) });
    near(card(100000), card(500), 1e-9);
    near(card(500), 0.119, 0.001);
    // Measured in Blender 4.0.1 and 5.2.6: check-blender.mjs asks the exporter itself.
    near(fromBlender('POINT', 1).intensity, 54.35141306588226, 1e-9);
    assert.deepEqual(fromBlender('SUN', 1000), { type: 'directional', unit: 'lux', intensity: 683000 });
    near(100000 / 683, 146, 0.5);
    near(blenderWatts(800), 1.17, 0.005);
    near(fromBlender('POINT', blenderWatts(800)).intensity, pointCandela(800), 1e-9);
    assert.ok(pictureValue({ lux: 100, reflects: 1, ev: 5 }) > 0);
    no(() => pictureValue({ lux: 100, reflects: 18, ev: 5 }), /sends back/);
    no(() => spotCandela(800, 0), /opening/);
    no(() => fromBlender('AREA', 5), /left out/);
    for (const bad of [0, -5, NaN, undefined]) {
      no(() => pointCandela(bad), /above 0/);
      no(() => luxAt(10, bad), /above 0/);
      no(() => evFor(bad), /above 0/);
      no(() => fromBlender('SUN', bad), /above 0/);
    }
    no(() => spotCandela(800), /opening/);
    no(() => exposure(undefined), /number/);
    no(() => pictureValue({ lux: 100, ev: 5 }), /sends back/);
  },

  'game/lighting/lightmap-size-before-baking': ({ lightmapPlan, detailFor }) => {
    const thing = (name, area, thinnest, more = {}) => ({ name, area, thinnest, moves: false, ...more });
    const room = [
      thing('floor', 100, 5),
      thing('wall', 60, 0.2, { copies: 4 }),
      thing('cup', 0.05, 0.08),
      thing('door', 4, 0.05, { moves: true }),
      thing('terrain', 4000, 50),
    ];
    const plan = lightmapPlan(room, { detail: 20 });
    assert.deepEqual(plan.probes, ['cup', 'door']);
    assert.deepEqual(
      plan.shares.map((s) => s.name),
      ['terrain', 'wall', 'floor'],
    );
    near(
      plan.shares.reduce((s, x) => s + x.share, 0),
      1,
      1e-9,
    );
    assert.equal(plan.sheets, Math.ceil((4340 * 400) / (2048 ** 2 * 0.7)));
    assert.deepEqual(lightmapPlan(room, { detail: 40 }).tooLarge, ['terrain']);
    near(lightmapPlan(room, { detail: 40 }).bytes / plan.bytes, 4, 0.001);
    const eased = lightmapPlan([...room.slice(0, 4), thing('terrain', 4000, 50, { detail: 2 })], { detail: 40 });
    assert.deepEqual([eased.tooLarge, eased.sheets], [[], 1]);
    near(detailFor(40, 4, 1), 20, 1e-9);
    near(detailFor(40, 1, 4), 40, 1e-9);
    assert.deepEqual(
      lightmapPlan([thing('x', 1, 1)], { detail: 64, sheet: 64, filled: 0.5, bytesPerPixel: 2 }).bytes,
      16384,
    );
    assert.equal(lightmapPlan([thing('x', 1, 1)], { detail: 64, sheet: 64, filled: 1 }).sheets, 1);
    no(() => lightmapPlan([thing('x', 1, 1, { detail: 0 })], { detail: 20 }), /detail/);
    no(() => lightmapPlan(room, {}), /range/);
    no(() => lightmapPlan([thing('x', undefined, 1)], { detail: 20 }), /x: not all/);
    no(() => lightmapPlan([{ name: 'x', area: 1, thinnest: 1 }], { detail: 20 }), /x: not all/);
    no(() => lightmapPlan([thing('x', 1, 1, { copies: 0 })], { detail: 20 }), /copies/);
    no(() => detailFor(40, 0, 1), /above 0/);
  },

  'game/lighting/same-colours-as-in-blender': ({ neutral, pixel, whichView, toLight, CHART }) => {
    neutral([0.5, 0.5, 0.5]).forEach((v) => near(v, 0.46, 1e-12));
    neutral([0.8, 0.2, 0.1]).forEach((v, i) => near(v, [0.76, 0.16, 0.06][i], 1e-12));
    neutral([0.02, 0.02, 0.02]).forEach((v) => near(v, 0.0025, 1e-12));
    assert.ok(Math.max(...neutral([1000, 500, 0])) < 1);
    // No jump where the pressing starts.
    near(neutral([0.8 + 1e-7, 0.2, 0.2])[0], neutral([0.8, 0.2, 0.2])[0], 1e-6);
    assert.deepEqual(pixel([0.5, 0.5, 0.5], 'standard'), [188, 188, 188]);
    assert.deepEqual(pixel([0.25, 0.25, 0.25], 'standard', 1), [188, 188, 188]);
    assert.equal(CHART.length, 11);
    for (const view of ['standard', 'neutral']) assert.equal(whichView(CHART.map((c) => pixel(c, view))), view);
    assert.match(whichView(CHART.map((c) => pixel(c, 'neutral', 0.5))), /another/);
    assert.match(whichView(CHART.map(() => [128, 128, 128])), /another/);
    // The same curve once more, after the shader that Khronos gives beside the text.
    const shader = (c) => {
      const [start, x] = [0.8 - 0.04, Math.min(...c)];
      const off = x < 0.08 ? x - 6.25 * x * x : 0.04;
      const d1 = c.map((v) => v - off);
      const peak = Math.max(...d1);
      if (peak < start) return d1;
      const d = 1 - start;
      const newPeak = 1 - (d * d) / (peak + d - start);
      const g = 1 - 1 / (0.15 * (peak - newPeak) + 1);
      return d1.map((v) => (v * newPeak) / peak + (newPeak - (v * newPeak) / peak) * g);
    };
    for (const c of [...CHART, [3, 1, 0.5], [0.9, 0.9, 0.1]]) neutral(c).forEach((v, i) => near(v, shader(c)[i], 1e-9));
    assert.deepEqual(pixel([0.001, 0.001, 0.001], 'standard'), [3, 3, 3]);
    near(toLight(188 / 255), 0.503, 0.001);
    near(toLight(0.02), 0.02 / 12.92, 1e-9);
    no(() => whichView([]), /patches/);
    no(() => pixel([1, 1, 1], 'aces'), /no such view/);
    no(() => neutral([1, NaN, 0]), /three values/);
    no(() => neutral(undefined), /three values/);
    no(() => pixel([1, 1, 1], 'neutral', NaN), /stops/);
  },

  'game/visual-checks/turntable-pictures-compared': ({ compareTiles, limitFrom, verdict }) => {
    const [w, h] = [100, 70]; // not a multiple of the tile
    const a = new Uint8Array(w * h * 3).fill(100);
    const b = a.slice();
    for (let y = 40; y < 48; y++) for (let x = 84; x < 92; x++) b.fill(200, (y * w + x) * 3, (y * w + x) * 3 + 3);
    const d = compareTiles(a, b, w, h);
    assert.deepEqual([d.worst.x, d.worst.y], [80, 32]);
    near(d.worst.off, (100 * 64) / 256, 1e-9);
    assert.ok(d.average < 1);
    assert.equal(compareTiles(a, a, w, h).worst.off, 0);
    assert.equal(limitFrom([0.1, 0.2, 0.1]), 1);
    near(limitFrom([1, 2, 1.5]), 6, 1e-9);
    assert.deepEqual(verdict([compareTiles(a, a, w, h)], 1), { state: 'same' });
    assert.deepEqual(
      verdict([compareTiles(a, a, w, h), d], 1).look.map((l) => l.side),
      [1],
    );
    // What was not compared never counts as the same.
    for (const s of [{ worst: { off: NaN } }, { worst: { off: -1 } }, { worst: { off: '0' } }, { worst: {} }, {}, null])
      no(() => verdict([d, s], 1), /not compared/);
    no(() => verdict(Object.assign([], { length: 8 }), 1), /not compared/); // eight holes
    for (const limit of [NaN, Infinity, 0, -1, '2', 255]) no(() => verdict([d], limit), /no limit/);
    const [black, white] = [new Uint8Array(48), new Uint8Array(48).fill(255)];
    assert.equal(verdict([compareTiles(black, white, 4, 4)], 2).state, 'look');
    for (const size of [
      [-4, -4],
      [-4, 4],
      [4, -4],
      [0, 4],
      [2.5, 6.4],
      [NaN, 4],
      [Infinity, 4],
      ['4', 4],
      [4, 4, -16],
      [4, 4, 4.5],
      [4, 4, 3],
      [4, 4, NaN],
      [4, 4, Infinity],
    ])
      no(() => compareTiles(black, white, ...size), /whole pixels/);
    no(() => compareTiles(black, white.slice(3), 4, 4), /same size/);
    no(() => compareTiles([...black].fill(NaN), white, 4, 4), /RGB bytes/);
    no(() => compareTiles(black, new Float32Array(48), 4, 4), /RGB bytes/);
    no(() => compareTiles(a, b.slice(3), w, h), /same size/);
    no(() => compareTiles(a, b, w), /whole pixels/);
    no(() => limitFrom([1]), /3 pairs/);
    no(() => limitFrom([1, 2, NaN]), /3 pairs/);
    no(() => limitFrom([1, 2, -1]), /3 pairs/);
    no(() => verdict([], 1), /no pictures/);
    no(() => verdict([d]), /no limit/);
  },

  'game/visual-checks/blender-jobs-that-fail-loudly': ({ blenderArgs, judge }) => {
    const args = blenderArgs({ script: 'job.py', file: 'crate.blend', args: ['out.glb'] });
    assert.ok(args.indexOf('--python-exit-code') < args.indexOf('--python'));
    assert.ok(args.indexOf('crate.blend') < args.indexOf('--python'));
    assert.deepEqual(args.slice(-2), ['--', 'out.glb']);
    assert.ok(!blenderArgs({ script: 'job.py' }).includes(undefined));
    no(() => blenderArgs({ script: 'job.sh' }), /\.py/);
    no(() => blenderArgs({}), /\.py/);
    no(() => blenderArgs({ script: 'job.py', args: [undefined] }), /strings/);
    const there = () => 10;
    const good = { status: 0, stdout: 'x\r\nJOB-DONE {"meshes":1}\r\nBlender quit\r\n' };
    assert.deepEqual(judge(good, ['out.glb'], there), { ok: true, report: { meshes: 1 } });
    assert.match(judge({ ...good, status: 1 }, ['o'], there).why, /ended with 1/);
    assert.match(judge({ ...good, status: null, signal: 'SIGKILL' }, ['o'], there).why, /SIGKILL/);
    assert.match(judge({ status: 0, stdout: 'Blender quit' }, ['o'], there).why, /last line/);
    assert.match(judge({ status: 0, stdout: 'JOB-DONE {"a":' }, ['o'], there).why, /broken/);
    assert.match(judge(good, ['o'], () => null).why, /missing/);
    assert.match(judge(good, ['o'], () => 0).why, /empty/);
    assert.match(judge({ error: { code: 'ENOENT' } }, ['o'], there).why, /ENOENT/);
    assert.equal(judge({}, ['o'], there).ok, false);
    no(() => judge(good, [], there), /name the files/);
  },

  'custom/media-production/image-sequences-that-resume': ({ pngState, sequenceState, frameList, filmArgs }) => {
    const png = (width = 640, height = 360) => {
      const b = Buffer.alloc(57);
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(b);
      b.writeUInt32BE(width, 16);
      b.writeUInt32BE(height, 20);
      b.write('IEND', 49);
      return new Uint8Array(b);
    };
    const set = (from, to) =>
      new Map(range(to - from + 1).map((i) => [`shot_${String(from + i).padStart(4, '0')}.png`, png()]));
    const job = { name: 'shot', first: 1, last: 10 };
    assert.deepEqual(pngState(png()), { whole: true, width: 640, height: 360 });
    assert.equal(sequenceState(set(1, 10), job).ready, true);
    const broken = set(1, 10);
    broken.delete('shot_0003.png');
    broken.set('shot_0004.png', png().slice(0, 50));
    broken.set('shot_0005.png', new Uint8Array(0));
    broken.set('shot_0009.png', new Uint8Array(57));
    const state = sequenceState(broken, job);
    assert.deepEqual([state.render, state.ready], [[3, 4, 5, 9], false]);
    assert.equal(frameList(state.render), '3..5,9');
    assert.equal(frameList([7]), '7');
    assert.deepEqual(sequenceState(set(1, 12), job).extra, ['shot_0011.png', 'shot_0012.png']);
    assert.equal(sequenceState(set(1, 12), job).ready, false);
    const small = set(1, 10).set('shot_0006.png', png(320, 180));
    assert.deepEqual(
      [sequenceState(small, job).sizes, sequenceState(small, job).ready],
      [['640x360', '320x180'], false],
    );
    no(() => sequenceState(set(1, 2), { name: 'shot', first: 1 }), /last frame/);
    const end = set(0, 10);
    end.delete('shot_0010.png');
    assert.deepEqual(sequenceState(end, { name: 'shot', first: 0, last: 10 }).render, [10]);
    no(() => sequenceState(end, { name: 'shot', first: -1, last: 10 }), /first and last/);
    const film = { pattern: 'shot_%04d.png', first: 1, fps: 24, output: 'shot.mp4' };
    const args = filmArgs({ ready: true }, film);
    assert.ok(args.indexOf('-framerate') < args.indexOf('-i') && args.indexOf('-start_number') < args.indexOf('-i'));
    no(() => filmArgs(state, film), /not complete/);
    no(() => filmArgs(undefined, film), /not complete/);
    no(() => filmArgs({ ready: true }, { ...film, fps: undefined }), /frame rate/);
    no(() => filmArgs({ ready: true }, { ...film, fps: 0 }), /frame rate/);
    no(() => filmArgs({ ready: true }, { ...film, pattern: 'shot.png' }), /pattern/);
    no(() => filmArgs({ ready: true }, { ...film, output: undefined }), /mp4/);
  },

  'custom/media-production/description-that-fits-the-gaps': ({ cueTimes, gaps, placeDescriptions }) => {
    const vtt =
      'WEBVTT\n\n00:01.000 --> 00:04.000\nHello\n\n2\n00:00:10.000 --> 00:00:12.500 line:0\nNow I click here\n\n00:13.000 --> 00:15.000\nDone\n';
    const cues = cueTimes(vtt);
    assert.deepEqual(cues, [
      { from: 1, to: 4 },
      { from: 10, to: 12.5 },
      { from: 13, to: 15 },
    ]);
    const free = gaps(cues, 30);
    assert.deepEqual(
      free.map((g) => [g.from, +g.to.toFixed(3)]),
      [
        [4.2, 9.8],
        [15.2, 29.8],
      ],
    );
    // Two people at once: the longer one counts.
    assert.deepEqual(
      gaps(
        [
          { from: 0, to: 10 },
          { from: 1, to: 2 },
        ],
        11,
      ),
      [],
    );
    const [one, two, three] = placeDescriptions(
      [
        { at: 5, until: 10, text: 'The settings page opens with six rows' },
        { at: 11, until: 14, text: 'A red line marks the wrong port' },
        { at: 16, until: 20, text: 'The list is empty' },
      ],
      free,
    );
    assert.deepEqual([one.state, two.state, three.state], ['fits', 'no room', 'fits']);
    near(one.to - one.from, 7 / 2.5, 1e-9);
    assert.ok(one.from >= 4.2 && one.to <= 9.8);
    assert.equal(two.fits, 2); // 0.8 s are left before the voice starts
    const twice = placeDescriptions(
      range(2).map(() => ({ at: 4, until: 10, text: 'one two three four five six seven eight' })),
      free,
    );
    assert.equal(twice[0].state, 'fits');
    assert.equal(twice[1].state, 'no room'); // the first one took the place
    assert.ok(twice[1].fits > 0 && twice[1].fits < 8);
    assert.deepEqual(cueTimes('WEBVTT\n\n01:02:03.500 --> 01:02:04.000\nb\n\n00:01.000 --> 00:02.000\na'), [
      { from: 1, to: 2 },
      { from: 3723.5, to: 3724 },
    ]);
    assert.equal(gaps([{ from: 0, to: 10.4 }], 10).length, 0); // half a second over the end is let through
    // Up to 2 s early, and it may fill its span to the last moment.
    const early = placeDescriptions(
      [{ at: 8, until: 9, text: 'one two three four five' }],
      [{ from: 0, to: 20 }],
      2.5,
    )[0];
    assert.deepEqual([early.state, early.from, early.to], ['fits', 6, 8]);
    assert.equal(
      placeDescriptions([{ at: 0, until: 2, text: 'one two three four five' }], [{ from: 0, to: 20 }], 2.5)[0].state,
      'fits',
    );
    no(() => placeDescriptions([], free, 9), /words a second/);
    no(() => placeDescriptions([], free, 0.1), /words a second/);
    no(() => cueTimes('1\n00:01.000 --> 00:02.000\nx'), /WebVTT/);
    no(() => cueTimes('WEBVTT\n\n00:05.000 --> 00:02.000\nx'), /before it starts/);
    no(() => cueTimes('WEBVTT\n\n5 --> 9\nx'), /not a time/);
    no(() => gaps(cues), /length/);
    no(() => gaps(cues, 5), /length/);
    no(() => placeDescriptions([{ at: 1, until: 2, text: ' ' }], free), /words/);
    no(() => placeDescriptions([{ at: 1, text: 'x' }], free), /span/);
    no(() => placeDescriptions([], free, NaN), /words a second/);
  },

  'custom/media-production/flashing-counted-in-frames': ({ countFlashes }) => {
    const cells = 64;
    const frame = (v, share = 1) => Uint8Array.from(range(cells * 3), (i) => (i / 3 < cells * share ? v : 128));
    const strobe = (perSecond, fps, seconds, [dark, bright] = [0, 255], share = 1) =>
      range(fps * seconds).map((n) => frame(Math.floor((n * perSecond * 2) / fps) % 2 ? bright : dark, share));
    assert.equal(countFlashes(strobe(5, 30, 2), 30).stop, true);
    assert.equal(countFlashes(strobe(2, 30, 3), 30).stop, false);
    assert.equal(countFlashes(strobe(3, 30, 3), 30).stop, false);
    assert.equal(countFlashes(strobe(3, 30, 3), 30).analyse, true);
    assert.equal(countFlashes(strobe(4, 60, 2), 60).stop, true);
    assert.equal(countFlashes(strobe(5, 30, 2, [120, 135]), 30).flashes, 0); // weak
    assert.equal(countFlashes(strobe(5, 30, 2, [235, 255]), 30).flashes, 0); // both light
    assert.equal(countFlashes(strobe(5, 30, 2, [0, 255], 0.2), 30).flashes, 0); // small
    assert.equal(countFlashes(strobe(5, 30, 2, [0, 255], 0.3), 30).stop, true);
    // A slow swell counts once each way, however many frames it takes.
    const swell = range(60).map((n) => frame(Math.round(127 - 127 * Math.cos((n / 30) * 2 * Math.PI))));
    assert.ok(countFlashes(swell, 30).flashes <= 1.5);
    // Quick flicker on a rising ramp is found too.
    const cuts = range(60).map((n) => frame(n % 8 < 4 ? 20 : 220));
    assert.equal(countFlashes(cuts, 30).stop, true);
    const late = [...range(90).map(() => frame(0)), ...strobe(5, 30, 1)];
    assert.equal(countFlashes(late, 30).second, 93 / 30); // the first change after 3 dark seconds and 3 dark frames
    const redFrames = range(30).map((n) =>
      Uint8Array.from(range(cells * 3), (i) => (i % 3 === 0 && n % 15 < 8 ? 255 : 0)),
    );
    assert.equal(countFlashes(redFrames, 30).analyse, true);
    const tint = (c) =>
      range(60).map((n) => Uint8Array.from(range(cells * 3), (i) => (i % 3 === c && n % 6 < 3 ? 255 : 0)));
    assert.equal(countFlashes(tint(1), 30).stop, true); // green carries most of the light
    assert.equal(countFlashes(tint(1), 30).red, 0);
    assert.equal(countFlashes(tint(2), 30).flashes, 0); // blue against black is 7 %
    assert.equal(countFlashes(tint(0), 30).red, 1);
    // Parts in their own rhythm, on pictures of 64 x 36. parts says which part a cell belongs to, late how many frames
    // each part runs behind.
    const [wide, tall] = [64, 36];
    const film = (count, half, part, late, [dark, bright] = [0, 255]) =>
      range(count).map((n) => {
        const f = new Uint8Array(wide * tall * 3);
        range(wide * tall).forEach((c) => {
          const p = part(c % wide, Math.floor(c / wide));
          f.fill(p === null || Math.floor((n + late(p)) / half) % 2 === 0 ? dark : bright, c * 3, c * 3 + 3);
        });
        return f;
      });
    const sides = (x) => (x < 32 ? 0 : 1);
    const judge = (frames, fps = 30) => {
      const { flashes, stop, analyse } = countFlashes(frames, fps);
      return { flashes, stop, analyse };
    };
    const reported = range(30).map((i) =>
      Uint8Array.from(range(wide * tall * 3), (j) => ((Math.floor(i / 3) + (j % 192 < 96 ? 1 : 0)) % 2) * 255),
    );
    const against = judge(reported); // nine changes in the 30 frames
    assert.deepEqual(against, { flashes: 4.5, stop: true, analyse: true });
    // The same rhythm in both halves, at every distance from each other.
    for (const late of range(6)) assert.equal(judge(film(60, 3, sides, (p) => p * late)).stop, true, `${late} late`);
    // Slow halves in opposite rhythm are as safe as slow ones together, not twice as many.
    assert.deepEqual(judge(film(90, 8, sides, (p) => p * 8)), { flashes: 2, stop: false, analyse: false });
    assert.equal(judge(film(90, 5, sides, (p) => p * 5)).stop, false); // three a second is allowed, and looked at
    assert.equal(judge(film(90, 5, sides, (p) => p * 5)).analyse, true);
    // A wave in ten strips: never a quarter in one frame, but each place flashes 5 times a second.
    assert.equal(
      judge(
        film(
          60,
          3,
          (x) => Math.floor(x / 6.4),
          (p) => p,
        ),
      ).stop,
      true,
    );
    // Four quarters lit in turn: each seldom, the picture ten times a second.
    const turn = range(60).map((n) => {
      const f = new Uint8Array(wide * tall * 3);
      range(wide * tall).forEach((c) => {
        const quarter = (c % wide < 32 ? 0 : 1) + (c < (wide * tall) / 2 ? 0 : 2);
        if (quarter === Math.floor(n / 3) % 4) f.fill(255, c * 3, c * 3 + 3);
      });
      return f;
    });
    assert.equal(judge(turn).stop, true);
    // Two halves that overlap: seen as one slow flash, so at least somebody has to look.
    const overlap = judge(film(60, 8, sides, (p) => p * 4));
    assert.deepEqual([overlap.stop, overlap.analyse], [false, true]);
    const none = { flashes: 0, stop: false, analyse: false };
    assert.deepEqual(judge(film(60, 60, sides, (p) => p * 60)), none); // black beside white, standing still
    assert.deepEqual(judge(film(60, 3, sides, (p) => p * 3, [120, 135])), none); // opposite and weak
    assert.deepEqual(
      judge(
        film(
          60,
          3,
          (x) => (x < 6 ? 0 : x < 12 ? 1 : null),
          (p) => p * 3,
        ),
      ),
      none,
    ); // opposite and small
    assert.deepEqual(judge([frame(0), ...range(60).map(() => frame(255))]), {
      flashes: 0.5,
      stop: false,
      analyse: false,
    });
    // A slow glow over the whole range counts like any other change.
    const glow = (seconds) =>
      range(90).map((n) => frame(Math.round(127.5 - 127.5 * Math.cos((n / 30 / seconds) * 2 * Math.PI))));
    assert.ok(judge(glow(1)).flashes >= 1);
    assert.equal(judge(glow(0.25)).stop, true);
    // Dark red against black is under 10 %, and still a case for a look. A red picture that stays isn't.
    const reds = (now) =>
      range(60).map((n) => Uint8Array.from(range(cells * 3), (i) => (i % 3 === 0 && now(n) ? 140 : 0)));
    assert.deepEqual(judge(reds((n) => n % 6 < 3)), { flashes: 0, stop: false, analyse: true });
    assert.deepEqual(judge(reds(() => true)), none);
    assert.deepEqual(judge(reds((n) => n > 20)), none);
    // Values that are no bytes would all count as black.
    no(() => countFlashes([new Float32Array(192), new Float32Array(192).fill(1)], 30), /bytes/);
    no(() => countFlashes([range(192), range(192)], 30), /bytes/);
    // The window is one second at rates that aren't whole.
    assert.equal(judge(strobe(3, 30, 3), 29.97).stop, false);
    // A quarter of the picture is enough, to the cell.
    assert.equal(countFlashes(strobe(5, 30, 2, [0, 255], 0.25), 30).stop, true);
    no(() => countFlashes(strobe(5, 30, 1)), /frame rate/);
    no(() => countFlashes(strobe(5, 30, 1), 5), /frame rate/);
    no(() => countFlashes(strobe(5, 30, 1), 500), /frame rate/);
    no(() => countFlashes([], 30), /2 RGB/);
    no(() => countFlashes([frame(0)], 30), /2 RGB/);
    no(() => countFlashes([new Uint8Array(4), new Uint8Array(4)], 30), /2 RGB/);
    no(() => countFlashes([frame(0), frame(0).slice(3)], 30), /another size/);
    no(() => countFlashes(strobe(5, 30, 1), 30, 0), /share/);
  },

  'custom/media-production/transcript-and-player-for-everyone': ({ readCaptions, transcriptHtml, playerProblems }) => {
    const vtt =
      'WEBVTT - demo\n\nNOTE made up\n\n1\n00:01.000 --> 00:03.000\n<v Mia>Open the <b>settings</b>.\n\n00:03.000 --> 00:05.000\nThen pick a &lt;port&gt;.\n\n01:01:05.500 --> 01:01:07.000\n<v.loud Ben Lee>R&amp;D says &quot;no&quot;</v>\n';
    const lines = readCaptions(vtt);
    assert.deepEqual(lines.slice(0, 2), [
      { at: 1, who: 'Mia', text: 'Open the settings.' },
      { at: 3, who: null, text: 'Then pick a <port>.' },
    ]);
    assert.deepEqual([lines[2].at, lines[2].who], [3665.5, 'Ben Lee']);
    assert.equal(readCaptions(vtt.replaceAll('\n', '\r\n')).length, 3);
    const html = transcriptHtml(lines, [{ at: 6, text: 'A list <script> with 3 rows' }]);
    assert.equal(html.split('\n').length, 3);
    assert.match(html, /<strong>Mia:<\/strong> Open the settings\. Then pick a &#60;port&#62;\./);
    assert.match(html, /<em>\[A list &#60;script&#62; with 3 rows\]<\/em>/);
    assert.match(html, /data-at="3665.5">61:05</);
    assert.match(transcriptHtml(lines, [{ at: 0, text: 'A title' }]).split('\n')[0], /A title/);
    assert.doesNotMatch(html, /<script|<port/);
    no(() => transcriptHtml(lines, []), /why nothing/);
    no(() => transcriptHtml(lines), /what is seen/);
    no(() => transcriptHtml(lines, [{ at: 1, text: ' ' }]), /words/);
    assert.ok(transcriptHtml(lines, [], 'one person talks'));
    no(() => readCaptions('hello'), /not a WebVTT/);
    no(() => readCaptions('WEBVTT\n\n'), /no captions/);
    const good = {
      controls: true,
      seconds: 60,
      speech: true,
      transcript: true,
      tracks: [{ kind: 'captions', srclang: 'en', label: 'English' }],
    };
    assert.deepEqual(playerProblems(good), []);
    assert.deepEqual(playerProblems({ seconds: 20, speech: false, autoplay: true, muted: true, loop: true }), [
      'nothing to stop it with',
      'moves without end',
    ]);
    assert.deepEqual(playerProblems({ ...good, autoplay: true }), ['starts with sound']);
    assert.deepEqual(playerProblems({ ...good, tracks: [{ kind: 'subtitles' }] }), ['speech without captions']);
    assert.deepEqual(playerProblems({ ...good, tracks: [{ kind: 'captions', srclang: 'en' }] }).length, 1);
    assert.deepEqual(playerProblems({ ...good, transcript: undefined }), ['no transcript beside it']);
    no(() => playerProblems({ controls: true, seconds: 5 }), /anyone speaks/);
    no(() => playerProblems(undefined), /length/);
    no(() => playerProblems({ ...good, seconds: 0 }), /length/);
  },
};
