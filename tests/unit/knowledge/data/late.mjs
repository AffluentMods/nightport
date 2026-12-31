// What the examples on late data and on gaps in a time line have to do. The code is handed in as it stands in the guide.
// Used by tests/unit/late-data-knowledge.test.ts. Made-up data, SQLite in memory or in a temporary folder, no network.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const plain = (rows) => rows.map((r) => ({ ...r }));
const HOUR = 3_600_000;
function chance(seed) {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (((s >>> 8) ^ (s << 5)) >>> 0) / 4294967296;
  };
}
function shuffled(list, random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
const [MON, TUE, WED] = ['2026-10-05', '2026-10-06', '2026-10-07'];
const sale = (id, day, cents, more = {}) => ({
  id,
  version: 1,
  day,
  shop: 'north',
  cents,
  deleted: 0,
  happened: Date.parse(`${day}T10:00:00Z`),
  received: Date.parse(`${day}T10:00:05Z`),
  ...more,
});

/** Totals worked out without SQL and without the guide: newest version of each sale, then by day and shop. */
function byHand(events) {
  const newest = new Map();
  for (const e of events) if (!(newest.get(e.id)?.version >= e.version)) newest.set(e.id, e);
  const sums = new Map();
  for (const e of newest.values()) {
    if (e.deleted) continue;
    const key = `${e.day} ${e.shop}`;
    const s = sums.get(key) ?? { day: e.day, shop: e.shop, sales: 0, cents: 0 };
    sums.set(key, { ...s, sales: s.sales + 1, cents: s.cents + e.cents });
  }
  return [...sums.keys()].sort().map((k) => sums.get(k));
}

function lateEvents({ faults, receive, due, calculate, publish }, sql) {
  const [tables, again, share] = sql;
  const open = (file = ':memory:') => {
    const db = new DatabaseSync(file);
    db.exec(tables);
    return db;
  };
  const shown = (db) => plain(db.prepare('SELECT day, shop, sales, cents FROM daily_sales ORDER BY day, shop').all());
  const total = (db, day) => {
    const r = db
      .prepare('SELECT sum(cents) AS cents, max(revision) AS revision FROM daily_sales WHERE day = ?')
      .get(day);
    return [r.cents, r.revision];
  };
  const job = (db) => due(db).map((day) => publish(db, calculate(db, day)).state);

  // The table in the guide, line by line.
  let db = open();
  const [a, b] = [sale('a', MON, 1000), sale('b', MON, 2500)];
  assert.deepEqual([receive(db, a), receive(db, b), due(db)], ['new', 'new', [MON]]);
  assert.deepEqual(publish(db, calculate(db, MON)), { state: 'published', revision: 1, before: 0, cents: 3500 });
  assert.deepEqual(total(db, MON), [3500, 1]);
  assert.deepEqual([receive(db, a), receive(db, { ...b, received: b.received + 9 * HOUR })], ['repeat', 'repeat']);
  assert.deepEqual([due(db), job(db), total(db, MON)], [[], [], [3500, 1]]);
  receive(db, sale('c', MON, 800, { received: Date.parse(`${WED}T08:00:00Z`) }));
  assert.deepEqual(publish(db, calculate(db, MON)), { state: 'published', revision: 2, before: 3500, cents: 4300 });
  receive(db, sale('b', TUE, 2500, { version: 2 }));
  assert.deepEqual(due(db), [MON, TUE]);
  assert.deepEqual(job(db), ['published', 'published']);
  assert.deepEqual(
    [total(db, MON), total(db, TUE)],
    [
      [1800, 3],
      [2500, 1],
    ],
  );
  // The earlier revisions are still there to explain the change.
  assert.deepEqual(
    plain(db.prepare('SELECT revision, cents FROM sales_revision WHERE day = ? ORDER BY revision').all(MON)),
    [
      { revision: 1, cents: 3500 },
      { revision: 2, cents: 4300 },
      { revision: 3, cents: 1800 },
    ],
  );

  // Same id and version with other contents is refused and changes nothing.
  const before = shown(db);
  for (const change of [{ cents: 1 }, { day: WED }, { shop: 'south' }, { deleted: 1 }, { happened: 1 }])
    assert.equal(receive(db, { ...a, ...change }), 'conflict');
  assert.deepEqual([due(db), shown(db)], [[], before]);

  // Marked again after a change of the rules: calculated anew, and the same numbers are no new revision.
  db.prepare(again).run({ from: MON, to: MON });
  assert.deepEqual([due(db), job(db), total(db, MON), due(db)], [[MON], ['unchanged'], [1800, 3], []]);

  // An old version that comes after the newer one doesn't win. A deleted sale is gone, and so is an empty shop.
  receive(db, sale('d', WED, 700, { version: 3, shop: 'south' }));
  receive(db, sale('d', WED, 9900, { version: 2, shop: 'south' }));
  job(db);
  assert.deepEqual(total(db, WED), [700, 1]);
  receive(db, sale('d', WED, 700, { version: 4, shop: 'south', deleted: 1 }));
  assert.deepEqual(publish(db, calculate(db, WED)), { state: 'published', revision: 2, before: 700, cents: 0 });
  assert.deepEqual(total(db, WED), [null, null]);

  // The total of the source decides whether a day may go out. Readers keep the old one.
  receive(db, sale('e', MON, 100));
  const made = calculate(db, MON);
  assert.deepEqual(publish(db, made, 1901), { state: 'does not match', cents: 1900, expected: 1901 });
  assert.deepEqual([total(db, MON), due(db)], [[1800, 3], [MON]]);
  assert.equal(publish(db, made, 1900).state, 'published');
  db.close();

  // Malformed events: nothing is stored, no day is marked, and the next valid correction still wins.
  db = open();
  const rows = () => plain(db.prepare('SELECT * FROM sale_event ORDER BY id, version').all());
  const marks = () => plain(db.prepare('SELECT * FROM sales_day ORDER BY day').all());
  receive(db, sale('x', MON, 500));
  job(db);
  const [kept, marked] = [rows(), marks()];
  const wrong = {
    version: ['bad', '2', '10', 0, -1, 1.5, Number.NaN, Infinity, 2 ** 53, null, undefined, true, 2n],
    cents: ['900', '', 'bad', 9.5, Number.NaN, -Infinity, 2 ** 53, null, undefined, false],
    deleted: ['false', 'true', '0', '1', '', 2, -1, 0.5, true, false, null, undefined],
    day: [
      '2026-02-30',
      '2026-13-01',
      '2026-1-05',
      '05.10.2026',
      '2026-10-05T00:00',
      `${MON}\n`,
      '',
      20261005,
      null,
      undefined,
    ],
    id: ['', ' ', 7, null, undefined],
    shop: ['', ' ', 7, null, undefined],
    happened: ['1', MON, 1.5, Number.NaN, null, undefined],
    received: ['1', MON, 1.5, Number.NaN, null, undefined],
  };
  for (const [field, values] of Object.entries(wrong))
    for (const value of values) {
      const event = { ...sale('x', MON, 900, { version: 2 }), [field]: value };
      const name = `${field}: ${typeof value} ${String(value)}`;
      assert.deepEqual(faults(event), [field], name);
      assert.equal(receive(db, event), 'invalid', name);
      assert.deepEqual([rows(), marks(), due(db), total(db, MON)], [kept, marked, [], [500, 1]], name);
    }
  assert.deepEqual(faults({}).sort(), Object.keys(wrong).sort());
  assert.equal(receive(db, sale('x', MON, 800, { version: 4 })), 'new');
  assert.deepEqual([job(db), total(db, MON)], [['published'], [800, 2]]);
  assert.equal(receive(db, sale('x', MON, 800, { version: 10, deleted: 1 })), 'new');
  assert.equal(receive(db, sale('x', MON, -300, { version: 11 })), 'new'); // a refund, back again
  assert.deepEqual([job(db), total(db, MON)], [['published'], [-300, 3]]);
  assert.deepEqual([receive(db, sale('leap', '2028-02-29', 0)), due(db)], ['new', ['2028-02-29']]);
  // Two shops that together are over what a number holds exactly: no wrong total goes out.
  for (const shop of ['north', 'south']) receive(db, sale(shop, WED, 2 ** 53 - 1, { shop }));
  assert.throws(() => calculate(db, WED), /too large/);
  assert.ok(due(db).includes(WED));
  db.close();

  // Refunds that cancel a large amount: 803 in plain numbers, since 800 more than the largest exact one is rounded.
  const most = Number.MAX_SAFE_INTEGER;
  const day = (...cents) => {
    const made = open();
    cents.forEach((c, i) => receive(made, sale(`r${i}`, MON, c, { shop: 'abcdef'[i] })));
    return made;
  };
  assert.equal(
    [800, most, 2, -most].reduce((sum, c) => sum + c),
    803,
  );
  for (const [cents, right] of [
    [[800, most, 2, -most], 802],
    [[-800, -most, -2, most], -802],
    [[most, most, -most, -most, 1], 1],
    [[most, 1, -1], most],
    [[-most], -most],
    [[2500, -2500], 0],
    [[2500, -900], 1600],
  ]) {
    db = day(...cents);
    assert.equal(publish(db, calculate(db, MON), right).cents, right, String(cents));
    receive(db, sale('later', MON, 0, { shop: 'z' }));
    assert.equal(publish(db, calculate(db, MON)).before, right, `before, ${cents}`);
    db.close();
  }
  for (const cents of [
    [most, 1],
    [-most, -1],
    [most, 2, -1],
  ]) {
    db = day(...cents);
    assert.throws(() => calculate(db, MON), /too large/, String(cents));
    assert.deepEqual([due(db), shown(db)], [[MON], []]);
    // A refund that brings it back into range is all it takes.
    receive(db, sale('back', MON, cents[0] > 0 ? -5 : 5, { shop: 'z' }));
    assert.deepEqual(job(db), ['published']);
    db.close();
  }
  db = open();

  // An import that goes around the code is stopped by the table itself.
  const direct = db.prepare(
    'INSERT INTO sale_event VALUES (:id, :version, :day, :shop, :cents, :deleted, :happened, :received)',
  );
  for (const more of [
    { version: 'bad' },
    { version: 0 },
    { cents: 'bad' },
    { cents: 9.5 },
    { deleted: 'false' },
    { deleted: 2 },
  ])
    assert.throws(() => direct.run(sale('direct', MON, 1, more)), /constraint|cannot store/i, JSON.stringify(more));
  assert.equal(direct.run(sale('direct', MON, 1)).changes, 1);
  db.close();

  // Two programs on one file. What arrives during a calculation is due afterwards, and an old result never wins.
  const dir = mkdtempSync(path.join(os.tmpdir(), 'late-data-'));
  try {
    const one = open(path.join(dir, 'sales.db'));
    const two = new DatabaseSync(path.join(dir, 'sales.db'));
    receive(one, a);
    const slow = calculate(one, MON);
    receive(two, b);
    const quick = calculate(two, MON);
    assert.equal(publish(two, quick).state, 'published');
    assert.deepEqual(publish(one, slow), { state: 'already built', revision: 1 });
    assert.deepEqual([total(one, MON), due(one)], [[3500, 1], []]);
    assert.equal(publish(two, quick).state, 'already built');
    const next = (receive(one, sale('c', MON, 5)), calculate(one, MON));
    receive(two, sale('f', MON, 7));
    assert.equal(publish(one, next).state, 'published');
    assert.deepEqual([total(two, MON), due(two)], [[3505, 2], [MON]]);
    assert.deepEqual([job(two), total(one, MON)], [['published'], [3512, 3]]);
    one.close();
    two.close();
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }

  // Stopped at each statement, publish and receive leave what was there, and a second try works.
  const stopping = (real, at) => {
    let n = 0;
    const step = () => {
      if (++n === at) throw new Error('power cut');
    };
    return {
      exec: (q) => {
        if (q !== 'ROLLBACK') step();
        real.exec(q);
      },
      prepare: (q) => {
        const s = real.prepare(q);
        const wrap =
          (f) =>
          (...v) => {
            step();
            return s[f](...v);
          };
        return { run: wrap('run'), get: wrap('get'), all: wrap('all') };
      },
    };
  };
  let stops = 0;
  for (let at = 2; at < 20; at++) {
    db = open();
    receive(db, a);
    job(db);
    receive(db, sale('s', MON, 40, { shop: 'south' }));
    const old = shown(db);
    const ready = calculate(db, MON);
    let stopped = false;
    try {
      publish(stopping(db, at), ready);
    } catch {
      stopped = true;
    }
    if (stopped) {
      stops++;
      assert.deepEqual([shown(db), due(db)], [old, [MON]], `stopped at ${at}`);
      assert.equal(publish(db, ready).state, 'published');
    }
    assert.deepEqual(total(db, MON), [1040, 2]);
    try {
      receive(stopping(db, at), sale('t', TUE, 3));
    } catch {
      assert.deepEqual(due(db), [], `receive stopped at ${at}`);
      assert.equal(receive(db, sale('t', TUE, 3)), 'new');
    }
    assert.deepEqual(due(db), [TUE]);
    db.close();
  }
  assert.ok(stops >= 6, `${stops}`);

  // Random sales with corrections, moves and deletions, each delivered twice, in 100 orders with the job in between.
  const random = chance(7);
  for (let round = 0; round < 100; round++) {
    const events = [];
    for (let i = 0; i < 12; i++)
      for (let version = 1; version <= 1 + Math.floor(random() * 3); version++)
        events.push(
          sale(`s${i}`, [MON, TUE, WED][Math.floor(random() * 3)], Math.floor(random() * 900) + 1, {
            version,
            shop: random() < 0.5 ? 'north' : 'south',
            deleted: random() < 0.15 ? 1 : 0,
          }),
        );
    db = open();
    const said = { new: 0, repeat: 0 };
    let waiting = null;
    for (const e of shuffled([...events, ...events], random)) {
      said[receive(db, e)]++;
      if (random() < 0.2) waiting = due(db).length ? calculate(db, due(db)[0]) : null;
      if (waiting && random() < 0.4) publish(db, waiting);
    }
    job(db);
    assert.deepEqual([said.new, said.repeat], [events.length, events.length]);
    assert.deepEqual([shown(db), due(db)], [byHand(events), []]);
    db.close();
  }

  // The share that arrives in time counts first versions only, and only sales old enough to have been late.
  db = open();
  const start = Date.parse(`${MON}T00:00:00Z`);
  [0.5, 1, 1.01, 30].forEach((h, i) =>
    receive(db, sale(`h${i}`, MON, 1, { happened: start, received: start + Math.round(h * HOUR) })),
  );
  receive(db, sale('h0', MON, 2, { version: 2, happened: start, received: start + 99 * HOUR }));
  receive(db, sale('new', WED, 1, { happened: start + 48 * HOUR, received: start + 48 * HOUR }));
  assert.equal(db.prepare(share).get({ wait: HOUR, old_enough: start + 24 * HOUR }).share, 0.5);
  db.close();
}

function gaps({ withGaps, line }) {
  const every = 10 * 60_000;
  const series = (from, to) => {
    const list = [];
    for (let at = Date.parse(from); at < Date.parse(to); at += every) list.push({ at, value: 20 + (list.length % 5) });
    return list;
  };
  const holes = (points) => points.filter((p) => p.value === null).length;
  const hour = (zone) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' });
  // Local days in Berlin and New York on which the clocks change: 23, 25, 23 and 25 hours, all of them measured.
  for (const [zone, from, to, hours] of [
    ['Europe/Berlin', '2026-03-28T23:00Z', '2026-03-29T22:00Z', 23],
    ['Europe/Berlin', '2026-10-24T22:00Z', '2026-10-25T23:00Z', 25],
    ['America/New_York', '2026-03-08T05:00Z', '2026-03-09T04:00Z', 23],
    ['America/New_York', '2026-11-01T04:00Z', '2026-11-02T05:00Z', 25],
  ]) {
    const night = series(from, to);
    assert.equal(night.length, hours * 6);
    // The local clock really does skip or repeat an hour here: by its names there would be a hole or a double.
    const names = Map.groupBy(night, (r) => hour(zone).format(r.at));
    assert.equal(names.size, hours === 23 ? 23 : 24);
    if (hours === 25) assert.equal([...names.values()].filter((l) => l.length === 12).length, 1);
    assert.deepEqual(withGaps(night, every), night);
    // One reading missing anywhere inside is one gap, half way between its neighbours.
    for (const i of [1, 8, 13, night.length - 2]) {
      const points = withGaps(night.toSpliced(i, 1), every);
      assert.equal(holes(points), 1);
      assert.deepEqual(points[i], { at: night[i].at, value: null });
    }
  }
  const all = series('2026-10-25T00:00Z', '2026-10-25T03:00Z');
  const real = all.filter((_, i) => i < 5 || i > 8);
  const expected = withGaps(real, every);
  assert.equal(holes(expected), 1);
  // Late, twice, and corrected, in any order.
  const random = chance(3);
  const extra = [
    { ...real[3], value: 99, version: -1 }, // below no version at all, which counts as 0
    { at: real[2].at, value: 21.5, version: 1 },
    { at: real[2].at, value: 22.5, version: 2 },
  ];
  const right = expected.map((p) => (p.at === real[2].at ? { ...p, value: 22.5 } : p));
  for (let n = 0; n < 100; n++)
    assert.deepEqual(withGaps(shuffled([...real, ...real, ...extra], random), every), right);
  // Two values with the same version: nobody can say which is right, so it is a gap with a name, in every order.
  const [one, two, newer] = [
    { at: 1, version: 1, value: 1 },
    { at: 1, version: 1, value: 2 },
    { at: 1, version: 2, value: 3 },
  ];
  const unclear = [{ at: 1, value: null, conflict: true }];
  for (const list of [
    [one, two],
    [two, one],
    [one, two, one],
    [two, one, one],
    [one, two, two],
  ])
    assert.deepEqual(withGaps(list, 1000), unclear);
  assert.deepEqual(withGaps([one, one], 1000), [{ at: 1, value: 1 }]);
  for (let n = 0; n < 20; n++)
    assert.deepEqual(withGaps(shuffled([one, two, newer, newer], random), 1000), [{ at: 1, value: 3 }]);
  // An old quarrel about version 1 is over once there is a version 2, and a new one starts only at the top.
  assert.deepEqual(withGaps([newer, { ...newer, value: 4 }, one], 1000), unclear);
  // No version is version 0: two of them that differ are a conflict, and any version from 1 up wins.
  for (const list of [
    [
      { at: 1, value: 1 },
      { at: 1, value: 2 },
    ],
    [
      { at: 1, value: 2 },
      { at: 1, value: 1, version: 0 },
    ],
  ])
    assert.deepEqual([withGaps(list, 1), withGaps(list.toReversed(), 1)], [unclear, unclear]);
  assert.deepEqual(withGaps([one, { at: 1, value: 9 }], 1), [{ at: 1, value: 1 }]);
  // "Measured nothing" against a value is a conflict too, and twice nothing is just nothing.
  assert.deepEqual(withGaps([one, { ...one, value: null }], 1), unclear);
  assert.deepEqual(withGaps([{ at: 1, value: null }, { at: 1 }], 1), [{ at: 1, value: null }]);
  // 10 is newer than 2. As texts they would be the other way round, so texts are refused.
  assert.deepEqual(
    withGaps(
      [
        { at: 1, version: 10, value: 5 },
        { at: 1, version: 2, value: 6 },
      ],
      1,
    ),
    [{ at: 1, value: 5 }],
  );
  for (const version of ['10', '2', 'bad', '', Number.NaN, Infinity, 1.5, true])
    assert.throws(() => withGaps([one, { at: 1, version, value: 1 }], 1), /needs numbers/, String(version));
  for (const value of ['1', Number.NaN, Infinity, true])
    assert.throws(() => withGaps([{ at: 1, value }], 1), /needs numbers/);
  // A clock that is a little off is no gap: up to one and a half steps, and not a bit more.
  assert.equal(
    holes(
      withGaps(
        [
          { at: 0, value: 1 },
          { at: 15, value: 1 },
        ],
        10,
      ),
    ),
    0,
  );
  assert.equal(
    holes(
      withGaps(
        [
          { at: 0, value: 1 },
          { at: 15.1, value: 1 },
        ],
        10,
      ),
    ),
    1,
  );
  // Daily values at local midnight: days of 23 and 25 hours are no gap in a series of 24.
  const midnights = ['2026-10-23T22:00Z', '2026-10-24T22:00Z', '2026-10-25T23:00Z', '2026-10-26T23:00Z'];
  const daily = midnights.map((t) => ({ at: Date.parse(t), value: 1 }));
  assert.equal(holes(withGaps(daily, 24 * HOUR)), 0);
  assert.equal(holes(withGaps(daily.toSpliced(1, 1), 24 * HOUR)), 1);
  assert.deepEqual(withGaps([], every), []);
  const input = Object.freeze([Object.freeze({ at: 5, value: 1 }), Object.freeze({ at: 1, value: 1 })]);
  assert.deepEqual(
    withGaps(input, 10).map((p) => p.at),
    [1, 5],
  );
  for (const bad of [0, -1, Number.NaN, Infinity, '600000', undefined]) {
    assert.throws(() => withGaps(real, bad), /needs numbers/);
    assert.throws(() => withGaps([], bad), /needs numbers/, `no readings, ${bad}`);
  }
  for (const at of [undefined, Number.NaN, '2026-10-25'])
    assert.throws(() => withGaps([{ at, value: 1 }], 1), /needs numbers/);
  // Drawn with the line of the same guide: the pen is lifted once, and x only ever grows.
  const { path: d } = line(
    expected.map((p) => p.value),
    (i) => (expected[i].at - expected[0].at) / 60_000,
    (v) => v,
  );
  assert.equal(d.match(/M/g).length, 2);
  const xs = [...d.matchAll(/[ML]([\d.]+),/g)].map((m) => Number(m[1]));
  assert.deepEqual(
    xs,
    [...xs].sort((p, q) => p - q),
  );
}

export const CASES = {
  'data/pipelines/late-events': {
    run: lateEvents,
    breaks: [
      [
        'ON CONFLICT (id, version) DO NOTHING',
        'ON CONFLICT (id, version) DO UPDATE SET cents = excluded.cents + sale_event.cents',
      ],
      ["'cents', 'deleted', 'happened'].every", "'deleted', 'happened'].every"],
      [
        'SELECT DISTINCT day, 1 FROM sale_event WHERE id = ?',
        'SELECT day, 1 FROM sale_event WHERE id = ? ORDER BY version DESC LIMIT 1',
      ],
      ['marks = sales_day.marks + 1', 'marks = 1'],
      ['WHERE built < marks', 'WHERE built = 0'],
      ["if (faults(event).length) return 'invalid';", ''],
      ['Number.isSafeInteger(e.version) && e.version >= 1', 'e.version >= 1'],
      ['Number.isSafeInteger(e.version) && e.version >= 1', 'Number.isSafeInteger(e.version)'],
      ['cents: Number.isSafeInteger(e.cents)', 'cents: Number.isFinite(e.cents)'],
      ['cents: Number.isSafeInteger(e.cents)', 'cents: e.cents >= 0'],
      ['e.deleted === 0 || e.deleted === 1', "['0', '1'].includes(String(e.deleted))"],
      ['e.deleted === 0 || e.deleted === 1', 'e.deleted !== undefined'],
      ['happened: Number.isSafeInteger(e.happened)', 'happened: true'],
      ['received: Number.isSafeInteger(e.received)', 'received: true'],
      ['.toISOString().startsWith(d)', ''],
      ["v.trim() !== ''", 'true'],
      ['!Number.isSafeInteger(Number(cents))', 'false'],
      ['sum + BigInt(r.cents), 0n', 'sum + r.cents, 0'],
      ['before: totalOf(old)', 'before: old.reduce((sum, r) => sum + r.cents, 0)'],
      ['ORDER BY version DESC', 'ORDER BY received DESC'],
      ['ORDER BY version DESC', 'ORDER BY version'],
      ['WHERE id IN (SELECT id FROM sale_event WHERE day = :day)', 'WHERE day = :day'],
      ['nth = 1 AND deleted = 0', 'nth = 1'],
      ['deleted = 0 AND day = :day', 'deleted = 0'],
      ['if (cents !== expected)', 'if (cents < expected - 1)'],
      ['marks <= now.built', 'false'],
      ['marks <= now.built', 'marks < now.built'],
      ['(changed ? 1 : 0)', '1'],
      [
        '.run(marks, revision, day)',
        ".run(db.prepare('SELECT marks FROM sales_day WHERE day = ?').get(day).marks, revision, day)",
      ],
      ["db.exec('ROLLBACK')", "db.exec('COMMIT')"],
      [
        'const now = db',
        "db.exec('COMMIT'); db.exec('BEGIN'); db.prepare('UPDATE sales_day SET built = marks').run(); db.exec('COMMIT'); db.exec('BEGIN'); const now = db",
      ],
    ],
  },
  'data/charts/honest-and-labelled': {
    run: gaps,
    breaks: [
      ['every * 1.5', 'every'],
      ['every * 1.5', 'every * 2'],
      ['.sort((a, b) => a.at - b.at)', ''],
      ['v > old.v', 'v >= old.v'],
      ['v > old.v', 'v < old.v'],
      ['v > old.v', 'String(v) > String(old.v)'],
      ['else if (v === old.v && value !== old.p.value) old.p = { at, value: null, conflict: true };', ''],
      ['v === old.v && value', 'value'],
      ['value !== old.p.value', 'true'],
      ['value: null, conflict: true', 'value: null'],
      ['value: null, conflict: true', 'value, conflict: true'],
      ['top.set(at, {', "top.set(new Date(at).toLocaleString('en', { timeZone: 'Europe/Berlin' }), {"],
      ['(all[i - 1].at + p.at) / 2', 'p.at'],
      ['|| every <= 0', ''],
      ['!Number.isFinite(every) ||', ''],
      ['|| !readings.every(ok)', ''],
      ['&& Number.isSafeInteger(r.version ?? 0)', ''],
      ['r.value ?? 0]', '0]'],
    ],
  },
};
