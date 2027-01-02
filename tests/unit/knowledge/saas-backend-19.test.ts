// The guides on SaaS and databases in service (electron/knowledge/packs/saas-backend-19.json). The JavaScript is taken
// out of each guide as it is written there and run here, so "tested" is about the very text a chat reads. Made-up data
// only: no payment provider, no store, no mail, no cloud. The SQL ran on real servers (tests/qa/kn19-saas/lab), and
// this test fails when that text has changed since.
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { bundledKnowledge } from '../../../electron/knowledge/catalog';
import { searchKnowledge } from '../../../electron/knowledge/retrieve';
import { checkEntry } from '../../../electron/knowledge/schema';

const ROOT = path.join(import.meta.dirname, '../../..');
const PACKS = path.join(ROOT, 'electron/knowledge/packs');
const LAB = path.join(ROOT, 'tests/qa/kn19-saas');
const MINE = 'saas-backend-19.json';

// The everyday words of these guides, for as long as they aren't in asked.ts. The public source has no tests/qa.
vi.mock('../../../electron/knowledge/asked', async (original) => {
  const { ASKED } = await original<{ ASKED: Record<string, string> }>();
  const file = path.join(import.meta.dirname, '../../qa/kn19-saas/asked.json');
  const words = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>) : {};
  return { ASKED: { ...words, ...ASKED } };
});

interface Entry {
  id: string;
  title: string;
  summary: string;
  when: string;
  keywords: string[];
  body: string;
  sources: string[];
  reviewed: string;
  evidence: string;
}
const readPack = (file: string) => JSON.parse(readFileSync(path.join(PACKS, file), 'utf8')) as Entry[];
const entries = readPack(MINE);

// The examples are plain JavaScript, so their functions come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = any;
const used = new Set<string>();
const blocks = (e: Entry, lang: string) =>
  [...e.body.matchAll(new RegExp(`^\`\`\`${lang}\\n([\\s\\S]*?)^\`\`\`$`, 'gm'))].map((m) => m[1]!).join('\n');
async function code(id: string): Promise<Record<string, Code>> {
  const entry = entries.find((e) => e.id === id);
  if (!entry) throw new Error(`no guide ${id}`);
  used.add(id);
  const text = Buffer.from(blocks(entry, 'js')).toString('base64');
  return (await import(/* @vite-ignore */ `data:text/javascript;base64,${text}`)) as Record<string, Code>;
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
const DAY = 86_400_000;
const HOUR = 3_600_000;
const MIN = 60_000;
const NOW = Date.UTC(2026, 11, 31, 12);
/** Every order of a short list. */
const orders = <T>(list: T[]): T[][] =>
  list.length < 2 ? [list] : list.flatMap((x, i) => orders(list.filter((_, j) => j !== i)).map((r) => [x, ...r]));

describe('the pack', () => {
  it('has guides in the agreed format', () => {
    const bad: string[] = [];
    for (const e of entries) {
      const say = (what: string) => bad.push(`${e.id}: ${what}`);
      if (Object.keys(e).join() !== 'id,title,summary,when,keywords,body,sources,reviewed,evidence') say('fields');
      const { problems } = checkEntry(e, e.id);
      if (problems.length) say(JSON.stringify(problems));
      if (e.title.length > 120 || e.summary.length > 240 || e.when.length > 200) say('a card would be cut');
      if (e.keywords.length < 8 || new Set(e.keywords).size !== e.keywords.length) say('keywords');
      if (e.sources.length < 2 || e.sources.some((s) => !s.startsWith('https://'))) say('sources');
      const heads = [...e.body.replace(/^```[\s\S]*?^```$/gm, '').matchAll(/^## (.+)$/gm)].map((h) => h[1]!);
      if (heads.slice(0, 5).join() !== 'Decision,Alternatives,Worked example,Failure modes,Checks')
        say(`parts ${heads}`);
      // A sixth part only for what will change, with the day it was read.
      if (heads.length > 6 || (heads[5] && !heads[5].includes('read 2026-12-31'))) say(`parts ${heads}`);
      const part = (name: string) => e.body.split(`\n## ${name}\n`)[1]?.split('\n## ')[0] ?? '';
      if ((part('Failure modes').match(/^- \*\*/gm) ?? []).length < 5) say('too few failure modes');
      const checks = part('Checks').match(/^- .*$/gm) ?? [];
      if (!checks.at(-1)?.includes('tests/unit/knowledge/saas-backend-19.test.ts')) say('proof');
      if (checks.length < 4) say('too few checks');
      for (const c of checks.slice(0, -1))
        if (!/\d/.test(c) && !c.includes('empty list')) say(`a check without a number: ${c}`);
      if (e.body.length > 8000) say(`${e.body.length} characters`);
      if (e.evidence !== 'tested') say('evidence');
      const words = [e.title, e.summary, e.when, e.body, ...e.keywords, ...e.sources].join('\n');
      if (/[\u2013\u2014]/.test(words)) say('a long dash');
      if (/\b[A-Z]:[\\/]|\/home\/|\/Users\//.test(words)) say('a path');
    }
    expect(bad).toEqual([]);
    expect(entries).toHaveLength(16);
  });

  it('says nothing twice, neither here nor in another pack', () => {
    const runs = (e: Entry) => {
      const words = e.body
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/^- Proof.*$/gm, ' ')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      return new Set(range(Math.max(0, words.length - 8)).map((i) => words.slice(i, i + 9).join(' ')));
    };
    const others = readdirSync(PACKS)
      .filter((f) => f.endsWith('.json') && f !== MINE)
      .flatMap(readPack);
    const seen = new Map<string, string>();
    for (const e of others) for (const r of runs(e)) seen.set(r, e.id);
    const twice: string[] = [];
    for (const e of entries)
      for (const r of runs(e)) {
        if (seen.has(r)) twice.push(`${e.id} and ${seen.get(r)}: ${r}`);
        seen.set(r, e.id);
      }
    expect(twice).toEqual([]);
    expect(others.filter((o) => entries.some((e) => e.id === o.id || e.title === o.title))).toEqual([]);
  });

  it.skipIf(!existsSync(LAB))('is what the entries make, and its SQL is the text that ran', () => {
    const made = spawnSync(process.execPath, [path.join(LAB, 'build.mjs'), '--check'], { encoding: 'utf8' });
    expect(made.stderr + made.stdout).toContain('up to date');
    const ran = JSON.parse(readFileSync(path.join(LAB, 'lab/ran.json'), 'utf8')) as Record<
      string,
      Record<string, string>
    >;
    const withSql = entries.filter((e) => blocks(e, 'sql'));
    expect(Object.keys(ran).sort()).toEqual(withSql.map((e) => e.id).sort());
    for (const e of withSql) {
      used.add(e.id);
      const sha = createHash('sha256').update(blocks(e, 'sql')).digest('hex');
      const on = Object.entries(ran[e.id]!);
      expect(on.length, e.id).toBeGreaterThan(0);
      for (const [server, was] of on) expect(was, `${e.id} on ${server}: run the lab again`).toBe(sha);
    }
  });
});

describe.skipIf(!existsSync(LAB))('found by the words people use', () => {
  type Scope = Parameters<typeof searchKnowledge>[2];
  const ask = (query: string, workspaces: string[]) =>
    searchKnowledge(bundledKnowledge(), { query }, { allowRoblox: false, workspaces } as Scope, new Date()).hits.map(
      (h) => h.id,
    );
  const words = existsSync(LAB)
    ? (JSON.parse(readFileSync(path.join(LAB, 'asked.json'), 'utf8')) as Record<string, string>)
    : {};

  it('has 40 to 75 plain words for each guide, each once', () => {
    expect(Object.keys(words).sort()).toEqual(entries.map((e) => e.id).sort());
    for (const [id, line] of Object.entries(words)) {
      const list = line.split(' ');
      expect(new Set(list).size, id).toBe(list.length);
      expect(list.length, id).toBeGreaterThanOrEqual(40);
      expect(list.length, id).toBeLessThanOrEqual(75);
      expect(line, id).toMatch(/^[a-z0-9 ]+$/);
    }
  });

  it('puts each guide first for its own title', () => {
    for (const e of entries) expect(ask(e.title, [e.id.split('/')[0]!])[0], e.title).toBe(e.id);
  });

  const SCHEMA = [
    'rename a column without downtime while old and new code run',
    'backend/migrations/rolling-schema',
  ] as const;
  // The guide, its own question, a question next to it, and the guide that answers that one.
  const QUESTIONS: [string, string, string, string][] = [
    [
      'saas/subscription-billing/trial-to-paid-and-failed-payments',
      'a customer upgrades in the middle of the month, how much do I charge',
      'customer cancelled but still has access after an old invoice webhook',
      'saas/billing/subscription-events',
    ],
    [
      'saas/billing/several-products-and-moving-a-subscription',
      'transfer a subscription to another customer',
      'move our subscriptions to another payment provider without charging twice',
      'saas/subscription-billing/move-subscriptions-without-charging-twice',
    ],
    [
      'saas/webhooks/thin-events-in-and-outbox-out',
      'stripe thin events only have an id, how do I switch from the old webhooks',
      'how do I know a webhook never arrived',
      'saas/webhooks/find-what-never-arrived',
    ],
    [
      'saas/licensing/offline-licence-that-can-be-revoked',
      'licence key that works offline and can be revoked',
      'customer bought credits once, grant them exactly once',
      'saas/entitlements/one-purchase-one-grant',
    ],
    [
      'saas/entitlements/apple-refund-notices',
      'apple refunded an in app purchase, take the coins back',
      'a customer opened a chargeback, do I revoke access',
      'saas/entitlements/refunds-and-disputes',
    ],
    [
      'saas/incident-communication/status-page-in-an-outage',
      'what do I tell customers on the status page during an outage',
      'a whole cloud region is down, move to the other one',
      'backend/region-outage/move-once-and-fence',
    ],
    [
      'saas/support/inbox-admin-and-acting-as-a-customer',
      'support wants to log in as the customer to see the problem',
      'test every role and permission from one table',
      'saas/authorization/role-table-as-test',
    ],
    [
      'saas/metering/count-usage-once-and-stop-at-the-limit',
      'charge customers by usage and stop at a monthly limit',
      'one customer sends too many requests and slows the others',
      'saas/quotas-abuse/fair-share-per-tenant',
    ],
    ['backend/migrations/change-a-column-type-live', 'change an int id to bigint on a live table', ...SCHEMA],
    ['backend/migrations/add-a-rule-to-a-live-table', 'add a foreign key to a big table without locking', ...SCHEMA],
    [
      'backend/migrations/live-changes-in-mysql-and-sql-server',
      'alter a big mysql table without blocking writes',
      ...SCHEMA,
    ],
    [
      'backend/event-ordering/commit-order-in-mysql-and-sql-server',
      'read changes in commit order from mysql',
      'read changes in commit order from postgres',
      'backend/event-ordering/read-changes-in-commit-order',
    ],
    [
      'backend/queue-pressure/scale-workers-by-queue-age',
      'add more workers when the queue gets old',
      'the queue is an hour behind, how long until it is empty',
      'backend/queue-pressure/when-is-the-backlog-gone',
    ],
    [
      'backend/telemetry-pipeline/what-metrics-cost',
      'how much does it cost to keep metrics for a year',
      'logs are flooding our telemetry collector, limit the volume',
      'backend/telemetry-pipeline/limits-before-volume',
    ],
    [
      'backend/storage/when-to-replace-a-disk',
      'when should I replace a disk that has read errors',
      'prove that the backup can be restored',
      'backend/cloud-recovery/restore-drill',
    ],
    [
      'backend/cloud-recovery/restore-a-managed-database',
      'restore a managed cloud database to yesterday',
      'rewind my own postgres server to a minute with wal files',
      'backend/backups/rewind-to-a-minute',
    ],
  ];
  it.each(QUESTIONS)('%s', (id, own, next, other) => {
    const home = (guide: string) => [guide.split('/')[0]!];
    // In the workspace the guide belongs to, and in a product that has both.
    for (const w of [home(id), ['saas', 'backend']]) expect.soft(ask(own, w)[0], `${own} (${w})`).toBe(id);
    for (const w of [home(other), ['saas', 'backend']]) expect.soft(ask(next, w)[0], `${next} (${w})`).toBe(other);
    // From the other workspace alone its own guides may come first, but this one is still among the answers.
    for (const w of ['saas', 'backend']) {
      expect.soft(ask(own, [w]), `${own} (${w})`).toContain(id);
      expect.soft(ask(next, [w])[0], `${next} (${w})`).not.toBe(id);
    }
  });
  it('asks about every guide', () => {
    expect(QUESTIONS.map(([id]) => id).sort()).toEqual(entries.map((e) => e.id).sort());
  });
});

describe('trials, plan changes and failed payments', () => {
  const id = 'saas/subscription-billing/trial-to-paid-and-failed-payments';

  it('gives one trial per person, card and company', async () => {
    const { mayTry } = await code(id);
    const past = [{ email: 'Ann+shop@mail.example', card: 'c1', domain: 'acme.example', at: NOW - 30 * DAY }];
    expect(mayTry(past, { email: 'ann@MAIL.example' }, NOW)).toBe(false);
    expect(mayTry(past, { email: 'bob@mail.example', card: 'c1' }, NOW)).toBe(false);
    expect(mayTry(past, { email: 'bob@acme.example', domain: 'acme.example' }, NOW)).toBe(false);
    expect(mayTry(past, { email: 'bob@mail.example', card: 'c2' }, NOW)).toBe(true);
    expect(mayTry([{ email: 'x@y.example', at: NOW }], { email: 'bob@mail.example' }, NOW)).toBe(true);
    expect(mayTry(past, { email: 'ann@mail.example' }, NOW + 336 * DAY)).toBe(true);
  });

  it('charges the difference now, and lets a smaller plan wait', async () => {
    const { planChange } = await code(id);
    const up = { oldCents: 1000, newCents: 2000, from: 0, to: 30 * DAY, at: 15 * DAY, lastInvoicePaid: true };
    expect(planChange(up)).toEqual({ when: 15 * DAY, credit: 500, debit: 1000, due: 500 });
    expect(planChange({ ...up, oldCents: 2000, newCents: 1000 })).toMatchObject({ when: 30 * DAY, due: 0 });
    expect(planChange({ ...up, at: 31 * DAY }).due).toBe(0);
    expect(planChange({ ...up, lastInvoicePaid: false }).when).toBeNull();
  });

  it('walks through 15 days of a failed payment', async () => {
    const { dunning } = await code(id);
    const done: number[] = [];
    const log: string[] = [];
    for (const h of range(15 * 24)) {
      const r = dunning({ firstFailed: 0, code: 'insufficient_funds', done }, h * HOUR);
      for (const s of r.steps) {
        done.push(s.day);
        log.push(`${s.day}:${s.mail ?? s.access}`);
      }
      if (r.stop) break;
    }
    expect(log).toEqual([
      '0:payment failed',
      '3:still open',
      '6:read only tomorrow',
      '7:read only',
      '13:ends tomorrow',
      '14:none',
    ]);
    expect(dunning({ firstFailed: 0, paid: true, done }, 5 * DAY)).toEqual({ steps: [], stop: true });
    expect(dunning({ firstFailed: 0, code: 'stolen_card' }, 0).ask).toBe('new card');
    expect(dunning({ firstFailed: 0, code: 'authentication_required' }, 9 * DAY).ask).toBe('confirm');
    // The job slept for 8 days: one mail, and the limit.
    const late = dunning({ firstFailed: 0, done: [0] }, 8 * DAY).steps;
    expect(late.map((s: Code) => s.mail ?? s.access ?? 'skipped')).toEqual([
      'skipped',
      'read only tomorrow',
      'read only',
    ]);
  });
});

describe('several products, and moving a subscription', () => {
  async function two() {
    const m = await code('saas/billing/several-products-and-moving-a-subscription');
    const db = m.open();
    for (const t of ['a', 'b', 'c']) db.prepare('INSERT INTO tenants VALUES (?, ?)').run(t, `cus_${t}`);
    const rows = db.prepare('SELECT feature, amount FROM access WHERE tenant = ?');
    const access = (t: string) => Object.fromEntries(rows.all(t).map((r: Code) => [r.feature, r.amount]));
    const count = (table: string) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n;
    const owner = (tenant: string, role = 'owner') => ({ tenant, role });
    return { m, db, access, count, owner };
  }

  it('adds up seats and takes the longest history', async () => {
    const { m, db, access } = await two();
    m.save(db, { id: 's1', tenant: 'a', live: true, items: { team_month: 1, seat_extra: 3 } });
    m.save(db, { id: 's2', tenant: 'a', live: true, items: { archive: 1 } });
    expect(access('a')).toEqual({ seats: 8, exports: 100, history_days: 365 });
    m.save(db, { id: 's2', tenant: 'a', live: false, items: { archive: 1 } });
    expect(access('a').history_days).toBe(30);
    expect(() => m.save(db, { id: 's1', tenant: 'a', live: true, items: { unheard: 1 } })).toThrow(/unknown price/);
    expect(access('a').seats).toBe(8);
    expect(() => m.save(db, { id: 's1', tenant: 'b', live: true, items: {} })).toThrow(/needs a move/);
  });

  it('moves once, also after a crash between the provider and here', async () => {
    const { m, db, access, count, owner } = await two();
    m.save(db, { id: 's1', tenant: 'a', live: true, items: { team_month: 1 } });
    const go = (payer: unknown, taker: unknown, move = 'm1') =>
      m.agree(db, { id: move, subscription: 's1', payer, taker });
    expect(() => go(owner('a', 'member'), owner('b'))).toThrow(/not allowed/);
    expect(() => go(owner('c'), owner('b'))).toThrow(/not allowed/);
    expect(() => go(owner('a'), owner('a'))).toThrow(/same/);
    go(owner('a'), owner('b'));
    expect(() => go(owner('a'), owner('c'), 'm2')).toThrow();
    let at = 'cus_a';
    const setCustomer = async (_s: string, customer: string) => ({ customer: (at = customer) });
    const cut = async (s: string, c: string) => {
      await setCustomer(s, c);
      throw new Error('cut off');
    };
    await expect(m.finish(db, 'm1', { setCustomer: cut })).rejects.toThrow('cut off');
    expect([at, access('a').seats, access('b').seats]).toEqual(['cus_b', 5, undefined]);
    const wrong = async () => ({ customer: 'cus_x' });
    await expect(m.finish(db, 'm1', { setCustomer: wrong })).rejects.toThrow(/did not move/);
    const both = await Promise.all([m.finish(db, 'm1', { setCustomer }), m.finish(db, 'm1', { setCustomer })]);
    expect(both.sort()).toEqual(['done', 'done before']);
    expect([access('a'), access('b').seats, count('outbox')]).toEqual([{}, 5, 2]);
    expect(await m.finish(db, 'm1', { setCustomer })).toBe('done before');
  });
});

describe('thin events and the outbox', () => {
  const id = 'saas/webhooks/thin-events-in-and-outbox-out';
  const thin = { object: 'v2.core.event', id: 'evt_t', type: 'v1.customer.updated', related_object: { id: 'cus_1' } };
  const snapshot = { object: 'event', id: 'evt_s', type: 'customer.updated', data: { object: { id: 'cus_1' } } };

  it('does a change once, whichever form comes first', async () => {
    const m = await code(id);
    for (const list of orders([thin, snapshot]))
      for (const together of [true, false]) {
        const db = m.open();
        const applied: string[] = [];
        const tools = {
          fetchEvent: async () => ({ snapshot_event: 'evt_s' }),
          fetchObject: async (o: string) => ({ id: o }),
          apply: (_db: unknown, o: { id: string }) => void applied.push(o.id),
        };
        for (const e of list) {
          expect(m.receive(db, e)).toBe(true);
          expect(m.receive(db, e)).toBe(false);
          if (!together) await m.settle(db, 'cus_1', tools);
        }
        await m.settle(db, 'cus_1', tools);
        expect(applied).toEqual(['cus_1']);
        expect(db.prepare("SELECT count(*) AS n FROM notices WHERE state = 'new'").get().n).toBe(0);
      }
  });

  it('keeps the notice when fetching or saving fails', async () => {
    const m = await code(id);
    const db = m.open();
    m.receive(db, thin);
    const ok = { fetchEvent: async () => ({}), fetchObject: async () => ({}), apply: () => {} };
    const bad = () => {
      throw new Error('down');
    };
    await expect(m.settle(db, 'cus_1', { ...ok, fetchObject: bad })).rejects.toThrow('down');
    await expect(m.settle(db, 'cus_1', { ...ok, apply: bad })).rejects.toThrow('down');
    expect(await m.settle(db, 'cus_1', ok)).toBe(1);
  });

  it('sends each line once with two workers, and takes over from a dead one', async () => {
    const m = await code(id);
    const db = m.open();
    const add = (body: object) =>
      db.prepare("INSERT INTO outbox (kind, body) VALUES ('mail', ?)").run(JSON.stringify(body));
    for (const i of range(100)) add({ i });
    const sent: string[] = [];
    const deliver = async (x: { key: string }) => void sent.push(x.key);
    for (let more = true; more; ) {
      const taken = ['w1', 'w2'].flatMap((w) => m.claim(db, w, NOW).map((r: Code) => [w, r]));
      more = taken.length > 0;
      await Promise.all(taken.map(([w, r]) => m.send(db, w, r, deliver, () => NOW)));
    }
    expect([sent.length, new Set(sent).size]).toEqual([100, 100]);

    add({});
    const [dead] = m.claim(db, 'w1', NOW);
    expect(m.claim(db, 'w2', NOW + 59_000)).toEqual([]);
    const [again] = m.claim(db, 'w2', NOW + 60_000);
    expect(again.id).toBe(dead.id);
    expect(await m.send(db, 'w1', dead, deliver, () => NOW)).toBe('no longer mine');
    expect(await m.send(db, 'w2', again, deliver, () => NOW)).toBe('sent');
    expect(sent.at(-1)).toBe(sent.at(-2));
  });

  it('waits longer each time, then parks', async () => {
    const m = await code(id);
    const db = m.open();
    db.prepare("INSERT INTO outbox (kind, body) VALUES ('mail', '{}')").run();
    const fail = async () => {
      throw new Error('503');
    };
    let t = NOW;
    const waits: number[] = [];
    let said = '';
    while (said !== 'parked') {
      const [row] = m.claim(db, 'w', t);
      said = await m.send(db, 'w', row, fail, () => t, { random: () => 1 });
      const { next } = db.prepare('SELECT next FROM outbox').get();
      waits.push((next - t) / MIN);
      t = next;
    }
    expect(waits).toEqual([1, 2, 4, 8, 16, 32, 64, 128]);
    expect(m.claim(db, 'w', t + DAY)).toEqual([]);
    db.prepare("UPDATE outbox SET state = 'waiting', tries = 0").run();
    const [row] = m.claim(db, 'w', t + DAY);
    const never = async () => {
      throw Object.assign(new Error('no such address'), { permanent: true });
    };
    expect(await m.send(db, 'w', row, never, () => t)).toBe('parked');
  });
});

describe('offline licences', () => {
  async function shop() {
    const m = await code('saas/licensing/offline-licence-that-can-be-revoked');
    const [k1, k2] = [generateKeyPairSync('ed25519'), generateKeyPairSync('ed25519')];
    const key = { kid: 'k1', privateKey: k1.privateKey };
    const keys = { k1: k1.publicKey, k2: k2.publicKey };
    const licence = { id: 'L1', product: 'app', seats: 1, machines: [], paidUntil: NOW + 365 * DAY, revoked: false };
    const list = (number: number, licences: string[]) => m.seal('revoked', { number, licences }, key);
    const at = (day: number, more: object) =>
      m.check({ product: 'app', machine: 'pc', ...more }, NOW + day * DAY, keys);
    return { m, key, licence, list, at, other: k2.privateKey };
  }

  it('works for 30 days without contact, and ends with the list of an update', async () => {
    const { m, key, licence, list, at } = await shop();
    const file = m.lease(licence, 'pc', NOW, key);
    expect(at(9, { file })).toMatchObject({ ok: true, renew: false, left: 21 });
    expect(at(10, { file }).renew).toBe(true);
    expect(at(29.5, { file }).ok).toBe(true);
    expect(at(30, { file }).why).toBe('please connect once');
    const day5 = at(5, { file, list: list(7, ['L1']) });
    expect(day5.why).toBe('revoked');
    // An older list, or none, doesn't bring it back.
    expect(at(6, { file, list: list(6, []), memory: day5.memory }).why).toBe('revoked');
    expect(at(6, { file, memory: day5.memory }).why).toBe('revoked');
    licence.revoked = true;
    expect(m.lease(licence, 'pc', NOW, key)).toBeNull();
  });

  it('takes no changed, foreign or strangely signed file', async () => {
    const { m, key, licence, at, other } = await shop();
    const file: string = m.lease(licence, 'pc', NOW, key);
    // Not the very last letter: it holds spare bits, so another letter there can mean the same bytes.
    for (const i of range(file.length - 1)) {
      const changed = file.slice(0, i) + (file[i] === 'A' ? 'B' : 'A') + file.slice(i + 1);
      expect(at(1, { file: changed }).ok, `letter ${i}`).toBe(false);
    }
    expect(at(1, { file, machine: 'other' }).why).toBe('for another computer');
    expect(at(1, { file, product: 'other' }).ok).toBe(false);
    expect(at(1, { file: m.lease(licence, 'pc', NOW, { kid: 'k1', privateKey: other }) }).ok).toBe(false);
    expect(at(1, { file: m.lease(licence, 'pc', NOW, { kid: 'k2', privateKey: other }) }).ok).toBe(true);
    const odd = [m.seal('revoked', {}, key), m.seal('lease', {}, { ...key, kid: '__proto__' })];
    for (const bad of [undefined, '', 'a.b', 'a.b.c', ...odd]) expect(at(1, { file: bad }).ok).toBe(false);
  });

  it('is not fooled by the clock, and recovers from a wrong one', async () => {
    const { m, key, licence, at } = await shop();
    const file = m.lease(licence, 'pc', NOW, key);
    expect(at(1, { file, memory: at(31, { file }).memory }).ok).toBe(false);
    const { memory } = at(5000, { file });
    expect(at(2, { file, memory }).ok).toBe(false);
    expect(at(2, { file: m.lease(licence, 'pc', NOW + 2 * DAY, key), memory }).ok).toBe(true);
  });

  it('counts seats, and never outlives what was paid', async () => {
    const { m, key, licence, at } = await shop();
    expect(m.lease(licence, 'pc', NOW, key)).toBeTruthy();
    expect(m.lease(licence, 'laptop', NOW, key)).toBeNull();
    licence.paidUntil = NOW + 3 * DAY;
    expect(at(1, { file: m.lease(licence, 'pc', NOW, key) }).left).toBe(2);
  });
});

describe('Apple refunds', () => {
  const id = 'saas/entitlements/apple-refund-notices';
  const t = { transactionId: '1', productId: 'coins', signedDate: 1 };
  const refund = {
    ...t,
    signedDate: 2,
    revocationDate: 5,
    revocationType: 'REFUND_PRORATED',
    revocationPercentage: 40_000,
    revocationReason: 0,
  };

  it('ends the same in every order, and books the difference', async () => {
    const { remember, correction } = await code(id);
    const play = (notes: object[]) => {
      let saved = null;
      const lines: number[] = [];
      for (const n of notes) {
        saved = remember(saved, n);
        const line = correction({ units: 1000, already: sum(lines) }, saved);
        if (line) lines.push(line);
      }
      return lines;
    };
    const reversed = { ...t, signedDate: 3 };
    expect(play([t, refund])).toEqual([-400]);
    expect(play([t, refund, reversed])).toEqual([-400, 400]);
    for (const o of orders([refund, reversed, refund])) expect(sum(play(o))).toBe(0);
    for (const o of orders([t, refund, refund])) expect(sum(play(o))).toBe(-400);
    expect(() => remember(t, { ...refund, transactionId: '2' })).toThrow(/another/);
    expect(() => remember(null, { signedPayload: 'x' })).toThrow(/decoded/);
  });

  it('knows an upgrade into a bundle from a refund', async () => {
    const { standing } = await code(id);
    const gone = { ...t, revocationDate: 5 };
    expect(standing({ ...refund, revocationReason: 2 }).keep).toBe(1);
    expect(standing({ ...gone, revocationType: 'REFUND_FULL', revocationReason: 1 }).keep).toBe(0);
    for (const revocationType of ['FAMILY_REVOKE', 'ASSIGNMENT_REVOKE'])
      expect(standing({ ...gone, revocationType })).toEqual({ keep: 0, why: 'no longer shared' });
    expect(() => standing({ ...refund, revocationPercentage: undefined })).toThrow(/number/);
  });

  it('answers Apple only with consent and in time', async () => {
    const { consumption } = await code(id);
    const facts = { consented: true, delivered: true, used: 0.5, hadTrial: true, renews: false };
    const say = (more: object) => consumption({ ...facts, ...more }, NOW, NOW);
    expect(consumption(facts, NOW, NOW + 12 * HOUR)).toEqual({
      customerConsented: true,
      sampleContentProvided: true,
      refundPreference: 'GRANT_PRORATED',
      consumptionPercentage: 50_000,
    });
    expect(consumption(facts, NOW, NOW + 12 * HOUR + 1)).toBeNull();
    for (const consented of [false, 'true', 1, undefined]) expect(say({ consented })).toBeNull();
    expect(say({ renews: true })).not.toHaveProperty('consumptionPercentage');
    expect(say({ delivered: false })).toMatchObject({ refundPreference: 'GRANT_FULL', consumptionPercentage: 0 });
    expect(say({ used: 7 })).toMatchObject({ refundPreference: 'DECLINE', consumptionPercentage: 100_000 });
  });
});

describe('the status page', () => {
  const id = 'saas/incident-communication/status-page-in-an-outage';

  it('lets the written texts pass, and nothing that leaves customers guessing', async () => {
    const { problems } = await code(id);
    const { body } = entries.find((e) => e.id === id)!;
    const texts = [...body.matchAll(/^- \*\*[^*]+:\*\* "(.+)"$/gm)].map((m) => m[1]!);
    expect(texts).toHaveLength(4);
    const incident = { impact: 'partly', hit: 'some customers', posts: [] as object[] };
    let now = NOW;
    for (const [i, state] of ['investigating', 'identified', 'identified', 'monitoring', 'resolved'].entries()) {
      const post = { state, text: texts[Math.min(i, 3)], next: now + 40 * MIN, at: now };
      expect(problems(incident, post, now), state).toEqual([]);
      incident.posts.push(post);
      now += 20 * MIN;
    }
    const more = { state: 'investigating', text: 'x', next: now + MIN };
    expect(problems(incident, more, now)).toEqual(['not after resolved']);
    const first = { impact: 'down', hit: ' ', posts: [] };
    expect(problems(first, { state: 'resolved', text: 'Node 10.0.0.7 is back' }, now)).toHaveLength(4);
    const long = { state: 'investigating', text: "You can't sign in.", next: now + 31 * MIN };
    expect(problems({ ...first, hit: 'all' }, long, now)).toEqual(['promise the next update within 30 minutes']);
  });

  it('counts the watching time from the last repair, and reminds the writer', async () => {
    const { problems, reminder, minutesHit } = await code(id);
    const at = (state: string, min: number) => ({ state, at: NOW + min * MIN, next: NOW + (min + 30) * MIN });
    const posts = [
      at('investigating', 0),
      at('monitoring', 5),
      at('investigating', 15),
      at('monitoring', 20),
      at('monitoring', 30),
    ];
    const end = (min: number) =>
      problems({ impact: 'down', posts }, { state: 'resolved', text: 'It works again.' }, NOW + min * MIN);
    expect(end(34)).toEqual(['watch it for 15 minutes first']);
    expect(end(35)).toEqual([]);
    const open = { posts: [at('investigating', 0)] };
    expect([20, 26, 33].map((m) => reminder(open, NOW + m * MIN))).toEqual([null, { soon: 4 }, { late: 3 }]);
    expect(reminder({ posts: [] }, NOW)).toBeNull();
    expect(minutesHit({ startedForCustomers: NOW, endedForCustomers: NOW + 90_000 })).toBe(2);
  });
});

describe('workers by the age of the queue', () => {
  const id = 'backend/queue-pressure/scale-workers-by-queue-age';

  it('keeps the promise through ten times the load, and goes down slowly', async () => {
    const { needed, makeScaler } = await code(id);
    const scale = makeScaler();
    const queue: number[] = [];
    let workers = 4;
    let starting: { at: number; n: number }[] = [];
    let worst = 0;
    let calmFrom = 0;
    let downAt = 0;
    const perJob = 0.5;
    for (const now of range(1500)) {
      const arrivals = now >= 300 && now < 600 ? 50 : 5;
      queue.push(...range(arrivals).map(() => now));
      const ready = workers - sum(starting.filter((s) => s.at > now).map((s) => s.n));
      queue.splice(0, Math.floor(ready / perJob));
      const age = queue.length ? now - queue[0]! : 0;
      worst = Math.max(worst, age);
      if (now % 15) continue;
      const { workers: want } = needed({ arrivals, backlog: queue.length, perJob, age, promise: 60, cap: 100 });
      const next = scale(now, workers, want);
      if (next > workers) starting = [...starting, { at: now + 20, n: next - workers }];
      if (now >= 600 && want < 10) calmFrom ||= now;
      if (now >= 600 && next < workers && next < 10) downAt ||= now;
      workers = next;
    }
    expect(worst).toBeLessThanOrEqual(60);
    expect(downAt - calmFrom).toBeGreaterThanOrEqual(285);
    expect(workers).toBeLessThan(6);
  });

  it('says when the cap holds it back, and never more than doubles', async () => {
    const { needed, makeScaler } = await code(id);
    const base = { arrivals: 0, backlog: 0, perJob: 1, age: 0, promise: 60, cap: 20 };
    expect(needed({ ...base, arrivals: 100 })).toEqual({ workers: 20, capped: true, want: 100 });
    expect(needed(base).workers).toBe(1);
    // Late already: it divides by a quarter of the promise, never by nothing.
    expect(needed({ ...base, backlog: 150, age: 500 }).want).toBe(10);
    expect(makeScaler()(0, 10, 1000)).toBe(20);
    expect(makeScaler()(0, 1, 1000)).toBe(5);
  });
});

it('metrics: gives the numbers in the text, and agrees with a provider about samples', async () => {
  const id = 'backend/telemetry-pipeline/what-metrics-cost';
  const { seriesOf, samplesPerMonth, diskGB, tiered, cutFirst } = await code(id);
  expect(seriesOf({ labels: { route: 20, status: 5 }, targets: 30 })).toBe(3000);
  expect(seriesOf({ labels: { route: 2 }, buckets: 10 })).toBe(26);
  const samples = samplesPerMonth(100_000, 15);
  expect(samples / 1e9).toBe(17.28);
  expect(Math.round(diskGB({ series: 100_000, interval: 15, days: 365 }))).toBe(420);
  const google = [
    [50e9, 0.06],
    [250e9, 0.048],
    [500e9, 0.036],
    [Infinity, 0.024],
  ];
  expect(Math.round(tiered(samples, google))).toBe(1037);
  expect(Math.round(tiered(samplesPerMonth(100_000, 60), google))).toBe(259);
  expect(tiered(60e9, google)).toBeCloseTo(3000 + 480);
  expect(tiered(0, google)).toBe(0);
  const { body } = entries.find((e) => e.id === id)!;
  for (const n of ['17.28 billion', '420 GB', '1,037 dollars', 'it is 259']) expect(body).toContain(n);
  // The example on AWS's page: 10 nodes with 1,000 metrics each, every 30 seconds, 744 hours.
  expect((samplesPerMonth(10_000, 30) / (30 * 24)) * 744).toBeCloseTo(892.8e6);
  const list = [
    { name: 'a', series: 5, lastRead: null },
    { name: 'b', series: 9, lastRead: 200 },
    { name: 'c', series: 99, lastRead: 1 },
  ];
  expect(cutFirst(list).map((m: Code) => m.name)).toEqual(['b', 'a']);
});

describe('disks', () => {
  const id = 'backend/storage/when-to-replace-a-disk';
  const fine = {
    dropped: false,
    selfTest: 'passed',
    pending: 0,
    uncorrectable: 0,
    reported: 0,
    reallocated: 0,
    crc: 0,
  };

  it('follows its own table', async () => {
    const { verdict } = await code(id);
    const see = (now: object, weekAgo: object | null = {}, copies = 1) =>
      verdict({ now: { ...fine, ...now }, weekAgo: weekAgo && { ...fine, ...weekAgo }, copies });
    expect(see({ dropped: true }).act).toBe('swap today');
    expect(see({ selfTest: 'failed' }, null).act).toBe('swap today');
    for (const k of ['pending', 'uncorrectable', 'reported', 'reallocated']) {
      expect(see({ [k]: 3 }, { [k]: 1 }).act, k).toBe('swap this week');
      expect(see({ [k]: 3 }, { [k]: 1 }, 0), k).toMatchObject({ act: 'swap today', first: 'make a backup' });
    }
    expect(see({ reallocated: 2 }, { reallocated: 2 }).act).toBe('watch weekly');
    expect(see({ pending: 2 }, null).act).toBe('scrub, then look again');
    expect(see({ crc: 9 }, { crc: 1 }).act).toBe('change the cable');
    expect(see({}, null, 0)).toEqual({ act: 'nothing', why: 'no sign', first: null });
  });

  it('keeps enough spares, also when 4,000 made-up deliveries are counted', async () => {
    const { spares, rebuildHours } = await code(id);
    const p = { rate: 0.0136, deliveryDays: 14 };
    expect([24, 500].map((disks) => spares({ disks, ...p }))).toEqual([1, 2]);
    expect(spares({ disks: 0, ...p })).toBe(0);
    expect(Math.round(rebuildHours(20, 200))).toBe(28);
    let s = 7;
    const random = () => (s = (s * 48_271) % 2_147_483_647) / 2_147_483_647;
    const failures = () => range(500).filter(() => random() < (0.0136 * 14) / 365).length;
    expect(range(4000).filter(() => failures() > 2).length / 4000).toBeLessThan(0.01);
  });
});

describe('restoring a managed database', () => {
  const id = 'backend/cloud-recovery/restore-a-managed-database';

  it('brings back what was lost and nothing else', async () => {
    const { repair } = await code(id);
    const row = (i: number, changedAt = 10, name = `n${i}`) => ({ id: i, name, changedAt });
    const before = range(100).map((i) => row(i));
    const live = before.slice(30).map((r) => {
      if (r.id < 40) return { ...r, name: '' };
      if (r.id < 42) return row(r.id, 99, 'new name');
      return { changedAt: r.changedAt, id: r.id, name: r.name };
    });
    const plan = repair(before, [...live, row(500, 99)], { at: 50 });
    expect(plan.insert.map((r: Code) => r.id)).toEqual(range(30));
    expect(plan.overwrite.map((r: Code) => r.id)).toEqual(range(40).slice(30));
    expect(plan.ask.map((a: Code) => [a.was.name, a.is.name])).toEqual([
      ['n40', 'new name'],
      ['n41', 'new name'],
    ]);
    expect([plan.same, plan.newer]).toEqual([58, 1]);
  });

  it('names what the new server forgot, and how far back it goes', async () => {
    const { forgotten, reachable } = await code(id);
    const source = { parameters: { max_connections: 400 }, backupDays: 35, users: ['app'], alarms: ['disk'] };
    const bare = { ...source, parameters: {}, backupDays: 1, alarms: undefined };
    expect(forgotten(source, bare)).toEqual(['parameters', 'backupDays', 'alarms']);
    expect(forgotten(source, { ...source })).toEqual([]);
    const at = (wanted: number) => reachable({ wanted, earliest: 10, latest: 20 }).split(':')[0];
    expect([5, 15, 25].map(at)).toEqual(['too old', 'yes', 'not written yet']);
  });
});

describe('support', () => {
  const id = 'saas/support/inbox-admin-and-acting-as-a-customer';
  const known = new Map([['m1@help.example', { id: 7, customer: 'ann@mail.example' }]]);

  it('finds the thread by ids only, and leaves robots and strangers without an answer', async () => {
    const { place } = await code(id);
    const mail = (headers: object) =>
      place({ headers: { From: 'Ann <Ann@mail.example>', Subject: 'Re: Invoice', ...headers } }, known);
    const reply = { 'In-Reply-To': '<m1@help.example>' };
    expect(mail({})).toMatchObject({ ticket: null, answer: true });
    expect(mail(reply)).toMatchObject({ ticket: 7, answer: true, stranger: false });
    expect(mail({ References: '<x@y>\r\n <m1@help.example> <z@y>' }).ticket).toBe(7);
    expect(mail({ ...reply, 'Auto-Submitted': 'auto-replied' })).toMatchObject({ ticket: 7, answer: false });
    expect(mail({ 'Auto-Submitted': 'no' }).answer).toBe(true);
    expect(mail({ 'Return-Path': '<>' }).answer).toBe(false);
    expect(mail({ ...reply, From: 'eve@other.example' })).toMatchObject({ ticket: 7, answer: false, stranger: true });
  });

  it('lets staff look with a reason and an end, and logs every try', async () => {
    const { actAs, allowed, confirm } = await code(id);
    const ask = {
      staff: { id: 's1', support: true },
      tenant: { id: 't1', allowsSupport: true },
      ticket: 7,
      reason: 'chart is empty',
    };
    for (const bad of [{ staff: { id: 'x' } }, { tenant: { id: 't1' } }, { ticket: null }, { reason: 'hm        ' }])
      expect(() => actAs({ ...ask, ...bad }, NOW)).toThrow();
    const lines: Code[] = [];
    const look = { action: 'report.read', tenant: 't1', changes: false };
    const edit = { action: 'report.edit', changes: true };
    const may = (s: object, request: object, at = NOW) =>
      allowed(s, { ...look, ...request }, at, (l: object) => lines.push(l));
    const view = actAs(ask, NOW);
    const write = actAs({ ...ask, write: true }, NOW);
    expect([may(view, {}), may(view, edit), may(write, edit)]).toEqual([true, false, true]);
    expect([may(view, {}, NOW + 30 * MIN), may(view, { tenant: 't2' }), may(write, { changes: undefined })]).toEqual([
      false,
      false,
      false,
    ]);
    const never = ['password.change', 'email.change', 'mfa.change', 'card.change', 'export.create', 'apikey.create'];
    for (const action of never) expect(may(write, { action, changes: true }), action).toBe(false);
    expect(lines).toHaveLength(12);
    expect(lines[0]).toEqual({ at: NOW, actor: 's1', onBehalfOf: 't1', ticket: 7, action: 'report.read', ok: true });
    const full = () => {
      throw new Error('disk full');
    };
    expect(() => allowed(view, look, NOW, full)).toThrow('disk full');

    const asked = { by: 's1', action: 'tenant.delete', target: 't1', at: NOW };
    const second = { ...asked, by: 's2' };
    expect(confirm(asked, second, NOW)).toBe('go');
    expect(confirm(asked, asked, NOW)).toMatch(/somebody else/);
    expect(confirm(asked, { ...second, target: 't2' }, NOW)).toMatch(/not what/);
    expect(confirm(asked, second, NOW + 61 * MIN)).toMatch(/too old/);
  });
});

describe('usage', () => {
  const id = 'saas/metering/count-usage-once-and-stop-at-the-limit';
  const use = (i: number, more = {}) => ({
    source: 'api',
    id: `job_${i}`,
    tenant: 't',
    what: 'calls',
    amount: 2,
    happened: NOW,
    ...more,
  });

  it('counts 1,000 uses sent 3 times each once', async () => {
    const { meter } = await code(id);
    const m = meter();
    const said = range(3000).map((i) => m.record(use((i * 7) % 1000), NOW));
    expect([said.filter((s) => s === 'counted').length, m.total('t', 'calls', '2026-12')]).toEqual([1000, 2000]);
    expect(() => m.record(use(1, { amount: 3 }), NOW)).toThrow(/other details/);
    expect(() => m.record(use(1, { tenant: 'u' }), NOW)).toThrow(/other details/);
    expect(() => m.record(use(5000, { amount: 1.5 }), NOW)).toThrow(/whole/);
    expect(() => m.record(use(5000, { happened: NOW + HOUR }), NOW)).toThrow(/future/);
    expect(m.record(use(1, { id: 'fix-job_1', amount: -2 }), NOW)).toBe('counted');
    expect(m.total('t', 'calls', '2026-12')).toBe(1998);
    m.close();
  });

  it('puts a late use into the month that is still open', async () => {
    const { meter } = await code(id);
    const m = meter();
    const happened = Date.UTC(2026, 11, 31, 23, 59);
    expect(m.record(use(1, { happened }), happened + 2 * HOUR)).toBe('counted');
    expect(m.record(use(2, { happened }), happened + 2 * DAY)).toBe('counted later');
    expect([m.total('t', 'calls', '2026-12'), m.total('t', 'calls', '2027-01')]).toEqual([2, 2]);
    expect(m.hourly('t', 'calls', happened - DAY, happened + DAY)).toEqual([
      {
        identifier: `t-calls-${Math.floor(happened / HOUR)}`,
        timestamp: Date.UTC(2026, 11, 31, 23) / 1000,
        value: 4,
      },
    ]);
    m.close();
  });

  it('starts 10 of 50 jobs when there is room for 10, and frees what crashed', async () => {
    const { meter, price } = await code(id);
    const m = meter();
    const hold = (i: number, now = NOW, tenant = 't') =>
      m.reserve({ id: `job_${i}`, tenant, what: 'calls', most: 10, limit: 100 }, now);
    expect(range(50).filter((i) => hold(i).ok)).toEqual(range(10));
    expect(hold(3)).toEqual({ ok: true });
    expect(hold(11)).toEqual({ ok: false, left: 0 });
    expect(() => hold(3, NOW, 'u')).toThrow(/other details/);
    m.settle(use(0, { amount: 4 }), NOW);
    m.settle(use(1, { amount: 0 }), NOW);
    expect(hold(12)).toEqual({ ok: true });
    expect(hold(13)).toEqual({ ok: false, left: 6 });
    expect(hold(14, NOW + HOUR).ok).toBe(true); // the others never came back
    m.close();
    const plan = { included: 1000, centsPer1000: 50 };
    expect([900, 1000, 1001, 2500].map((n) => price(n, plan))).toEqual([0, 0, 50, 100]);
    expect(price(9e9, { ...plan, capCents: 2000 })).toBe(2000);
  });
});

it('ran the code of every guide', () => {
  const sql = existsSync(LAB) ? [] : entries.filter((e) => blocks(e, 'sql')).map((e) => e.id);
  expect([...used, ...sql].sort()).toEqual(entries.map((e) => e.id).sort());
});
