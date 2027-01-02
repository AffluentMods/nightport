// What the added JavaScript of four game guides has to do. ../../depth-games.test.ts takes the code out of the packs and
// hands it over. Made-up measurements only: no engine, phone, headset or controller. Wrong input has to be refused.
import assert from 'node:assert/strict';

const eq = assert.deepEqual;
const near = (a, b, by, what = 'value') => assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, wanted ${b}`);
const range = (n) => Array.from({ length: n }, (_, i) => i);

export const CASES = {
  'game/gameplay/fixed-step-motion': ({ jumpFault, makeJumpInput }) => {
    // The top each kind of jump code really reaches, by running it. Height 2, rise 0.4: speed 10, gravity -25.
    const top = (fps, { push = 1, gravityFirst = false, hold = 0 } = {}) => {
      let [y, v, best] = [0, 10 * push, 0];
      for (let n = 0; n < fps * 3 && y >= 0; n++) {
        const g = n < hold ? 0 : -25 / fps;
        if (gravityFirst) v += g;
        y += v / fps;
        if (!gravityFirst) v += g;
        best = Math.max(best, y);
      }
      return best;
    };
    const fault = (slow, fast, a = 60, b = 144) =>
      jumpFault({
        height: 2,
        rise: 0.4,
        slow: { fps: a, top: slow },
        fast: { fps: b, top: fast },
      });
    near(top(60), 2.083, 0.001);
    near(top(144), 2.035, 0.001);
    near(top(144, { gravityFirst: true }) / top(60, { gravityFirst: true }), 1.025, 0.003);
    assert.equal(fault(top(60), top(144)), 'moves before gravity, frame by frame');
    assert.equal(fault(top(30), top(144), 30), 'moves before gravity, frame by frame');
    assert.equal(
      fault(top(60, { gravityFirst: true }), top(144, { gravityFirst: true })),
      'gravity before moving, frame by frame',
    );
    // A speed that was tuned at 60 and is multiplied by the frame time: 1 at 60, 60/144 at 144.
    const pushed = top(144, { push: 60 / 144 });
    near(pushed / top(60), 0.17, 0.02);
    assert.equal(fault(top(60), pushed), 'speed multiplied by frame time');
    for (const hold of [4, 6, 12]) {
      const [slow, fast] = [60, 144].map((fps) => top(fps, { hold }));
      assert.ok(fast < slow * 0.95, 'the hold is felt');
      assert.equal(fault(slow, fast), 'the hold counts frames');
    }
    assert.equal(fault(2, 2.01), 'none');
    assert.equal(fault(1.7, 1.7), 'the same everywhere: wrong gravity or speed');
    for (const pair of [
      [2.1, 1.2],
      [1.9, 1],
      [2, 0.44],
    ])
      assert.equal(fault(...pair), 'something else: log both jumps');
    for (const bad of [NaN, 0, -1, undefined, Infinity]) assert.throws(() => fault(2, bad), /measure/);
    assert.throws(() => fault(2, 2, 144, 60), /measure/);

    // The hero lands at 0.5 s. Frames of any length carry the presses, ticks of 1/60 s use them.
    const play = (fps, presses, ground, timed = true) => {
      const make = makeJumpInput();
      const jumps = [];
      const waiting = [...presses];
      let [ticks, now] = [0, 0];
      for (let f = 1; f <= 2 * fps; f++) {
        now = f / fps;
        while (waiting.length && waiting[0] <= now) {
          const at = waiting.shift();
          make.press(timed ? at - ticks / 60 : 0);
        }
        for (; (ticks + 1) / 60 <= now + 1e-9; ticks++)
          if (make.step(1 / 60, ground(ticks / 60, jumps))) jumps.push(ticks / 60);
      }
      return jumps;
    };
    const lands = (t, jumps) => t >= 0.5 && (!jumps.length || t - jumps[0] > 0.8);
    for (const fps of [30, 60, 144]) {
      for (const shift of range(100)) {
        const land = (t, jumps) => lands(t - shift / 6000, jumps);
        assert.equal(play(fps, [0.42 + shift / 6000], land).length, 1, `80 ms early at ${fps}`);
        assert.equal(play(fps, [0.3 + shift / 6000], land).length, 0, `200 ms early at ${fps}`);
      }
      const edge = (t, jumps) => t < 0.5 && !jumps.length;
      assert.equal(play(fps, [0.55], edge).length, 1, `50 ms after the edge at ${fps}`);
      assert.equal(play(fps, [0.7], edge).length, 0, `200 ms after the edge at ${fps}`);
    }
    // One press, one tick: the first that is neither before the press nor before the ground, at each frame rate.
    const tickOf = (t) => Math.ceil(t * 60 - 1e-6) / 60;
    for (const fps of [24, 30, 60, 90, 144])
      for (const n of range(60)) {
        const at = 0.401 + n / 1000;
        eq(
          play(fps, [at], (t, j) => t >= 0.48 && !j.length),
          [tickOf(Math.max(at, 0.48))],
          `${at} at ${fps}`,
        );
        eq(
          play(fps, [at], (t, j) => !j.length),
          [tickOf(at)],
          `standing, ${at} at ${fps}`,
        );
      }
    // The last ground is tick 29. A press counts until 0.1 s after it, also when the tick that finds it is later.
    const gone = (t, j) => t < 0.4999 && !j.length;
    for (const fps of [24, 30, 60, 144]) {
      eq(play(fps, [29 / 60 + 0.09], gone), [tickOf(29 / 60 + 0.09)]);
      eq(play(fps, [29 / 60 + 0.11], gone), []);
    }
    // Two presses in one frame: the later one neither hides the first nor is used before its time.
    const two = makeJumpInput();
    two.press(0.001);
    two.press(0.03);
    eq(
      range(4).map(() => two.step(1 / 60, true)),
      [false, true, false, false],
    );
    // One that comes after the jump is kept for the next landing.
    const next = makeJumpInput();
    next.press(0.001);
    next.press(0.1);
    assert.equal(range(12).filter(() => next.step(1 / 60, true)).length, 2);
    const ahead = makeJumpInput();
    ahead.press(0.05);
    eq(
      range(5).map(() => ahead.step(1 / 60, true)),
      [false, false, false, true, false],
    );
    // The edge runs out before the press comes: no jump.
    const tooLate = makeJumpInput({ coyote: 0.02 });
    tooLate.step(1 / 60, true);
    tooLate.press(0.05);
    assert.ok(range(20).every(() => !tooLate.step(1 / 60, false)));
    // The ground from before a death is gone after clear(), new ground counts at once.
    const again = makeJumpInput();
    again.press();
    assert.equal(again.step(1 / 60, true), true);
    again.clear();
    again.press();
    assert.equal(again.step(1 / 60, false), false);
    assert.equal(again.step(1 / 60, true), true);
    const fallen = makeJumpInput();
    fallen.step(1 / 60, true);
    fallen.clear();
    fallen.press();
    assert.ok(range(9).every(() => !fallen.step(1 / 60, false)));
    for (const wrong of [NaN, Infinity, null, '1']) assert.throws(() => fallen.press(wrong), /time/);
    for (const wrong of [NaN, 0, -1, undefined, Infinity]) assert.throws(() => fallen.step(wrong, true), /length/);
    // Without the time of the press the buffer is shorter at 30 frames, as the guide says.
    const caught = (fps) =>
      range(100).filter((i) => play(fps, [0.42 + i / 6000], (t, j) => lands(t - i / 6000, j), false).length).length;
    assert.ok(caught(30) < 100);
    assert.equal(caught(144), 100);
    // The ground check that lags by two ticks doesn't give a second jump, later ground does.
    const input = makeJumpInput();
    const tick = (ground) => input.step(1 / 60, ground);
    input.press();
    assert.equal(tick(true), true);
    input.press();
    eq([tick(true), tick(true), ...range(12).map(() => tick(false))].includes(true), false);
    input.press();
    assert.equal(tick(true), true);
    range(30).forEach(() => tick(false));
    input.press();
    input.clear();
    assert.equal(tick(true), false);
  },

  'mobile-game/frame-pacing/a-rate-the-screen-can-show': ({ evenRates, pickRate, evenness, whySlower }) => {
    const cool = { workMs: 12, hz: 60, rate: 60, off: 0.01, headroom: 0.5 };
    const late = (more) => whySlower(cool, { ...cool, ...more });
    eq(late({}), []);
    eq(late({ workMs: 17, off: 0.4, headroom: 0.97 }), ['heat']);
    eq(late({ workMs: 17, off: 0.4 }), ['scene']);
    eq(late({ workMs: 17, off: 0.4, headroom: NaN }), ['heat or scene']);
    eq(late({ hz: 90, off: 0.4 }), ['screen']);
    eq(late({ hz: 90, workMs: 17, headroom: 1.2 }), ['screen', 'heat']);
    eq(late({ off: 0.4 }), ['pacing']);
    eq(late({ off: 0.05 }), []);
    eq(whySlower(cool, { ...cool, workMs: 17, headroom: 0.75 }, 0.7), ['heat']);
    assert.throws(() => late({ rate: 30 }), /one rate/);
    for (const bad of [
      ...[NaN, 0, null, undefined, Infinity, -1].flatMap((v) => [{ workMs: v }, { hz: v }]),
      ...[NaN, null, undefined, '0', -0.1, 1.1, Infinity].map((off) => ({ off })),
    ])
      assert.throws(() => late(bad), /missing/);
    assert.throws(() => whySlower({ ...cool, off: null }, cool), /missing/);
    for (const light of [NaN, 0, null]) assert.throws(() => whySlower(cool, cool, light), /missing/);
    for (const headroom of [null, undefined]) eq(late({ workMs: 17, headroom }), ['heat or scene']);
    eq(late({ off: 0 }), []);
    // Screens that report a fraction are divided like the whole number and keep their own.
    eq(evenRates([59.94]), [59.94, 29.97]);
    eq(evenRates([60.000004]), [60.000004, 30.000002]);
    eq(
      evenRates([119.88]).map((r) => r.toFixed(2)),
      ['119.88', '59.94', '39.96', '29.97'],
    );
    eq(evenRates([48.5]), [48.5]);
    eq(evenRates([]), []);
    eq(late({ hz: 59.94 }), []);
    eq(late({ hz: 72 }), ['screen']);
    // Shown at 100, 100, 100 and then 140 % of a beat: one step in four is off.
    const shown = evenness([0, 25, 50, 75, 110], 40);
    eq([shown.off, shown.longest], [0.25, 35]);
    assert.throws(() => pickRate([60], 5, { wish: 20 }), /no rate/);
    // Twenty minutes and two hours, as the guide asks for: even, and with one stall of 200 ms just before the end.
    for (const [hz, seconds] of [
      [60, 1200],
      [120, 1200],
      [144, 1200],
      [144, 7200],
    ]) {
      const frames = range(hz * seconds).map((i) => (1000 * i) / hz);
      const even = evenness(frames, hz);
      assert.equal(even.off, 0, `${hz} Hz for ${seconds} s`);
      near(even.longest, 1000 / hz, 1e-6);
      const late = frames.length - 10;
      const stalled = evenness(
        frames.map((t, i) => (i < late ? t : t + 200)),
        hz,
      );
      assert.equal(stalled.off, 1 / (frames.length - 1), 'one step of all');
      near(stalled.longest, 1000 / hz + 200, 1e-6);
      assert.throws(() => evenness(frames.with(late, NaN), hz), /no frame/);
    }
    // The longest wait counts wherever it is.
    for (const at of [1, 2, 3])
      near(
        evenness(
          range(4).map((i) => i * 10 + (i >= at ? 50 : 0)),
          100,
        ).longest,
        60,
        1e-9,
      );
    eq(pickRate([59.94], 12), { rate: 59.94, fits: true, screens: [59.94] });
    eq(pickRate([59.94], 17, { wish: 30 }), { rate: 29.97, fits: true, screens: [59.94] });
    eq(pickRate([60.000004], 12, { wish: 60 }).rate, 60.000004);
    eq(pickRate([60, 59.94], 12, { wish: 60 }), { rate: 60, fits: true, screens: [60] });
    for (const least of [0, -1, NaN, 1e-9, null, Infinity]) assert.throws(() => evenRates([60], least), /rates/);
    for (const hz of [0, -60, NaN, Infinity, 1e9, null]) assert.throws(() => evenRates([60, hz]), /rates/);
    for (const work of [NaN, 0, null, undefined, Infinity]) assert.throws(() => pickRate([60], work), /measure/);
    for (const room of [NaN, 0, 1.1]) assert.throws(() => pickRate([60], 5, { room }), /measure/);
    for (const times of [[], [5], [0, NaN, 33]]) assert.throws(() => evenness(times, 60), /no frame/);
    assert.throws(() => evenness([0, 16], NaN), /no frame/);
    // Locked at 60 on 59.94 Hz: a frame too many about every 17 s.
    near(1 / (60 - 59.94), 16.7, 0.1);
    // The numbers in the text: 12 ms fits 60, 17 ms fits 40 or 30.
    eq([pickRate([60], 12).rate, pickRate([60, 120], 17).rate, pickRate([60], 17).rate], [60, 40, 30]);
  },

  'vr/comfort-locomotion/turning-teleport-and-vignette': ({ viewMotion, vignette, followPanel, ghost, hudFault }) => {
    // The panel stands still while the head shakes, follows a real turn to the edge of the zone, and goes the short way.
    for (const shake of [-15, -14, 3, 14, 15]) assert.equal(followPanel(shake, 0, 1 / 72), 0);
    assert.ok(followPanel(40, 0, 1 / 72) > 0 && followPanel(40, 0, 1 / 72) < 25);
    near(
      range(720).reduce((p) => followPanel(40, p, 1 / 72), 0),
      25,
      0.01,
    );
    near(
      range(720).reduce((p) => followPanel(-175, p, 1 / 72), 175),
      175,
      1e-9,
    );
    near(
      range(720).reduce((p) => followPanel(-155, p, 1 / 72), 170),
      -170,
      0.01,
    );
    near(followPanel(40, followPanel(40, 0, 0.05), 0.05), followPanel(40, 0, 0.1), 1e-9); // the same at any frame rate
    assert.equal(viewMotion(0, 0), 0);
    near(viewMotion(0, -90), 1.4, 1e-9);
    near(viewMotion(0.7, 9), 0.7, 1e-9);
    const closed = (turn) => range(72).reduce((v) => vignette(v, viewMotion(0, turn), 1 / 72), 0);
    near(closed(90), 1, 0.01);
    near(closed(-45), 0.5, 0.01);
    near(ghost(90, 72, 36), 1.25, 1e-9);
    near(ghost(-90, 72, 24), 2.5, 1e-9);
    eq([ghost(90, 72, 72), ghost(90, 72, 71.5), ghost(0, 72, 36), ghost(90, 72, 90)], [0, 0, 0, 0]);
    near(ghost(90, 72, 60), 1.25, 1e-9);
    // By showing pictures: a mark that should follow the world, drawn at 36 and shown at 72, stands off by half a turn step.
    const shown = range(8).map((i) => ({
      ideal: (90 * i) / 72,
      real: (90 * Math.floor(i / 2) * 2) / 72,
    }));
    near(Math.max(...shown.map((s) => s.ideal - s.real)), ghost(90, 72, 36), 1e-9);
    const full = {
      still: false,
      oneEye: true,
      glued: false,
      hz: 72,
      drawn: 72,
    };
    const why = (more) => hudFault({ ...full, ...more });
    assert.equal(why({ still: true, oneEye: false }), 'two depths');
    assert.equal(why({ still: true, glued: true }), 'too few pixels');
    assert.equal(why({ drawn: 60, glued: true }), 'missed frames');
    assert.equal(why({ glued: true }), 'late correction');
    assert.equal(why({ drawn: 71 }), 'too few pixels');
    for (const bad of [NaN, 0, -72, undefined, Infinity]) {
      assert.throws(() => why({ drawn: bad }), /measure/);
      assert.throws(() => ghost(90, bad, 72), /measure/);
    }
    for (const turn of [NaN, undefined, Infinity]) assert.throws(() => ghost(turn, 72, 36), /measure/);
    for (const part of ['still', 'oneEye', 'glued']) assert.throws(() => why({ [part]: undefined }), /all three/);
  },

  'vr/hands-interactions/grabs-that-hold': ({ makeGrip, throwSpeed, speedAt, toWorld, toUnity }) => {
    const same = (a, b, by, what) => ['x', 'y', 'z'].forEach((k) => near(a[k], b[k], by, `${what} ${k}`));
    const cross = (a, b) => ({
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x,
    });
    const still = { x: 0, y: 0, z: 0 };
    // The flick in the text: 10 radians a second, 15 cm away.
    same(
      speedAt({ linear: still, angular: { x: 10, y: 0, z: 0 } }, still, {
        x: 0,
        y: 0.15,
        z: 0,
      }),
      { x: 0, y: 0, z: 1.5 },
      1e-9,
      'flick',
    );
    assert.equal(speedAt({ linear: still }, still, still), null);
    assert.equal(speedAt({ angular: still }, still, still), null);
    for (const broken of [NaN, undefined, Infinity])
      for (const args of [
        [{ linear: { ...still, y: broken }, angular: still }, still, still],
        [{ linear: still, angular: { ...still, z: broken } }, still, still],
        [{ linear: still, angular: still }, { ...still, x: broken }, still],
        [{ linear: still, angular: still }, still, { ...still, x: broken }],
      ])
        assert.equal(speedAt(...args), null);

    // Times that tell no speed give none, and a good series with a repeated time or a broken sample keeps its own.
    const at = (times) => times.map((t) => ({ t, x: 3 * t, y: 0, z: -t }));
    for (const times of [[], [1], [0, 0, 0.05], [1, 1, 1, 1], [0, 1e-9, 0.05], [NaN, NaN], [0, 0.01, 0.06]])
      eq(throwSpeed(at(times)), still, `${times}`);
    const even = range(20).map((i) => i / 72);
    same(throwSpeed(at(even)), { x: 3, y: 0, z: -1 }, 1e-9, 'steady');
    same(throwSpeed(at(even.flatMap((t) => [t, t]))), { x: 3, y: 0, z: -1 }, 1e-9, 'each twice');
    const holed = at(even).toSpliced(10, 0, { t: 0.13, x: NaN, y: 0, z: 0 }, { t: null, x: 1, y: 1, z: 1 });
    same(throwSpeed([...holed, { t: NaN, x: 0, y: 0, z: 0 }]), { x: 3, y: 0, z: -1 }, 1e-9, 'broken ones');

    // On a curve the window counts: the middle of what is used lies 0.1 s before the last sample.
    const curve = range(40).map((i) => ({ t: i / 100, x: (i / 100) ** 2, y: 0, z: 0 }));
    near(throwSpeed(curve).x, 2 * (0.39 - 0.05 - 0.05), 1e-9, 'window');

    const limits = makeGrip();
    eq(
      [0.6, 0.69, 0.71].map((s) => limits(s, true, 0.02).event),
      [null, null, 'take'],
    );
    assert.ok(range(50).every(() => limits(0.4, true, 0.02).event === null));
    eq(limits(0, false, 0.3).event, null);
    // Opening has to be seen without a break. After a gap the thing is put down, and thrown again once it is long past.
    const held = () => {
      const grip = makeGrip();
      grip(1, true, 0.01);
      return grip;
    };
    const events = (grip, steps) => steps.map(([s, tracked, dt]) => grip(s, tracked, dt).event);
    eq(
      events(held(), [
        [0, true, 0.04],
        [0, false, 0.2],
        [0, true, 0.02],
      ]),
      [null, null, null],
    );
    eq(
      events(held(), [
        [0, true, 0.04],
        [0, false, 0.2],
        [0, true, 0.02],
        [0, true, 0.04],
      ]),
      [null, null, null, 'put-down'],
    );
    eq(
      events(held(), [
        [1, false, 0.2],
        [1, true, 0.1],
        [0, true, 0.04],
        [0, true, 0.04],
      ]),
      [null, null, null, 'throw'],
    );
    eq(
      events(held(), [
        [0, true, 0.03],
        [0, true, 0.03],
      ]),
      [null, 'throw'],
    );
    eq(
      events(held(), [
        [1, false, 0.2],
        [1, true, 0.01],
        [1, true, 0.01],
      ]),
      [null, null, null],
    );
    // Put down after a long gap, then a new grab: that one may be thrown at once.
    eq(
      events(held(), [
        [1, false, 0.6],
        [1, true, 0.01],
        [0, true, 0.06],
      ]),
      ['put-down', 'take', 'throw'],
    );
    // A strength that isn't a number takes nothing, and counts as lost tracking for a thing that is held.
    for (const none of [NaN, undefined, null]) {
      eq(makeGrip()(none, true, 0.01), { holding: false, event: null, frozen: false });
      eq(
        events(held(), [
          [none, true, 0.3],
          [none, true, 0.3],
        ]),
        [null, 'put-down'],
      );
    }
    for (const dt of [NaN, -1, undefined, Infinity]) assert.throws(() => held()(1, true, dt), /length/);

    // One hand that moves and turns about a slanted axis. Two poses are fixed to it, as grip and aim are on a controller.
    const [axis, rate] = [{ x: 2 / 7, y: 3 / 7, z: 6 / 7 }, 12];
    const spun = (p, t) => {
      const [c, s] = [Math.cos(rate * t), Math.sin(rate * t)];
      const along = (axis.x * p.x + axis.y * p.y + axis.z * p.z) * (1 - c);
      const side = cross(axis, p);
      const at = (k) => p[k] * c + side[k] * s + axis[k] * along;
      return {
        x: at('x') + 1.5 * t,
        y: at('y') + 1 + 0.5 * t,
        z: at('z') - 2 * t,
      };
    };
    const [grip, aim, thing] = [
      { x: 0, y: 0, z: 0 },
      { x: 0.01, y: 0.03, z: -0.09 },
      { x: 0.02, y: 0.12, z: -0.05 },
    ];
    const speed = (p) => {
      const [a, b] = [spun(p, 0.3 - 1e-5), spun(p, 0.3 + 1e-5)];
      return {
        x: (b.x - a.x) / 2e-5,
        y: (b.y - a.y) / 2e-5,
        z: (b.z - a.z) / 2e-5,
      };
    };
    const angular = { x: axis.x * rate, y: axis.y * rate, z: axis.z * rate };
    const from = (p) => speedAt({ linear: speed(p), angular }, spun(p, 0.3), spun(thing, 0.3));
    same(from(grip), speed(thing), 1e-4, 'from grip');
    same(from(aim), speed(thing), 1e-4, 'from aim'); // another controller, the same throw
    const gap = Math.hypot(...['x', 'y', 'z'].map((k) => speed(grip)[k] - speed(aim)[k]));
    assert.ok(gap > 0.5, 'the raw speeds of the two poses differ');
    // Samples of the thing itself hold the flick already.
    const slow = range(40).map((i) => ({
      t: i / 1000,
      ...spun(thing, i / 1000),
    }));
    const [seen, middle] = [throwSpeed(slow, { over: 0.004, skip: 0.01 }), 0.027];
    const [a, b] = [spun(thing, middle - 1e-5), spun(thing, middle + 1e-5)];
    same(seen, { x: (b.x - a.x) / 2e-5, y: (b.y - a.y) / 2e-5, z: (b.z - a.z) / 2e-5 }, 0.01, 'samples');

    // The rig: yaw 90 turns forward (+z) to +x, as in the guide on turning.
    same(toWorld({ x: 0, y: 1, z: 3 }, { yaw: 90 }), { x: 3, y: 1, z: 0 }, 1e-9, 'turned');
    same(
      toWorld({ x: 1, y: 0, z: 0 }, { yaw: 90, moving: { x: 3, y: 2, z: 5 } }),
      { x: 3, y: 2, z: 4 },
      1e-9,
      'moving',
    );
    same(toWorld({ x: 1, y: 2, z: 3 }), { x: 1, y: 2, z: 3 }, 1e-9, 'plain');
    // Converting before or after the sum has to give one answer. With an ordinary arrow for the spin it doesn't.
    const arm = { x: 0.02, y: 0.12, z: -0.05 };
    const before = cross(toUnity.spin(angular), toUnity.arrow(arm));
    same(before, toUnity.arrow(cross(angular, arm)), 1e-9, 'axes');
    assert.ok(Math.abs(cross(toUnity.arrow(angular), toUnity.arrow(arm)).x - before.x) > 0.1);
  },
};
