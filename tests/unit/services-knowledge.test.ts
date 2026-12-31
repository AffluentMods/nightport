// The guides on SaaS, backends, cloud, architecture and embedded work (electron/knowledge/packs/services.json). Each
// JavaScript example is taken out of the guide as it is written there and run here, so "tested" is about the very text
// a chat reads. Made-up data only: no network, no cloud account, no cluster, no board. The database examples run on the
// SQLite that comes with Node. The first three guides are run by client-services-knowledge.test.ts.
import { spawnSync } from 'node:child_process';
import { createHmac, scryptSync } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { bundledKnowledge } from '../../electron/knowledge/catalog';
import { searchKnowledge } from '../../electron/knowledge/retrieve';
import { checkEntry } from '../../electron/knowledge/schema';
import type { WorkspaceId } from '../../electron/shared/workspace';

const ROOT = path.join(import.meta.dirname, '../..');
const PACKS = path.join(ROOT, 'electron/knowledge/packs');
const LAB = path.join(ROOT, 'tests/qa/knowledge-services');

// The everyday words of these guides, for as long as they aren't in asked.ts. The public source has no tests/qa.
vi.mock('../../electron/knowledge/asked', async (original) => {
  const { ASKED } = await original<{ ASKED: Record<string, string> }>();
  const file = path.join(import.meta.dirname, '../qa/knowledge-services/asked.json');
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
const all = readPack('services.json');
const SHIPPED = [
  'saas/tenancy/tenant-bound-resources',
  'backend/migrations/rolling-schema',
  'backend/jobs-queues/durable-receipts',
];
const entries = all.filter((e) => !SHIPPED.includes(e.id));

// The examples are plain JavaScript, so their functions come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = any;
const used = new Set<string>();
async function code(id: string): Promise<Record<string, Code>> {
  const entry = entries.find((e) => e.id === id);
  if (!entry) throw new Error(`no guide ${id}`);
  used.add(id);
  const js = [...entry.body.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).join('\n');
  const text = Buffer.from(js).toString('base64');
  return (await import(/* @vite-ignore */ `data:text/javascript;base64,${text}`)) as Record<string, Code>;
}
/** A seeded random source of the test's own. */
function chance(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (((s >>> 8) ^ (s << 5)) >>> 0) / 4294967296;
  };
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('the pack', () => {
  it('has guides in the agreed format', () => {
    const bad: string[] = [];
    for (const e of entries) {
      const say = (what: string) => bad.push(`${e.id}: ${what}`);
      if (Object.keys(e).join() !== 'id,title,summary,when,keywords,body,sources,reviewed,evidence') say('fields');
      if (!/^(saas|backend|custom)\/[a-z0-9]+(-[a-z0-9]+)*\/[a-z0-9]+(-[a-z0-9]+)*$/.test(e.id)) say('id');
      const { problems } = checkEntry(e, e.id);
      if (problems.length) say(JSON.stringify(problems));
      if (e.keywords.length < 8 || new Set(e.keywords).size !== e.keywords.length) say('keywords');
      if (e.sources.length < 2 || e.sources.some((s) => !s.startsWith('https://'))) say('sources');
      const heads = [...e.body.replace(/^```[\s\S]*?^```$/gm, '').matchAll(/^## (.+)$/gm)].map((h) => h[1]);
      if (heads.join() !== 'Decision,Alternatives,Worked example,Failure modes,Checks') say(`parts ${heads}`);
      const part = (name: string) => e.body.split(`\n## ${name}\n`)[1]?.split('\n## ')[0] ?? '';
      if ((part('Failure modes').match(/^- /gm) ?? []).length < 4) say('too few failure modes');
      const checks = (part('Checks').match(/^- .*$/gm) ?? []).filter((c) => !/^- (Proof|The C compiles)/.test(c));
      if (checks.length < 3) say('too few checks');
      for (const c of checks) if (!/\d/.test(c)) say(`a check without a number: ${c}`);
      if (e.body.length > 7000) say(`${e.body.length} characters`);
      if (e.evidence !== 'tested' || !e.body.includes('tests/unit/services-knowledge.test.ts')) say('proof');
      const words = [e.title, e.summary, e.when, e.body, ...e.keywords, ...e.sources].join('\n');
      if (/[\u2013\u2014]/.test(words)) say('a long dash');
      if (/\b[A-Z]:[\\/]|\/home\/|\/Users\//.test(words)) say('a path');
    }
    expect(bad).toEqual([]);
    expect(new Set(all.map((e) => e.id)).size).toBe(all.length);
    const count = (w: string) => all.filter((e) => e.id.startsWith(`${w}/`)).length;
    expect([count('saas'), count('backend'), count('custom')]).toEqual([11, 21, 11]);
  });

  it('keeps the three guides that were there before', () => {
    expect(all.slice(0, 3).map((e) => e.id)).toEqual(SHIPPED);
    expect(all.slice(0, 3).map((e) => e.reviewed)).toEqual(['2026-12-29', '2026-12-30', '2026-12-29']);
  });

  it('says nothing twice, neither here nor in another pack', () => {
    const runs = (e: Entry) => {
      const words = e.body
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/^- (Proof|The C compiles).*$/gm, ' ')
        .replace(/^## Evidence[\s\S]*/m, ' ')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      return new Set(range(Math.max(0, words.length - 8)).map((i) => words.slice(i, i + 9).join(' ')));
    };
    const others = readdirSync(PACKS)
      .filter((f) => f.endsWith('.json') && f !== 'services.json')
      .flatMap(readPack);
    const seen = new Map<string, string>();
    for (const e of others) for (const r of runs(e)) seen.set(r, e.id);
    const twice: string[] = [];
    for (const e of all)
      for (const r of runs(e)) {
        if (seen.has(r)) twice.push(`${e.id} and ${seen.get(r)}: ${r}`);
        seen.set(r, e.id);
      }
    expect(twice).toEqual([]);
    expect(others.map((e) => e.id).filter((id) => all.some((e) => e.id === id))).toEqual([]);
  });

  it.skipIf(!existsSync(LAB))('is what the entries make, and leaves the first three as they are', () => {
    const made = spawnSync(process.execPath, [path.join(LAB, 'build.mjs'), '--check'], { encoding: 'utf8' });
    expect(made.stderr + made.stdout).toContain('up to date');
    expect(all.slice(0, 3)).toEqual(JSON.parse(readFileSync(path.join(LAB, 'shipped.json'), 'utf8')));
  });
});

describe.skipIf(!existsSync(LAB))('found by the words people use', () => {
  const ask = (query: string, workspace: WorkspaceId) =>
    searchKnowledge(bundledKnowledge(), { query }, { allowRoblox: false, workspaces: [workspace] }, new Date());
  const words = existsSync(LAB)
    ? (JSON.parse(readFileSync(path.join(LAB, 'asked.json'), 'utf8')) as Record<string, string>)
    : {};

  it('finds the live migration guide when ALTER hangs', () => {
    for (const query of ['alter hangs', 'alter stuck waiting', 'alter freezes my app']) {
      expect(ask(query, 'backend').hits[0]?.id, query).toBe('backend/migrations/rolling-schema');
    }
  });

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
    for (const e of all) expect(ask(e.title, e.id.split('/')[0] as WorkspaceId).hits[0]?.id, e.title).toBe(e.id);
  });

  // Written after the words of the guides, and the words weren't changed for them: 26 of 28 were found at once.
  // Two weren't, since they say it with none of the usual words. That is the honest share, so a few may miss.
  const QUESTIONS = [
    ['saas', 'my customers say the reset mail link can be opened again and again', 'saas/identity'],
    ['saas', 'an intern could look at the salaries of everybody', 'saas/authorization'],
    ['saas', 'most people who register are gone the next morning', 'saas/onboarding-activation'],
    ['saas', 'our newsletter ends up in the spam folder', 'saas/email-notifications'],
    ['saas', 'somebody wants all their information wiped from our systems', 'saas/privacy-data-lifecycle'],
    ['saas', 'client asks which admin deleted the project', 'saas/audit-logs'],
    ['saas', 'one big customer makes it slow for all others', 'saas/quotas-abuse'],
    ['saas', 'turn a new feature on for ten percent of users', 'saas/feature-flags'],
    ['saas', 'stripe sends the same event two times', 'saas/webhooks'],
    ['saas', 'card was declined but the user still has access', 'saas/subscription-billing'],
    ['backend', 'old phone app crashes since we renamed a field in the response', 'backend/api-design'],
    ['backend', 'the same seat got sold to two visitors', 'backend/transactions-concurrency'],
    ['backend', 'the page gets slower the more rows there are', 'backend/query-performance'],
    ['backend', 'phone buzzes every night with useless alarms', 'backend/observability'],
    ['backend', 'our site falls over when the partner api hangs', 'backend/resilience'],
    ['backend', 'redis restarted and the database died from all the requests', 'backend/caching'],
    ['backend', 'users get errors while kubernetes replaces the pods', 'backend/cloud-orchestration'],
    ['backend', 'terraform wants to destroy and recreate my database', 'backend/cloud-infrastructure-code'],
    ['backend', 'https certificate ran out on sunday', 'backend/cloud-networking'],
    ['backend', 'aws invoice is twice as high as last month', 'backend/cloud-cost'],
    ['backend', 'nobody ever tried to restore the backup', 'backend/cloud-recovery'],
    ['backend', 'docker image is two gigabytes', 'backend/cloud-containers'],
    ['custom', 'battery empty after three days instead of a year', 'custom/embedded-power'],
    ['custom', 'temperature sensor shows the same number for hours', 'custom/embedded-buses'],
    ['custom', 'device bricked after a failed firmware update', 'custom/embedded-updates'],
    ['custom', 'all devices reconnect at once when the internet is back', 'custom/embedded-connectivity'],
    ['custom', 'someone read the key out of our device', 'custom/embedded-security'],
    ['custom', 'scared to change this old code without tests', 'custom/maintenance'],
  ] as const;
  it('finds nine of ten everyday questions among the first three', () => {
    const missed = QUESTIONS.filter(([workspace, query, topic]) => {
      const ids = ask(query, workspace).hits.map((h) => h.id.split('/').slice(0, 2).join('/'));
      return !ids.slice(0, 3).includes(topic);
    });
    expect(missed.length, missed.map((q) => q[1]).join('; ')).toBeLessThanOrEqual(QUESTIONS.length / 10);
  });
});

describe('SaaS', () => {
  it('identity: a link works once, for its purpose, in its time; a new password ends the other sessions', async () => {
    const guide = await code('saas/identity/links-that-work-once');
    const { makeLinks, newPassword, sessionValid, storePassword, checkPassword } = guide;
    let now = 1_000;
    const links = makeLinks({ now: () => now });
    const token = links.issue('reset', 'ada');
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(links.redeem('invite', token)).toBe(null);
    expect([links.redeem('reset', token), links.redeem('reset', token)]).toEqual(['ada', null]);
    const [first, second] = [links.issue('reset', 'ada'), links.issue('reset', 'ada')];
    expect([links.redeem('reset', first), links.redeem('reset', second)]).toEqual([null, 'ada']);
    const [a, b] = [links.issue('reset', 'ada'), links.issue('reset', 'bob')];
    now += 30 * MIN - 1;
    expect(links.redeem('reset', a)).toBe('ada');
    now += 1;
    expect(links.redeem('reset', b)).toBe(null);
    expect(links.redeem('reset', undefined)).toBe(null);
    const account = { id: 'ada', version: 3 };
    const session = { user: 'ada', version: 3, startedAt: 0, seenAt: 23 * HOUR };
    expect(sessionValid(session, account, 23.5 * HOUR)).toBe(true);
    expect(sessionValid(session, account, 24 * HOUR)).toBe(false);
    expect(sessionValid({ ...session, seenAt: HOUR }, account, 2 * HOUR)).toBe(false);
    expect(sessionValid(session, newPassword(account), 23.5 * HOUR)).toBe(false);
    expect(newPassword(account)).toEqual({ id: 'ada', version: 4 });
    expect(sessionValid({ ...session, user: 'bob' }, account, 23.5 * HOUR)).toBe(false);
    const strong = storePassword('caf\u00e9 at noon');
    expect(strong).toMatch(/^scrypt\$131072\$8\$1\$[^$]{24}\$[^$]{44}$/);
    expect(checkPassword('cafe\u0301 at noon', strong)).toEqual({ ok: true, renew: false }); // typed on another keyboard
    const weak = [1, 2].map(() => storePassword('hello', { N: 1024, r: 8, p: 1 }));
    expect(weak[0]).not.toBe(weak[1]);
    expect(checkPassword('hello', weak[0])).toEqual({ ok: true, renew: true });
    expect(checkPassword('Hello', weak[0])).toEqual({ ok: false, renew: false });
    // The hash itself, worked out here without the guide.
    const [, , , , salt, hash] = weak[0]!.split('$');
    const same = scryptSync('hello', Buffer.from(salt, 'base64'), 32, { N: 1024, r: 8, p: 1 });
    expect(same.toString('base64')).toBe(hash);
  });

  it('authorization: every cell of the table, other organizations, and support for a limited time', async () => {
    const { RULES, SUPPORT, may, mayLeave } = await code('saas/authorization/role-table-as-test');
    const want: Record<string, string> = {
      // owner, admin, billing, member
      'invoice.read': 'yyyy',
      'invoice.refund': 'y-y-',
      'member.remove': 'yy--',
      'workspace.delete': 'y---',
    };
    expect(Object.keys(RULES).sort()).toEqual(Object.keys(want).sort());
    const thing = { org: 'acme', id: 7 };
    const as = (role: string, org = 'acme') => ({ id: 'u', memberships: [{ org, role }] });
    for (const [action, row] of Object.entries(want))
      ['owner', 'admin', 'billing', 'member'].forEach((role, i) => {
        expect(may(as(role), action, thing, 0), `${role} ${action}`).toBe(row[i] === 'y');
        expect(may(as(role, 'other'), action, thing, 0), `${role} ${action} elsewhere`).toBe(false);
        const both = { id: 'u', memberships: [...as('owner', 'other').memberships, ...as(role).memberships] };
        expect(may(both, action, thing, 0)).toBe(row[i] === 'y');
      });
    for (const action of ['constructor', 'toString', 'nope']) expect(may(as('owner'), action, thing, 0)).toBe(false);
    expect(may({ id: 'u' }, 'invoice.read', thing, 0)).toBe(false);
    const log: { ok: boolean }[] = [];
    const support = { id: 's', grants: [{ id: 'g', org: 'acme', from: 0, until: HOUR }] };
    const tryAt = (action: string, at: number, t = thing) =>
      may(support, action, t, at, (e: { ok: boolean }) => log.push(e));
    expect([tryAt('invoice.read', HOUR - 1), tryAt('invoice.read', HOUR)]).toEqual([true, false]);
    expect(may(support, 'invoice.read', thing, 0)).toBe(true); // from its first moment
    expect(may(support, 'invoice.read', thing, -1)).toBe(false);
    expect(Object.keys(want).filter((a) => tryAt(a, 1))).toEqual(SUPPORT);
    expect(tryAt('invoice.read', 1, { org: 'other', id: 1 })).toBe(false);
    expect(log.map((e) => e.ok)).toEqual([true, true, false, false, false]);
    const members = [
      { id: 1, role: 'owner' },
      { id: 2, role: 'admin' },
    ];
    expect([mayLeave(members, 1), mayLeave(members, 2)]).toEqual([false, true]);
  });

  it('onboarding: judges only accounts that had the full time, and refuses events outside the plan', async () => {
    const { activation, checkEvent } = await code('saas/onboarding-activation/time-to-first-result');
    const at = (account: number, name: string, hours: number) => ({ account, name, at: hours * HOUR });
    const events = [
      at(1, 'account_created', 0),
      at(1, 'report_opened', 5),
      at(1, 'report_opened', 2), // the first one counts, in whatever order they come
      at(2, 'account_created', 0),
      at(2, 'report_opened', 30), // too late
      at(3, 'account_created', 10),
      at(3, 'report_opened', 14),
      at(4, 'account_created', 1),
      at(5, 'account_created', 90),
      at(5, 'report_opened', 91), // still young
      at(6, 'report_opened', 3), // never seen to start
    ];
    const ask = { start: 'account_created', value: 'report_opened', hours: 24, now: 100 * HOUR };
    expect(activation(events, ask)).toEqual({ ready: 4, waiting: 1, share: 0.5, medianHours: 2 });
    expect(activation([], ask)).toEqual({ ready: 0, waiting: 0, share: null, medianHours: null });
    const edge = [at(1, 'account_created', 0), at(1, 'report_opened', 24), at(2, 'account_created', 76)];
    edge.push(at(2, 'report_opened', 76));
    expect(activation(edge, ask)).toEqual({ ready: 2, waiting: 0, share: 1, medianHours: 0 });
    expect(checkEvent({ name: 'report_opened', props: { rows: 4 } })).toEqual([]);
    expect(checkEvent({ name: 'account_created', props: { plan: 'team' } })).toEqual([]);
    expect(checkEvent({ name: 'account_created', props: { plan: 'ada@example.com' } })).toHaveLength(1);
    expect(checkEvent({ name: 'report_opened', props: { rows: 'my report', title: 'x' } })).toHaveLength(2);
    expect(checkEvent({ name: 'toString' })).toEqual(['toString is not in the plan']);
  });

  it('email: one signed click stops one kind, receipts go on, a GET changes nothing', async () => {
    const guide = await code('saas/email-notifications/unsubscribe-and-bounces');
    const { maySend, unsubscribeToken, headersFor, unsubscribe } = guide;
    const ada = { off: new Set(), deadAddress: false, complained: false };
    const people = new Map([['ada', ada]]);
    const token = unsubscribeToken('ada', 'digest', 's');
    const click = { method: 'POST', body: 'List-Unsubscribe=One-Click', token };
    expect(unsubscribe({ ...click, method: 'GET' }, people, 's')).toBe('page with a button');
    expect(maySend(ada, 'digest')).toBe(true);
    expect(unsubscribe({ ...click, body: '' }, people, 's')).toBe(400);
    for (const bad of [`x${token}`, `${token}x`, token.split('.')[0], '', undefined])
      expect(unsubscribe({ ...click, token: bad }, people, 's')).toBe(400);
    expect(unsubscribe(click, people, 'other')).toBe(400);
    expect(ada.off.size).toBe(0);
    expect(unsubscribe(click, people, 's')).toBe(200);
    expect(unsubscribe({ ...click, token: unsubscribeToken('gone', 'digest', 's') }, people, 's')).toBe(200);
    const sends = (person: object) =>
      ['receipt', 'security', 'digest', 'product_news'].filter((k) => maySend(person, k));
    expect(sends(ada)).toEqual(['receipt', 'security', 'product_news']);
    expect(sends({ ...ada, complained: true })).toEqual(['receipt', 'security']);
    expect(sends({ ...ada, deadAddress: true })).toEqual([]);
    expect(() => maySend(ada, 'constructor')).toThrow();
    expect(headersFor('receipt', 'https://a.example/u')).toEqual({});
    expect(headersFor('digest', 'https://a.example/u')).toEqual({
      'List-Unsubscribe': '<https://a.example/u>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
  });

  it('privacy: erases store by store, goes on after a stop, and exports nobody else', async () => {
    const { erase, exportOf, unmapped, answerBy } = await code('saas/privacy-data-lifecycle/erase-and-export');
    const make = (name: string, extra: object = {}): Code => {
      let rows = [
        { person: 'ada', n: 1 },
        { person: 'bob', n: 2 },
      ];
      const store = {
        name,
        calls: 0,
        find: async (p: string) => rows.filter((r) => r.person === p),
        remove: async (p: string) => {
          store.calls++;
          rows = rows.filter((r) => r.person !== p);
        },
        all: () => rows,
        ...extra,
      };
      return store;
    };
    const files = make('files');
    let down = true;
    const search = make('search', { find: async () => (down ? Promise.reject(new Error('down')) : []) });
    const lazy = make('lazy', { remove: async () => {} });
    const job = { done: [] as string[] };
    expect(await erase('ada', [files, search, lazy], job)).toEqual({ state: 'open', left: ['search', 'lazy'] });
    down = false;
    expect(await erase('ada', [files, search, make('lazy')], job)).toEqual({ state: 'done', left: [] });
    expect(files.calls).toBe(1);
    expect(files.all()).toEqual([{ person: 'bob', n: 2 }]);
    let unlinked = 0;
    const invoices = make('invoices', { keepBecause: 'tax', unlink: async () => unlinked++, find: async () => [] });
    expect(await erase('ada', [invoices], { done: [] })).toEqual({ state: 'done', left: [] });
    expect([unlinked, invoices.all().length]).toEqual([1, 2]);
    expect(await exportOf('bob', [files])).toEqual({ files: [{ person: 'bob', n: 2 }] });
    await expect(exportOf('bob', [make('leaky', { find: async () => [{ person: 'ada' }] })])).rejects.toThrow('leaky');
    const tables = { files: ['user_id'], notes: ['id', 'user_id'], rates: ['id', 'value'] };
    expect(unmapped(tables, [files])).toEqual(['notes']);
    expect(['2026-01-31', '2026-03-05', '2026-12-15', '2028-01-30'].map((d) => answerBy(d))).toEqual([
      '2026-02-28',
      '2026-04-05',
      '2027-01-15',
      '2028-02-29',
    ]);
  });

  it('audit log: finds an edit, a removal and a cut end, and holds no secret', async () => {
    const { append, firstBroken } = await code('saas/audit-logs/log-nobody-can-rewrite');
    const event = (n: number, actor = 'ada') => ({
      actor,
      action: 'member.remove',
      target: `m${n}`,
      at: '2026-12-30T10:00:00Z',
      from: '203.0.113.7',
      result: 'done',
      changes: { role: ['admin', 'member'], api_token: ['old-one', 'new-one'] },
    });
    const write = (actor?: string): Code[] => range(6).reduce((l: Code[], n) => append(l, event(n, actor)), []);
    const log = write();
    const anchor = { n: 6, hash: log[5].hash };
    expect(firstBroken(log, anchor)).toBe(0);
    expect(firstBroken([])).toBe(0);
    expect(JSON.stringify(log)).not.toContain('new-one');
    expect(log[0].changes).toEqual({ role: ['admin', 'member'], api_token: 'changed' });
    expect(firstBroken(log.map((r, i) => (i === 2 ? { ...r, actor: 'eve' } : r)))).toBe(3);
    expect(firstBroken(log.filter((_, i) => i !== 3))).toBe(4);
    expect(firstBroken(log.slice(0, 3))).toBe(0); // why the anchor is needed
    expect(firstBroken(log.slice(0, 3), anchor)).toBe(4);
    expect(firstBroken(write('eve'), anchor)).toBe(6);
    expect(() => append([], { ...event(1), from: '' })).toThrow('from');
  });

  it('limits: a full tenant changes nothing for another, and Retry-After is enough', async () => {
    const { makeLimits, nextJob } = await code('saas/quotas-abuse/fair-share-per-tenant');
    const limit = makeLimits({ perSecond: 2, burst: 5 });
    const times = (tenant: string, now: number, n: number) => range(n).map(() => limit(tenant, now).status);
    expect(times('big', 0, 7)).toEqual([200, 200, 200, 200, 200, 429, 429]);
    expect(times('small', 0, 5)).toEqual(Array(5).fill(200));
    expect(limit('big', 0)).toEqual({ status: 429, retryAfter: 1 });
    expect(times('big', 1000, 3)).toEqual([200, 200, 429]);
    expect(times('big', 500_000, 6)).toEqual([200, 200, 200, 200, 200, 429]); // never above the burst
    const random = chance(5);
    const other = makeLimits({ perSecond: 0.7, burst: 4 });
    let now = 0;
    for (const _ of range(100)) {
      let answer = other('t', now, 3);
      while (answer.status === 200) answer = other('t', now, 3);
      now += answer.retryAfter * 1000;
      expect(other('t', now, 3).status).toBe(200);
      now += random() * 500;
    }
    expect(() => limit('big', 0, 6)).toThrow('split');
    const waiting = [...range(1000).map((at) => ({ tenant: 'big', at })), { tenant: 'small', at: 5000 }];
    expect(nextJob(waiting, [], 3)).toMatchObject({ tenant: 'big', at: 0 });
    expect(nextJob(waiting, [{ tenant: 'big' }], 3).tenant).toBe('small');
    expect(nextJob(waiting.slice(0, 9), Array(3).fill({ tenant: 'big' }), 3)).toBe(null);
  });

  it('flags: stable shares that only grow, safe without the service, and old ones are named', async () => {
    const { isOn, makeFlags, overdue, place } = await code('saas/feature-flags/safe-defaults-and-end-dates');
    const at = (percent: unknown) => ({ f: { percent } });
    const on = (percent: number) => range(10_000).filter((a) => isOn(at(percent), 'f', a, false));
    const [ten, twenty] = [on(10), new Set(on(20))];
    expect(ten.length).toBeGreaterThan(900);
    expect(ten.length).toBeLessThan(1100);
    expect(ten.every((a) => twenty.has(a))).toBe(true);
    expect([on(0).length, on(100).length]).toEqual([0, 10_000]);
    expect(ten.filter((a) => place('g', a) < 10).length).toBeLessThan(200); // another flag has other people
    for (const flags of [null, undefined, {}, at('50'), at(-1), at(101), at(NaN)]) {
      expect(isOn(flags, 'f', 1, false)).toBe(false);
      expect(isOn(flags, 'f', 1, true)).toBe(true);
    }
    expect(isOn({ f: { percent: 0, accounts: [1] } }, 'f', 1, false)).toBe(true);
    expect(isOn({ f: { percent: 100, accounts: [1], off: true } }, 'f', 1, true)).toBe(false);
    expect(isOn({}, 'toString', 1, false)).toBe(false);
    expect([isOn(at(0), 'f', 1, true), isOn(at(100), 'f', 1, false)]).toEqual([false, true]);
    let answer: () => unknown = () => Promise.reject(new Error('down'));
    const flags = makeFlags(() => answer());
    await flags.refresh();
    expect(flags.isOn('f', 1, false)).toBe(false);
    answer = () => at(100);
    await flags.refresh();
    answer = () => null;
    await flags.refresh();
    expect(flags.isOn('f', 1, false)).toBe(true);
    const until = '2027-01-31';
    const list = { a: { owner: 'x', until }, b: { owner: 'x' }, c: { until }, d: { owner: 'x', until: '2026-12-29' } };
    expect(overdue(list, '2026-12-30')).toEqual(['b', 'c', 'd']);
    expect(overdue({ a: { owner: 'x', until } }, until)).toEqual([]);
  });

  it('webhooks: refuses forged and old ones, and any order and number of copies ends the same', async () => {
    const { sign, verify, apply } = await code('saas/webhooks/signed-ordered-once');
    const key = Buffer.from('0123456789abcdef0123456789abcdef');
    const secret = `whsec_${key.toString('base64')}`;
    const now = 1_798_600_000_000;
    const message = { id: 'msg_1', timestamp: String(now / 1000), body: '{"a": 1}' };
    const mac = createHmac('sha256', key).update(`msg_1.${message.timestamp}.{"a": 1}`).digest('base64');
    expect(sign(message, secret)).toBe(`v1,${mac}`);
    const signed = { ...message, signature: `v1a,abc v1,${mac}` };
    expect(verify(signed, [secret], now)).toBe(true);
    const next = `whsec_${Buffer.from('another key of the same length!!').toString('base64')}`;
    expect(verify(signed, [next, secret], now)).toBe(true);
    expect(verify(signed, [next], now)).toBe(false);
    expect(verify({ ...signed, body: '{"a":1}' }, [secret], now)).toBe(false);
    expect([verify(signed, [secret], now + 300_000), verify(signed, [secret], now + 301_000)]).toEqual([true, false]);
    expect(verify(signed, [secret], now - 301_000)).toBe(false);
    for (const bad of [{ id: '' }, { timestamp: 'x' }, { signature: undefined }, { signature: mac }])
      expect(verify({ ...signed, ...bad }, [secret], now)).toBe(false);
    const start = { seen: new Set(), things: new Map() };
    const events = [1, 2, 3].map((v) => ({ id: `e${v}`, thing: 's', version: v, status: `s${v}` }));
    for (const order of ['012', '210', '112021', '2001']) {
      const end = [...order].reduce((s, i) => apply(s, events[Number(i)]), start);
      expect(end.things.get('s')).toEqual({ version: 3, status: 's3' });
      expect(end.seen.size).toBe(3);
    }
    expect(start.seen.size).toBe(0);
    const twin = { id: 'e9', thing: 's', version: 1, status: 'same version, other text' };
    expect(apply(apply(start, events[0]), twin).things.get('s').status).toBe('s1');
  });

  it('subscriptions: access follows the table through a whole life, and cancelling ends the charges', async () => {
    const { access, renew, upgradeNow } = await code('saas/subscription-billing/access-follows-the-invoice');
    const table: Record<string, string> = {
      trialing: 'full',
      active: 'full',
      unpaid: 'read only',
      paused: 'read only',
      canceled: 'none',
      incomplete: 'none',
      incomplete_expired: 'none',
      'a new one': 'none',
    };
    for (const [status, want] of Object.entries(table)) expect(access({ status }, 0), status).toBe(want);
    let sub: Code = { status: 'trialing', cents: 1200 };
    const charges: number[] = [];
    const step = (works: boolean, day: number) => {
      const r = renew(sub, works, day * DAY);
      sub = r.sub;
      charges.push(r.charge);
      return sub.status;
    };
    expect([step(true, 14), step(true, 44)]).toEqual(['active', 'active']);
    expect([step(false, 74), step(false, 77)]).toEqual(['past_due', 'past_due']);
    expect(sub.pastDueSince).toBe(74 * DAY);
    expect([access(sub, 81 * DAY - 1), access(sub, 81 * DAY)]).toEqual(['full', 'read only']);
    expect(step(true, 82)).toBe('active');
    expect(sub).toEqual({ status: 'active', cents: 1200 });
    sub = { ...sub, cancelAtEnd: true };
    expect(access(sub, 100 * DAY)).toBe('full');
    expect([step(true, 112), step(true, 142), step(true, 172)]).toEqual(Array(3).fill('canceled'));
    expect(charges).toEqual([1200, 1200, 0, 0, 1200, 0, 0, 0]);
    const month = { from: 0, to: 30 * DAY };
    expect(upgradeNow(1000, 4000, { ...month, at: 20 * DAY })).toBe(1000);
    expect(upgradeNow(1000, 4000, { ...month, at: 0 })).toBe(3000);
    expect(upgradeNow(1000, 4000, { ...month, at: 31 * DAY })).toBe(0);
    expect(upgradeNow(1000, 4000, { ...month, at: -5 * DAY })).toBe(3000);
    expect(upgradeNow(4000, 1000, { ...month, at: 3 * DAY })).toBe(0);
  });
});

describe('backend', () => {
  it('api: names every breaking change, and pages without skipping or repeating', async () => {
    const { breaks, page, rowsAsked } = await code('backend/api-design/add-never-break');
    const old = {
      request: { name: { type: 'string', required: true }, note: { type: 'string', required: false } },
      response: { id: { type: 'string' }, total: { type: 'integer' } },
    };
    const added = {
      request: { ...old.request, tag: { type: 'string', required: false } },
      response: { ...old.response, at: { type: 'string' } },
    };
    expect(breaks(old, added)).toEqual([]);
    const relaxed = { ...old, request: { ...old.request, name: { type: 'string', required: false } } };
    expect(breaks(old, relaxed)).toEqual([]);
    expect(breaks(old, { request: {}, response: {} })).toHaveLength(4);
    const lines = [{ first: 50 }];
    expect(rowsAsked([{ first: 50, fields: [{ first: 50, fields: lines }] }])).toBe(127_550);
    expect([rowsAsked([]), rowsAsked([{ first: 3 }, { first: 4 }])]).toEqual([0, 7]);
    expect(() => rowsAsked([{ first: 5, fields: [{}] }])).toThrow('size');
    const must = (type: string) => ({ type, required: true });
    const worse = {
      request: { name: must('integer'), note: must('string'), tag: must('string') },
      response: { id: { type: 'integer' }, total: { type: 'integer' } },
    };
    expect(breaks(old, worse)).toEqual([
      'response.id was string',
      'request.name was string',
      'request.note became required',
      'request.tag is new and required',
    ]);
    const random = chance(3);
    let rows = range(1000).map((id) => ({ id, at: Math.floor(random() * 40) }));
    const stays = rows.filter((r) => r.id % 5).map((r) => r.id);
    const got: number[] = [];
    for (let cursor = '', n = 0; ; n++) {
      const p = page(rows, { size: 37, cursor });
      got.push(...p.items.map((r: { id: number }) => r.id));
      if (!p.next) break;
      cursor = p.next;
      rows = rows.filter((r) => r.id % 5 || r.id > n * 60);
      rows.push({ id: 5001 + n * 5, at: Math.floor(random() * 40) });
    }
    expect(new Set(got).size).toBe(got.length);
    expect(stays.filter((id) => !got.includes(id))).toEqual([]);
    const plain = range(500).map((id) => ({ id, at: 1 }));
    expect(page(plain, { size: 9999 }).items).toHaveLength(200);
    expect(page(plain).items).toHaveLength(50);
    expect(page(plain.slice(0, 50)).next).toBe('');
    expect(page([])).toEqual({ items: [], next: '' });
    for (const bad of [{ size: -1 }, { cursor: '%%%' }])
      expect(() => page(plain, bad)).toThrow(expect.objectContaining({ status: 400 }));
  });

  it('data model: the database refuses each forbidden row and takes the good ones', async () => {
    const { open, letThrough } = await code('backend/data-modelling/rules-the-database-refuses');
    const db = open();
    const book = 'INSERT INTO booking (account_id, room, starts, ends) VALUES';
    const plan = 'INSERT INTO plan (account_id, cents, status) VALUES';
    db.exec(`INSERT INTO account VALUES (1, 'ada@example.com'), (2, 'bob@example.com');
             ${plan} (1, 900, 'active'), (1, 500, 'ended'), (1, 0, 'ended');
             ${book} (1, 7, 10, 11), (1, 7, 11, 12), (2, 8, 10, 11);`);
    expect(
      letThrough(db, [
        "INSERT INTO account VALUES (3, 'ADA@example.com')",
        'INSERT INTO account VALUES (3, NULL)',
        `${plan} (1, 900, 'active')`,
        `${plan} (9, 900, 'active')`,
        `${plan} (2, -1, 'active')`,
        `${plan} (2, 'many', 'active')`,
        `${plan} (2, 1, 'maybe')`,
        `${book} (2, 7, 9, 13)`,
        `${book} (2, 7, 10, 11)`,
        `${book} (2, 9, 5, 5)`,
        'DELETE FROM account WHERE id = 1',
      ]),
    ).toEqual([]);
    const fine = `${book} (2, 7, 12, 13)`;
    expect(letThrough(db, [fine])).toEqual([fine]);
    expect(db.prepare('SELECT count(*) AS n FROM booking').get().n).toBe(3); // the attempts left nothing behind
    db.close();
  });

  it('transactions: never sells more than there is, and retries only what the database asks for', async () => {
    const { shop, buy, withRetry } = await code('backend/transactions-concurrency/last-item-sold-once');
    const db = shop(3);
    expect(range(5).map((i) => buy(db, `b${i}`))).toEqual([true, true, true, false, false]);
    expect(db.prepare('SELECT count(*) AS n FROM sale').get().n).toBe(3);
    const again = shop(5);
    expect(buy(again, 'ada')).toBe(true);
    expect(() => buy(again, 'ada')).toThrow(/UNIQUE/);
    expect(again.prepare('SELECT left FROM item').get().left).toBe(4);
    expect(buy(again, 'bob')).toBe(true);
    const waits: number[] = [];
    const counted: string[] = [];
    const tools = {
      wait: async (ms: number) => void waits.push(ms),
      random: () => 0.5,
      count: (c: string) => counted.push(c),
    };
    const failing = (codes: string[]) => async () => {
      const c = codes.shift();
      if (c) throw Object.assign(new Error(c), { code: c });
      return 'done';
    };
    expect(await withRetry(failing(['40001', '40P01']), tools)).toBe('done');
    expect(waits).toEqual([20, 40]);
    expect(counted).toEqual(['40001', '40P01']);
    await expect(withRetry(failing(['23505']), tools)).rejects.toThrow('23505');
    await expect(withRetry(failing(Array(5).fill('40001')), tools)).rejects.toThrow('40001');
    expect(counted).toHaveLength(6);
    expect(await withRetry(failing(Array(4).fill('40001')), tools)).toBe('done');
    db.close();
    again.close();
  });

  it('transactions: two real connections to one file can not both buy the last item', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'services-knowledge-'));
    const [a, b] = [1, 2].map(() => new DatabaseSync(path.join(dir, 'shop.db'))) as [DatabaseSync, DatabaseSync];
    try {
      a.exec('CREATE TABLE item (id INTEGER PRIMARY KEY, left INTEGER NOT NULL); INSERT INTO item VALUES (1, 1)');
      const sql = 'UPDATE item SET left = left - 1 WHERE id = 1 AND left >= 1';
      a.exec('BEGIN IMMEDIATE');
      expect(() => b.exec('BEGIN IMMEDIATE')).toThrow(/locked/);
      expect(a.prepare(sql).run().changes).toBe(1);
      a.exec('COMMIT');
      b.exec('BEGIN IMMEDIATE');
      expect(b.prepare(sql).run().changes).toBe(0);
      b.exec('COMMIT');
    } finally {
      a.close();
      b.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  });

  it('events: a crash at any point loses none, and an old consumer reads a newer event', async () => {
    const { orders, pay, relay, consumer } = await code('backend/events-messaging/outbox-and-tolerant-readers');
    const db = orders();
    const reader = consumer();
    range(5).forEach((i) => pay(db, `o${i}`));
    expect(() => pay(db, 'o1')).toThrow(/UNIQUE/);
    expect(JSON.parse(db.prepare('SELECT body FROM outbox').get().body)).toEqual({
      type: 'order.paid',
      v: 1,
      order: 'o0',
    });
    expect(db.prepare('SELECT count(*) AS n FROM outbox').get().n).toBe(5);
    const sent: string[] = [];
    let calls = 0;
    const flaky = (m: { id: string }) => {
      calls++;
      if (calls === 2) throw new Error('broker down');
      reader.handle(m);
      sent.push(m.id);
      if (calls === 4) throw new Error('crash after the publish');
    };
    for (const _ of range(4)) {
      try {
        relay(db, flaky);
      } catch {
        // the process starts again
      }
    }
    expect(sent).toHaveLength(6); // one of them twice
    expect(reader.paid).toEqual(['o0', 'o1', 'o2', 'o3', 'o4']);
    expect(db.prepare('SELECT count(*) AS n FROM outbox WHERE sent = 0').get().n).toBe(0);
    reader.handle({ id: 'n1', body: '{"type":"order.paid","v":2,"order":"o9","coupon":"x","by":{"a":1}}' });
    reader.handle({ id: 'n2', body: '{"type":"order.shipped","order":"o9"}' });
    expect(reader.aside).toEqual([]);
    reader.handle({ id: 'n3', body: 'not json' });
    reader.handle({ id: 'n4', body: '{"type":"order.paid"}' });
    expect(reader.aside.map((m: { id: string }) => m.id)).toEqual(['n3', 'n4']);
    expect(reader.paid.slice(5)).toEqual(['o9']);
    db.close();
  });

  it('cache: 100 misses are one load, old values serve while a new one comes, failures are not kept', async () => {
    const { makeCache } = await code('backend/caching/one-load-for-many');
    let now = 0;
    let loads = 0;
    let fail = false;
    const gates: (() => void)[] = [];
    const cache = makeCache({
      now: () => now,
      soft: 100,
      hard: 1000,
      random: () => 0.5,
      load: async (key: string) => {
        const n = ++loads;
        await new Promise<void>((go) => gates.push(go));
        if (fail) throw new Error('down');
        return key === 'none' ? null : `${key}${n}`;
      },
    });
    const open = async () => {
      gates.splice(0).forEach((go) => go());
      await new Promise((r) => setImmediate(r));
    };
    const many = range(100).map(() => cache.get('a'));
    await open();
    expect(new Set(await Promise.all(many))).toEqual(new Set(['a1']));
    expect(loads).toBe(1);
    now = 99;
    expect(await cache.get('a')).toBe('a1');
    expect(loads).toBe(1);
    now = 100;
    expect(await Promise.all([cache.get('a'), cache.get('a')])).toEqual(['a1', 'a1']);
    expect(loads).toBe(2);
    await open();
    expect(await cache.get('a')).toBe('a2');
    fail = true;
    now = 300;
    expect(await cache.get('a')).toBe('a2');
    await open();
    expect(await cache.get('a')).toBe('a2'); // the refresh failed, the old value still serves
    await open();
    now = 5000;
    const said = expect(cache.get('a')).rejects.toThrow('down');
    await open();
    await said;
    fail = false;
    const before = loads;
    const none = cache.get('none');
    await open();
    expect([await none, await cache.get('none'), loads]).toEqual([null, null, before + 1]);
    cache.drop('none');
    void cache.get('none');
    expect(loads).toBe(before + 2);
    await open();
    // Expiry is spread by a tenth each way, and at the hard limit nobody gets the old value.
    for (const [part, end] of [
      [0, 900],
      [1, 1100],
    ] as const) {
      let time = 0;
      let n = 0;
      const own = makeCache({ now: () => time, soft: 1000, hard: 1000, random: () => part, load: async () => ++n });
      expect(await own.get('k')).toBe(1);
      time = end - 1;
      expect(await own.get('k')).toBe(1);
      time = end;
      expect(await own.get('k')).toBe(2);
    }
  });

  it('security: no private address, in any spelling, behind a name or after a redirect', async () => {
    const { isPublic, target, fetchFor } = await code('backend/security/address-from-a-stranger');
    const inside = `0.0.0.0 10.1.2.3 100.64.0.1 100.127.255.255 127.0.0.1 169.254.169.254 172.16.0.1 172.31.255.255
      192.0.0.1 192.168.1.1 198.18.0.1 224.0.0.1 240.0.0.1 255.255.255.255 ::1 :: fe80::1 fc00::1 ::ffff:10.0.0.1
      64:ff9b::a00:1 2002:a00:1:: 2001::1 ff02::1 text`.split(/\s+/);
    expect(inside.filter((a) => isPublic(a))).toEqual([]);
    // The first and the last address of each range, and the neighbours of two that are easy to get wrong.
    const ends = `0.0.0.0 0.255.255.255 10.0.0.0 10.255.255.255 100.64.0.0 127.0.0.0 127.255.255.255 169.254.0.0
      169.254.255.255 172.16.0.0 192.0.0.0 192.0.0.255 192.168.0.0 192.168.255.255 198.18.0.0 198.19.255.255 224.0.0.0
      239.255.255.255 240.0.0.0`.split(/\s+/);
    expect(ends.filter((a) => isPublic(a))).toEqual([]);
    expect(['172.15.255.255', '192.0.1.0', '198.20.0.0'].every((a) => isPublic(a))).toBe(true);
    const outside = '8.8.8.8 172.32.0.1 100.128.0.1 11.0.0.1 2606:4700:4700::1111 2a00:1450:4001::1'.split(' ');
    expect(outside.filter((a) => !isPublic(a))).toEqual([]);
    const names: Record<string, string[]> = {
      'good.example': ['203.0.114.5'],
      'bad.example': ['10.0.0.5'],
      'mixed.example': ['203.0.114.5', '127.0.0.1'],
    };
    const resolve = async (host: string) => names[host] ?? [];
    expect(await target('https://good.example/a?b=1', resolve)).toEqual({
      address: '203.0.114.5',
      host: 'good.example',
      path: '/a?b=1',
    });
    for (const url of [
      'https://bad.example/',
      'https://mixed.example/',
      'https://none.example/',
      'http://good.example/',
      'https://good.example:8443/',
      'https://me:pw@good.example/',
      'https://2130706433/',
      'https://0x7f.1/',
      'https://[::1]/',
      'https://[::ffff:127.0.0.1]/',
      'file:///etc/hosts',
    ])
      await expect(target(url, resolve), url).rejects.toThrow('refused');
    const web = (map: Record<string, string>) => ({
      resolve,
      get: async (t: { host: string; path: string }) =>
        map[t.path] ? { redirect: map[t.path] } : { ok: t.host + t.path },
    });
    const start = 'https://good.example/1';
    expect(await fetchFor(start, web({ '/1': '/2' }))).toEqual({ ok: 'good.example/2' });
    await expect(fetchFor(start, web({ '/1': 'https://169.254.169.254/latest' }))).rejects.toThrow('refused');
    await expect(fetchFor(start, web({ '/1': '/1' }))).rejects.toThrow('too many');
  });

  it('observability: keeps one trace through many calls, and pages for a fast burn only', async () => {
    const { readTrace, nextTrace, alertFor } = await code('backend/observability/follow-one-request');
    const [trace, span] = ['4bf92f3577b34da6a3ce929d0e0e4736', '00f067aa0ba902b7'];
    const header = `00-${trace}-${span}-01`;
    expect(readTrace(header)).toEqual({ trace, parent: span, sampled: true });
    const later = range(5).reduce((h) => nextTrace(h), header);
    expect(readTrace(later)?.trace).toBe(trace);
    expect(readTrace(later)?.parent).not.toBe(span);
    expect(nextTrace(`00-${trace}-${span}-02`)).toMatch(/-00$/);
    for (const bad of [
      undefined,
      '',
      header.toUpperCase(),
      header.replace(trace, '0'.repeat(32)),
      header.replace(span, '0'.repeat(16)),
      header.replace(/^00/, 'ff'),
      `${header}-more`,
    ]) {
      expect(readTrace(bad), String(bad)).toBe(null);
      expect(nextTrace(bad)).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    }
    expect(readTrace(`${header.replace(/^00/, '01')}-more`)?.trace).toBe(trace);
    const time = (minutes: number, bad: number) => range(minutes).map(() => ({ good: 1000 - bad, bad }));
    expect(alertFor(time(4320, 0))).toBe(null);
    expect(alertFor([...time(300, 0), ...time(60, 15)])).toBe('page'); // 15 times too fast
    expect(alertFor([...time(300, 0), ...time(60, 14)])).toBe('ticket');
    expect(alertFor(time(360, 7))).toBe('page'); // slower, but for 6 hours
    expect(alertFor([...time(4000, 0), ...time(60, 20), ...time(5, 0)])).toBe(null); // repaired
    expect(alertFor(time(4320, 2))).toBe('ticket');
    expect(alertFor([...range(60).map(() => ({ good: 1, bad: 0 })), { good: 0, bad: 1 }])).toBe(null); // one error
    expect(alertFor([...time(60, 0), ...time(1, 1000)])).toBe('page'); // everything fails
    const few = (bad: number) => alertFor([{ good: 100, bad }]);
    expect([few(9), few(10)]).toEqual([null, 'page']); // from ten errors on
  });

  it('resilience: shares out the time left, rests a dead dependency, and stops without dropping work', async () => {
    const { deadline, breaker, door } = await code('backend/resilience/answer-in-time-or-refuse');
    let now = 0;
    const left = deadline(() => now, 1000);
    expect(left.next(300)).toBe(300);
    now = 800;
    expect(left.next(300)).toBe(150);
    now = 945;
    expect(() => left.next(300)).toThrow('no time');
    now = 0;
    let calls = 0;
    let ok = false;
    const guard = breaker({ now: () => now, failures: 3, rest: 100 });
    const go = () =>
      guard(
        async () => {
          calls++;
          if (!ok) throw new Error('down');
          return 'real';
        },
        () => 'plan b',
      );
    for (const _ of range(20)) expect(await go()).toBe('plan b');
    expect(calls).toBe(3);
    now = 100;
    expect(await Promise.all([go(), go(), go()])).toEqual(Array(3).fill('plan b'));
    expect(calls).toBe(4); // one probe, and it failed
    now = 199;
    await go();
    expect(calls).toBe(4);
    now = 200;
    ok = true;
    expect([await go(), await go()]).toEqual(['real', 'real']);
    // Two failures, a success, two failures: never three in a row.
    for (const works of [false, false, true, false, false]) {
      ok = works;
      await go();
    }
    expect(calls).toBe(11);
    ok = true;
    expect(await go()).toBe('real');

    const d = door({ most: 2 });
    const ends: (() => void)[] = [];
    const work = () => new Promise((r) => ends.push(() => r({ status: 200 })));
    const tick = () => new Promise((r) => setImmediate(r));
    const running = [d.run(work), d.run(work)];
    expect(await d.run(work)).toEqual({ status: 503, retryAfter: 1 });
    let stopped = false;
    let lagOver = () => {};
    const stop = d.stop(5000, () => new Promise<void>((r) => (lagOver = r))).then(() => (stopped = true));
    expect(d.ready()).toBe(false);
    ends.shift()!();
    await running[0];
    const late = d.run(work); // it was on its way when the stop began
    lagOver();
    await tick();
    ends.shift()!();
    await tick();
    expect(stopped).toBe(false);
    ends.shift()!();
    await stop;
    expect([await running[1], await late]).toEqual([{ status: 200 }, { status: 200 }]);
    const fresh = door({ most: 1 });
    await expect(fresh.run(() => Promise.reject(new Error('x')))).rejects.toThrow('x');
    expect(await fresh.run(async () => 'next')).toBe('next'); // the failed one gave its place back
    await fresh.stop(1, async () => {}); // nothing running: ends at once
  });

  it('resilience: a door that stops takes work during the lag, and none while it drains or after', async () => {
    const { door } = await code('backend/resilience/answer-in-time-or-refuse');
    const refused = { status: 503, retryAfter: 1 };
    const d = door({ most: 5 });
    let started = 0;
    const ran = async () => (started++, 'ran');
    let finish: (s: string) => void = () => {};
    let lagOver = () => {};
    const accepted = d.run(() => new Promise((r) => (finish = r)));
    const lag = () => new Promise<void>((r) => (lagOver = r));
    let ended = 0;
    const stops = [d.stop(5, lag), d.stop(5, lag)].map((s) => s.then(() => ended++));
    expect(await d.run(ran)).toBe('ran'); // on its way when the stop began
    lagOver();
    await new Promise((r) => setImmediate(r));
    expect([await d.run(ran), started, ended, d.ready()]).toEqual([refused, 1, 0, false]); // draining
    finish('kept');
    expect(await accepted).toBe('kept');
    await Promise.all(stops); // a second signal to stop doesn't lose the first
    expect([await d.run(ran), started]).toEqual([refused, 1]);
    const idle = door({ most: 1 });
    await idle.stop(1, async () => {});
    expect([await idle.run(ran), started, idle.ready()]).toEqual([refused, 1, false]);
  });

  it('testing: a tester that waits for answers hides the pause that visitors feel', async () => {
    const { openLoad, closedLoad, percentile } = await code('backend/testing/real-engine-honest-load');
    const pause = { from: 5_000, to: 7_000 };
    const [open, closed] = [openLoad(1000, 10, 5, pause), closedLoad(1000, 10, 5, pause)];
    expect(percentile(closed, 99)).toBe(5);
    expect(Math.max(...closed)).toBe(2005);
    expect(percentile(open, 99)).toBe(1955);
    expect(percentile(open, 50)).toBe(5);
    expect([1, 50, 90, 100].map((p) => percentile([4, 1, 3, 2, 5, 6, 7, 8, 9, 10], p))).toEqual([1, 5, 9, 10]);
    expect(percentile([10, 9, 100], 100)).toBe(100);
  });

  it('queries: the index ends scan and sort, and the join asks once for any size', async () => {
    const guide = await code('backend/query-performance/plan-before-and-after');
    const { store, planOf, counted, LATEST, rowByRow, joined } = guide;
    const db = store(5000);
    const answer = db.prepare(LATEST).all(7);
    expect(planOf(db, LATEST, 7)).toMatch(/SCAN orders[\s\S]*TEMP B-TREE/);
    db.exec('CREATE INDEX orders_latest ON orders (customer, at)');
    expect(planOf(db, LATEST, 7)).toMatch(/SEARCH orders USING (COVERING )?INDEX orders_latest/);
    expect(planOf(db, LATEST, 7)).not.toMatch(/SCAN|TEMP/);
    expect(db.prepare(LATEST).all(7)).toEqual(answer);
    expect(answer).toHaveLength(20);
    const [slow, fast] = [counted(db), counted(db)];
    expect(joined(fast, 100).map((r: object) => ({ ...r }))).toEqual(rowByRow(slow, 100));
    expect([slow.count(), fast.count()]).toEqual([101, 1]);
    joined(fast, 10);
    expect(fast.count()).toBe(2);
    db.close();
  });

  it('retries: 20 equal requests write once, and an outage adds few calls', async () => {
    const { once, makeRetry } = await code('backend/idempotency-retries/one-key-one-effect');
    const rows = new Map();
    let writes = 0;
    const request = { tenant: 'a', key: 'k', body: { cents: 5 } };
    const work = async () => {
      await Promise.resolve();
      return { status: 201, id: ++writes };
    };
    const twenty = () => Promise.all(range(20).map(() => once(rows, request, work)));
    const first = await twenty();
    expect([201, 409].map((s) => first.filter((r) => r.status === s).length)).toEqual([1, 19]);
    expect(await twenty()).toEqual(Array(20).fill({ status: 201, id: 1 }));
    expect(await once(rows, { ...request, body: { cents: 6 } }, work)).toEqual({ status: 422 });
    expect((await once(rows, { ...request, tenant: 'b' }, work)).id).toBe(2);
    const broken = { ...request, key: 'k2' };
    await expect(once(rows, broken, () => Promise.reject(new Error('rolled back')))).rejects.toThrow();
    expect((await once(rows, broken, work)).id).toBe(3);

    let now = 0;
    let calls = 0;
    const waits: number[] = [];
    const tools = {
      now: () => now,
      wait: async (ms: number) => {
        waits.push(ms);
        now += ms;
      },
      random: () => 0.5,
    };
    const answers = (list: unknown[]) => async () => {
      calls++;
      const a = list.shift() ?? { status: 200 };
      if (a instanceof Error) throw a;
      return a;
    };
    const down = () => answers(Array(9).fill({ status: 503 }));
    const retry = makeRetry(tools);
    expect(await retry(answers([new Error('net'), { status: 503 }]), { deadline: 1e9 })).toEqual({ status: 200 });
    expect(waits).toEqual([50, 100]);
    expect(await retry(answers([{ status: 429, retryAfter: 7 }]), { deadline: 1e9 })).toEqual({ status: 200 });
    expect(waits.at(-1)).toBe(7000);
    calls = 0;
    expect(await retry(answers([{ status: 400 }]), { deadline: 1e9 })).toEqual({ status: 400 });
    expect(calls).toBe(1);
    expect((await retry(down(), { deadline: 1e9 })).status).toBe(503);
    expect(calls).toBe(5); // four tries
    now = 0;
    calls = 0;
    expect((await retry(down(), { deadline: 60 })).status).toBe(503);
    expect([calls, now]).toEqual([2, 50]);
    calls = 0;
    const other = makeRetry(tools);
    for (const _ of range(1000)) await other(down(), { deadline: 1e12 });
    expect(calls).toBeGreaterThan(1050);
    expect(calls).toBeLessThanOrEqual(1115);
    // Eleven failing calls spend what was free. After that a retry must be earned.
    const spent = makeRetry({ ...tools, share: 0 });
    calls = 0;
    for (const _ of range(20)) await spent(down(), { deadline: 1e12, tries: 2 });
    expect(calls).toBe(30);
  });

  it('retries: no try starts at or after the deadline, and each one knows its time and when to stop', async () => {
    const { makeRetry } = await code('backend/idempotency-retries/one-key-one-effect');
    let now = 0;
    let oversleep = 0;
    const starts: number[] = [];
    const lefts: number[] = [];
    const limits: number[] = [];
    const timers: AbortController[] = [];
    const retry = makeRetry({
      now: () => now,
      wait: async (ms: number) => void (now += ms + oversleep),
      limit: (ms: number) => {
        limits.push(ms);
        timers.push(new AbortController());
        return timers.at(-1)!.signal;
      },
      random: () => 0.5,
    });
    const busy = async ({ left }: { left: number }) => {
      starts.push(now);
      lefts.push(left);
      return { status: 503 };
    };
    // Too late before the first try: nothing goes out, and the caller can tell.
    for (const at of [100, 101]) {
      now = at;
      expect(await retry(busy, { deadline: 100 })).toEqual({ status: 504, sent: false });
    }
    expect(starts).toEqual([]);
    // The wait of 50 ends at 150, or exactly at the deadline: no second try.
    for (const late of [100, 50]) {
      [now, oversleep, starts.length] = [0, late, 0];
      expect(await retry(busy, { deadline: 100 })).toEqual({ status: 503 });
      expect(starts).toEqual([0]);
    }
    // One moment earlier there is time for one, and it hears how much.
    [now, oversleep, starts.length, lefts.length, limits.length] = [0, 49, 0, 0, 0];
    await retry(busy, { deadline: 100 });
    expect([starts, lefts, limits]).toEqual([
      [0, 99],
      [100, 1],
      [100, 1],
    ]);
    // Its time is up while it runs: it is told, and no other try follows.
    [now, oversleep] = [0, 0];
    let tries = 0;
    let told = 0;
    const hangs = ({ signal }: { signal: AbortSignal }) =>
      new Promise((_, no) => {
        tries++;
        signal.addEventListener('abort', () => (told++, no(new Error('stopped'))));
      });
    const slow = retry(hangs, { deadline: 100 });
    now = 100;
    timers.at(-1)!.abort();
    expect([await slow, tries]).toEqual([{ status: 503 }, 1]);
    // The caller cancels: before, during a try, and during a wait.
    const user = new AbortController();
    const cancelled = retry(hangs, { deadline: 1e6, signal: user.signal });
    user.abort();
    expect([await cancelled, tries]).toEqual([{ status: 503 }, 2]);
    expect(await retry(hangs, { deadline: 1e6, signal: user.signal })).toEqual({ status: 504, sent: false });
    expect(tries).toBe(2);
    starts.length = 0;
    const leaves = new AbortController();
    const real = makeRetry({ random: () => 1, base: 60_000, most: 60_000 }); // real clock, waits a minute
    const waiting = real(busy, { deadline: Date.now() + 1e10, signal: leaves.signal });
    await new Promise((r) => setTimeout(r, 20));
    leaves.abort();
    expect([await waiting, starts.length]).toEqual([{ status: 503 }, 1]);
    // The real timer stops a try that hangs.
    const from = Date.now();
    expect(await real(hangs, { deadline: from + 60 })).toEqual({ status: 503 });
    expect(Date.now() - from).toBeLessThan(2000);
    expect([tries, told]).toEqual([3, 3]);
  });

  it('delivery: only the tested digest passes, and a worse version goes back', async () => {
    const { blocks, verdict } = await code('backend/cloud-delivery/build-once-promote-by-digest');
    const [digest, other] = ['a', 'b'].map((c) => `sha256:${c.repeat(64)}`);
    const good = { digest, origin: { digest, repo: 'acme/shop' } };
    const passed = [
      { stage: 'test', digest },
      { stage: 'staging', digest: other },
    ];
    const ask = { repo: 'acme/shop', passed };
    expect([blocks(good, 'test', ask), blocks(good, 'staging', ask)]).toEqual([[], []]);
    expect(blocks(good, 'production', ask)).toEqual(['not passed in staging']);
    expect(blocks({ ...good, origin: { digest: other, repo: 'x/y' } }, 'test', ask)).toHaveLength(2);
    expect(blocks({ digest: 'latest' }, 'test', ask)).toHaveLength(3);
    expect(blocks(good, 'prod', ask)).toEqual(['unknown stage prod']);
    const old = { requests: 9000, errors: 9, p95: 200 };
    const fresh = (requests: number, errors: number, p95 = 200) => verdict(old, { requests, errors, p95 });
    expect([fresh(499, 0), fresh(10, 5)]).toEqual(['wait', 'wait']);
    expect([fresh(500, 0), fresh(1000, 5), fresh(1000, 0, 239)]).toEqual(['wider', 'wider', 'wider']);
    expect([fresh(1000, 7), fresh(1000, 0, 241)]).toEqual(['back', 'back']);
    expect(fresh(60, 6)).toBe('back'); // plainly broken, early
    expect(verdict({ ...old, requests: 499 }, { requests: 900, errors: 0, p95: 200 })).toBe('wait');
    expect(verdict({ ...old, requests: 500, errors: 0 }, { requests: 500, errors: 0, p95: 240 })).toBe('wider');
  });
});

describe('cloud', () => {
  it('containers: the example of the guide passes its own check, and each mistake is named', async () => {
    const id = 'backend/cloud-containers/small-and-locked-down';
    const { dockerfileProblems } = await code(id);
    const text = entries
      .find((e) => e.id === id)!
      .body.split('```dockerfile\n')[1]!
      .split('```')[0]!;
    expect(dockerfileProblems(text.replaceAll('<digest>', 'c'.repeat(64)))).toEqual([]);
    expect(dockerfileProblems(text)).toHaveLength(2);
    const bad = [
      'FROM node:24',
      '# USER 5',
      'ARG NPM_TOKEN',
      'ENV DB_PASSWORD=x \\',
      '  OTHER=1',
      'ADD https://a.example/x /x',
      'CMD npm start',
    ].join('\n');
    expect(dockerfileProblems(bad)).toEqual([
      "node:24 isn't pinned by digest",
      'NPM_TOKEN stays in the image',
      'DB_PASSWORD stays in the image',
      'ADD from the web unchecked',
      'CMD runs in a shell that swallows the stop signal',
      'runs as root',
    ]);
    const pin = `node@sha256:${'c'.repeat(64)}`;
    const users: Record<string, number> = { '0': 1, '0:0': 1, root: 1, '10001': 0, '10001:0': 0 };
    for (const [user, n] of Object.entries(users))
      expect(dockerfileProblems(`FROM --platform=linux/amd64 ${pin}\nUSER ${user}`), user).toHaveLength(n);
    expect(dockerfileProblems(`FROM ${pin} AS base\nUSER 5\nFROM base`)).toEqual([]); // a stage hands its user on
    expect(dockerfileProblems(`FROM ${pin} AS build\nUSER 5\nFROM ${pin}`)).toEqual(['runs as root']);
    const end = `FROM ${pin}\nUSER 5\nADD`;
    expect(dockerfileProblems(`${end} --checksum=sha256:1 https://a.example/x /x`)).toEqual([]);
    expect(dockerfileProblems(`${end} files.tar /x`)).toEqual([]);
  });

  it('orchestration: finds the numbers that drop requests', async () => {
    const guide = await code('backend/cloud-orchestration/updates-without-dropped-requests');
    const { rolloutProblems, lost, requestsFrom, podsFor } = guide;
    const good = {
      preStop: 5,
      addressRemoval: 5,
      longestRequest: 20,
      grace: 30,
      replicas: 6,
      nodes: 3,
      maxUnavailable: 0,
      maxSurge: 1,
      neededAtPeak: 4,
      startup: { period: 5, failures: 12 },
      slowestStart: 60,
      livenessAsks: [],
    };
    expect(rolloutProblems(good)).toEqual([]);
    expect(rolloutProblems({ ...good, grace: 25, maxUnavailable: 2, maxSurge: 0 })).toEqual([]);
    const each: [object, RegExp][] = [
      [{ preStop: 0 }, /5 s after/],
      [{ grace: 24 }, /cut off/],
      [{ maxUnavailable: 3 }, /too few pods in/],
      [{ maxSurge: 0 }, /never start/],
      [{ nodes: 2 }, /one node/],
      [{ slowestStart: 61 }, /slow start/],
      [{ livenessAsks: ['the database'] }, /liveness depends on the database/],
    ];
    for (const [change, said] of each) {
      const problems = rolloutProblems({ ...good, ...change });
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatch(said);
    }
    expect(podsFor(2, 100, 20)).toBe(10); // 200 messages, 20 for each pod
    expect(podsFor(3, 25, 20)).toBe(4);
    expect([podsFor(10, 22, 20), podsFor(10, 18, 20), podsFor(10, 17, 20)]).toEqual([10, 10, 9]);
    expect([podsFor(10, 0, 20), podsFor(10, 0, 20, { least: 0 }), podsFor(10, 900, 20)]).toEqual([1, 0, 20]);
    expect(lost({ preStop: 1, addressRemoval: 4, perSecond: 200, share: 1 / 6 })).toBe(100);
    expect(lost({ preStop: 9, addressRemoval: 4, perSecond: 200, share: 1 })).toBe(0);
    expect(requestsFrom({ cpuMilli: [900, 100, 300], memoryMi: [200, 400] })).toEqual({
      requests: { cpu: '300m', memory: '500Mi' },
      limits: { memory: '500Mi' },
    });
  });

  it('infrastructure code: stops a deleted or replaced database until that one is approved', async () => {
    const { review, drift } = await code('backend/cloud-infrastructure-code/plan-that-guards-data');
    const change = (address: string, type: string, ...actions: string[]) => ({ address, type, change: { actions } });
    const plan = {
      resource_changes: [
        change('a', 'aws_instance', 'no-op'),
        change('b', 'aws_ami', 'read'),
        change('c', 'aws_instance', 'update'),
        change('d', 'aws_instance', 'delete', 'create'),
        change('e', 'aws_db_instance', 'create', 'delete'),
        change('f', 'aws_s3_bucket', 'delete'),
        change('g', 'aws_db_instance', 'update'),
        change('h', 'aws_s3_bucket_policy', 'delete'),
      ],
    };
    expect(review(plan)).toEqual({ changes: 6, blocked: ['e', 'f'], replaced: ['d', 'e'], removed: ['f', 'h'] });
    expect(review(plan, ['f']).blocked).toEqual(['e']);
    expect(review({})).toMatchObject({ changes: 0, blocked: [] });
    expect([0, 1, 2].map((n) => drift(n))).toEqual(['none', 'the plan failed', 'somebody changed something']);
  });

  it('identity and secrets: names wide trust rules, and removes the old secret last', async () => {
    const { trustProblems, trusted, rotate } = await code('backend/cloud-identity-secrets/no-lasting-keys');
    const issuer = 'https://token.actions.githubusercontent.com';
    const rule = { issuer, audience: 'sts.amazonaws.com', subject: 'repo:acme/shop:environment:Production' };
    const problems = (subject: string) => trustProblems({ ...rule, subject }).length;
    expect(problems(rule.subject)).toBe(0);
    expect(problems('repo:acme/shop:ref:refs/heads/main')).toBe(0);
    expect(problems('repo:acme/*')).toBe(2);
    expect(problems('repo:acme/shop:pull_request')).toBe(1);
    expect(trustProblems({ issuer })).toHaveLength(2);
    const claims = { iss: issuer, aud: rule.audience, sub: rule.subject };
    expect(trusted(rule, claims)).toBe(true);
    for (const wrong of [{ iss: 'x' }, { aud: 'x' }, { sub: 'repo:eve/shop:environment:Production' }])
      expect(trusted(rule, { ...claims, ...wrong })).toBe(false);
    const valid = new Set(['old']);
    let known = 'old';
    const readers = ['old', 'old', 'old'];
    const refused: string[] = [];
    const tools = {
      make: async () => void valid.add('new'),
      store: async () => void (known = 'new'),
      usersOfOld: async () => readers.filter((r) => r === 'old').length,
      removeOld: async () => void valid.delete('old'),
      wait: async () => {
        readers[readers.indexOf('old')] = known;
        refused.push(...readers.filter((r) => !valid.has(r)));
      },
    };
    expect((await rotate(tools)).at(-1)).toBe('old one removed');
    expect([[...valid], readers, refused]).toEqual([['new'], ['new', 'new', 'new'], []]);
    let removed = false;
    const removeOld = async () => void (removed = true);
    const stuck = await rotate({ ...tools, usersOfOld: async () => 1, wait: async () => {}, removeOld });
    expect(stuck.at(-1)).toMatch(/still in use/);
    expect(removed).toBe(false);
    let asked = 0;
    await rotate({ ...tools, usersOfOld: async () => ++asked, wait: async () => {}, removeOld, tries: 4 });
    expect(asked).toBe(4);
  });

  it('networking: renews at two thirds, wakes someone at half the reserve, finds open ports', async () => {
    const guide = await code('backend/cloud-networking/closed-by-default-certificates-by-robot');
    const { renewal, exposed, movedBy } = guide;
    const cert = { from: 0, until: 90 * DAY };
    expect([0, 59, 60, 74, 75, 89, 90].map((d) => renewal(cert, d * DAY))).toEqual([
      'wait 60 days',
      'wait 1 days',
      'renew',
      'renew',
      'wake someone',
      'wake someone',
      'expired',
    ]);
    expect(renewal({ from: 0, until: 6 * DAY }, 4 * DAY)).toBe('renew');
    const rule = (target: string, fromPort: number, toPort = fromPort, source = '0.0.0.0/0', direction = 'in') => ({
      target,
      fromPort,
      toPort,
      source,
      direction,
    });
    expect(
      exposed([
        rule('load-balancer', 443),
        rule('load-balancer', 80, 80, '::/0'),
        rule('load-balancer', 80, 443),
        rule('load-balancer', 22),
        rule('database', 5432),
        rule('database', 5432, 5432, '10.0.0.0/8'),
        rule('web', 443, 443, '::/0'),
        rule('web', 0, 65535, '0.0.0.0/0', 'out'),
      ]),
    ).toEqual(['load-balancer 80-443', 'load-balancer 22-22', 'database 5432-5432', 'web 443-443']);
    expect(movedBy(1000, 300)).toBe(301_000);
  });

  it('recovery: judges a restore by loss, time and content, and keeps the right copies', async () => {
    const { judge, keep } = await code('backend/cloud-recovery/restore-drill');
    const source = { users: { rows: 10, sample: 'a' }, orders: { rows: 99, sample: 'b' } };
    const run = { source, restored: source, backupAt: 0, brokeAt: 5 * MIN, startedAt: 0, workedAt: HOUR };
    const target = { pointMinutes: 5, timeMinutes: 60 };
    const found = (change: object) => judge({ ...run, ...change }, target);
    expect(found({})).toEqual([]);
    const later = { backupAt: 7 * DAY, brokeAt: 7 * DAY + 5 * MIN, startedAt: 8 * DAY, workedAt: 8 * DAY + HOUR };
    expect(found(later)).toEqual([]);
    expect(found({ ...later, brokeAt: 7 * DAY + 6 * MIN })).toEqual(['6 minutes of data lost']);
    expect(found({ brokeAt: 6 * MIN, workedAt: 61 * MIN })).toHaveLength(2);
    expect(found({ workedAt: undefined })).toHaveLength(1);
    expect(found({ restored: { users: { rows: 9, sample: 'a' } } })).toEqual([
      'users has 9 of 10 rows',
      'orders is missing',
    ]);
    expect(found({ restored: { ...source, users: { rows: 10, sample: 'x' } } })).toEqual(['users has other content']);
    const ages = keep(range(1000), 999).map((d: number) => 999 - d);
    expect(ages.slice(0, 14)).toEqual(range(14));
    expect(ages.slice(14, 20)).toEqual([14, 21, 28, 35, 42, 49]);
    expect(ages.slice(20)).toEqual([56, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330]);
    expect(keep([], 5)).toEqual([]);
  });

  it('cost: the parts add up to the bill, and only a real jump is told', async () => {
    const { perCustomer, jump, monthEnd } = await code('backend/cloud-cost/cost-of-one-customer');
    const lines = [{ customer: 'a', cents: 500 }, { shared: true, cents: 1000 }, { cents: 70 }];
    expect(perCustomer(lines, { a: 1, b: 1, c: 1 })).toEqual({ cents: { a: 833, b: 333, c: 334 }, unlabelled: 70 });
    const random = chance(8);
    for (const _ of range(50)) {
      const use = Object.fromEntries(range(7).map((i) => [`c${i}`, Math.floor(random() * 1000) + 1]));
      const r = perCustomer([{ shared: true, cents: 12_345 }], use);
      const sum = Object.values(r.cents as Record<string, number>).reduce((a, b) => a + b, 0);
      expect(sum + r.unlabelled).toBe(12_345);
    }
    expect(perCustomer([{ shared: true, cents: 9 }], {}).unlabelled).toBe(9);
    expect(perCustomer([{ shared: true, cents: 900 }], { a: 1, b: 5, c: 3 }).cents).toEqual({ a: 100, b: 500, c: 300 });
    const week = [10_000, 10_000, 10_000, 10_000, 10_000, 3_000, 3_000];
    const days = [...week, ...week, ...week];
    expect(jump([...days, 10_100])).toBe(null);
    expect(jump([...days, 14_000])).toEqual({ today: 14_000, usual: 10_000 });
    expect([jump([...days, 13_000]), jump([...days, 13_001])?.usual]).toEqual([null, 10_000]);
    expect(jump([...days, ...week.slice(0, 5), 10_000])).toEqual({ today: 10_000, usual: 3_000 }); // on a Saturday
    expect(jump([...days, 14_000].map((c) => c / 10))).toBe(null); // too small to wake anyone
    expect(jump(week)).toBe(null);
    expect(monthEnd(5000, 10, 31)).toBe(15_500);
  });
});

describe('architecture and old code', () => {
  it('architecture: finds a forbidden import, and a record that is too thin', async () => {
    const { crossings, recordProblems } = await code('custom/architecture-decisions/written-down-and-enforced');
    const files = {
      'src/domain/price.js': "import { round } from './round.js';",
      'src/app/order.js': "import { price } from '../domain/price.js';\nexport { x } from '../domain/x.js';",
      'src/web/page.js': "const o = require('../app/order.js');\nimport 'react';",
      'src/domainish/a.js': "import '../db/a.js';",
    };
    expect(crossings(files)).toEqual([]);
    const bad = {
      'src/domain/bad.js': "import db from '../db/client.js';",
      'src/web/bad.js': "const x = await import('../db/client.js');",
      'src/app/bad.js': "import '../web/page.js'",
    };
    expect(crossings({ ...files, ...bad })).toEqual([
      'src/domain/bad.js -> src/db',
      'src/web/bad.js -> src/db',
      'src/app/bad.js -> src/web',
    ]);
    const record = {
      title: 'One database',
      situation: '200 requests a second',
      choice: 'PostgreSQL',
      costs: 'one more thing to run',
      status: 'accepted',
      rejected: ['a', 'b'].map((name) => ({ name, because: 'x' })),
      lookAgain: { date: '2027-06-01' },
    };
    expect(recordProblems(record, '2026-12-30')).toEqual([]);
    expect(recordProblems(record, '2027-06-02')).toEqual(['it is time to look again']);
    expect(recordProblems(record, '2027-06-01')).toEqual([]);
    const vague = [{ name: 'a', because: 'x' }, { name: 'b' }];
    expect(recordProblems({ ...record, rejected: vague }, 'x')).toContain('fewer than two rejected options');
    expect(recordProblems({ ...record, lookAgain: { when: '2,000 a second' } }, '2028-01-01')).toEqual([]);
    expect(recordProblems({ ...record, choice: ' ', rejected: [{ name: 'a' }], lookAgain: null }, 'x')).toHaveLength(3);
    expect(recordProblems({}, 'x')).toHaveLength(6);
  });

  it('maintenance: notices any change, and the new part beside the old one harms nobody', async () => {
    const { pin, differences, sideBySide } = await code('custom/maintenance/pin-then-change');
    const old = (n: number, list: number[]) => {
      if (n < 0) throw new Error('negative');
      list.push(n);
      return n * 2;
    };
    const inputs = [1, -1, 0].map((n) => [n, [5]]);
    const pinned = pin(old, inputs);
    expect(pinned.map((p: Code) => p.output)).toEqual([
      { value: 2, changedItsInput: true },
      { error: 'negative' },
      { value: 0, changedItsInput: true },
    ]);
    expect(pinned[0].input).toEqual([1, [5]]);
    expect(differences(pinned, old)).toEqual([]);
    expect(differences(pinned, (n: number) => (n < 0 ? 0 : n * 2))).toHaveLength(3);
    expect(differences(pinned, (n: number, l: number[]) => old(n === 1 ? 3 : n, l))).toHaveLength(1);
    const reports: Code[] = [];
    const report = (r: Code) => reports.push(r);
    const plus = async (o: { n: number }) => o.n + 1;
    const wrong = async (o: { n: number }) => {
      if (o.n <= 1) return o.n + 1;
      o.n = 99; // it also spoils its input
      return 0;
    };
    const run = sideBySide(plus, wrong, { share: 1, report });
    const input = { n: 5 };
    expect([await run({ n: 1 }), await run(input), input.n]).toEqual([2, 6, 5]);
    expect(reports).toEqual([{ args: [{ n: 5 }], answer: 6, other: 0 }]);
    const crash = sideBySide(plus, () => Promise.reject(new Error('new one broke')), { share: 1, report });
    expect(await crash({ n: 1 })).toBe(2);
    expect(reports.at(-1).error).toBe('new one broke');
    const seldom = sideBySide(plus, wrong, { share: 0.1, random: chance(4), report });
    reports.length = 0;
    for (const _ of range(1000)) await seldom({ n: 5 });
    expect(reports.length).toBeGreaterThan(60);
    expect(reports.length).toBeLessThan(140);
    reports.length = 0;
    await sideBySide(plus, wrong, { share: 0, random: () => 0, report })({ n: 5 });
    expect(reports).toEqual([]);
  });
});

describe('embedded', () => {
  it('firmware: sizes the buffer and finds the deadline that is missed', async () => {
    const { ringSize, worstTimes } = await code('custom/embedded-firmware/short-interrupts');
    expect(ringSize({ bytesPerSecond: 11_520, longestWaitMs: 5 })).toBe(128);
    expect(ringSize({ bytesPerSecond: 12_800, longestWaitMs: 5 })).toBe(128); // exactly a power of two
    expect(ringSize({ bytesPerSecond: 10, longestWaitMs: 1 })).toBe(2);
    const worst = (...tasks: { run: number; every: number; blocked?: number }[]) =>
      worstTimes(tasks.map((t, i) => ({ name: `t${i}`, ...t }))).map((t: Code) => t.worst);
    const [a, b, c] = [
      { run: 3, every: 7 },
      { run: 3, every: 12 },
      { run: 5, every: 20 },
    ];
    // By hand for the third: 5, 5+3+3=11, 5+6+3=14, 5+6+6=17, 5+9+6=20, and 20 again.
    expect(worst(a, b, c)).toEqual([3, 6, 20]);
    expect(worst({ ...a, blocked: 4 }, b, { ...c, run: 6 })).toEqual([7, 6, null]);
  });

  it('memory: a heap with enough free bytes refuses, and the sum keeps a reserve', async () => {
    const { fits, heapRun } = await code('custom/embedded-memory/no-heap-after-start');
    expect(fits([{ bytes: 512, count: 4 }, { bytes: 1000 }], 4096)).toEqual({ used: 3048, free: 1048, ok: true });
    expect(fits([{ bytes: 3500 }], 4096).ok).toBe(false);
    const steps = [
      ...range(10).map((i) => ({ take: `m${i}`, size: 100 })),
      ...[1, 3, 5, 7, 9].map((i) => ({ free: `m${i}` })),
      { take: 'large', size: 150 },
      { take: 'small', size: 100 },
    ];
    expect(heapRun(1000, steps)).toEqual({ refused: ['large'], free: 400, largest: 100 });
    expect(heapRun(1000, [])).toEqual({ refused: [], free: 1000, largest: 1000 });
  });

  it('buses: the checksum has its known value, a stuck bus is freed, a lost sensor comes back', async () => {
    const { crc8, freeBus, makeSensor } = await code('custom/embedded-buses/sensor-that-comes-back');
    expect(crc8([0xbe, 0xef])).toBe(0x92);
    expect(crc8([...Buffer.from('123456789')])).toBe(0xf7); // the check value of CRC-8/NRSC-5
    expect(crc8([...Buffer.from('123456789')], 0x07, 0)).toBe(0xf4); // and of CRC-8/SMBUS
    const bus = (bits: number, clock = true) => {
      const pins = {
        pulses: 0,
        stops: 0,
        clockHigh: () => clock,
        dataHigh: () => pins.pulses >= bits,
        pulse: () => pins.pulses++,
        stop: () => pins.stops++,
      };
      return pins;
    };
    for (const [bits, said, pulses, stops] of [
      [0, 'free', 0, 1],
      [9, 'free', 9, 1],
      [10, 'still stuck', 9, 0],
    ] as const) {
      const pins = bus(bits);
      expect(freeBus(pins)).toContain(said);
      expect([pins.pulses, pins.stops]).toEqual([pulses, stops]);
    }
    expect(freeBus(bus(0, false))).toContain('clock');
    let plugged = true;
    let raw = [1, 4];
    let reads = 0;
    const read = () => {
      reads++;
      if (!plugged) throw new Error('no answer');
      return { bytes: raw, crc: crc8(raw) };
    };
    const sensor = makeSensor({ low: 0, high: 1000, read });
    expect(sensor(0)).toEqual({ state: 'fine', value: 260, at: 0 });
    plugged = false;
    expect([100, 200, 300].map((t) => sensor(t).state)).toEqual(['fine', 'fine', 'lost']);
    expect(sensor(400)).toEqual({ state: 'lost', value: null, at: 0 });
    expect(reads).toBe(4);
    plugged = true;
    expect(sensor(5299).state).toBe('lost');
    expect(sensor(5300)).toEqual({ state: 'fine', value: 260, at: 5300 });
    raw = [0xff, 0xff];
    expect([1, 2, 3].map((n) => sensor(5300 + n).value)).toEqual([260, 260, null]);
    const noisy = makeSensor({ low: 0, high: 1000, read: () => ({ bytes: [1, 4], crc: 0 }) });
    expect([1, 2, 3].map((t) => noisy(t).state)).toEqual(['starting', 'starting', 'lost']);
  });

  it('power: the sums of the text are right, and the guard does not flutter', async () => {
    const { dayBudget, daysOf, makeGuard } = await code('custom/embedded-power/battery-life-from-a-day');
    const often = dayBudget({ radio: { mA: 90, seconds: 96 * 3 } }, 0.015);
    expect(often.parts[0]).toEqual({ name: 'radio', mAh: 7.2 });
    expect(often.parts[1].mAh).toBeCloseTo(0.36, 2);
    expect(often.averageMilliamps).toBeCloseTo(0.315, 3);
    const three = dayBudget(
      { a: { mA: 1, seconds: 3600 }, b: { mA: 5, seconds: 3600 }, c: { mA: 3, seconds: 3600 } },
      0,
    );
    expect(three.parts.map((p: Code) => p.name)).toEqual(['b', 'c', 'a', 'sleep']);
    expect(dayBudget({ a: { mA: 1, seconds: 86_400 } }, 5).perDay).toBe(24);
    expect(Math.round(daysOf(1000, often.perDay))).toBe(105);
    const hourly = dayBudget({ radio: { mA: 90, seconds: 24 * 3 } }, 0.015);
    expect(Math.round(daysOf(1000, hourly.perDay))).toBe(357);
    expect(() => dayBudget({ radio: { mA: 1, seconds: 90_000 } }, 0)).toThrow();
    const guard = makeGuard({ saver: 3300, stop: 3000, gap: 100 });
    const levels = [3500, 3300, 3350, 3401, 3350, 3299, 3000, 3100, 3101, 3400, 3500].map((v) => guard(v));
    expect(levels.map((l) => l.level).join(' ')).toBe(
      'normal saver saver normal normal saver stop stop saver saver normal',
    );
    expect(levels[6]).toEqual({ level: 'stop', radio: false, mayWrite: false });
    expect(levels[1]).toEqual({ level: 'saver', radio: false, mayWrite: true });
  });

  it('updates: a power cut at every step leaves a device that starts, and a bad image falls back', async () => {
    const { install, boot, confirm, rollout } = await code('custom/embedded-updates/two-slots-no-way-back');
    const v = (version: number, more = {}) => ({ version, counter: version, signed: true, works: true, ...more });
    const fresh = () => ({ slots: [v(1), null], active: 0, trial: null, counter: 1 }) as Code;
    /** Starts until something stays up, and says which version. */
    const settle = (flash: Code) => {
      for (const _ of range(2)) {
        const started = boot(flash);
        if (!started.image?.works) continue; // hangs, and the watchdog restarts it
        if (started.onTrial) confirm(flash, started);
        return started.image.version;
      }
      return 'dead';
    };
    // Erase, 20 blocks, the last block and the mark: 23 writes.
    for (const cut of range(24)) {
      const flash = fresh();
      const steps = install(flash, v(2), 20);
      for (const _ of range(cut)) expect(steps.next().done).toBe(false);
      expect([settle(flash), settle(flash)], `cut after ${cut}`).toEqual(cut === 23 ? [2, 2] : [1, 1]);
    }
    const whole = (flash: Code, image: Code) => {
      const steps = install(flash, image);
      let r = steps.next();
      while (!r.done) r = steps.next();
      return r.value;
    };
    const flash = fresh();
    expect(whole(flash, v(2))).toBe('restart');
    expect([settle(flash), flash.active, flash.counter]).toEqual([2, 1, 2]);
    expect(whole(flash, v(1))).toBe('refused'); // old, although signed
    expect(settle(flash)).toBe(2);
    expect(whole(flash, v(3, { signed: false }))).toBe('refused');
    expect(whole(flash, v(3, { works: false }))).toBe('restart');
    expect([settle(flash), flash.counter]).toEqual([2, 2]);
    flash.trial = 0;
    flash.slots[0] = v(9, { signed: false }); // put there past the installer
    expect(boot(flash)).toMatchObject({ slot: 1, onTrial: false });
    const roll = (stage: number, sent: number, confirmed: number, silent: number) =>
      rollout({ stage, sent, confirmed, silent });
    expect(roll(0, 0, 0, 0)).toEqual({ go: 0.01 });
    expect(roll(0, 100, 98, 2)).toEqual({ go: 0.1 });
    expect(roll(1, 100, 90, 1)).toEqual({ wait: 0.1 });
    expect(roll(1, 100, 90, 3).stop).toContain('3 of 100');
    expect(roll(3, 100, 100, 0)).toEqual({ go: 1 });
  });

  it('connectivity: 1,000 devices come back spread out', async () => {
    const { waitFor, comeBack, present } = await code('custom/embedded-connectivity/reconnect-without-a-stampede');
    for (const seed of [1, 2, 3]) {
      const spread = comeBack({ devices: 1000, perSecond: 50, random: chance(seed) });
      expect(spread.busiest).toBeLessThan(50); // 5% of them
      expect(spread.last).toBeLessThanOrEqual(60);
    }
    const together = comeBack({ devices: 1000, perSecond: 50, random: chance(1), spread: false });
    expect(together.busiest).toBe(1000);
    const small = comeBack({ devices: 1000, perSecond: 5, random: chance(1) });
    expect(small.last).toBeLessThan(3600); // a server that is too small gets them all as well
    expect(small.last).toBeGreaterThan(190); // 1,000 at 5 a second
    expect([0, 1, 7, 8, 999].map((n) => waitFor(n, () => 1))).toEqual([2, 4, 256, 300, 300]);
    expect(waitFor(3, () => 0)).toBe(0);
    expect([present(0, 90, 60), present(0, 91, 60)]).toEqual([true, false]);
  });

  it('telemetry: no gaps or copies through loss, and what was dropped is known', async () => {
    const guide = await code('custom/embedded-connectivity/readings-kept-until-delivered');
    const { makeStore, makeReceiver, timeOf } = guide;
    const random = chance(11);
    const [store, server] = [makeStore(500), makeReceiver()];
    range(300).forEach((i) => store.add(i, i, 1));
    for (let tries = 0; store.state().waiting && tries < 500; tries++) {
      const batch = store.batch(20);
      if (random() < 0.3) continue; // lost on the way
      const upTo = server.take(batch);
      if (random() < 0.3) continue; // the answer is lost
      store.confirmed(upTo);
    }
    expect([server.have.size, server.gaps, store.state()]).toEqual([300, [], { waiting: 0, dropped: 0 }]);
    range(700).forEach((i) => store.add(i, i, 1));
    expect(store.state()).toEqual({ waiting: 500, dropped: 200 });
    while (store.state().waiting) store.confirmed(server.take(store.batch(64)));
    expect(server.gaps).toEqual([[301, 500]]);
    expect(server.have.size).toBe(800);
    expect(server.take([])).toBe(1000);
    const single = makeReceiver();
    expect([single.take([{ n: 1 }]), single.take([{ n: 3 }]), single.gaps]).toEqual([1, 3, [[2, 2]]]);
    const clock = { boot: 2, uptime: 7200, time: 1_000_000 };
    expect(timeOf({ boot: 2, uptime: 200 }, clock)).toBe(993_000);
    expect(timeOf({ boot: 1, uptime: 200 }, clock)).toBe(null);
  });

  it('testing: a bouncing button counts once, and a silent task stops the watchdog', async () => {
    const { makeButton, makeSupervisor } = await code('custom/embedded-testing/pc-first-then-the-board');
    /** The level turns at each of these milliseconds. */
    const press = (turns: number[], end: number) => {
      const button = makeButton();
      return range(end).flatMap((t) => {
        const event = button(turns.filter((at) => at <= t).length % 2 === 1, t);
        return event ? [`${event} ${t}`] : [];
      });
    };
    expect(press([10, 13, 15, 100, 104, 106], 400)).toEqual(['short press 126']);
    expect(press([10, 29], 200)).toEqual([]);
    expect(press([10, 2000], 3000)).toEqual(['long press 1030']);
    let fed = 0;
    const dog = makeSupervisor({ net: 100, sensor: 50 }, () => fed++);
    expect(dog.check(50)).toEqual([]);
    dog.alive('net', 60);
    expect(dog.check(60)).toEqual(['sensor']);
    dog.alive('sensor', 61);
    expect([dog.check(111), dog.check(161), fed]).toEqual([[], ['net', 'sensor'], 2]);
    expect(() => dog.alive('typo', 1)).toThrow('typo');
    expect(makeSupervisor({ net: 100 }, () => {}).check(101)).toEqual(['net']); // never reported at all
  });

  it('security: one key opens one device, answers are not used twice, a blocked one stays out', async () => {
    const guide = await code('custom/embedded-security/own-key-for-each-device');
    const { makeDevice, makeRegistry, mayWrite, notShippable } = guide;
    let now = 0;
    const registry = makeRegistry(() => now);
    const [a, b] = [makeDevice('a'), makeDevice('b')];
    for (const d of [a, b]) registry.enroll(d.id, d.publicKey);
    expect(() => registry.enroll('a', makeDevice('a').publicKey)).toThrow('already known');
    expect(() => registry.enroll('c', a.publicKey)).toThrow('in use');
    const answer = a.answer(registry.challenge('a'));
    expect([registry.login('a', answer), registry.login('a', answer)]).toEqual([true, false]);
    registry.challenge('a');
    expect(registry.login('a', answer)).toBe(false); // an old answer to a new question
    const thief = makeDevice('b'); // knows the name, not the key
    expect(registry.login('b', thief.answer(registry.challenge('b')))).toBe(false);
    const late = b.answer(registry.challenge('b'));
    now += 30_000;
    expect(registry.login('b', late)).toBe(false);
    registry.block('a');
    expect(registry.login('a', a.answer(registry.challenge('a')))).toBe(false);
    expect(registry.login('b', b.answer(registry.challenge('b')))).toBe(true);
    expect(registry.login('nobody', '')).toBe(false);
    expect(['devices/a/t', 'devices/b/t', 'devices/ab/t', 'x/a'].filter((t) => mayWrite('a', t))).toEqual([
      'devices/a/t',
    ]);
    const unit = { debugLocked: true, secureBoot: true, testCommands: false, ownKey: true, defaultPassword: false };
    expect(notShippable(unit)).toEqual([]);
    const half = { ...unit, debugLocked: undefined, testCommands: true };
    expect(notShippable(half)).toEqual(['debugLocked', 'testCommands']);
    expect(notShippable({})).toHaveLength(5);
  });
});

it('every guide had its code run above', () => {
  expect(entries.filter((e) => !used.has(e.id)).map((e) => e.id)).toEqual([]);
});
