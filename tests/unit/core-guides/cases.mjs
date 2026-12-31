// What the code in the two rewritten guides of core.json has to do. Each case gets the code as it stands in the guide.
// `breaks` are mistakes planted into that code: the case has to notice each one, or it tests nothing.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 1); // 1 November 2026
const box = (name, left, top, right, bottom) => ({ name, left, top, right, bottom });

function reflow({ overlaps, visible }) {
  const pay = box('pay', 0, 100, 100, 140);
  assert.deepEqual(overlaps([pay, box('terms', 90, 130, 200, 160)]), ['pay and terms share 10 by 10 px']);
  assert.deepEqual(overlaps([pay, box('next', 100, 100, 200, 140), box('below', 0, 140, 100, 180)]), []);
  assert.deepEqual(overlaps([pay, box('hair', 99, 100, 200, 140)]), [], 'one pixel is a rounding, not a fault');
  assert.deepEqual(overlaps([pay, box('column', 50, 300, 90, 340)]), [], 'above each other is not on each other');
  assert.equal(overlaps([pay, pay, pay]).length, 3);
  const view = box('', 0, 0, 320, 256);
  assert.equal(visible(box('', 10, 10, 110, 50), view), 1);
  assert.equal(visible(box('', 10, 200, 110, 240), view, [box('', 0, 220, 320, 256)]), 0.5);
  assert.equal(visible(box('', 10, 225, 110, 245), view, [box('', 0, 220, 320, 256)]), 0);
  assert.equal(visible(box('', 10, 246, 110, 266), view), 0.5, 'below the window');
  assert.equal(visible(box('', 10, 236, 110, 276), view, [box('', 0, 246, 320, 300)]), 0.25, 'both, counted once');
  assert.equal(visible(box('', 10, 300, 110, 340), view), 0);
  assert.equal(visible(box('', 400, 300, 500, 340), view), 0, 'outside to the right and below');
  assert.throws(() => visible(box('', 10, 10, 10, 50), view), /size/);
}

const sub = (id, more = {}) => ({
  object: 'subscription',
  id,
  customer: 'cus_1',
  status: 'active',
  cancel_at: null,
  cancel_at_period_end: false,
  canceled_at: null,
  ended_at: null,
  items: { data: [{ current_period_end: (T0 + 30 * DAY) / 1000 }] },
  ...more,
});
const invoice = (id, more = {}) => ({
  object: 'invoice',
  customer: 'cus_1',
  parent: { type: 'subscription_details', subscription_details: { subscription: id } },
  ...more,
});
const event = (id, object) => ({ id, data: { object } });

/** A database with three customers, and a provider that answers with what `now` holds at that moment. */
function shop({ TABLES }) {
  const db = new DatabaseSync(':memory:');
  db.exec(TABLES);
  const add = db.prepare('INSERT INTO customers (account, customer, tenant) VALUES (?, ?, ?)');
  add.run('live', 'cus_1', 'tenant-a');
  add.run('live', 'cus_2', 'tenant-b');
  add.run('other', 'cus_1', 'tenant-c');
  const provider = new Map();
  const s = {
    db,
    provider,
    reads: 0,
    read: async (account, id) => {
      s.reads++;
      const found = provider.get(`${account} ${id}`);
      if (!found) throw new Error('no answer');
      return structuredClone(found);
    },
    set: (x, account = 'live') => provider.set(`${account} ${x.id}`, x),
    level: (customer = 'cus_1', account = 'live') =>
      db.prepare('SELECT level FROM customers WHERE account = ? AND customer = ?').get(account, customer).level,
    sent: () =>
      db
        .prepare('SELECT tenant, was, level FROM outbox ORDER BY id')
        .all()
        .map((r) => ({ ...r })),
    open: () => db.prepare('SELECT count(*) AS n FROM inbox WHERE done = 0').get().n,
  };
  return s;
}
/** Every order of a list. */
const orders = (xs) => (xs.length < 2 ? [xs] : xs.flatMap((x, i) => orders(xs.toSpliced(i, 1)).map((o) => [x, ...o])));

async function events(code, { access }) {
  const { subscriptionOf, stateOf, receive, settle, due } = code;
  const work = (s, now, id = 'sub_1', account = 'live') => settle(s.db, account, id, { read: s.read, access, now });
  const ended = sub('sub_1', {
    status: 'canceled',
    canceled_at: (T0 + 5 * DAY) / 1000,
    ended_at: (T0 + 30 * DAY) / 1000,
  });

  // Where the facts stand, in the present and in the older form.
  assert.equal(subscriptionOf(event('e', sub('sub_1'))), 'sub_1');
  assert.equal(subscriptionOf(event('e', invoice('sub_1'))), 'sub_1');
  assert.equal(subscriptionOf(event('e', { object: 'invoice', parent: null, subscription: 'sub_old' })), 'sub_old');
  assert.equal(subscriptionOf(event('e', { object: 'invoice', parent: null })), undefined, 'a single sale');
  assert.equal(subscriptionOf(event('e', { object: 'charge', id: 'ch_1' })), undefined);
  assert.deepEqual(stateOf(sub('sub_1')), { customer: 'cus_1', status: 'active', ends: null });
  const planned = { cancel_at_period_end: true, canceled_at: (T0 + 5 * DAY) / 1000 };
  assert.equal(stateOf(sub('sub_1', planned)).ends, T0 + 30 * DAY, 'not the day they asked');
  assert.equal(stateOf(sub('x', { ...planned, items: { data: [{}] }, current_period_end: 5 })).ends, 5000);
  assert.equal(stateOf(sub('sub_1', { cancel_at: (T0 + 9 * DAY) / 1000 })).ends, T0 + 9 * DAY);
  assert.throws(() => stateOf(sub('x', { ...planned, items: { data: [{}] } })), /no end/);
  assert.throws(() => stateOf(sub('x', { ...planned, items: { data: [] } })), /no end/);

  // The question itself: ended, then a late invoice.
  {
    const s = shop(code);
    s.set(sub('sub_1'));
    assert.equal(receive(s.db, 'live', event('e1', sub('sub_1'))), 'saved');
    assert.equal(await work(s, T0), 'full');
    s.set(ended);
    receive(s.db, 'live', event('e2', ended));
    assert.equal(await work(s, T0 + 30 * DAY), 'none');
    receive(s.db, 'live', event('e3', invoice('sub_1', { status: 'paid' })));
    assert.equal(await work(s, T0 + 32 * DAY), 'none');
    assert.equal(s.level(), 'none');
    assert.equal(s.open(), 0);
    assert.deepEqual(s.sent(), [
      { tenant: 'tenant-a', was: 'none', level: 'full' },
      { tenant: 'tenant-a', was: 'full', level: 'none' },
    ]);
    assert.equal(s.level('cus_1', 'other'), 'none', 'the same customer id at another account is somebody else');
    assert.equal(s.level('cus_2'), 'none');
  }

  // Five events in all 120 orders, each three times. The provider is ahead of the events, as after an outage.
  const life = ['start', 'paid', 'planned', 'ended', 'late'].map((id) => event(id, invoice('sub_1')));
  for (const order of orders(life)) {
    const s = shop(code);
    s.set(sub('sub_1'));
    receive(s.db, 'live', event('first', sub('sub_1')));
    await work(s, T0);
    s.set(ended);
    for (const e of order)
      for (let n = 0; n < 3; n++) {
        receive(s.db, 'live', e);
        await work(s, T0 + 31 * DAY);
      }
    assert.equal(s.level(), 'none');
    assert.equal(s.sent().length, 2);
  }

  // Copies, several at once, and accounts with the same event id.
  {
    const s = shop(code);
    s.set(sub('sub_1'));
    for (const e of life) receive(s.db, 'live', e);
    assert.equal(receive(s.db, 'live', life[0]), 'seen before');
    assert.equal(receive(s.db, 'other', life[0]), 'saved');
    assert.equal(receive(s.db, 'live', event('ch', { object: 'charge', id: 'ch_1' })), 'not about a subscription');
    assert.equal(due(s.db, T0).length, 2, 'what a crash left behind');
    await work(s, T0);
    assert.equal(s.reads, 1, 'one read for five events');
    assert.equal(s.open(), 1, 'the other account still waits');
    assert.equal(s.level('cus_1', 'other'), 'none');
  }

  // A planned end: stays until the date, then the timer finds it. A change of mind takes the date away.
  {
    const s = shop(code);
    s.set(sub('sub_1', planned));
    receive(s.db, 'live', event('e1', sub('sub_1')));
    assert.equal(await work(s, T0 + 5 * DAY), 'full');
    assert.deepEqual(due(s.db, T0 + 30 * DAY - 60_000), []);
    assert.equal(await work(s, T0 + 30 * DAY - 60_000), 'full');
    assert.equal(due(s.db, T0 + 30 * DAY).length, 1);
    assert.equal(await work(s, T0 + 30 * DAY), 'none', 'though the provider still says active');
    s.set(sub('sub_1'));
    assert.equal(await work(s, T0 + 30 * DAY), 'full');
    s.set(ended);
    await work(s, T0 + 31 * DAY);
    assert.deepEqual(due(s.db, T0 + 90 * DAY), [], 'what has ended is not asked for again');
  }

  // Cancelled and back again: the late end of the old one doesn't touch the new one.
  {
    const s = shop(code);
    s.set(ended);
    s.set(sub('sub_2'));
    receive(s.db, 'live', event('n', sub('sub_2')));
    assert.equal(await work(s, T0 + 31 * DAY, 'sub_2'), 'full');
    receive(s.db, 'live', event('o', ended));
    assert.equal(await work(s, T0 + 31 * DAY), 'full');
    s.set(sub('sub_0', { status: 'canceled' }));
    s.set(sub('sub_3', { status: 'canceled' }));
    assert.equal(await work(s, T0 + 31 * DAY, 'sub_0'), 'full');
    assert.equal(await work(s, T0 + 31 * DAY, 'sub_3'), 'full', 'the best one counts, wherever it stands');
    assert.equal(s.sent().length, 1);
  }

  // The provider doesn't answer; the customer isn't known yet.
  {
    const s = shop(code);
    s.set(sub('sub_1'));
    receive(s.db, 'live', event('e1', sub('sub_1')));
    await work(s, T0);
    s.provider.clear();
    receive(s.db, 'live', event('e2', invoice('sub_1')));
    for (let n = 0; n < 3; n++) await assert.rejects(work(s, T0), /no answer/);
    assert.equal(s.level(), 'full');
    assert.equal(s.open(), 1);
    s.set(sub('sub_9', { customer: 'cus_9' }));
    receive(s.db, 'live', event('e3', sub('sub_9')));
    assert.equal(await work(s, T0, 'sub_9'), 'customer not known yet');
    assert.equal(s.open(), 2);
    s.db.prepare("INSERT INTO customers (account, customer, tenant) VALUES ('live', 'cus_9', 'tenant-d')").run();
    assert.equal(await work(s, T0, 'sub_9'), 'full');
    assert.deepEqual(s.sent().at(-1), { tenant: 'tenant-d', was: 'none', level: 'full' });
  }

  // An answer about something else, or for somebody else, changes nothing. Both opened a stranger's plan once.
  {
    const s = shop(code);
    const all = () =>
      ['customers', 'subscriptions', 'inbox', 'outbox'].map((t) =>
        s.db
          .prepare(`SELECT * FROM ${t}`)
          .all()
          // The number is taken before the answer is known, so it alone may go on.
          .map(({ asked: _asked, ...row }) => row),
      );
    const answer = (object, id = 'sub_1') =>
      settle(s.db, 'live', id, { read: async () => structuredClone(object), access, now: T0 });
    receive(s.db, 'live', event('e1', invoice('sub_1')));
    // The first answer of all is about another subscription.
    await assert.rejects(answer(sub('sub_2')), /asked for sub_1, got sub_2/);
    for (const nothing of [undefined, null, {}]) await assert.rejects(answer(nothing), /asked for sub_1/);
    assert.deepEqual([s.level(), s.level('cus_2'), s.open(), s.sent().length], ['none', 'none', 1, 0]);
    assert.equal(await answer(sub('sub_1')), 'full', 'the right answer afterwards goes through');
    assert.equal(s.open(), 0);

    receive(s.db, 'live', event('e2', invoice('sub_1')));
    const before = all();
    const theirs = sub('sub_1', { customer: 'cus_2' });
    await assert.rejects(answer(theirs), /belongs to cus_1, the answer says cus_2/);
    await assert.rejects(answer(sub('sub_1', { customer: { id: 'cus_2' } })), /belongs to cus_1/);
    await assert.rejects(answer(sub('sub_1', { customer: 'cus_9' })), /belongs to cus_1/, 'nor to somebody unknown');
    await assert.rejects(answer(sub('sub_2')), /got sub_2/);
    await assert.rejects(answer(sub('sub_1', { customer: null })), /no customer/);
    await assert.rejects(answer(sub('sub_1', { status: undefined })), /no status/);
    assert.deepEqual(all(), before, 'levels, what was applied, messages and open events are as they were');
    assert.deepEqual(
      due(s.db, T0).map((d) => ({ ...d })),
      [{ account: 'live', subscription: 'sub_1' }],
    );

    // Also when a newer answer is already saved: a wrong one doesn't finish events.
    let late;
    const slow = settle(s.db, 'live', 'sub_1', { read: () => new Promise((done) => (late = done)), access, now: T0 });
    assert.equal(await answer(sub('sub_1')), 'full');
    receive(s.db, 'live', event('e3', invoice('sub_1')));
    late(theirs);
    await assert.rejects(slow, /belongs to cus_1/);
    assert.equal(s.open(), 1);

    // The same customer written out in full is no mismatch, and the retry ends the waiting.
    assert.equal(await answer(sub('sub_1', { customer: { id: 'cus_1' } })), 'full');
    assert.deepEqual([s.open(), due(s.db, T0).length, s.sent().length], [0, 0, 1]);

    // A new subscription of the other customer, and of the same one, is served as always.
    receive(s.db, 'live', event('e4', sub('sub_2', { customer: 'cus_2' })));
    assert.equal(await answer(sub('sub_2', { customer: 'cus_2' }), 'sub_2'), 'full');
    receive(s.db, 'live', event('e5', sub('sub_3')));
    assert.equal(await answer(sub('sub_3'), 'sub_3'), 'full');
    assert.deepEqual(
      s.sent().map((m) => m.tenant),
      ['tenant-a', 'tenant-b'],
    );
    // The same id at another provider account has a customer of its own.
    receive(s.db, 'other', event('e1', sub('sub_2')));
    assert.equal(await settle(s.db, 'other', 'sub_2', { read: async () => sub('sub_2'), access, now: T0 }), 'full');
    assert.equal(s.level('cus_1', 'other'), 'full');
  }

  // A failure while saving leaves nothing half done.
  {
    const s = shop(code);
    s.set(sub('sub_1'));
    receive(s.db, 'live', event('e1', sub('sub_1')));
    s.db.exec("CREATE TRIGGER full_disk BEFORE INSERT ON outbox BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    await assert.rejects(work(s, T0), /disk full/);
    assert.deepEqual([s.level(), s.open()], ['none', 1]);
    s.db.exec('DROP TRIGGER full_disk');
    assert.equal(await work(s, T0), 'full');
  }

  // Grace days count from the first failed payment, not from the last look.
  {
    const s = shop(code);
    s.set(sub('sub_1', { status: 'past_due' }));
    receive(s.db, 'live', event('e1', sub('sub_1')));
    assert.equal(await work(s, T0), 'full');
    assert.equal(await work(s, T0 + 6 * DAY), 'full');
    assert.equal(due(s.db, T0 + 8 * DAY).length, 1);
    assert.equal(await work(s, T0 + 8 * DAY), 'read only');
    s.set(sub('sub_1'));
    assert.equal(await work(s, T0 + 9 * DAY), 'full');
    s.set(sub('sub_1', { status: 'past_due' }));
    assert.equal(await work(s, T0 + 39 * DAY), 'full', 'a later failure has days of its own');
  }

  // Two at once: the older answer comes back last.
  {
    const s = shop(code);
    const answers = [];
    const slow = () => new Promise((done) => answers.push(done));
    receive(s.db, 'live', event('e1', sub('sub_1')));
    const a = settle(s.db, 'live', 'sub_1', { read: slow, access, now: T0 });
    const b = settle(s.db, 'live', 'sub_1', { read: slow, access, now: T0 });
    answers[1](ended);
    assert.equal(await b, 'none');
    answers[0](sub('sub_1'));
    assert.equal(await a, 'a newer answer is already saved');
    assert.equal(s.level(), 'none');
  }

  // Many workers, slow reads in any order: once nothing waits, the level is what the provider says.
  for (let seed = 1; seed <= 150; seed++) {
    let r = seed;
    const chance = (n) => (r = (r * 48271) % 2147483647) % n;
    const s = shop(code);
    let state = sub('sub_1');
    let n = 0;
    const change = () => {
      state = chance(2) ? sub('sub_1') : sub('sub_1', { status: 'unpaid' });
      arriving.push(event(`e${n++}`, state));
    };
    const arriving = [];
    const reading = [];
    const running = new Set();
    const start = () => {
      // The answer is what holds while the read is under way, and it comes back at a time of its own.
      const p = settle(s.db, 'live', 'sub_1', {
        read: () => new Promise((done) => reading.push({ done, seen: undefined })),
        access,
        now: T0,
      }).finally(() => running.delete(p));
      running.add(p);
    };
    change();
    for (let step = 0; step < 60; step++) {
      const what = chance(5);
      if (what === 0 && n < 8) change();
      if (what === 1 && arriving.length) receive(s.db, 'live', arriving.splice(chance(arriving.length), 1)[0]);
      if (what === 2 && s.open()) start();
      if (what === 3) for (const x of reading) if (!x.seen && chance(2)) x.seen = structuredClone(state);
      if (what === 4 && reading.length) {
        const i = chance(reading.length);
        if (reading[i].seen) {
          const [x] = reading.splice(i, 1);
          x.done(x.seen);
          await new Promise((go) => setImmediate(go));
        }
      }
    }
    for (const e of arriving) receive(s.db, 'live', e);
    for (const x of reading) x.done(x.seen ?? state);
    await Promise.all(running);
    while (due(s.db, T0).length) await settle(s.db, 'live', 'sub_1', { read: async () => state, access, now: T0 });
    assert.equal(s.level(), state.status === 'active' ? 'full' : 'read only', `seed ${seed}`);
  }
}

export const CASES = {
  'web/ui/responsive-reflow': {
    run: reflow,
    breaks: [
      ['w > slack && h > slack ?', 'w > slack || h > slack ?'],
      ['slack = 1)', 'slack = 0)'],
      ['boxes.slice(i + 1)', 'boxes.slice(i)'],
      ['area(cut, bar)', 'area(box, bar)'],
      ['Math.max(0, area(box, view)', 'Math.max(0, all'],
      ['w > 0 && h > 0 ? w * h : 0', 'w * h'],
      ['if (!(all > 0))', 'if (all < 0)'],
    ],
  },
  'saas/billing/subscription-events': {
    run: events,
    breaks: [
      ['?? s.cancel_at ??', '?? s.canceled_at ?? s.cancel_at ??'],
      ['i.current_period_end ?? s.current_period_end', 's.current_period_end'],
      ['s.cancel_at_period_end ? Math.max', '!s.cancel_at_period_end ? Math.max'],
      ['!Number.isFinite(ends)', 'false'],
      ['o.parent?.subscription_details?.subscription ?? o.subscription', 'o.subscription'],
      ['SET asked = asked + 1', 'SET asked = asked'],
      ['old.applied > asked', 'false'],
      ['old.past_due_since ?? now', 'now'],
      ['answer?.id !== subscription', 'false'],
      ['old.customer !== null && old.customer !== s.customer', 'false'],
      [
        'old.customer !== null && old.customer !== s.customer',
        'old.applied <= asked && old.customer !== null && old.customer !== s.customer',
      ],
      ['old.customer !== null && old.customer !== s.customer', 'old.customer !== s.customer'],
      ['!customer || !s.status', '!customer'],
      ['!customer || !s.status', '!s.status'],
      ['now >= r.ends ?', 'now > r.ends ?'],
      ["r.ends !== null && now >= r.ends ? 'none' :", ''],
      ['if (level !== who.level)', 'if (true)'],
      [
        "if (!who) return 'customer not known yet';",
        "if (!who) { for (const w of waiting) finish.run(account, w.event); return 'customer not known yet'; }",
      ],
      ['LEVELS.indexOf(b) > LEVELS.indexOf(a)', 'LEVELS.indexOf(b) >= 0'],
      ["db.exec('ROLLBACK');", "db.exec('COMMIT');"],
      ["status <> 'canceled' AND (", '('],
      ["ends <= ? OR status = 'past_due'", 'ends <= ?'],
      ['SELECT account, subscription FROM inbox WHERE done = 0', 'SELECT account, subscription FROM inbox WHERE 0'],
      ['PRIMARY KEY (account, event)', 'PRIMARY KEY (event)'],
      [
        "const who = db.prepare('SELECT * FROM customers WHERE account = ? AND customer = ?').get(account, s.customer)",
        "const who = db.prepare('SELECT * FROM customers WHERE customer = ? ORDER BY account DESC').get(s.customer)",
      ],
    ],
  },
};
