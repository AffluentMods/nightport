// What the JavaScript in each guide has to do, written apart from the guides. ../../knowledge-examples.test.ts takes the code out of
// backend-advanced.json and hands it to these. `breaks` are mistakes put into that code on purpose: with each of them
// the test has to fail, or it tests nothing. Made-up data only, no network.
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { breaks, filesAndRows } from './files-and-rows.mjs';

const { deepEqual, equal, ok, throws, rejects, match } = assert;
const upTo = (n) => Array.from({ length: n }, (_, i) => i);
const DAY = 86400000;

/** A seeded source of chance, so a failure can be seen again. */
export function chance(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const shuffled = (list, random) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const orders = (list) =>
  list.length < 2 ? [list] : list.flatMap((x, i) => orders(list.toSpliced(i, 1)).map((rest) => [x, ...rest]));

/** A folder of its own for `work(dir, keep)`. What was given to keep() is closed first, also after a failure. */
async function inFolder(work) {
  const opened = [];
  const keep = (x) => (opened.push(x), x);
  const dir = mkdtempSync(join(tmpdir(), 'guides-'));
  try {
    return await work(dir, keep);
  } finally {
    for (const x of opened) {
      try {
        x.close();
      } catch {} // closed by the test itself
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

export const examples = {
  'backend/small-host/room-for-one-more': {
    run({ fits, afterLoss, daysLeft, stalls }) {
      const guest = (name, max, must = true) => ({ name, max, must });
      deepEqual(fits({ memory: 32768, reserve: 6144 }, [guest('a', 8192), guest('b', 4096)]), {
        promised: 12288,
        free: 14336,
      });
      ok(fits({ memory: 8192, reserve: 2048 }, [guest('a', 8192)]).free < 0);
      const host = (name, memory, guests) => ({ name, memory, reserve: 2048, guests });
      const hosts = [
        host('one', 16384, [guest('db', 8192), guest('web', 3072), guest('test', 4096, false)]),
        host('two', 16384, [guest('mail', 4096), guest('media', 8192, false)]),
      ];
      deepEqual(afterLoss(hosts), [
        { gone: 'one', homeless: ['web'] },
        { gone: 'two', homeless: ['mail'] },
      ]);
      const grow = (perDay, from = 500) => upTo(10).map((d) => [d, from + d * perDay]);
      equal(daysLeft(grow(10), 1000), 31);
      equal(daysLeft(grow(-1), 1000), null);
      equal(daysLeft(grow(10, 900), 1000), 0);
      equal(daysLeft(grow(10).slice(0, 2), 1000), null);
      const text = (some, full) =>
        `some avg10=90.00 avg60=50.00 avg300=${some} total=1\nfull avg10=80.00 avg60=40.00 avg300=${full} total=1\n`;
      deepEqual(stalls(text('3.10', '0.40')), { some: 3.1, full: 0.4, short: false });
      equal(stalls(text('3.10', '2.50')).short, true);
      equal(stalls(text('11.00', '0.00')).short, true);
    },
    breaks: [
      ['(sum, g) => sum + g.max', '(sum, g) => sum + g.max / 2'],
      ['h.guests.filter((g) => g.must)', 'h.guests'],
      ['best.free -= g.max', 'best.free -= 0'],
      ['n < 7', 'n < 2'],
      ['avg300=', 'avg10='],
    ],
  },

  'backend/small-host/power-cut-shutdown-order': {
    run({ plan, watch, mayStart }) {
      const steps = [
        { name: 'apps', seconds: [30, 60, 20, 20, 40] },
        { name: 'databases', seconds: [90] },
        { name: 'storage', seconds: [120] },
      ];
      const p = plan({ steps, battery: 900, atOnce: 2 });
      deepEqual(
        p.lines.map((l) => [l.name, l.starts, l.takes]),
        [
          ['apps', 0, 90],
          ['databases', 90, 90],
          ['storage', 180, 120],
        ],
      );
      deepEqual([p.needs, p.usable, p.startAfter, p.fits], [300, 630, 330, true]);
      equal(plan({ steps, battery: 400, atOnce: 2 }).fits, false);
      const flicker = watch(p);
      equal(flicker({ now: 0, onBattery: false }), 'mains');
      equal(flicker({ now: 10, onBattery: true }), 'waiting');
      equal(flicker({ now: 20, onBattery: false }), 'mains');
      // The clock starts again with the second cut.
      equal(flicker({ now: 330, onBattery: true }), 'waiting');
      equal(flicker({ now: 659, onBattery: true }), 'waiting');
      equal(flicker({ now: 660, onBattery: true }), 'down');
      equal(flicker({ now: 661, onBattery: false }), 'down');
      equal(watch(p)({ now: 5, onBattery: true, low: true }), 'down');
      // "Low" while the mains are on is a charging battery, not a cut.
      equal(watch(p)({ now: 5, onBattery: false, low: true }), 'mains');
      equal(mayStart({ charge: 0.4, battery: 900, needs: 300 }), false);
      equal(mayStart({ charge: 0.5, battery: 900, needs: 300 }), true);
    },
    breaks: [
      ['lanes[lanes.indexOf(Math.min(...lanes))] += s', 'lanes[0] += s'],
      ['since ??= now', 'since = now'],
      ['if (!onBattery) since = null;', 'if (!onBattery) since ??= null;'],
      ['since !== null && (low', '(low'],
      ['battery * (1 - margin))', 'battery)'],
    ],
  },

  'backend/small-host/two-nodes-and-a-vote': {
    run({ whoMayRun, takeover, guard }) {
      const pair = (witness, groups) => whoMayRun({ nodes: ['a', 'b'], witness, groups }).map((g) => g.nodes.join('+'));
      deepEqual(pair(false, [['a', 'b']]), ['a+b']);
      deepEqual(pair(false, [['a'], ['b']]), []);
      deepEqual(pair(true, [['a', 'witness'], ['b']]), ['a']);
      deepEqual(pair(true, [['a'], ['b'], ['witness']]), []);
      deepEqual(pair(true, [['a', 'b']]), ['a+b']);
      deepEqual(pair(true, [['b']]), []); // the witness was a guest on a
      throws(() => whoMayRun({ nodes: ['a', 'b', 'c'], witness: true, groups: [] }));
      // However the machines fall apart, there are never two winners.
      const random = chance(7);
      for (const n of [2, 3, 4, 5, 6])
        for (let i = 0; i < 300; i++) {
          const nodes = upTo(n).map((x) => `n${x}`);
          const witness = n % 2 === 0;
          const groups = [[], [], []];
          for (const x of [...nodes, ...(witness ? ['witness'] : [])]) groups[Math.floor(random() * 4)]?.push(x);
          ok(whoMayRun({ nodes, witness, groups }).length <= 1);
        }
      equal(takeover({ lostAt: 100 }), 190);
      equal(takeover({ lostAt: 100, confirmedOffAt: 112 }), 112);
      const store = guard();
      const first = store.own();
      ok(store.write(first, 'k', 1));
      const second = store.own();
      ok(store.write(second, 'k', 2));
      equal(store.write(first, 'k', 3), false);
      equal(store.read('k'), 2);
    },
    breaks: [
      ['Math.floor(all / 2) + 1', 'Math.floor(all / 2)'],
      ['if (mine !== epoch) return false;', ''],
      ['witness && nodes.length % 2', 'false'],
      ['watchdog + margin', 'margin'],
    ],
  },

  'backend/capacity/connections-across-copies': {
    async run({ share, busy, advise, pool }) {
      deepEqual(share({ max: 100, copies: 6 }), { free: 92, alive: 6, each: 15 });
      deepEqual(share({ max: 100, copies: 6, surge: 3 }), { free: 92, alive: 9, each: 10 });
      equal(busy({ perSecond: 400, holdMs: 10, burst: 1 }), 4);
      equal(busy({ perSecond: 400, holdMs: 200, burst: 1 }), 80);
      const at = (more) => advise({ cores: 8, max: 100, copies: 3, surge: 1, needPerCopy: 5, ...more });
      deepEqual([at().do, at().size, at().open], ['set the pool', 5, 20]);
      equal(at({ needPerCopy: 10 }).do, 'hold connections for a shorter time');
      equal(at({ copies: 60 }).do, 'put a pooler in between');
      equal(at({ copies: 200 }).do, 'put a pooler in between');

      const p = pool(2, { patience: 300, line: 3 });
      let now = 0;
      let most = 0;
      const order = [];
      const job = (name, ms) => () =>
        new Promise((done) => {
          most = Math.max(most, ++now);
          order.push(name);
          setTimeout(() => {
            now--;
            done(name);
          }, ms);
        });
      const all = await Promise.allSettled(upTo(6).map((i) => p.run(job(i, 5))));
      deepEqual(
        all.map((r) => r.status === 'fulfilled'),
        [true, true, true, true, true, false], // the line holds 3
      );
      equal(most, 2);
      deepEqual(order, [0, 1, 2, 3, 4]);
      const long = [p.run(job('x', 1200)), p.run(job('y', 1200))];
      const start = performance.now();
      await rejects(p.run(job('late', 1)), /busy/);
      ok(performance.now() - start < 1100);
      await Promise.all(long);
      await rejects(
        p.run(async () => {
          throw new Error('work failed');
        }),
        /work failed/,
      );
      await Promise.all([p.run(job('a', 1)), p.run(job('b', 1))]); // both places are free again
      equal(p.stats.refused, 2);
    },
    breaks: [
      ['copies + surge', 'copies'],
      ['needPerCopy > s.each', 's.each < 1'],
      ['} finally {\n        give();\n      }', '} finally {\n      }'],
      ['waiting.length >= line', 'false'],
      ['waiting.shift()', 'waiting.pop()'],
      ['refuse(no);\n      }, patience);', '}, patience);'],
    ],
  },

  'backend/queue-pressure/when-is-the-backlog-gone': {
    run({ drain, capacityFor, lanes }) {
      // The sentences of the guide: 80% busy means four hours for one hour of outage, twice the capacity one hour.
      equal(drain({ backlog: 80 * 3600, capacity: 100, arrivals: 80 }).seconds, 4 * 3600);
      equal(drain({ backlog: 80 * 3600, capacity: 160, arrivals: 80 }).seconds, 3600);
      equal(drain({ backlog: 5, capacity: 80, arrivals: 80 }).seconds, null);
      equal(capacityFor({ arrivals: 80, outage: 3600, within: 1800 }), 240);

      const rules = {
        receipt: { fresh: 60 },
        code: { fresh: 60, useless: 300 },
        stock: { fresh: 60, latest: true },
      };
      const q = lanes(rules);
      throws(() => q.add({ kind: 'other', at: 0 }));
      for (const i of upTo(3000)) q.add({ kind: 'receipt', at: i, id: `old${i}` });
      for (const i of upTo(50)) q.add({ kind: 'code', at: 10 + i, id: `code${i}` });
      for (const i of upTo(40)) q.add({ kind: 'stock', at: 100 + i, item: i % 4, id: `stock${i}` });
      // From 3600 on, one message comes in a second and five can be done.
      const done = [];
      let worst = 0;
      let last = null;
      for (let t = 3600; last === null && t < 9000; t++) {
        if (t < 5000) q.add({ kind: 'receipt', at: t, id: `new${t}` });
        for (let i = 0; i < 5; i++) {
          const m = q.next(t);
          if (!m) {
            if (t > 5000) last ??= t;
            break;
          }
          done.push(m.id);
          if (m.id.startsWith('new')) worst = Math.max(worst, t - m.at);
        }
      }
      ok(worst <= 1, `fresh work waited ${worst}`);
      equal(done.filter((id) => id.startsWith('old')).length, 3000);
      equal(done.filter((id) => id.startsWith('code')).length, 0);
      equal(done.filter((id) => id.startsWith('stock')).length, 4);
      deepEqual(q.dropped, { old: 50, replaced: 36 });
      equal(q.size(), 0);
      equal(new Set(done).size, done.length);

      // With live work without end, the slow lane still gets its share.
      const busyDay = lanes(rules);
      for (const i of upTo(100)) busyDay.add({ kind: 'receipt', at: 0, id: `old${i}` });
      for (const i of upTo(1000)) busyDay.add({ kind: 'receipt', at: 1000, id: `new${i}` });
      const first = upTo(100).map(() => busyDay.next(1000).id);
      equal(first.filter((id) => id.startsWith('old')).length, 20);
    },
    breaks: [
      ['capacity - arrivals;', 'capacity;'],
      ['1 + outage / within', 'outage / within'],
      ['now - live[0].at > rules', 'false && now - live[0].at > rules'],
      ['slowTurn ? [slow, live] : [live, slow]', '[live, slow]'],
      ['now - m.at > rule.useless', 'false'],
      ['!== m)', '=== null)'],
    ],
  },

  'backend/queue-pressure/set-aside-and-send-back': {
    async run({ Stays, worker }) {
      const effects = [];
      let bug = true;
      let down = false;
      const w = worker({
        tries: 3,
        async handle(m) {
          if (down) throw new Error('timeout');
          if (m.bad && bug) throw new Stays('no address');
          effects.push(m.id);
        },
      });
      const many = upTo(1001).map((i) => ({ id: i, at: i, bad: i === 500 }));
      for (const m of many) await w.take(m);
      equal(effects.length, 1000);
      deepEqual(
        w.aside.map((m) => [m.id, m.why, m.version, m.firstSeen, m.tries]),
        [[500, 'no address', 'v1', 500, undefined]],
      );
      bug = false;
      deepEqual(await w.sendBack(), { sent: 1, bad: 0, stopped: false, left: 0 });
      equal(await w.take(many[500]), 'done');
      equal(effects.length, 1001);

      down = true;
      const m = { id: 'slow', at: 1 };
      deepEqual([await w.take(m), await w.take(m), await w.take(m)], ['again', 'again', 'aside']);
      match(w.aside[0].why, /3 times: timeout/);

      // Later messages of the same record wait, others go on, and the order holds when they are sent back.
      const log = [];
      bug = true;
      const v = worker({
        async handle(x) {
          if (x.bad && bug) throw new Stays('bug');
          log.push(x.id);
        },
      });
      for (const x of [
        { id: 'a1', record: 'a', bad: true },
        { id: 'a2', record: 'a' },
        { id: 'b1', record: 'b' },
        { id: 'a3', record: 'a' },
      ])
        await v.take(x);
      deepEqual(log, ['b1']);
      // Still broken: one real failure, the others only wait. Nothing is lost.
      const again = await v.sendBack();
      deepEqual([again.sent, again.bad, v.aside.map((x) => x.id)], [3, 1, ['a1', 'a2', 'a3']]);
      bug = false;
      await v.sendBack();
      deepEqual(log, ['b1', 'a1', 'a2', 'a3']);

      const all = worker({
        async handle() {
          throw new Stays('still broken');
        },
      });
      for (const i of upTo(500)) await all.take({ id: i, at: 0 });
      let pauses = 0;
      const r = await all.sendBack({
        pause: async () => {
          pauses++;
        },
      });
      deepEqual(r, { sent: 10, bad: 10, stopped: true, left: 490 });
      equal(pauses, 9);
      equal(all.aside.length, 500);
    },
    breaks: [
      ['if (done.has(m.id)) return', 'if (false) return'],
      ['if (m.record && blocked.has(m.record))', 'if (false)'],
      ['e instanceof Stays', 'false'],
      ['aside.push(...go);\n        return', 'return'],
      ['m.tries >= tries', 'm.tries > tries'],
      ['blocked.clear();', ''],
    ],
  },

  'backend/queue-pressure/fair-turns-for-customers': {
    run({ turns }) {
      const t = turns({ workers: 10, each: 4 });
      for (const i of upTo(50000)) t.add('big', i);
      for (const c of upTo(20)) t.add(`small${c}`, 0);
      const running = [];
      const startedAt = new Map();
      for (let step = 0; step < 12; step++) {
        for (let j = t.next(); j; j = t.next()) {
          running.push(j);
          if (!startedAt.has(j.customer)) startedAt.set(j.customer, step);
          ok(running.length <= 10);
        }
        for (const j of running.splice(0)) t.done(j.customer);
      }
      equal(startedAt.size, 21);
      ok(Math.max(...startedAt.values()) <= 2);
      // Alone, it may use all workers but one, and keeps the order of its jobs.
      const alone = turns({ workers: 10, each: 4 });
      for (const i of upTo(100)) alone.add('big', i);
      const got = [];
      for (let j = alone.next(); j; j = alone.next()) got.push(j.job);
      deepEqual(got, upTo(9));
      alone.add('small', 'x');
      deepEqual(alone.next(), { customer: 'small', job: 'x' });
      equal(alone.next(), null);
      alone.done('small');
      equal(alone.running('small'), 0);
      // While others have work, the limit holds.
      const both = turns({ workers: 10, each: 4 });
      for (const i of upTo(100)) for (const c of ['a', 'b']) both.add(c, i);
      upTo(8).forEach(() => both.next());
      deepEqual([both.running('a'), both.running('b')], [4, 4]);
      // Weights: three turns against one.
      const w = turns({ workers: 1, each: 1, borrow: false, weight: (c) => (c === 'pro' ? 3 : 1) });
      for (const i of upTo(30)) for (const c of ['free', 'pro']) w.add(c, i);
      const line = upTo(8).map(() => {
        const { customer } = w.next();
        w.done(customer);
        return customer;
      });
      equal(line.join(' '), 'free pro pro pro free pro pro pro');
    },
    breaks: [
      ['waiting.delete(c);\n        waiting.set(c, jobs);', ''],
      ['has(c) < each', 'true'],
      ['busy < workers - 1', 'busy < workers'],
      ['jobs.length && left > 0', 'false'],
      ['busy--;', ''],
    ],
  },

  'backend/backups/files-and-rows-together': {
    run(code) {
      const { app, compare, nameOf } = code;
      const random = chance(3);
      const bytes = (n) => Buffer.from(`file ${n}`);
      for (let round = 0; round < 20; round++) {
        const a = app();
        let n = 0;
        let now = 0;
        const some = (steps) => {
          for (let i = 0; i < steps; i++) {
            now += DAY / 200;
            if (random() < 0.6 || !a.rows.size) a.save(`r${n}`, bytes(n++ % 50));
            else a.remove([...a.rows.keys()][Math.floor(random() * a.rows.size)], now);
            a.sweep(now, 30);
          }
        };
        some(400);
        const rows = new Map(a.rows); // the dump
        some(400); // the app goes on: 2 days
        const files = new Map(a.files); // and only now the files
        const r = compare(rows, files);
        deepEqual([r.missing, r.damaged, r.good], [[], [], rows.size]);
        // The oldest backup kept, with the files of 30 days later.
        some(200 * 28);
        deepEqual(compare(rows, a.files).missing, []);
      }
      const b = app();
      b.save('one', bytes(1));
      b.save('same', bytes(1));
      equal(b.files.size, 1);
      b.remove('one', 0);
      equal(b.sweep(999 * DAY, 30), 0); // another row still has it
      b.remove('same', 0);
      equal(b.sweep(37 * DAY, 30), 0);
      equal(b.sweep(38 * DAY, 30), 1);
      equal(b.files.size, 0);
      b.save('x', bytes(2));
      b.remove('x', 0);
      b.save('y', bytes(2)); // wanted again
      equal(b.sweep(999 * DAY, 30), 0);
      const bad = new Map([[nameOf(bytes(2)), Buffer.alloc(0)]]);
      deepEqual(compare(b.rows, bad), { good: 0, missing: [], damaged: ['y'], unowned: [] });
      deepEqual(compare(new Map(), bad).unowned.length, 1);
      deepEqual(compare(b.rows, new Map()).missing, ['y']);
      return filesAndRows(code);
    },
    breaks: [
      ...breaks,
      ['(keepDays + spareDays) * 86400000', '0'],
      ['if (row && ![...rows.values()].some((r) => r.file === row.file))', 'if (row)'],
      ['removed.delete(file);\n      rows.set', 'rows.set'],
      ['nameOf(bytes) !== row.file', 'false'],
    ],
  },

  'backend/backups/rewind-to-a-minute': {
    run({ parse, nameOf, gaps, choose, bytesPerDay }) {
      deepEqual(parse('0000000100000002000000FF'), { timeline: 1, number: 767 });
      equal(nameOf({ timeline: 1, number: 768 }), '000000010000000300000000');
      for (const no of ['00000002.history', '000000010000000300000000.partial', '000000010000000300000100', ''])
        equal(parse(no), null);
      const from = '0000000100000000000000FD';
      const names = upTo(8).map((i) => nameOf({ timeline: 1, number: 253 + i }));
      deepEqual(gaps(names, from), []);
      deepEqual(
        gaps(
          names.filter((_, i) => i !== 3),
          from,
        ),
        ['000000010000000100000000'],
      );
      deepEqual(gaps(names.slice(1), from), [from]);
      // Files of another timeline fill no hole.
      deepEqual(gaps([...names.slice(0, 2), names[2].replace(/^.{8}/, '00000002'), names[3]], from), [names[2]]);
      const files = names.map((name, i) => ({ name, stored: 1000 + i * 100 }));
      const bases = [
        { label: 'sunday', finished: 1050, firstWal: names[0] },
        { label: 'later', finished: 1450, firstWal: names[4] },
      ];
      deepEqual(choose({ target: 1320, bases, files }), { ok: true, base: 'sunday' });
      deepEqual(choose({ target: 1550, bases, files }), { ok: true, base: 'later' });
      equal(choose({ target: 1000, bases, files }).ok, false);
      match(choose({ target: 5000, bases, files }).why, /ends before/);
      const holed = files.filter((_, i) => i !== 3);
      match(choose({ target: 1420, bases, files: holed }).why, /missing 000000010000000100000000/);
      equal(choose({ target: 1150, bases, files: holed }).ok, true); // the hole comes later
      equal(choose({ target: 1550, bases, files: holed }).ok, true); // the later base doesn't need it
      ok(Math.abs(bytesPerDay(60) / 1e9 - 24.2) < 0.1);
      ok(Math.abs(bytesPerDay(60) / 1024 ** 3 - 22.5) < 0.1);
    },
    breaks: [
      ['part < SEGMENTS', 'true'],
      ['x.timeline === start.timeline', 'true'],
      ['b.finished <= target', 'true'],
      ['slice(0, end + 1)', 'slice(0)'],
      ['if (end < 0)', 'if (false)'],
      ['number % SEGMENTS]', 'number]'],
    ],
  },

  'backend/backups/keep-thin-and-undeletable': {
    run({ byWindow, byCount, odd, RULES }) {
      const now = Date.UTC(2026, 11, 30, 12);
      const hourly = upTo(400 * 24).map((h) => ({ id: `h${h}`, at: now - h * 3600000, size: 1000 }));
      const kept = byWindow(hourly, now);
      ok(kept.size > 60 && kept.size < 90, `${kept.size}`);
      ok(kept.has('h0') && kept.has('h47'));
      ok(kept.has('h109') && !kept.has('h110') && !kept.has('h120')); // of a day five days ago, 23:00 and nothing else
      const ages = hourly.filter((c) => kept.has(c.id)).map((c) => (now - c.at) / DAY);
      ok(Math.max(...ages) > 330 && Math.max(...ages) <= 365);
      // Thinning what is thinned already takes nothing more away on the same day.
      const once = hourly.filter((c) => kept.has(c.id));
      equal(byWindow(once, now).size, once.length);

      // The attack: a real copy each day at noon, and one empty newer one in each week.
      const real = upTo(60).map((d) => ({ id: `real${d}`, at: now - 3600000 - d * DAY, size: 1000 }));
      const monday = Date.UTC(2026, 11, 28);
      const planted = upTo(9).map((w) => ({
        id: `fake${w}`,
        at: w ? monday - w * 7 * DAY + 6 * DAY + 23.5 * 3600000 : now - 60000,
        size: 0,
      }));
      const both = [...real, ...planted];
      const counted = byCount(both, 3);
      equal([...counted].filter((id) => id.startsWith('real')).length, 0);
      equal(counted.size, 3);
      const windowed = [...byWindow(both, now, RULES)].filter((id) => id.startsWith('real'));
      ok(windowed.length >= 10, `${windowed.length} real ones are left`);
      ok(odd(both, now).some((w) => w.includes('shrank')));
      deepEqual(odd(real, now), []);
      deepEqual(odd([...real, { id: 'f', at: now + DAY, size: 1000 }], now), ['a copy from the future']);
      ok(byWindow([{ id: 'f', at: now + DAY }], now).has('f'));
      match(
        odd(
          upTo(40).map((i) => ({ id: `${i}`, at: now - i * 1000, size: 5 })),
          now,
        )[0],
        /40 copies on/,
      );
      deepEqual(odd(real.slice(5), now), ['no copy in the last 2 days']);
      deepEqual(odd([], now), ['no copy in the last 2 days']);
    },
    breaks: [
      ['best.get(k).at < c.at', 'best.get(k).at > c.at'],
      ['now - c.at > within', 'false'],
      ['+ 6) % 7) * DAY, 10)', '+ 6) % 7) * 0, 10)'],
      ['c.size < sorted[i - 1].size * shrink', 'false'],
      ['n > mostPerDay', 'false'],
    ],
  },

  'backend/backups/copy-a-live-sqlite-file': {
    run: ({ inspect, copyLive, restore }) =>
      inFolder((dir, keep) => {
        const live = join(dir, 'app.db');
        const backup = join(dir, 'backup.db');
        const db = keep(new DatabaseSync(live));
        db.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE a (n INTEGER) STRICT;');
        db.exec('CREATE TABLE b (n INTEGER) STRICT;');
        const pair = (n) => db.exec(`BEGIN; INSERT INTO a VALUES (${n}); INSERT INTO b VALUES (${n}); COMMIT;`);
        const count = (path, table = 'a') => {
          const d = new DatabaseSync(path, { readOnly: true });
          try {
            return d.prepare(`SELECT count(*) AS n FROM ${table}`).get().n;
          } finally {
            d.close();
          }
        };
        upTo(50).forEach(pair);
        // A plain copy of the main file, while the changes are in the -wal file: rows or even the table are missing.
        const plain = join(dir, 'plain.db');
        copyFileSync(live, plain);
        let seen = 0;
        try {
          seen = count(plain);
        } catch {}
        ok(seen < 50, 'the plain copy should lack rows, or this test tests nothing');

        copyLive(live, backup, { a: 50 });
        equal(count(backup), 50);
        // Half of a pair is written and not committed: neither half is in the copy.
        db.exec('BEGIN; INSERT INTO a VALUES (50);');
        copyLive(live, backup);
        deepEqual([count(backup, 'a'), count(backup, 'b')], [50, 50]);
        db.exec('INSERT INTO b VALUES (50); COMMIT;');
        copyLive(live, backup);
        deepEqual([count(backup, 'a'), count(backup, 'b')], [51, 51]);
        ok(!existsSync(`${backup}.part`));

        throws(() => copyLive(live, backup, { a: 1000 }), /expected at least 1000/);
        equal(count(backup), 51); // the good one is still there
        ok(!existsSync(`${backup}.part`));
        throws(() => copyLive(join(dir, 'typo.db'), backup), /no database/);
        ok(!existsSync(join(dir, 'typo.db')));
        const junk = join(dir, 'junk.db');
        writeFileSync(junk, Buffer.alloc(8192, 7));
        match(inspect(junk), /cannot be read|damaged/);
        match(inspect(backup, { nope: 1 }), /no such table/);

        pair(51);
        throws(() => restore(backup, live), /unsaved changes/);
        db.close();
        restore(backup, live);
        equal(count(live), 51);
        ok(existsSync(backup));
      }),
    breaks: [
      ["db.prepare('VACUUM INTO ?').run(to)", 'copyFileSync(from, to)'],
      ['if (n < least)', 'if (false)'],
      ['renameSync(part, to);', ''],
      ['if (!existsSync(from))', 'if (false)'],
      ['if (existsSync(`${live}-wal`)', 'if (false'],
    ],
    // The first mistake needs a name the guide's code doesn't import.
    before: "import { copyFileSync } from 'node:fs';\n",
  },

  'backend/backups/one-customers-rows-back': {
    run({ plan, apply }) {
      const tables = [
        { name: 'projects', owner: (r) => r.customer },
        { name: 'tasks', owner: (r) => r.customer, parent: ['projects', 'project'] },
      ];
      const project = (customer, name, updatedAt = 1) => ({ customer, name, updatedAt });
      const task = (customer, project, text, updatedAt = 1) => ({ customer, project, text, updatedAt });
      const old = {
        projects: new Map([
          ['p1', project('ada', 'House')],
          ['p2', project('ada', 'Garden')],
          ['p3', project('ada', 'Roof')],
          ['p9', project('bob', 'Boat')],
        ]),
        tasks: new Map([
          ['t1', task('ada', 'p1', 'paint')],
          ['t2', task('ada', 'p2', 'dig')],
          ['t9', task('bob', 'p9', 'sail')],
        ]),
      };
      // The accident at 100: p1 and its task gone, p2 spoilt. Later p3 was renamed by hand, and work went on.
      const now = {
        projects: new Map([
          ['p2', project('ada', '???', 100)],
          ['p3', project('ada', 'New roof', 150)],
          ['p4', project('ada', 'Fence', 160)],
          ['p9', project('bob', 'Ship', 170)],
        ]),
        tasks: new Map([['t2', task('ada', 'p2', 'dig')]]),
      };
      const copy = structuredClone(now);
      const p = plan({ tables, old, now, customer: 'ada', badAt: 100 });
      deepEqual(p.count, { insert: 2, revert: 1, ask: 1, same: 1, newer: 1, skipped: 0 });
      deepEqual(
        p.steps.map((s) => `${s.do} ${s.id}`),
        ['insert p1', 'revert p2', 'ask p3', 'insert t1'],
      );
      const log = [];
      const next = apply(p, now, { by: 'support', at: 200, seen: copy, log });
      deepEqual(next.projects.get('p1'), project('ada', 'House', 200));
      equal(next.projects.get('p2').name, 'Garden');
      equal(next.projects.get('p3').name, 'New roof');
      equal(next.projects.get('p9').name, 'Ship');
      ok(!next.tasks.has('t9')); // bob's own loss is bob's to ask about
      equal(log.length, 3);
      ok(log.every((l) => l.quiet && l.by === 'support'));
      deepEqual(now, copy); // nothing was written in place
      const twice = plan({ tables, old, now: next, customer: 'ada', badAt: 100 });
      deepEqual([twice.count.insert, twice.count.revert], [0, 0]);
      // Someone changed a row between the look and the write.
      const moved = structuredClone(now);
      moved.projects.set('p1', project('ada', 'Again', 190));
      const quiet = [];
      throws(() => apply(p, moved, { by: 'support', at: 200, seen: copy, log: quiet }), /p1 changed/);
      equal(quiet.length, 0);
      // A child whose parent isn't there is left out and named.
      const orphan = { projects: new Map(), tasks: old.tasks };
      deepEqual(
        plan({ tables, old: orphan, now: { projects: new Map(), tasks: new Map() }, customer: 'ada', badAt: 1 }).count
          .skipped,
        2,
      );
      const taken = { ...now, projects: new Map([['p1', project('bob', 'Mine')]]) };
      ok(plan({ tables, old, now: taken, customer: 'ada', badAt: 100 }).steps.some((s) => /someone else/.test(s.why)));
    },
    breaks: [
      ['if (owner(row) !== customer) continue;', ''],
      ['today.updatedAt > badAt', 'false'],
      ['&& !back.has(`${parent[0]} ${up}`)', ''],
      ['throw new Error(`${table} ${id} changed meanwhile`)', 'void 0'],
      ['today && same(row, today)', 'false'],
    ],
  },

  'backend/region-outage/move-once-and-fence': {
    run({ decide, permit, gate, stillOld }) {
      const from = (...oks) => oks.map((x, i) => ({ from: `place${i}`, ok: x }));
      const at = (more) =>
        decide({
          seen: from(false, false, true),
          downFor: 60,
          wait: 45,
          moveTakes: 40,
          lagSeconds: 5,
          mayLose: 30,
          standbyReady: true,
          yes: true,
          ...more,
        }).do;
      equal(at(), 'move');
      equal(at({ yes: false }), 'ask');
      equal(at({ seen: from(false, false) }), 'look');
      equal(at({ seen: upTo(5).map(() => ({ from: 'one place', ok: false })) }), 'look');
      equal(at({ seen: from(false, true, true) }), 'look');
      equal(at({ seen: from(false, false, true, true) }), 'look');
      equal(at({ downFor: 10 }), 'wait');
      equal(at({ lagSeconds: 31 }), 'ask');
      equal(at({ standbyReady: false }), 'stay');

      let t = 0;
      const p = permit(() => t, 30);
      deepEqual(p.take('old'), { ok: true, epoch: 1 });
      t = 20;
      ok(p.renew('old', 1));
      t = 49;
      deepEqual(p.take('new'), { ok: false, freeIn: 1 });
      t = 50;
      equal(p.renew('old', 1), false); // run out is run out, also for the owner
      deepEqual(p.take('new'), { ok: true, epoch: 2 });
      equal(p.renew('old', 1), false);
      const g = gate();
      equal(g(1, () => 'a').value, 'a');
      equal(g(2, () => 'b').value, 'b');
      let sent = 0;
      equal(g(1, () => sent++).status, 421);
      equal(sent, 0);
      equal(stillOld(0, 60), 1);
      equal(stillOld(30, 60), 0.5);
      equal(stillOld(3600, 60), 0.02);
    },
    breaks: [
      ['new Set(seen.map((s) => s.from)).size < 3', 'seen.length < 3'],
      ['bad * 2 <= seen.length', 'bad * 2 < seen.length'],
      ['lagSeconds > mayLose', 'false'],
      ['|| clock() >= state.until) return false', ') return false'],
      ['state.owner && clock() < state.until', 'false'],
      ['if (epoch < highest) return', 'if (false) return'],
    ],
  },

  'backend/region-outage/sort-out-the-lost-writes': {
    run({ sort, book, back }) {
      const live = {
        orders: new Map([['o1', { total: 5, updatedAt: 90 }]]),
        customers: new Map([
          ['c1', { city: 'Ulm', updatedAt: 10 }],
          ['c2', { city: 'Bonn', updatedAt: 120 }],
        ]),
        entries: new Map([['e1', {}]]),
      };
      const lost = [
        { table: 'orders', id: 'o1', kind: 'add', row: { total: 5 }, at: 90 },
        { table: 'orders', id: 'o2', kind: 'add', row: { total: 7 }, at: 95 },
        { table: 'orders', id: 'o2', kind: 'change', row: { total: 8 }, at: 96 },
        { table: 'customers', id: 'c1', kind: 'change', row: { city: 'Kiel' }, at: 97 },
        { table: 'customers', id: 'c2', kind: 'change', row: { city: 'Trier' }, at: 98 },
        { table: 'customers', id: 'c3', kind: 'change', row: { city: 'Jena' }, at: 98 },
        { table: 'entries', id: 'e1', kind: 'take', account: 'x', amount: 3, at: 98 },
        { table: 'entries', id: 'e2', kind: 'take', account: 'x', amount: 9, at: 98 },
        { table: 'mails', id: 'm1', kind: 'action', at: 99 },
        { table: 'payments', id: 'p1', kind: 'outside', at: 99 },
      ];
      const before = structuredClone(live);
      const r = sort({ lost, live, split: 100 });
      const ids = (list) => list.map((w) => w.id);
      deepEqual(
        [ids(r.add), ids(r.apply), ids(r.ask), ids(r.confirm), ids(r.book), ids(r.known)],
        [['o2'], ['o2', 'c1'], ['c2', 'c3'], ['m1', 'p1'], ['e2'], ['o1', 'e1']],
      );
      equal(Object.values(r).flat().length, lost.length);
      equal(r.ask[0].today.city, 'Bonn');
      equal(r.ask[1].today, null);
      deepEqual(live, before);
      // A second time, after the additions were made, there is nothing left to add.
      live.orders.set('o2', { total: 8, updatedAt: 130 });
      live.entries.set('e2', {});
      const twice = sort({ lost, live, split: 100 });
      deepEqual([twice.add, twice.book], [[], []]);
      throws(() => sort({ lost: [{ kind: 'other' }], live, split: 1 }));
      const b = book(new Map([['x', 5]]), r.book);
      deepEqual([b.balances.get('x'), b.below], [-4, [{ account: 'x', short: 4 }]]);
      const done = { saved: true, sorted: true, rebuilt: true, daysAlong: 3, lagBytes: 0, writesStopped: true };
      equal(back(done), 'switch');
      equal(back({ ...done, lagBytes: 1 }), 'wait for the copy');
      equal(back({ ...done, writesStopped: false }), 'stop writes');
      equal(back({ ...done, saved: false }), 'save the old side first');
      equal(back({ ...done, daysAlong: 1 }), 'let it run along');
    },
    breaks: [
      ['today.updatedAt > split', 'false'],
      ['if (today) out.known.push(w);\n      else {', 'if (false) out.known.push(w);\n      else {'],
      ['mine.get(key) ?? ', ''],
      ['if (live.entries?.has(w.id)) out.known.push(w);\n      else out', 'out'],
      ['n < 0', 'n < -100'],
      ["if (!saved) return 'save the old side first';", ''],
    ],
  },

  'backend/observability/log-budget': {
    run({ perDay, cost, heaviest, budget, estimate }) {
      equal(perDay({ requests: 2e6, lines: 12, bytes: 400 }) / 1e9, 9.6);
      equal(perDay({ requests: 2e6, lines: 1, bytes: 1500 }) / 1e9, 3);
      equal(cost({ bytesPerDay: 10e9, daysKept: 14, inPrice: 0.5, storePrice: 0.1 }), 164);
      const rows = [
        ...upTo(80).map(() => ({ place: 'health.ts:9', bytes: 100 })),
        ...upTo(5).map(() => ({ place: 'retry.ts:40', bytes: 300 })),
        ...upTo(5).map((i) => ({ place: `other${i}`, bytes: 100 })),
      ];
      deepEqual(
        heaviest(rows).map((h) => [h.place, h.bytes]),
        [['health.ts:9', 8000]],
      );
      deepEqual(
        heaviest(rows, 0.9).map((h) => h.place),
        ['health.ts:9', 'retry.ts:40'],
      );
      let t = 5 * DAY;
      const open = (more) => {
        const out = [];
        const log = budget({
          perDay: 1e9,
          write: (x) => out.push(JSON.parse(x)),
          clock: () => t,
          random: chance(11),
          ...more,
        });
        return { out, log };
      };
      const a = open();
      const real = 60000;
      let bad = 0;
      for (const i of upTo(real)) {
        const status = i % 600 === 0 ? 500 : 200;
        if (status === 500) bad++;
        a.log({ source: 'web', status, ms: i % 1000 === 1 ? 3000 : 20 });
      }
      equal(a.out.filter((e) => e.status === 500).length, bad);
      equal(a.out.filter((e) => e.ms === 3000).length, real / 1000);
      ok(a.out.length < real * 0.06);
      ok(Math.abs(estimate(a.out) / real - 1) < 0.05, `${estimate(a.out)}`);

      // A loop over the allowance: bytes stop, errors pass, the count of what is missing stays right.
      const b = open({ perDay: 20000, keep: 1 });
      const loops = 50000;
      for (const i of upTo(loops)) {
        t += 10;
        b.log({ source: 'loop', status: i === 40000 ? 500 : 200, ms: 1 });
      }
      const lines = b.out.filter((e) => e.leftOut);
      ok(lines.length >= 7 && lines.length <= 10, `${lines.length} lines about what was left out`);
      ok(JSON.stringify(b.out).length < 30000);
      equal(b.out.filter((e) => e.status === 500).length, 1);
      b.log({ source: 'other', status: 200, ms: 1 });
      equal(b.out.at(-1).source, 'other'); // one source's noise doesn't cost another its lines
      t += DAY;
      equal(b.log({ source: 'loop', status: 200, ms: 1 }), true);
      equal(estimate(b.out), loops + 2);
    },
    breaks: [
      ['event.ms >= slowMs', 'false'],
      ['bad || ', ''],
      ['...event, stands', '...event'],
      ['&& !bad', ''],
      ['now - u.told >= 60000', 'false'],
      ['if (u?.left) write(', 'if (false) write('],
    ],
  },

  'backend/observability/alarm-on-silence': {
    async run({ judge, reporting }) {
      const HOUR = 3600;
      const expected = {
        backup: { every: 12 * HOUR, grace: HOUR, since: 0, least: { bytes: 1000 } },
        import: { every: HOUR, grace: 600, since: 0 },
      };
      const now = 100 * HOUR;
      const run = (job, hoursAgo, more = {}) => ({
        job,
        at: now - hoursAgo * HOUR,
        ok: true,
        bytes: 5000,
        took: 60,
        ...more,
      });
      const fine = [...upTo(6).map((i) => run('backup', 2 + i * 12)), ...upTo(6).map((i) => run('import', 0.5 + i))];
      deepEqual(judge({ expected, reports: fine, now }), []);
      const only = (reports) => judge({ expected, reports, now }).map((x) => `${x.job} ${x.level} ${x.why}`);
      deepEqual(only(fine.filter((r) => r.job !== 'import')), ['import alarm never succeeded']);
      match(only(fine.filter((r) => r.job !== 'backup' || r.at < now - 13 * HOUR)).join(), /backup alarm last success/);
      // A report of failure is no sign of life.
      match(
        only(fine.map((r) => (r.job === 'backup' && r.at > now - 13 * HOUR ? { ...r, ok: false } : r))).join(),
        /backup alarm last/,
      );
      const with0 = (more) =>
        only(fine.map((r) => (r.job === 'backup' && r.at > now - 3 * HOUR ? { ...r, ...more } : r)));
      match(with0({ bytes: 0 }).join(), /at least 1000 expected/);
      match(with0({ bytes: undefined }).join(), /at least 1000 expected/);
      deepEqual(with0({ bytes: 2000 }), ['backup look bytes is 2000, usually 5000']);
      deepEqual(with0({ took: 400 }), ['backup look took is 400, usually 60']);
      deepEqual(only([...fine, run('stray', 1)]), ['stray look reports, and nobody expects it']);
      match(only([...fine, run('import', -1)]).join(), /from the future/);
      const young = { nightly: { every: 24 * HOUR, grace: HOUR, since: now - HOUR } };
      deepEqual(judge({ expected: young, reports: [], now }), []);

      const sent = [];
      let t = 0;
      const go = (more) => reporting({ job: 'j', send: (r) => sent.push(r), clock: () => (t += 5), ...more });
      deepEqual(await go({ work: async () => ({ bytes: 7 }) }), { job: 'j', ok: true, bytes: 7, at: 10, took: 5 });
      equal((await go({ work: async () => ({ bytes: 0 }), check: (n) => n.bytes > 0 })).ok, false);
      const failed = await go({
        work: async () => {
          throw new Error('disk full');
        },
      });
      deepEqual([failed.ok, failed.why], [false, 'disk full']);
      equal(sent.length, 3);
      equal((await go({ work: async () => ({}), send: async () => Promise.reject(new Error('offline')) })).ok, true);
    },
    breaks: [
      ['r.job === job && r.ok', 'r.job === job'],
      ['rule.every + rule.grace', 'rule.every * 10'],
      ['!(last[field] >= least)', 'last[field] < least'],
      ['last?.at ?? rule.since', 'last?.at ?? 0'],
      ['=== true;', '!== null;'],
      ['.catch(() => {})', ''],
    ],
  },

  'backend/event-ordering/gaps-late-and-twice': {
    async run({ inOrder, newest }) {
      const random = chance(21);
      const owner = new Map(upTo(100).map((k) => [`k${k}`, { seq: 0, state: [] }]));
      const events = [];
      for (const i of upTo(10000)) {
        const key = `k${Math.floor(random() * 100)}`;
        const o = owner.get(key);
        o.seq++;
        o.state = [...o.state, i];
        events.push({ key, seq: o.seq, add: i });
      }
      const last = (e) => e.seq === owner.get(e.key).seq;
      const near = (list, width) =>
        list
          .map((e, i) => [i + random() * width, e])
          .sort((a, b) => a[0] - b[0])
          .map(([, e]) => e);
      const run = async (list, fetchable = true) => {
        let t = 0;
        let calls = 0;
        const c = inOrder({
          apply: (s, e) => [...(s ?? []), e.add],
          fetch: async (key) => {
            calls++;
            if (!fetchable) throw new Error('no fetch expected');
            return structuredClone(owner.get(key));
          },
          clock: () => t,
        });
        for (const e of list) {
          await c.take(e);
          t += 5;
          if (t % 1000 === 0) await c.tick();
        }
        t += 60000;
        await c.tick();
        return { c, calls };
      };
      const twice = [...events, ...events.filter((_, i) => i % 10 === 0)];
      const good = await run(near(events, 200), false);
      equal(good.calls, 0);
      for (const [key, o] of owner) deepEqual(good.c.state(key), o.state);
      // 1% lost, but not the last of a record: that one only a comparison finds, as the guide says.
      const lossy = near(twice, 200).filter((e) => last(e) || e.seq % 100 !== 7);
      const mended = await run(lossy);
      ok(mended.calls > 50);
      for (const [key, o] of owner) deepEqual([mended.c.seq(key), mended.c.state(key)], [o.seq, o.state]);
      ok(mended.c.seen.repeated > 500);

      // An answer older than what we have doesn't turn back time.
      let t = 0;
      const c = inOrder({ apply: (_, e) => e.v, fetch: async () => ({ seq: 1, state: 'old' }), clock: () => t });
      await c.take({ key: 'a', seq: 1, v: 'one' });
      await c.take({ key: 'a', seq: 2, v: 'two' });
      await c.take({ key: 'a', seq: 4, v: 'four' });
      t = 4999;
      await c.tick();
      equal(c.seen.fetched, 0);
      t = 5000;
      await c.tick();
      deepEqual([c.seen.fetched, c.seq('a'), c.state('a')], [1, 2, 'two']);
      await c.take({ key: 'a', seq: 3, v: 'three' });
      equal(c.state('a'), 'four');
      await rejects(c.take({ key: 'a' }), /needs a number/);
      equal(newest({ seq: 3, v: 'c' }, { seq: 2, v: 'b' }).v, 'c');
      equal(newest(undefined, { seq: 2, v: 'b' }).v, 'b');
    },
    breaks: [
      ['event.seq <= r.seq || ', ''],
      ['if (now.seq > r.seq) Object', 'Object'],
      ['r.held.set(event.seq, event);', 'if (event.seq === r.seq + 1) r.held.set(event.seq, event);'],
      ['if (seq <= r.seq) r.held.delete(seq)', 'r.held.delete(seq)'],
      ['>= patience', '>= 1e12'],
      ['event.seq > have.seq', 'true'],
    ],
  },

  'backend/event-ordering/read-changes-in-commit-order': {
    run({ table, byId, byCommit, heldBack }) {
      const random = chance(5);
      const db = table();
      const open = [];
      const written = [];
      const read = { id: [], commit: [] };
      let last = 0;
      let cursor;
      const poll = (limit) => {
        const a = byId(db, last, limit);
        last = a.last;
        read.id.push(...a.page);
        const b = byCommit(db, cursor, limit);
        cursor = b.cursor;
        read.commit.push(...b.page);
        return b.page.length;
      };
      for (const i of upTo(20000)) {
        if (open.length < 20 && random() < 0.5) {
          const tx = db.begin();
          const mine = upTo(1 + Math.floor(random() * 3)).map((k) => `${i}.${k}`);
          mine.forEach(tx.insert);
          open.push({ tx, mine });
        } else if (open.length) {
          const [{ tx, mine }] = open.splice(Math.floor(random() * open.length), 1);
          if (random() < 0.1) tx.rollback();
          else {
            tx.commit();
            written.push(...mine);
          }
        }
        if (i % 3 === 0) poll(7);
      }
      for (const { tx, mine } of open) {
        tx.commit();
        written.push(...mine);
      }
      while (poll(50));
      const got = read.commit.map((r) => r.body);
      equal(got.length, written.length);
      deepEqual(new Set(got), new Set(written));
      ok(read.id.length < written.length, 'the simple query should lose rows, or this test tests nothing');

      const two = table();
      const long = two.begin();
      const quick = two.begin();
      quick.insert('quick'); // the lower id, in the later transaction
      long.insert('long');
      quick.commit();
      equal(byCommit(two).page.length, 0);
      equal(heldBack(two), 1);
      long.commit();
      equal(heldBack(two), 0);
      const one = byCommit(two, undefined, 1);
      const rest = byCommit(two, one.cursor, 1);
      deepEqual([one.page[0].body, rest.page[0]?.body], ['long', 'quick']);
    },
    breaks: [
      ['r.tx < line && ', ''],
      ['a.tx - b.tx || a.id - b.id', 'a.id - b.id'],
      ['r.tx > c.tx || (r.tx === c.tx && r.id > c.id)', 'r.tx > c.tx'],
      ['Math.min(...open)', 'Math.max(...open)'],
    ],
  },

  'saas/entitlements/one-purchase-one-grant': {
    run: ({ ledger }) =>
      inFolder(async (dir, keep) => {
        const shop = {
          price_100: { product: 'credits', units: 100 },
          price_trial: { product: 'credits', units: 10, days: 7 },
        };
        const l = keep(ledger(join(dir, 'ledger.db')));
        const paid = { id: 'pi_1', paid: true, customer: 'ada', price: 'price_100' };
        equal(l.grant({ ...paid, paid: false }, shop, 1), 'not paid yet');
        equal(l.has('ada', 'credits', 1), 0);
        const answers = upTo(50).map(() => l.grant(paid, shop, 1));
        equal(answers.filter((a) => a === 'granted').length, 1);
        equal(l.has('ada', 'credits', 1), 100);
        throws(() => l.grant({ ...paid, id: 'pi_2', price: 'constructor' }, shop, 1), /unknown price/);
        // Only a real true is paid, and nothing is written without proper names and sizes.
        for (const yes of ['false', 'true', 1, 0, null, undefined, {}])
          throws(() => l.grant({ ...paid, id: 'pi_2', paid: yes }, shop, 1), /true or false/);
        for (const field of ['id', 'customer', 'price'])
          for (const value of ['', '  ', ' ada', null, undefined, 7])
            throws(() => l.grant({ ...paid, id: 'pi_2', [field]: value }, shop, 1), /without spaces/);
        for (const wrong of [
          { units: 0 },
          { units: '5' },
          { units: 1.5 },
          { days: 0 },
          { days: '7' },
          { product: ' ' },
        ])
          throws(() => l.grant({ ...paid, id: 'pi_2' }, { price_100: { ...shop.price_100, ...wrong } }, 1), /must be/);
        for (const now of [NaN, undefined, '1', -1])
          throws(() => l.grant({ ...paid, id: 'pi_2' }, shop, now), /now must/);
        equal(l.story('ada').length, 1);
        // The same payment with other details is refused. The same one after a change of the shop is a repeat.
        throws(() => l.grant({ ...paid, customer: 'bob' }, shop, 1), /other details/);
        throws(() => l.grant({ ...paid, price: 'price_trial' }, shop, 1), /other details/);
        equal(l.grant(paid, { price_100: { product: 'credits', units: 500 } }, 1), 'already granted');
        equal(l.grant(paid, {}, 1), 'already granted');
        equal(l.has('ada', 'credits', 1), 100);
        equal(l.has('bob', 'credits', 1), 0);
        // The pack that expires goes first.
        l.grant({ ...paid, id: 'pi_3', price: 'price_trial' }, shop, 2);
        equal(l.has('ada', 'credits', 3), 110);
        deepEqual(l.spend({ key: 'job1', customer: 'ada', product: 'credits', units: 12 }, 3), {
          ok: true,
          repeated: false,
        });
        equal(l.has('ada', 'credits', 3), 98);
        equal(l.has('ada', 'credits', 100), 98); // 10 of the 12 came from the one that has run out by now
        // A repeat has to be the very same. job1 was paid from two packs, so its parts have to be added up.
        const job1 = { key: 'job1', customer: 'ada', product: 'credits', units: 12 };
        deepEqual(l.spend(job1, 3), { ok: true, repeated: true });
        deepEqual(l.spend(job1, 100), { ok: true, repeated: true }); // one of its packs has run out by now
        for (const other of [{ customer: 'bob' }, { product: 'reports' }, { units: 20 }, { units: 10 }, { units: 2 }])
          throws(() => l.spend({ ...job1, ...other }, 3), /other details/);
        for (const field of ['key', 'customer', 'product'])
          for (const value of ['', ' ', null, undefined, 7])
            throws(() => l.spend({ ...job1, key: 'job9', [field]: value }, 3), /without spaces/);
        throws(() => l.spend({ ...job1, key: 'job9' }, NaN), /now must/);
        equal(l.story('ada').length, 4);
        equal(l.has('bob', 'credits', 3), 0);
        equal(l.has('ada', 'credits', 3), 98);
        deepEqual(l.spend({ key: 'job2', customer: 'ada', product: 'credits', units: 99 }, 4), { ok: false, has: 98 });
        equal(l.has('ada', 'credits', 4), 98);
        for (const units of [0, -5, 1.5, NaN, '1'])
          throws(() => l.spend({ key: 'x', customer: 'ada', product: 'credits', units }, 4), /whole number/);
        equal(l.has('bob', 'credits', 4), 0);
        const story = l.story('ada').map((r) => r.units);
        deepEqual(
          story.toSorted((a, b) => a - b),
          [-10, -2, 10, 100],
        );
        // Two connections on one file, as two servers would be.
        const other = keep(ledger(join(dir, 'ledger.db')));
        equal(other.grant(paid, shop, 5), 'already granted');
        throws(() => other.spend({ ...job1, customer: 'bob' }, 5), /other details/);
        let good = 0;
        for (const i of upTo(120))
          if ((i % 2 ? l : other).spend({ key: `k${i}`, customer: 'ada', product: 'credits', units: 1 }, 5).ok) good++;
        equal(good, 98);
        equal(l.has('ada', 'credits', 5), 0);
        l.close();
        other.close();
      }),
    breaks: [
      ["if (!paid) return 'not paid yet';", ''],
      ["if (typeof paid !== 'boolean')", 'if (false)'],
      ['`payment ${payment}`', '`payment ${payment} ${Math.random()}`'],
      ['old.customer !== customer || old.price !== price', 'old.price !== price'],
      ['old.customer !== customer || old.price !== price', 'old.customer !== customer'],
      ['old.customer !== customer || old.product', 'old.product'],
      ['old.product !== product || old.units', 'old.units'],
      [' || old.units !== units', ''],
      ['sum(u.units) AS units', 'max(u.units) AS units'],
      ['|| !value || value.trim() !== value', ''],
      ['sold.days == null', '!sold.days'],
      ["whole(sold.units, 'units')", 'sold.units'],
      ['ORDER BY expires IS NULL, expires, at, key`', 'ORDER BY at, key`'],
      ['if (has(customer, product, now) < units) return', 'if (false) return'],
      ['Object.hasOwn(catalogue, price) ? catalogue[price] : null', 'catalogue[price]'],
      [
        'throw new Error(`${key} is known with other details`);\n          return { ok',
        'return { ok: true, repeated: true };\n          return { ok',
      ],
    ],
  },

  'saas/entitlements/refunds-and-disputes': {
    run({ remember, standing }) {
      const one = { amount: 5000 };
      const refund = (status, amount = 5000, id = 'r1') => ({ id, status, amount });
      const dispute = (status) => ({ id: 'd1', status });
      const access = (facts, purchase = one) => standing(purchase, facts).access;
      equal(access({}), 'on');
      equal(access({ refunds: [refund('succeeded')] }), 'off');
      equal(access({ refunds: [refund('pending')] }), 'off');
      equal(access({ refunds: [refund('failed')] }), 'on');
      match(standing(one, { refunds: [refund('failed')] }).todo[0], /5000 failed/);
      equal(access({ refunds: [refund('succeeded', 1000)] }), 'on');
      equal(access({ refunds: [refund('succeeded', 2500), refund('succeeded', 2500, 'r2')] }), 'off');
      equal(access({ disputes: [dispute('warning_needs_response')] }), 'on');
      equal(standing(one, { disputes: [dispute('warning_needs_response')] }).todo.length, 1);
      equal(access({ disputes: [dispute('needs_response')] }), 'paused');
      equal(access({ disputes: [dispute('won')] }), 'on');
      equal(access({ disputes: [dispute('lost')] }), 'off');
      equal(access({ refunds: [refund('succeeded')], goodwill: true }), 'on');
      equal(access({ disputes: [dispute('lost')], goodwill: true }), 'off');
      throws(() => access({ disputes: [dispute('something_new')] }), /unknown dispute state/);
      throws(() => access({ refunds: [refund('constructor')] }), /unknown refund state/);
      equal(standing(one, { disputes: [dispute('under_review')] }).mayRefund, 0);
      equal(standing(one, { refunds: [refund('succeeded', 1000)] }).mayRefund, 4000);

      const pack = { amount: 1000, units: 100, used: 30 };
      equal(standing(pack, {}).units, 70);
      equal(standing(pack, { refunds: [refund('succeeded', 500)] }).units, 20);
      deepEqual(((s) => [s.units, s.debt, s.access])(standing(pack, { refunds: [refund('succeeded', 1000)] })), [
        0,
        30,
        'off',
      ]);
      equal(standing(pack, { disputes: [dispute('under_review')] }).units, 0);
      equal(standing(pack, { disputes: [dispute('won')] }).units, 70);

      // Facts that are not whole end in an error, never in an answer.
      const refuse = (purchase, facts, why) => throws(() => standing(purchase, facts), why);
      const bad = [undefined, null, NaN, Infinity, -1, 1.5, '1000', 2 ** 53];
      for (const n of [...bad, 0]) {
        refuse({ amount: n }, {}, /amount must/);
        refuse(one, { refunds: [{ id: 'r1', status: 'succeeded', amount: n }] }, /refund amount must/);
        refuse(one, { refunds: [{ id: 'r1', status: 'failed', amount: n }] }, /refund amount must/);
        if (n !== undefined) refuse({ amount: 100, units: n }, {}, /units must/);
      }
      for (const n of bad.slice(1)) refuse({ amount: 100, used: n }, {}, /used must/);
      for (const goodwill of ['false', 'true', '', 0, 1, null])
        refuse(one, { refunds: [refund('succeeded')], goodwill }, /goodwill must/);
      equal(access({ refunds: [refund('succeeded')], goodwill: false }), 'off');
      refuse(one, { refunds: [refund('succeeded', 5001)] }, /more than was paid/);
      refuse(one, { refunds: [refund('succeeded', 3000), refund('pending', 3000, 'r2')] }, /more than was paid/);
      refuse(one, { refunds: [refund('succeeded', 1000), refund('succeeded', 1000)] }, /same refund twice/);
      refuse(one, { disputes: [dispute('won'), dispute('lost')] }, /same dispute twice/);
      refuse(one, { refunds: [{ status: 'succeeded', amount: 5000 }] }, /needs its id/);
      for (const list of [null, {}, 'r1', new Map()]) refuse(one, { refunds: list }, /must be a list/);
      for (const list of [[null], [undefined], [undefined, null]]) refuse(one, { disputes: list }, /needs its id/);
      const kept = new Map();
      equal(remember(kept, refund('pending'), 5), true);
      for (const asOf of [NaN, undefined, '9', -1]) throws(() => remember(kept, refund('failed'), asOf), /asOf must/);
      throws(() => remember(kept, { status: 'failed' }, 9), /needs its id/);
      deepEqual([kept.size, kept.get('r1').status], [1, 'pending']);
      // The least and the greatest that is allowed.
      deepEqual(((s) => [s.access, s.units, s.debt, s.mayRefund])(standing({ amount: 1, units: 1, used: 0 }, {})), [
        'on',
        1,
        0,
        1,
      ]);
      const most = Number.MAX_SAFE_INTEGER;
      equal(standing({ amount: most, units: most }, { refunds: [refund('succeeded', 1)] }).units, most - 1);
      // Divided as decimals this one comes out 1 too high.
      const huge = { amount: 1562697014, units: 855270549145 };
      equal(standing(huge, { refunds: [refund('succeeded', 512252327)] }).units, 574912728601);
      // A failed refund that went through on the second try is owed no more, and none is while a bank decides.
      const again = [refund('failed'), refund('succeeded', 5000, 'r2')];
      deepEqual(standing(one, { refunds: again }).todo, []);
      deepEqual(standing(one, { refunds: [refund('failed')], disputes: [dispute('under_review')] }).todo, []);

      // The same story in every order of arrival.
      const events = [
        ['refunds', refund('succeeded', 1000), 10],
        ['refunds', refund('pending', 1000), 5],
        ['disputes', dispute('needs_response'), 20],
        ['disputes', dispute('won'), 30],
        ['refunds', refund('failed', 4000, 'r2'), 40],
      ];
      const ends = new Set(
        orders(events).map((list) => {
          const store = { refunds: new Map(), disputes: new Map() };
          for (const [kind, object, asOf] of list) remember(store[kind], object, asOf);
          const facts = { refunds: [...store.refunds.values()], disputes: [...store.disputes.values()] };
          return JSON.stringify(standing(one, facts));
        }),
      );
      equal(ends.size, 1);
      deepEqual(JSON.parse([...ends][0]).access, 'on');
    },
    breaks: [
      ['failed: 0', 'failed: 1'],
      ['have.asOf >= asOf', 'false'],
      ["if (typeof goodwill !== 'boolean')", 'if (false)'],
      ["whole(r.amount, 'refund amount', 1)", 'r.amount'],
      ["whole(amount, 'amount', 1);", ''],
      ["whole(units, 'units', 1);", ''],
      ["whole(used, 'used', 0);", ''],
      ["whole(asOf, 'asOf', 0);", ''],
      ['if (returned > amount)', 'if (false)'],
      ['if (ids.size !== list.length)', 'if (false)'],
      ['Math.min(failed, mayRefund)', 'failed'],
      ['Number((BigInt(units) * BigInt(kept)) / BigInt(amount))', 'Math.floor((units * kept) / amount)'],
      ["warning_needs_response: 'no'", "warning_needs_response: 'held'"],
      ['if (!Object.hasOwn(map, state))', 'if (false)'],
      ['lost ? 0 : goodwill ? amount', 'goodwill ? amount : lost ? 0'],
      ['Math.max(0, used - entitled)', '0'],
    ],
  },

  'saas/webhooks/find-what-never-arrived': {
    async run({ catchUp, compare, tooQuiet }) {
      const HOUR = 3600;
      const all = upTo(500).map((i) => ({ id: `e${i}`, created: 1000000 + i * 60 }));
      const list = (size = 100) => {
        let calls = 0;
        return {
          count: () => calls,
          list: async ({ before }) => {
            calls++;
            const newest = [...all].reverse();
            const from = before ? newest.findIndex((e) => e.id === before) + 1 : 0;
            return { events: newest.slice(from, from + size), more: from + size < newest.length };
          },
        };
      };
      const now = all.at(-1).created + 30;
      const seen = new Set(all.filter((_, i) => i < 300 || i > 420).map((e) => e.id));
      const store = { mark: all[299].created, seen, failed: new Map() };
      const order = [];
      const source = list();
      const r = await catchUp({
        list: source.list,
        store,
        now,
        handle: async (e) => {
          if (e.id === 'e350') throw new Error('no such customer');
          order.push(e.id);
        },
      });
      equal(r.repaired.length, 120);
      deepEqual(r.failed, ['e350']);
      deepEqual(order.slice(0, 2), ['e300', 'e301']); // oldest first
      equal(source.count(), 3); // no further back than needed
      equal(store.mark, all[350].created); // not past the one that failed
      equal(r.gapBefore, null);
      const again = await catchUp({ list: list().list, store, now, handle: async (e) => void order.push(e.id) });
      deepEqual(again.repaired, ['e350']);
      equal(new Set(order).size, order.length);
      equal(store.mark, now - 60);
      equal(store.failed.size, 0);
      const old = { mark: now - 40 * 24 * HOUR, seen: new Set(), failed: new Map() };
      equal(
        (await catchUp({ list: list().list, store: old, now, handle: async () => {} })).gapBefore,
        now - 30 * 24 * HOUR,
      );
      // Broken off: the mark must not move.
      const cut = { mark: 5, seen: new Set(), failed: new Map() };
      await rejects(
        catchUp({ list: list(1).list, store: cut, now, handle: async () => {}, maxPages: 3 }),
        /too many pages/,
      );
      equal(cut.mark, 5);

      const pay = (status, amount = 5) => ({ status, amount });
      const theirs = new Map([
        ['a', pay('paid')],
        ['b', pay('paid')],
        ['c', pay('refunded')],
        ['new', pay('paid')],
      ]);
      const ours = new Map([
        ['a', pay('paid')],
        ['c', pay('paid')],
        ['z', pay('paid')],
      ]);
      deepEqual(compare(theirs, ours, new Set(['new'])), {
        missing: ['b'],
        unknown: ['z'],
        different: [{ id: 'c', theirs: pay('refunded'), ours: pay('paid') }],
      });
      equal(tooQuiet({ hours: 3, count: 0, usual: 20 }), true);
      equal(tooQuiet({ hours: 3, count: 0, usual: 1 }), false);
      equal(tooQuiet({ hours: 3, count: 40, usual: 20 }), false);
    },
    breaks: [
      ['found.reverse()', 'found'],
      ['if (store.seen.has(e.id)) continue;', ''],
      ['Math.min(firstBad, now - 60)', 'now - 60'],
      ['before = events.at(-1).id;', ''],
      ['|| events.at(-1).created < from', ''],
      ['o.status !== t.status || ', ''],
    ],
  },

  'saas/webhooks/send-to-customers': {
    async run({ newSecret, headers, verify, isPublic, target, next }) {
      const secret = newSecret();
      match(secret, /^whsec_[A-Za-z0-9+/]{43}=$/);
      const body = '{"type":"invoice.paid","id":7}';
      const h = headers({ id: 'msg_1', seconds: 1000, body, secrets: [secret] });
      const at = (more) => verify({ headers: h, body, secret, now: 1000, ...more });
      ok(at());
      equal(at({ body: '{"type": "invoice.paid","id":7}' }), false); // one more space
      equal(at({ now: 1301 }), false);
      equal(at({ now: 699 }), false);
      equal(at({ secret: newSecret() }), false);
      equal(at({ headers: { ...h, 'webhook-id': 'msg_2' } }), false);
      equal(at({ headers: { ...h, 'webhook-timestamp': 'soon' } }), false);
      const both = headers({ id: 'msg_1', seconds: 1000, body, secrets: [newSecret(), secret] });
      ok(at({ headers: both }));
      throws(() => headers({ id: 'a.b', seconds: 1, body, secrets: [secret] }));
      // A signature worked out by hand from the published format, not by the guide's own function.
      const { createHmac } = await import('node:crypto');
      const key = Buffer.from(secret.slice(6), 'base64');
      const want = createHmac('sha256', key).update(`msg_1.1000.${body}`).digest('base64');
      equal(h['webhook-signature'], `v1,${want}`);

      for (const ip of [
        '127.0.0.1',
        '10.0.0.1',
        '172.16.0.1',
        '172.31.255.255',
        '192.168.1.1',
        '169.254.169.254',
        '100.64.0.1',
        '0.0.0.0',
        '224.0.0.1',
        '255.255.255.255',
        '::1',
        '::',
        'fd00::1',
        'fe80::1',
        '::ffff:10.0.0.1',
        '::ffff:7f00:1',
        '64:ff9b::a00:1',
        '2002:a00:1::',
        '2001:db8::1',
        '3fff::1',
        'ff02::1',
        'localhost',
        '',
      ])
        equal(isPublic(ip), false, ip);
      for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '2a00:1450::1'])
        equal(isPublic(ip), true, ip);
      const names = {
        'good.example': ['93.184.215.14'],
        'mixed.example': ['93.184.215.14', '10.0.0.1'],
        'none.example': [],
      };
      const lookup = async (host) => names[host] ?? [];
      deepEqual(await target('https://good.example/hook?a=1', lookup), {
        ip: '93.184.215.14',
        host: 'good.example',
        path: '/hook?a=1',
      });
      for (const url of [
        'http://good.example/',
        'https://127.0.0.1/',
        'https://2130706433/',
        'https://0x7f.1/',
        'https://[::1]/',
        'https://169.254.169.254/',
        'https://mixed.example/',
        'https://none.example/',
        'https://good.example:8443/',
        'https://user:pw@good.example/',
        'file:///etc/hosts',
        'not an address',
      ])
        await rejects(target(url, lookup), undefined, url);

      const none = { random: () => 0 };
      equal(next({ attempt: 1, status: 204 }).do, 'done');
      deepEqual(next({ attempt: 1, status: 500, ...none }), { do: 'retry', in: 5 });
      equal(next({ attempt: 1, status: 301, ...none }).do, 'retry');
      equal(next({ attempt: 2, status: 0, ...none }).in, 300);
      equal(next({ attempt: 1, status: 429, retryAfter: 120, ...none }).in, 120);
      equal(next({ attempt: 1, status: 503, retryAfter: 1e9, ...none }).in, 86400);
      equal(next({ attempt: 1, status: 410 }).do, 'disable');
      let total = 0;
      let n = 1;
      for (
        let r = next({ attempt: n, status: 500, ...none });
        r.do === 'retry';
        r = next({ attempt: ++n, status: 500, ...none })
      )
        total += r.in;
      equal(n, 9);
      ok(total > 2 * 86400 && total < 3 * 86400);
    },
    breaks: [
      ['Math.abs(now - Number(at)) <= tolerance', 'now - Number(at) <= tolerance'],
      ['ips.every(isPublic)', 'ips.some(isPublic)'],
      ["['169.254.0.0', 16], ", ''],
      ["url.protocol !== 'https:' || ", ''],
      ['if (status === 410)', 'if (false)'],
      ['`${id}.${seconds}.${body}`', '`${id}.${body}`'],
      ['&& !closed6.check(ip', '&& !closed.check(ip'],
    ],
  },

  'mobile/offline-sync/deletes-that-stay-deleted': {
    run({ server, device }) {
      let t = 0;
      const s = server({ keepMs: 90 * DAY, clock: () => t });
      const [a, b, old] = [device(s), device(s), device(s)];
      const list = (d) => [...d.have.keys()].sort();
      for (const id of ['n1', 'n2', 'n3']) a.edit(id, id);
      a.sync();
      b.sync();
      old.sync();
      a.remove('n1');
      a.sync();
      b.sync();
      deepEqual(list(b), ['n2', 'n3']);
      // The marker is still there: an edit of the deleted note is told so, and deleting it again is fine.
      equal(s.push({ id: 'n1', base: 1, data: 'late' }).why, 'deleted');
      equal(s.push({ id: 'n1', base: 1, deleted: true }).ok, true);
      t = 89 * DAY;
      s.cleanUp();
      ok(s.items.has('n1'));
      old.edit('n2', 'changed far away');
      for (const i of upTo(5)) old.edit(`far${i}`, i);
      old.edit('n1', 'I still have this');
      t = 100 * DAY;
      b.edit('late', 1);
      b.sync();
      s.cleanUp();
      ok(!s.items.has('n1'));
      const ask = old.sync();
      deepEqual(
        ask.map((x) => [x.change.id, x.why]),
        [['n1', 'deleted']],
      );
      const all = ['far0', 'far1', 'far2', 'far3', 'far4', 'late', 'n2', 'n3'];
      a.sync();
      b.sync();
      for (const d of [a, b, old]) deepEqual(list(d), all);
      equal(b.have.get('n2').data, 'changed far away');
      equal(old.outbox.size, 0);
      // Without unsent work as well: the device that was away hears of it through the fresh start.
      const c = device(s);
      c.sync();
      a.remove('n3');
      a.sync();
      t = 200 * DAY;
      s.cleanUp();
      deepEqual(c.sync(), []);
      ok(!c.have.has('n3'));
      // Made and deleted offline: nobody has to know.
      a.edit('tmp', 1);
      a.remove('tmp');
      equal(a.outbox.size, 0);
      // Two edits from the same version: the second is told so, and both see one state.
      a.sync();
      b.sync();
      a.edit('n2', 'A');
      b.edit('n2', 'B');
      a.sync();
      const [clash] = b.sync();
      deepEqual([clash.why, clash.now.data, b.have.get('n2').data], ['changed', 'A', 'A']);

      const random = chance(9);
      const q = server({ keepMs: 20 * DAY, clock: () => t });
      const three = upTo(3).map(() => device(q));
      const gone = new Set();
      for (const i of upTo(10000)) {
        t += DAY / 10;
        const d = three[Math.floor(random() ** 2 * 3)];
        const ids = list(d);
        const r = random();
        if (r < 0.3 || !ids.length) d.edit(`x${i}`, i);
        else if (r < 0.6) d.edit(ids[Math.floor(random() * ids.length)], i);
        else if (r < 0.85) d.remove(ids[Math.floor(random() * ids.length)]);
        else d.sync();
        if (i % 50 === 0) q.cleanUp();
        for (const x of q.items.values()) if (x.deleted) gone.add(x.id);
      }
      three.forEach((d) => d.sync());
      three.forEach((d) => d.sync());
      const want = q.everything().items.map((x) => [x.id, x.data]);
      ok(gone.size > 500);
      for (const d of three) deepEqual(new Map([...d.have].map(([id, x]) => [id, x.data])), new Map(want));
      for (const [id] of want) ok(!gone.has(id), `${id} came back`);
    },
    breaks: [
      ['if (cursor > 0 && cursor < forgotten) return { restart: true };', ''],
      ["if (!have && change.base > 0) return { ok: change.deleted === true, why: 'deleted' };", ''],
      ["if (have?.deleted) return { ok: change.deleted === true, why: 'deleted' };", ''],
      ['have.version !== change.base', 'false'],
      ['have.clear();', ''],
      ['clock() - i.at > keepMs', 'true'],
    ],
  },

  'mobile/offline-sync/merge-field-by-field': {
    async run({ merge, rules, save }) {
      const plan = {
        stock: { fields: ['stock'], rule: rules.count },
        tags: { fields: ['tags'], rule: rules.set },
        state: { fields: ['state'], rule: rules.furthest('draft', 'sent', 'paid') },
        address: { fields: ['street', 'town'] },
      };
      const base = {
        title: 'Desk',
        stock: 10,
        tags: ['old', 'wood'],
        state: 'draft',
        street: 'Elm 1',
        town: 'Ulm',
        note: 'x',
      };
      const m = (mine, theirs, more = {}) =>
        merge({ base, mine: { ...base, ...mine }, theirs: { ...base, ...theirs }, plan, ...more });
      deepEqual(m({ title: 'Table' }, { note: 'y' }), {
        merged: { ...base, title: 'Table', note: 'y' },
        ask: [],
        wrong: null,
      });
      equal(m({ stock: 8 }, { stock: 13 }).merged.stock, 11);
      equal(m({ stock: 8 }, { stock: 8 }).merged.stock, 6); // each took two
      equal(m({ state: 'lost' }, { state: 'lost' }).ask.length, 0);
      deepEqual(m({ tags: ['wood', 'new'] }, { tags: ['old', 'wood', 'sale'] }).merged.tags, ['new', 'sale', 'wood']);
      equal(m({ state: 'paid' }, { state: 'sent' }).merged.state, 'paid');
      equal(m({ state: 'lost' }, { state: 'sent' }).ask.length, 1);
      const moved = m({ street: 'Oak 2' }, { town: 'Bonn' });
      deepEqual(
        moved.ask.map((a) => a.name),
        ['address'],
      );
      deepEqual([moved.merged.street, moved.merged.town], ['Elm 1', 'Bonn']); // theirs as a whole, no mixture
      const t = m({ title: 'A' }, { title: 'B' });
      deepEqual(t.ask, [{ name: 'title', base: 'Desk', mine: 'A', theirs: 'B' }]);
      equal(m({ title: 'A' }, { title: 'A' }).ask.length, 0);
      equal(m({ stock: 1 }, {}, { check: (r) => (r.stock < 5 ? 'too few' : null) }).wrong, 'too few');
      const { note: _, ...without } = base;
      ok(!('note' in merge({ base, mine: without, theirs: base, plan }).merged));

      const random = chance(13);
      const some = (list) => list[Math.floor(random() * list.length)];
      const change = () => ({
        ...(random() < 0.5 ? { stock: some([5, 9, 12]) } : {}),
        ...(random() < 0.5 ? { tags: some([['wood'], ['old', 'wood', 'a'], ['b']]) } : {}),
        ...(random() < 0.5 ? { state: some(['sent', 'paid']) } : {}),
        ...(random() < 0.5 ? { street: some(['Oak 2', 'Ash 3']) } : {}),
      });
      for (let i = 0; i < 1000; i++) {
        const [x, y] = [change(), change()];
        const [one, two] = [m(x, y), m(y, x)];
        equal(one.ask.length, two.ask.length);
        if (!one.ask.length) deepEqual(one.merged, two.merged);
      }

      // Someone is faster, twice. Nothing is counted twice.
      let now = { version: 1, record: { ...base } };
      let races = 2;
      const api = {
        get: async () => structuredClone(now),
        put: async (version, record) => {
          if (races-- > 0) now = { version: now.version + 1, record: { ...now.record, stock: now.record.stock - 1 } };
          if (version !== now.version) return false;
          now = { version: version + 1, record };
          return true;
        },
      };
      const never = async () => assert.fail('nothing to ask');
      const r = await save({ api, base, mine: { ...base, stock: 7 }, plan, decide: never });
      deepEqual([r.saved, now.record.stock], [true, 5]);
      now = { version: 1, record: { ...base, title: 'B' } };
      equal((await save({ api, base, mine: { ...base, title: 'A' }, plan, decide: async () => null })).saved, false);
      equal(now.record.title, 'B');
    },
    breaks: [
      ['- (base ?? 0)', ''],
      ['b.has(x) ? m.has(x) && t.has(x) : true', 'true'],
      ['Math.max(m, t)', 'm'],
      ['value = t;', 'value = m;'],
      ['[from, want] = [now.record, final];', 'want = final;'],
      ['if (v !== undefined) merged[f] = v;', 'merged[f] = v;'],
    ],
  },

  'mobile/offline-sync/clocks-you-cant-trust': {
    run({ clock, latest, read, write }) {
      const HOUR = 3600000;
      const at = Date.UTC(2026, 11, 30);
      equal(write(read('001798588800000-000a-phone-1')), '001798588800000-000a-phone-1');
      throws(() => read('yesterday'));
      // The slow one answers a change it has seen, and its answer is later.
      for (const i of upTo(100)) {
        const fast = clock({ device: 'a', now: () => at + i, drift: 2 * HOUR });
        const slow = clock({ device: 'b', now: () => at - HOUR + i, drift: 2 * HOUR });
        const first = fast.tick();
        slow.see(first);
        ok(slow.tick() > first);
      }
      // Time stands still or goes back: stamps still rise.
      let t = at;
      const c = clock({ device: 'a', now: () => t });
      const stamps = [c.tick(), c.tick()];
      t -= HOUR;
      stamps.push(c.tick());
      t += 2 * HOUR;
      stamps.push(c.tick());
      deepEqual(stamps, [...stamps].sort());
      equal(new Set(stamps).size, 4);
      equal(read(stamps[3]).count, 0);
      const again = clock({ device: 'a', now: () => at - 5 * HOUR, saved: stamps[3] });
      ok(again.tick() > stamps[3]);
      // More than 36 in one moment: the text still sorts.
      const many = clock({ device: 'a', now: () => at });
      const run = upTo(100).map(() => many.tick());
      deepEqual(run, [...run].sort());

      const sane = clock({ device: 'a', now: () => at });
      const before = sane.tick();
      throws(() => sane.see(clock({ device: 'z', now: () => at + 365 * 24 * HOUR }).tick()), /from the future/);
      equal(read(sane.tick()).wall, read(before).wall);

      // Every cause before its effect, among five devices with wrong clocks that talk at random.
      const random = chance(17);
      let real = at;
      const five = upTo(5).map((i) => {
        const off = (random() - 0.5) * 4 * 60000;
        return { c: clock({ device: `d${i}`, now: () => Math.floor(real + off) }), last: '' };
      });
      const changes = [];
      for (const i of upTo(1000)) {
        real += random() * 50;
        const d = five[Math.floor(random() * 5)];
        if (random() < 0.5) {
          const stamp = d.c.tick();
          ok(stamp > d.last);
          d.last = stamp;
          changes.push({ stamp, fields: { [`f${i % 7}`]: i } });
        } else {
          const from = five[Math.floor(random() * 5)];
          if (from.last && from !== d) {
            const seen = d.c.see(from.last);
            ok(seen > from.last && seen > d.last);
            d.last = seen;
          }
        }
      }
      const end = (list) => JSON.stringify(Object.entries(list.reduce(latest, {})).sort());
      const want = end(changes);
      for (const _ of upTo(20)) equal(end(shuffled(changes, random)), want);
    },
    breaks: [
      ['Math.max(wall, o.wall, t)', 'Math.max(wall, t)'],
      ['if (o.wall - t > drift)', 'if (false)'],
      [
        'else count++;\n      return stamp();\n    },\n    /** For every',
        'else count = 0;\n      return stamp();\n    },\n    /** For every',
      ],
      ["padStart(4, '0')", "padStart(1, '0')"],
      ['saved ? read(saved) : ', ''],
      ['change.stamp > next[field].stamp', 'true'],
    ],
  },
};
