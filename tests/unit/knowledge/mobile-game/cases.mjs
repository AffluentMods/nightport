// What the JavaScript of each guide has to do. ../../knowledge-examples.test.ts takes the code out of the pack and hands it to these.
// Made-up data only: no phone, no controller, no store, no network. Each case also feeds in what must be refused.
import assert from 'node:assert/strict';

const eq = assert.deepEqual;
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what ?? 'value'}: ${a}, wanted ${b}`);
const range = (n) => Array.from({ length: n }, (_, i) => i);
const no = (f, like) => assert.throws(f, like);
/** Numbers from 0 to 1 that are the same in every run. */
const dice = (seed) => () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const orders = (list) =>
  list.length < 2 ? [list] : list.flatMap((x, i) => orders(list.toSpliced(i, 1)).map((rest) => [x, ...rest]));

export const CASES = {
  'mobile-game/input-latency/touch-to-photon': ({ whereItWaits, waiting, startAt }) => {
    const touch = (at, queue) => ({
      touched: at,
      read: at + 4,
      simulated: at + 9,
      sent: at + 12,
      drawn: at + 20,
      shown: at + 20 + queue,
    });
    const found = whereItWaits([...range(99).map((i) => touch(i * 100, 40)), touch(9900, 90), { touched: 1, read: 2 }]);
    eq([found.p50, found.p95, found.longest, found.dropped], [60, 60, 'drawn to shown', 1]);
    eq(found.gaps[0], { gap: 'touched to read', p50: 4, p95: 4 });
    // A time that runs backwards comes from another clock: not counted.
    assert.equal(whereItWaits([touch(0, 40), { ...touch(100, 40), read: 50 }]).dropped, 1);
    no(() => whereItWaits([{ touched: 1 }]), /no touch/);
    const frames = (late) => range(100).map((i) => ({ sent: i * 16, shown: i * 16 + late }));
    assert.equal(waiting(frames(10)), 0);
    near(waiting(frames(20)), 1, 0.02);
    near(waiting(frames(40)), 2, 0.04);
    assert.equal(waiting([]), 0);
    assert.equal(startAt(0, 16, [5, 6, 5]), 8);
    assert.equal(startAt(10, 16, [5, 6, 5]), 10);
    assert.equal(startAt(3, 16, []), 3);
  },

  'mobile-game/touch-controls/one-owner-per-finger': ({ makeFingers }) => {
    const fire = { id: 'fire', hit: (x) => x > 900 };
    const jump = { id: 'jump', hit: (x) => x > 800 };
    const hand = () => makeFingers([fire, jump]);
    for (const order of orders([1, 2, 3, 4])) {
      const f = hand();
      const seen = [...f.down(1, 950, 0), ...f.down(2, 850, 0), ...f.down(3, 100, 100), ...f.down(4, 300, 100)];
      eq(
        seen.map((e) => `${e.type} ${e.on}`),
        ['press fire', 'press jump'],
      );
      const ends = order.flatMap((id) => f.up(id));
      eq(ends.map((e) => `${e.type} ${e.on}`).sort(), ['release fire', 'release jump']); // and no tap
      assert.equal(f.held(), 0);
    }
    const f = hand();
    f.down(1, 100, 100);
    eq(f.move(1, 105, 100), []);
    eq(f.up(1), [{ type: 'tap', x: 100, y: 100 }]);
    f.down(1, 100, 100);
    eq(f.move(1, 130, 100), [{ type: 'drag', dx: 0, dy: 0 }]);
    eq(f.move(1, 135, 98), [{ type: 'drag', dx: 5, dy: -2 }]);
    f.down(2, 335, 98);
    eq(f.move(2, 535, 98), [{ type: 'pinch', zoom: 2, dx: 100, dy: 0 }]);
    eq(f.up(1), []);
    // The finger that stays drags from where it is: no jump.
    eq(f.move(2, 536, 98), [{ type: 'drag', dx: 1, dy: 0 }]);
    eq(f.move(2, 540, 98), [{ type: 'drag', dx: 4, dy: 0 }]);
    eq(f.up(2), []);
    f.down(1, 100, 100);
    f.down(2, 100, 300);
    eq(f.move(2, 100, 400), [{ type: 'pinch', zoom: 1.5, dx: 0, dy: 50 }]);
    f.cancel();
    // Two fingers nearly on each other don't zoom, and a third one in the world does nothing.
    f.down(1, 100, 100);
    f.down(2, 101, 100);
    assert.equal(f.move(2, 300, 100)[0].zoom, 1);
    f.down(3, 200, 200);
    eq([...f.move(3, 400, 400), ...f.up(3)], []);
    f.cancel();
    // A finger that slides off its button keeps it. Taken away is not let go.
    f.down(7, 950, 0);
    eq(f.move(7, 10, 10), [{ type: 'slide', on: 'fire', x: 10, y: 10 }]);
    eq(f.cancel(7), [{ type: 'cancel', on: 'fire' }]);
    f.down(8, 100, 100);
    eq(f.cancel(8), []);
    // The end of a finger never came, and its id is used again.
    f.down(9, 950, 0);
    eq(f.down(9, 850, 0), [
      { type: 'cancel', on: 'fire' },
      { type: 'press', on: 'jump' },
    ]);
    f.cancel();
    assert.equal(f.held(), 0);
    eq([...f.up(99), ...f.move(99, 1, 1), ...f.cancel(99)], []);
  },

  'mobile-game/frame-pacing/a-rate-the-screen-can-show': ({ evenRates, pickRate, evenness, stepFor }) => {
    eq(evenRates([60], 20), [60, 30, 20]);
    eq(evenRates([60, 90]), [90, 60, 45, 30]);
    eq(evenRates([60, 90, 120]), [120, 90, 60, 45, 40, 30]);
    eq(pickRate([60, 120], 18), { rate: 40, fits: true, screens: [120] });
    eq(pickRate([60], 18), { rate: 30, fits: true, screens: [60] });
    eq(pickRate([60, 120], 5, { wish: 60 }), { rate: 60, fits: true, screens: [60, 120] });
    eq(pickRate([60], 40), { rate: 30, fits: false, screens: [60] });
    no(() => pickRate([60], 5, { wish: 20 }), /no rate/);
    const screen = (hz, game) => range(400).map((i) => (Math.ceil((i * hz) / game - 1e-9) * 1000) / hz);
    assert.equal(evenness(screen(60, 30), 30).off, 0);
    assert.ok(evenness(screen(60, 45), 45).off > 0.3); // 45 on a 60 Hz screen is judder
    near(evenness(screen(60, 45), 45).longest, 33.3, 0.1);
    near(stepFor(1016, 1000), 0.016, 1e-9);
    assert.equal(stepFor(90000, 1000), 0.1);
    assert.equal(stepFor(990, 1000), 0);
  },

  'mobile-game/gpu-cost/bytes-per-frame': ({ passBytes, frameTraffic, waste, fill }) => {
    const size = { width: 2220, height: 1080 };
    const color = { name: 'color', bytes: 4, load: 'clear', store: true, shown: true };
    const depth = { name: 'depth', bytes: 4, load: 'clear', store: false };
    const good = { name: 'main', ...size, targets: [color, depth] };
    eq(passBytes(good), { read: 0, write: 2220 * 1080 * 4 });
    // The size of what the Khronos sample measured: near 600 and 555 MiB a second.
    const more = (t) =>
      ((frameTraffic([{ ...good, targets: t }], 60).gb - frameTraffic([good], 60).gb) * 1e9) / 2 ** 20;
    near(more([{ ...color, load: 'load' }, depth]), 577, 30);
    near(more([color, { ...depth, store: true }]), 555, 30);
    eq(waste([good]), []);
    eq(waste([{ ...good, targets: [color, { ...depth, store: true }] }]), [
      'main: depth is stored, but nobody uses it',
    ]);
    eq(waste([{ ...good, targets: [{ ...color, load: 'load' }, depth] }]), [
      'main: color is loaded, but nobody kept it',
    ]);
    const hud = { name: 'hud', ...size, targets: [{ ...color, load: 'load' }] };
    eq(waste([good, hud]), []);
    const sampled = { name: 'blur', ...size, uses: ['depth'], targets: [color] };
    eq(waste([{ ...good, targets: [color, { ...depth, store: true }] }, sampled]), []);
    eq(waste([{ ...good, targets: [{ ...color, samples: 4 }] }]), ['main: color keeps all samples, resolve it']);
    assert.equal(passBytes({ ...good, targets: [{ ...color, samples: 4 }] }).write, 2220 * 1080 * 16);
    const kept = { ...good, targets: [color, { ...depth, store: true }] };
    const other = {
      name: 'map',
      ...size,
      targets: [
        { ...color, name: 'map', load: 'none' },
        { ...depth, load: 'clear' },
      ],
    };
    eq(waste([kept, other]), ['main: depth is stored, but nobody uses it']);
    const read = frameTraffic([{ ...good, reads: [{ width: 1000, height: 1000, bytes: 4 }] }], 60);
    near(read.gb - frameTraffic([good], 60).gb, 0.24, 1e-9);
    no(() => passBytes({ ...size, targets: [{ ...color, load: 'keep' }] }), /load is not keep/);
    assert.equal(fill({ width: 100, height: 10, fps: 60, layers: 2, scale: 0.5 }), 30000);
  },

  'mobile-game/texture-streaming/what-stays-in-memory': ({ planResidency, uploads, mayReveal }) => {
    const sizes = [1024, 256, 64, 16];
    const t = (id, o) => ({ id, sizes, want: 0, seen: 0, now: 3, ...o });
    const bytes = (list, plan) => list.reduce((n, x) => n + x.sizes[plan.get(x.id)], 0);
    const roomy = planResidency([t('a'), t('b')], { budget: 5000 });
    eq([...roomy.plan.values(), roomy.used, roomy.short.length], [0, 0, 2048, 0]);
    // What is seen comes first. What isn't keeps what it had, the latest first.
    const mixed = [t('old', { seen: 60, now: 0 }), t('late', { seen: 2, now: 0 }), t('here')];
    const plan = planResidency(mixed, { budget: 2100 }).plan;
    eq([plan.get('here'), plan.get('late'), plan.get('old')], [0, 0, 3]);
    assert.equal(planResidency([t('u', { seen: 9, now: 2 })], { budget: 9999 }).plan.get('u'), 2);
    const tight = planResidency([t('a')], { budget: 100, fixed: 90 });
    eq([tight.fits, tight.short], [false, ['a']]);
    eq(planResidency([t('a')], { budget: 154, fixed: 90 }).plan.get('a'), 2);
    assert.equal(planResidency([t('a', { seen: 5 })], { budget: 9999, floor: 2 }).plan.get('a'), 2);
    const roll = dice(7);
    for (let i = 0; i < 1000; i++) {
      const list = range(1 + Math.floor(roll() * 12)).map((n) =>
        t(`t${n}`, { want: Math.floor(roll() * 4), now: Math.floor(roll() * 4), seen: roll() < 0.5 ? 0 : roll() * 90 }),
      );
      const fixed = Math.floor(roll() * 500);
      const budget = Math.floor(roll() * 9000);
      const out = planResidency(list, { budget, fixed });
      assert.equal(out.used, fixed + bytes(list, out.plan));
      assert.equal(out.fits, out.used <= budget);
      for (const x of list) if (out.fits && !x.seen) assert.ok(out.plan.get(x.id) >= x.want);
    }
    const p = (id, b) => ({ id, bytes: b });
    for (const o of [{}, { budget: NaN }, { budget: 99, fixed: null }, { budget: 99, floor: 0 }])
      no(() => planResidency([t('a')], o), /missing/);
    for (const o of [
      { want: -1 },
      { want: undefined },
      { now: 0.5 },
      { sizes: [] },
      { sizes: [9, NaN] },
      { seen: null },
    ])
      no(() => planResidency([t('a', o)], { budget: 9999 }), /missing/);
    no(() => uploads([p('a', 4)], undefined), /missing/);
    no(() => uploads([p('a', undefined)], 10), /missing/);
    eq(uploads([p('a', 4), p('b', 4), p('c', 50), p('d', 4)], 10), [['a', 'b'], ['c'], ['d']]);
    eq(uploads([], 10), []);
    const spot = (ready, want, close) => ({ ready, want, near: close });
    assert.equal(mayReveal([spot(1, 1, true), spot(2, 1, false)], 0), true);
    assert.equal(mayReveal([spot(2, 1, true)], 2.9), false);
    assert.equal(mayReveal([spot(2, 1, true)], 3), true);
  },

  'mobile-game/shader-warm-up/compile-before-the-fight': (code) => {
    const { readHeader, noteFor, whyNot, makeWarmUp, notRecorded } = code;
    const file = new Uint8Array(100).map((_, i) => i);
    [32, 1, 0x5143, 7].forEach((v, i) => new DataView(file.buffer).setUint32(i * 4, v, true));
    const phone = { driver: 'd1', build: 9, vendor: 0x5143, device: 7, uuid: readHeader(file).uuid };
    assert.equal(phone.uuid, '101112131415161718191a1b1c1d1e1f');
    const note = noteFor(file, phone);
    assert.equal(whyNot(file, note, phone), '');
    // A file that begins in the middle of a larger one is read at its own place.
    const larger = new Uint8Array(120);
    larger.set(file, 20);
    assert.equal(whyNot(larger.subarray(20), note, phone), '');
    for (const i of range(100)) {
      const bad = file.slice();
      bad[i] ^= 1;
      assert.equal(whyNot(bad, note, phone), 'broken file');
      assert.equal(whyNot(file.subarray(0, i), note, phone), 'broken file');
    }
    assert.equal(whyNot(file, null, phone), 'broken file');
    assert.equal(whyNot(file, note, { ...phone, driver: 'd2' }), 'new driver');
    assert.equal(whyNot(file, note, { ...phone, build: 10 }), 'new game build');
    assert.equal(whyNot(file, note, { ...phone, device: 8 }), 'other device');
    assert.equal(whyNot(new Uint8Array(40), noteFor(new Uint8Array(40), phone), phone), 'unknown header');
    assert.equal(readHeader(new Uint8Array(31)), null);
    for (const at of [0, 4]) {
      const odd = file.slice();
      odd[at] ^= 2;
      assert.equal(readHeader(odd), null);
    }
    let now = 0;
    const built = [];
    const compile = (id) => {
      now += 5;
      if (id === 'bad') throw new Error('driver');
      built.push(id);
    };
    const list = [{ id: 'later' }, { id: 'x', first: true }, { id: 'bad', first: true }, { id: 'x', first: true }];
    const warm = makeWarmUp(list, compile, () => now);
    eq(warm.state(), { done: 0, mayStart: false, failed: [] });
    eq(warm.step(1), { done: 1 / 3, mayStart: false, failed: [] }); // at least one, however slow
    eq(warm.step(1), { done: 2 / 3, mayStart: true, failed: ['bad'] });
    eq(warm.step(100), { done: 1, mayStart: true, failed: ['bad'] });
    eq(built, ['x', 'later']);
    const none = makeWarmUp([], compile, () => now);
    eq(none.step(5), { done: 1, mayStart: true, failed: [] });
    eq(notRecorded(['b', 'x', 'b', 'a'], list), ['a', 'b']);
  },

  'mobile-game/memory-pressure/let-go-in-steps': ({ limitFor, makeMemoryGuard, whyEnded }) => {
    const GB = 2 ** 30;
    eq(
      [4000, 6000, 8000, 12000, 16000].map((mb) => limitFor(mb) / GB),
      [2.25, 2.75, 3.5, 4, 5],
    );
    eq(
      [3200, 4800, 6800, 9216, 14336].map((mb) => limitFor(mb, false) / GB),
      [2, 2.5, 2.75, 3.2, 3.5],
    );
    assert.equal(limitFor(2048), GB);
    assert.equal(limitFor(24000), 5 * GB);
    for (const bad of [0, -1, NaN, undefined]) no(() => limitFor(bad), /ask the phone/);
    const gone = [];
    const steps = ['a', 'b', 'c', 'd', 'e'].map((name) => ({ name, drop: () => gone.push(name) }));
    const guard = makeMemoryGuard(steps);
    eq(guard.look(79, 100, 0), []);
    eq(guard.look(80, 100, 0), ['a']);
    eq(guard.look(85, 100, 4), []); // wait for the effect
    eq(guard.look(92, 100, 4), ['b', 'c']); // unless it is urgent
    eq(guard.look(85, 100, 5), ['d']);
    eq(guard.look(99, 100, 6), ['e']);
    eq(guard.look(99, 100, 7), []);
    guard.rebuilt();
    eq(guard.hidden(), ['a', 'b', 'c', 'd', 'e']);
    assert.equal(gone.length, 10);
    // iOS says 0 bytes left: the limit is what is used, so drop now.
    guard.rebuilt();
    eq(guard.look(500, 500, 100), ['a', 'b']);
    eq([guard.mayLoad(50, 100, 42), guard.mayLoad(50, 100, 43)], [true, false]);
    const why = (o) => whyEnded({ description: null, ...o });
    eq(
      [
        why({ reason: 17 }),
        why({ reason: 13, description: 'MemoryLimiter:AnonSwap' }),
        why({ reason: 13 }),
        why({ reason: 3 }),
        why({ reason: 2, signal: 9, supported: false }),
        why({ reason: 2, signal: 9, supported: true }),
        why({ reason: 5 }),
        why({ reason: 6 }),
        why({ reason: 10 }),
      ],
      [
        'over the limit',
        'over the limit',
        'other',
        'phone was full',
        'perhaps memory',
        'ended by the system',
        'crash',
        'stopped answering',
        'player',
      ],
    );
  },

  'mobile-game/cold-restore/back-into-the-match': ({ makeJournal, restore, howToStart }) => {
    const step = (s, input) => ({
      random: (Math.imul(s.random, 1664525) + 1013904223) >>> 0,
      x: s.x + (input?.dx ?? 0),
      hits: s.hits + (input?.hit && s.random % 2 ? 1 : 0),
    });
    const file = { text: '', replace: (t) => (file.text = t), append: (t) => (file.text += t) };
    const journal = makeJournal(file, 7);
    const roll = dice(3);
    let state = { random: 5, x: 0, hits: 0 };
    const truth = [state];
    const inputs = [];
    journal.checkpoint(0, state);
    for (let tick = 0; tick < 700; tick++) {
      const input = roll() < 0.05 ? { dx: Math.floor(roll() * 9) - 4, hit: roll() < 0.5, who: 'Zoë' } : undefined;
      if (input) {
        inputs.push(tick);
        assert.equal(journal.input(tick, input), tick >= 600);
      }
      state = step(state, input);
      truth.push(state);
    }
    journal.leave(700);
    eq(restore(file.text, 7, step), { tick: 700, state, replayed: 700, why: '' });
    // Cut at every byte: a state that was really there, or nothing.
    const raw = Buffer.from(file.text);
    let last = 0;
    for (let cut = 0; cut <= raw.length; cut++) {
      const got = restore(raw.subarray(0, cut).toString('utf8'), 7, step);
      if (!got) {
        assert.equal(last, 0);
        continue;
      }
      eq(got.state, truth[got.tick]);
      assert.ok(got.tick >= last && (got.tick === 0 || got.tick === 700 || inputs.includes(got.tick - 1)));
      last = got.tick;
    }
    // A damaged line in the middle ends it there.
    const lines = file.text.split('\n');
    lines[5] = lines[5].replace('tick', 'tock');
    const upTo = restore(lines.join('\n'), 7, step);
    eq(upTo.state, truth[upTo.tick]);
    assert.equal(upTo.tick, inputs[3] + 1);
    eq(restore(file.text, 8, step), { tick: 0, state: truth[0], replayed: 0, why: 'other build' });
    for (const bad of ['', 'x', '\n', 'a b\n', file.text.slice(file.text.indexOf('\n') + 1)])
      assert.equal(restore(bad, 7, step), null);
    journal.checkpoint(700, state);
    journal.input(705, { dx: 1 });
    eq([restore(file.text, 7, step).tick, restore(file.text, 7, step).replayed], [706, 6]);
    journal.checkpoint(700, state);
    assert.equal(journal.input(1300, {}), true);
    assert.equal(journal.input(701, {}), false);
    eq(
      [howToStart(0, false), howToStart(0, true), howToStart(1, true), howToStart(2, true), howToStart(9, true)],
      ['menu', 'replay', 'checkpoint', 'menu and keep the file', 'menu and keep the file'],
    );
  },

  'mobile-game/audio-latency/sound-on-the-tap': ({ makeBuffer, calibrate, songTime, judge, offsetFor }) => {
    const buffer = makeBuffer({ burst: 192, capacity: 700 });
    assert.equal(buffer.ms(), 8);
    eq(
      [0, 1, 1, 4, 9].map((gaps) => buffer.look(gaps)),
      [384, 576, 576, 700, 700],
    );
    assert.equal(makeBuffer({ burst: 960, capacity: 960 }).look(0), 960);
    const beats = range(30).map((i) => i * 600);
    const roll = dice(11);
    for (const delay of [0, 12, 190, 250, -40]) {
      const taps = beats.slice(1, 25).map((b) => b + delay + (roll() - 0.5) * 30);
      near(calibrate(taps, beats), delay, 10, `delay ${delay}`);
    }
    // The limit the text names: past half the gap between beats it is taken for the next beat.
    near(
      calibrate(
        beats.slice(1, 25).map((b) => b + 350),
        beats,
      ),
      -250,
      1,
    );
    const out = beats.slice(1, 25).map((b, i) => (i % 8 ? b + 60 : b - 280)); // some taps far off
    near(calibrate(out, beats), 60, 1);
    assert.equal(calibrate(beats.slice(1, 12), beats), null); // 11 taps are too few
    assert.equal(
      calibrate(
        beats.slice(1, 25).map((b, i) => b + (i % 2) * 120),
        beats,
      ),
      null,
    );
    assert.equal(songTime(48000 * 3, 48000), 3000);
    assert.equal(songTime(48000 * 3, 48000, 190), 2810);
    eq(
      [1045, 1046, 910, 909].map((hit) => judge(hit, 1000).mark),
      ['perfect', 'good', 'good', 'miss'],
    );
    assert.equal(judge(990, 1000).off, -10);
    const saved = { speaker: 12, headset: 190 };
    eq(offsetFor({ id: 'headset', wireless: true }, saved), { offset: 190, ask: false });
    eq(offsetFor({ id: 'new', wireless: true }, saved), { offset: 0, ask: true });
    eq(offsetFor({ id: 'toString', wireless: false }, saved), { offset: 0, ask: false });
  },

  'mobile-game/cloud-saves/two-phones-one-save': ({ mergeSaves, balance, askAboutRun, settle }) => {
    const roll = dice(21);
    const pick = (n) => Math.floor(roll() * n);
    const some = (list) => list.filter(() => roll() < 0.5);
    const counts = () => Object.fromEntries(some(['phone', 'tablet', 'tv']).map((d) => [d, pick(500)]));
    const save = () => {
      const device = ['phone', 'tablet'][pick(2)];
      const at = pick(3);
      return {
        version: 2,
        money: Object.fromEntries(some(['coins', 'wood']).map((k) => [k, { earned: counts(), spent: counts() }])),
        done: some(['l1', 'l2', 'l3']),
        best: Object.fromEntries(some(['l1', 'l2']).map((l) => [l, pick(900)])),
        settings: { at, device, values: { from: `${at} ${device}` } },
        // What a device wrote at one moment is one thing, so the same head always has the same state.
        run:
          roll() < 0.3
            ? null
            : ((r) => ({ ...r, state: JSON.stringify(r) }))({ id: `r${pick(3)}`, progress: pick(3) / 2, at, device }),
        closed: some(['r0', 'r1']),
      };
    };
    const tidy = (s) => mergeSaves(s, s);
    for (let i = 0; i < 2000; i++) {
      const [a, b, c] = [save(), save(), save()];
      const ab = mergeSaves(a, b);
      eq(ab, mergeSaves(b, a));
      eq(mergeSaves(ab, b), ab);
      // With three devices the run may depend on the order once one of them has closed it, and nothing else does.
      const [left, right] = [mergeSaves(ab, c), mergeSaves(a, mergeSaves(b, c))];
      eq({ ...left, run: null }, { ...right, run: null });
      if (!left.closed.length) eq(left.run, right.run);
      eq(tidy(ab), ab);
      if (ab.run) assert.ok(!ab.closed.includes(ab.run.id));
    }
    const start = { ...save(), money: { coins: { earned: { phone: 100 }, spent: {} } }, run: null };
    const play = (s, device, earned, spent) => {
      const { coins } = structuredClone(s.money);
      coins.earned[device] = (coins.earned[device] ?? 0) + earned;
      coins.spent[device] = (coins.spent[device] ?? 0) + spent;
      return { ...s, money: { coins } };
    };
    eq(balance(mergeSaves(play(start, 'phone', 30, 0), play(start, 'tablet', 50, 20)), 'coins'), {
      shown: 160,
      owed: 0,
    });
    const twice = mergeSaves(play(start, 'phone', 0, 100), play(start, 'tablet', 0, 100));
    eq(balance(twice, 'coins'), { shown: 0, owed: 100 });
    eq(balance(start, 'gems'), { shown: 0, owed: 0 });
    no(() => mergeSaves(start, { ...start, version: 3 }), /lift/);
    for (const bad of ['100', NaN, -1, null, Infinity]) {
      const broken = { ...start, money: { coins: { earned: { phone: bad }, spent: {} } } };
      no(() => mergeSaves(start, broken), /keep both/);
      no(() => mergeSaves(broken, start), /keep both/);
      no(() => balance(broken, 'coins'), /keep both/);
    }
    no(() => mergeSaves({ ...start, version: undefined }, { ...start, version: undefined }), /lift/);
    const run = (id, progress) => ({ id, progress });
    eq(
      [
        askAboutRun(run('a', 0.5), run('b', 0.3)),
        askAboutRun(run('a', 0.5), run('b', 0.1)),
        askAboutRun(run('a', 0.5), run('a', 0.3)),
        askAboutRun(run('a', 0.5), null),
      ],
      [true, false, false, false],
    );
    const cloud = [play(start, 'tablet', 5, 0), play(start, 'tv', 7, 0)];
    const done = settle(start, () => cloud.shift() ?? null);
    eq([done.settled, balance(done.save, 'coins').shown], [true, 112]);
    let asked = 0;
    assert.equal(settle(start, () => (asked++, start)).settled, false);
    assert.equal(asked, 10);
  },

  'mobile-game/controllers/change-hands-in-a-fight': ({ makeHands, makeTrigger, pictureFor }) => {
    const log = [];
    const held = new Set();
    const make = () =>
      makeHands({
        press: (a) => (assert.ok(!held.has(a)), held.add(a), log.push(`+${a}`)),
        release: (a) => (assert.ok(held.delete(a)), log.push(`-${a}`)),
        change: (to) => log.push(to),
        pause: (why) => log.push(why),
      });
    const told = () => log.splice(0);
    let h = make();
    // A pad with drift on the table.
    for (const _ of range(36000)) eq(h.sticks('p1', [[0.2, 0], [0, 0.1]]), [[0, 0], [0, 0]]); // prettier-ignore
    eq([h.active(), told()], ['touch', []]);
    h.touchDown('fire');
    eq(h.sticks('p1', [[0.9, 0]]), [[0, 0]]); // one reading may be a knock
    eq(h.sticks('p1', [[0.9, 0]]), [[0.9, 0]]);
    eq(told(), ['+fire', '-fire', 'pad']);
    // The stick is still over while a finger takes the game: it stays with the finger until the stick was at rest.
    h.touchDown();
    for (const _ of range(5)) eq(h.sticks('p1', [[0.9, 0]]), [[0, 0]]);
    assert.equal(h.active(), 'touch');
    h.sticks('p1', [[0, 0]]);
    h.sticks('p1', [[0.9, 0]]);
    h.sticks('p1', [[0.9, 0]]);
    assert.equal(h.active(), 'pad');
    told();
    h.padDown('p1', 'jump');
    h.padDown('p1', 'jump'); // the trigger once more, as a button
    h.touchUp('jump');
    h.padUp('p1', 'jump');
    h.padUp('p1', 'jump');
    eq(told(), ['+jump', '-jump']);
    h.gone('p2');
    eq(h.sticks('p2', [[0.2, 0]]), [[0, 0]]); // an idle pad steers nothing
    eq(told(), []);
    h.padDown('p1', 'run');
    h.gone('p1');
    eq(told(), ['+run', '-run', 'touch', 'controller lost']);
    // A second pad takes over from the first: what was held goes, the pictures stay.
    h.padDown('p1', 'run');
    h.padDown('p2', 'run');
    eq(told(), ['pad', '+run', '-run', '+run']);
    const roll = dice(5);
    h = make();
    held.clear();
    for (let i = 0; i < 5000; i++) {
      const action = ['fire', 'jump', 'run'][Math.floor(roll() * 3)];
      const what = Math.floor(roll() * 6);
      if (what === 0) h.touchDown(action);
      if (what === 1) h.touchUp(action);
      if (what === 2) h.padDown('p1', action);
      if (what === 3) h.padUp('p1', action);
      if (what === 4) h.sticks('p2', [[roll(), 0]]);
      if (what === 5) h.gone(['p1', 'p2'][Math.floor(roll() * 2)]);
    }
    h.touchDown();
    for (const action of [...held]) h.touchUp(action);
    assert.equal(held.size, 0);
    const trigger = makeTrigger();
    eq(
      [0.2, 0.5, 0.4, 0.31, 0.29, 0.45].map((v) => trigger(v)),
      [false, true, true, true, false, false],
    );
    eq([makeTrigger()(undefined, true), makeTrigger()(undefined, undefined)], [true, false]);
    eq(
      ['xbox', 'nintendo', 'playstation', 'other'].map((f) => pictureFor('south', f)),
      ['A', 'B', 'cross', 'south button'],
    );
  },

  'mobile-game/offline-events/play-now-count-later': ({ whenPlayed, claim }) => {
    const H = 3600e3;
    const contact = (server, elapsed, boot) => ({ server, elapsed, boot });
    const event = { from: 100 * H, to: 148 * H, closing: 2 * H, rules: 'v1' };
    const before = contact(140 * H, 5 * H, 1);
    const round = (o) => ({ id: 'r', rules: 'v1', elapsed: 12.9 * H, boot: 1, ...o });
    const at = event.to - 0.1 * H;
    const exact = (time) => ({ from: time, to: time, exact: true });
    // No restart: exact, also 20 hours later.
    eq(whenPlayed(round(), before, contact(168 * H, 33 * H, 1)), exact(at));
    eq(claim(round(), event, before, contact(168 * H, 33 * H, 1), new Map()), { reward: true, ranked: false, why: '' });
    eq(claim(round(), event, before, contact(149 * H, 14 * H, 1), new Map()), { reward: true, ranked: true, why: '' });
    // Only one of the contacts in the same boot is enough.
    eq(whenPlayed(round(), before, contact(168 * H, 1 * H, 2)), exact(at));
    eq(whenPlayed(round({ boot: 2, elapsed: 2 * H }), before, contact(168 * H, 10 * H, 2)), exact(160 * H));
    // A restart before and after: a span, a reward, no ranking.
    const between = round({ boot: 2, elapsed: 3 * H });
    eq(whenPlayed(between, before, contact(168 * H, 10 * H, 3)), { from: 143 * H, to: 158 * H, exact: false });
    eq(claim(between, event, before, contact(168 * H, 10 * H, 3), new Map()), { reward: true, ranked: false, why: '' });
    // Truth lies in the span, whatever happened on the way.
    // Exactly at a contact, and exactly at the first moment of the event.
    eq(whenPlayed(round({ elapsed: 5 * H }), before, contact(168 * H, 33 * H, 1)), exact(140 * H));
    eq(whenPlayed(round({ elapsed: 33 * H }), before, contact(168 * H, 33 * H, 1)), exact(168 * H));
    assert.equal(claim(round({ elapsed: 5 * H }), { ...event, from: 140 * H }, before, contact(149 * H, 14 * H, 1), new Map()).ranked, true); // prettier-ignore
    assert.ok(whenPlayed(round({ boot: 0, elapsed: 5 * H }), { ...before, boot: 0 }, contact(168 * H, 1 * H, 2)));
    // Starts named by text can't be put in order, but not mixed, and none lies inside another.
    assert.equal(whenPlayed({ boot: 'b', elapsed: 50 }, contact(0, 0, 1), contact(5000, 100, 3)), null);
    assert.equal(whenPlayed({ boot: 'b', elapsed: 50 }, contact(0, 0, 'a'), contact(5000, 100, 'a')), null);
    assert.equal(whenPlayed({ boot: 'b', elapsed: 50 }, contact(0, 0, 'a'), contact(5000, 100, 'c')).exact, false);
    const roll = dice(9);
    for (let i = 0; i < 2000; i++) {
      const boots = [0, 1, 2].map((n) => n * 100 * H + roll() * 40 * H);
      const life = (t) => ({ boot: boots.filter((b) => b <= t).length, elapsed: t - boots.findLast((b) => b <= t) });
      const [t1, t2, t3] = range(3).map(() => boots[0] + roll() * 280 * H).sort((a, b) => a - b); // prettier-ignore
      const span = whenPlayed({ ...life(t2) }, { server: t1, ...life(t1) }, { server: t3, ...life(t3) });
      assert.ok(span && span.from <= t2 + 1 && span.to >= t2 - 1, `${JSON.stringify(span)} without ${t2}`);
      const boot = life(t2).boot;
      assert.equal(span.exact, boot === life(t1).boot || boot === life(t3).boot);
    }
    // Notes that contradict each other.
    assert.equal(whenPlayed(round(), before, contact(168 * H, 30 * H, 1)), null);
    assert.equal(whenPlayed(round({ elapsed: 1 * H }), before, contact(168 * H, 33 * H, 1)), null);
    assert.equal(whenPlayed(round({ boot: 2, elapsed: 40 * H }), before, contact(168 * H, 1 * H, 3)), null);
    for (const elapsed of [NaN, -1, undefined, '5'])
      assert.equal(whenPlayed(round({ elapsed }), before, contact(168 * H, 33 * H, 1)), null);
    assert.equal(whenPlayed(round(), null, contact(168 * H, 33 * H, 1)), null);
    const why = (r, after) => claim(r, event, before, after, new Map()).why;
    assert.equal(why(round({ rules: 'v0' }), contact(168 * H, 33 * H, 1)), 'other rules');
    assert.equal(why(round({ elapsed: 13 * H }), contact(168 * H, 33 * H, 1)), 'outside the event'); // its very end
    assert.equal(why(round(), contact(196 * H, 61 * H, 1)), 'too late');
    assert.equal(why(round(), contact(168 * H, 30 * H, 1)), 'times do not fit');
    // Bounds that cross by a second, that meet, and that leave room: none was seen, so none is ranked.
    const short = { rules: 'v', from: 0, to: 20000, closing: 1000 };
    const guess = (elapsed) => {
      const map = new Map();
      const out = claim(
        { id: 'r', rules: 'v', boot: 2, elapsed },
        short,
        contact(0, 100, 1),
        contact(10000, 5000, 3),
        map,
      );
      assert.equal(map.size, out.reward ? 1 : 0);
      return [out.reward, out.ranked];
    };
    eq([guess(6000), guess(5001), guess(5000), guess(4000)], [[false, false], [false, false], [true, false], [true, false]]); // prettier-ignore
    // Each field missing or broken, with starts as text and as numbers: nothing given, nothing kept.
    const kept = { reward: true, ranked: false, why: '' };
    for (const boot of ['a', 1]) {
      const good = {
        round: { id: 'r', rules: 'v', boot, elapsed: 100 },
        event: { rules: 'v', from: 50, to: 150, closing: 100 },
        before: contact(0, 0, boot),
        after: contact(200, 200, boot),
        options: { late: 1000 },
      };
      const ask = (o, map) => claim(o.round, o.event, o.before, o.after, map, o.options);
      const control = new Map();
      eq(ask(good, control), { reward: true, ranked: true, why: '' });
      assert.equal(control.size, 1);
      const refused = (o, what) => {
        const map = new Map([['earlier', kept]]);
        const out = ask(o, map);
        eq([out.reward, out.ranked, out.why !== ''], [false, false, true], what);
        eq([...map], [['earlier', kept]], what);
      };
      for (const part of ['round', 'event', 'before', 'after'])
        for (const bad of [undefined, null, {}, 7]) refused({ ...good, [part]: bad }, `${part} is ${bad}`);
      for (const part of Object.keys(good))
        for (const field of Object.keys(good[part])) {
          const numbers = !['id', 'rules', 'boot'].includes(field);
          for (const bad of [null, '', NaN, Infinity, -1, 1e300, {}, [], true, ...(numbers ? ['100', 100n] : [1.5])])
            refused({ ...good, [part]: { ...good[part], [field]: bad } }, `${part}.${field} is ${String(bad)}`);
          if (part === 'options') continue; // left out, it has a value of its own
          const { [field]: _, ...rest } = good[part];
          refused({ ...good, [part]: rest }, `no ${part}.${field}`);
        }
      const changed = (part, o) =>
        refused({ ...good, [part]: { ...good[part], ...o } }, `${part} ${JSON.stringify(o)}`);
      changed('event', { from: 150 }); // empty
      changed('event', { from: 160 }); // backwards
      changed('after', { server: 100, elapsed: 90 }); // the counter ran back
      changed('before', { server: 201 });
      changed('before', { elapsed: 101 });
      changed('round', { boot: 'other' }); // a start between two contacts of one start
      changed('round', { boot: 0 });
      changed('round', { boot: 2 });
      changed('options', { late: 50 });
      // A broken repeat of a rewarded round is refused too, and changes nothing.
      eq(ask({ ...good, after: { ...good.after, server: undefined } }, control).reward, false);
      eq([...control], [['r', { reward: true, ranked: true, why: '' }]]);
    }
    // The limits themselves: before the closing hour it is ranked, at it no more.
    const limit = (server) => {
      const out = claim(round(), event, before, contact(server, server - 135 * H, 1), new Map());
      return [out.reward, out.ranked];
    };
    eq([limit(150 * H - 1), limit(150 * H), limit(196 * H - 1), limit(196 * H)], [[true, true], [true, false], [true, false], [false, false]]); // prettier-ignore
    // Two contacts of one start may be 5 seconds apart by the way of the answer.
    const drift = (by) => whenPlayed(round(), before, contact(168 * H + by, 33 * H, 1));
    eq([drift(5000)?.exact, drift(-5000)?.exact, drift(5001), drift(-5001)], [true, true, null, null]);
    // A start can't be older than the contact before it.
    assert.equal(whenPlayed(round({ boot: 2, elapsed: 1 }), before, contact(141 * H, 2 * H, 2)), null);
    // Asking again gives nothing twice, and a wider rule repairs what was refused.
    const given = new Map();
    const late = contact(200 * H, 65 * H, 1);
    assert.equal(claim(round(), event, before, late, given).reward, false);
    const first = claim(round(), event, before, late, given, { late: 72 * H });
    assert.equal(first.reward, true);
    for (const _ of range(5)) assert.equal(claim(round(), event, before, late, given), first);
    assert.equal(given.size, 1);
  },

  'mobile-game/asset-delivery/switch-all-or-nothing': ({ planUpdate, makeContent, answerTo }) => {
    const set = (files) => ({
      files: Object.fromEntries(Object.entries(files).map(([n, hash]) => [n, { hash, bytes: 10 }])),
    });
    const sets = { 7: set({ a: 'h1', b: 'h2', c: 'h2' }), 8: set({ a: 'h1', b: 'h3', d: 'h4' }) };
    eq(planUpdate(sets[8], new Set(['h1', 'h2'])), { load: ['h3', 'h4'], bytes: 20 });
    eq(planUpdate(sets[7], new Set()), { load: ['h1', 'h2'], bytes: 20 }); // the same file twice is loaded once
    // The line breaks after each file: always one whole set.
    for (const arrived of [[], ['h3'], ['h4'], ['h3', 'h4']]) {
      const store = { active: '7', sets, have: new Set(['h1', 'h2']) };
      const content = makeContent(store);
      arrived.forEach(content.arrived);
      assert.equal(content.switchTo('8', { inMenu: true }), arrived.length === 2 ? '' : 'not complete');
      assert.equal(store.active, arrived.length === 2 ? '8' : '7');
      assert.equal(planUpdate(sets[store.active], store.have).load.length, 0);
    }
    const store = { active: '7', sets, have: new Set(['h1', 'h2', 'h3', 'h4', 'h9']) };
    const content = makeContent(store);
    eq([content.startMatch(), content.startMatch()], ['7', '7']);
    assert.equal(content.switchTo('8', { inMenu: false }), 'wait for the menu');
    assert.equal(content.switchTo('9', { inMenu: true }), 'unknown version');
    for (const broken of [{}, { files: {} }]) {
      const own = { active: '7', sets: { ...sets, 9: broken }, have: new Set() };
      assert.equal(makeContent(own).switchTo('9', { inMenu: true }), 'broken list');
      assert.equal(own.active, '7');
    }
    eq(content.rubbish('8'), ['h9']);
    eq(content.rubbish(), ['h3', 'h4', 'h9']);
    assert.equal(content.switchTo('8', { inMenu: true }), '');
    eq(content.rubbish(), ['h9']); // two matches still run on 7
    content.endMatch('7');
    eq(content.rubbish(), ['h9']);
    content.endMatch('7');
    content.endMatch('7');
    eq(content.rubbish(), ['h2', 'h9']);
    eq(content.rubbish('7'), ['h9']);
    assert.equal(content.switchTo('7', { inMenu: true }), ''); // and back
    const states =
      'PENDING DOWNLOADING TRANSFERRING COMPLETED FAILED CANCELED WAITING_FOR_WIFI NOT_INSTALLED REQUIRES_USER_CONFIRMATION';
    assert.equal(states.split(' ').length, 9);
    for (const s of [...states.split(' '), 'UNKNOWN', undefined]) assert.ok(answerTo(s).length > 5);
    const failed = (error, tries) => answerTo('FAILED', { error, tries });
    eq([failed('NETWORK_ERROR', 0), failed('NETWORK_ERROR', 4)], ['again in 5 s', 'again in 80 s']);
    eq([failed('NETWORK_ERROR', 5), failed('ACCESS_DENIED', 0)], ['offer to go on', 'offer to go on']);
    assert.equal(failed('INSUFFICIENT_STORAGE', 0), 'say how much room is missing');
  },

  'mobile-game/replay-checks/same-match-on-every-phone': (code) => {
    const { nextRandom, hashOf, replay, firstDifference, differences, slowSession } = code;
    const rules = (fault) => ({
      start: (seed) => ({
        random: seed,
        tick: 0,
        units: [
          { x: 0, hp: 9 },
          { x: 50, hp: 9 },
        ],
      }), // prettier-ignore
      step(s, input) {
        s.tick++;
        s.units[0].x += (input?.dx ?? 0) + (s.tick === fault ? 1 : 0);
        s.units[1].hp -= nextRandom(s, 100) === 0 ? 1 : 0;
      },
    });
    const record = { build: 1, seed: 42, ticks: 1230, inputs: { 0: { dx: 2 }, 70: { dx: -1 }, 1229: { dx: 3 } } };
    const a = replay(record, rules());
    eq(a, replay(record, rules()));
    assert.equal(a.marks.length, 21);
    assert.equal(a.marks.at(-1).tick, 1230);
    assert.equal(a.state.units[0].x, 4); // the first and the last input count too
    assert.equal(firstDifference(a.marks, replay(record, rules()).marks), null);
    // A fault of one unit at tick 500: first the second, then the tick, then the name.
    eq(firstDifference(a.marks, replay(record, rules(500)).marks), { from: 480, to: 540 });
    const keep = {};
    const fine = (fault) =>
      replay(record, rules(fault), { every: 1, look: (t, s) => t === 500 && (keep[fault ?? 0] = structuredClone(s)) });
    eq(firstDifference(fine().marks, fine(500).marks), { from: 499, to: 500 });
    eq(differences(keep[0], keep[500]), ['units.0.x: 1 and 2']);
    const m = (tick, hash) => ({ tick, hash });
    eq(firstDifference([m(1, 1)], [m(1, 1), m(2, 5)]), { from: 1, to: 2 });
    eq(firstDifference([], [m(1, 1)]), { from: 0, to: 1 });
    // What must not look the same, and what must.
    const other = [1, '1', null, 'null', [], {}, [1, 2], [2, 1], [[1], 2], [1, [2]], { a: 1 }, { b: 1 }, true, NaN];
    assert.equal(new Set(other.map((v) => hashOf(v))).size, other.length);
    assert.equal(hashOf({ a: 1, b: [2] }), hashOf({ b: [2], a: 1 }));
    eq(differences({ a: 1, b: null }, { a: 1, b: { c: 2 }, d: 3 }), [
      'b: null and [object Object]',
      'd: undefined and 3',
    ]);
    const known = { random: 1 };
    nextRandom(known, 2);
    assert.equal(known.random, 1664525 + 1013904223);
    eq(differences(1, { a: 1 }), [': 1 and [object Object]']);
    const s = { random: 1 };
    const count = range(6).map(() => 0);
    for (const _ of range(60000)) count[nextRandom(s, 6)]++;
    for (const n of count) near(n, 10000, 400);
    eq(
      [slowSession([60, 10, 10, 10]), slowSession([60, 60, 10, 10]), slowSession([40, 40, 10], 34)],
      [false, true, true],
    );
  },
};
