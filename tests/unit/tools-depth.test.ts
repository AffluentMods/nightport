// The guides on developer tools (electron/knowledge/packs/tools-depth.json). Each JavaScript example is taken out of
// the guide as it is written there and run here, so "tested" is about the very text a chat reads. Made-up data only:
// no registry, no store, no browser, no editor, no network. tests/qa/tools-depth/check.mjs runs more with real programs.
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { inspect } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { bundledKnowledge } from '../../electron/knowledge/catalog';
import { searchKnowledge } from '../../electron/knowledge/retrieve';
import { checkEntry } from '../../electron/knowledge/schema';

const ROOT = path.join(import.meta.dirname, '../..');
const PACKS = path.join(ROOT, 'electron/knowledge/packs');
const LAB = path.join(ROOT, 'tests/qa/tools-depth');

// The everyday words of these guides, for as long as they aren't in asked.ts. The public source has no tests/qa.
vi.mock('../../electron/knowledge/asked', async (original) => {
  const { ASKED } = await original<{ ASKED: Record<string, string> }>();
  const file = path.join(import.meta.dirname, '../qa/tools-depth/asked.json');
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
const entries = readPack('tools-depth.json');
const TOPICS = [
  'browser-extensions',
  'build-automation',
  'cross-platform',
  'documentation',
  'editor-extensions',
  'mcp-servers',
  'package-publishing',
  'sdk-design',
  'telemetry-consent',
  'versioning-compatibility',
];

// The examples are plain JavaScript, so their functions come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = any;
const used = new Set<string>();
const jsOf = (e: Entry) => [...e.body.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).join('\n');
async function code(id: string): Promise<Record<string, Code>> {
  const entry = entries.find((e) => e.id === `tools/${id}`);
  if (!entry) throw new Error(`no guide ${id}`);
  used.add(entry.id);
  const text = Buffer.from(jsOf(entry)).toString('base64');
  return (await import(/* @vite-ignore */ `data:text/javascript;base64,${text}`)) as Record<string, Code>;
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
/** A seeded random source of the test's own. */
function chance(seed: number) {
  let s = seed >>> 0;
  return (below: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s >>> 8) % below;
  };
}
// A folder with a space and a letter outside ASCII, since that is what breaks tools.
const temp = mkdtempSync(path.join(tmpdir(), 'tools depth ü '));
afterAll(() => rmSync(temp, { recursive: true, force: true, maxRetries: 5 }));

describe('the pack', () => {
  it('has guides in the agreed format, for all ten topics', () => {
    const bad: string[] = [];
    for (const e of entries) {
      const say = (what: string) => bad.push(`${e.id}: ${what}`);
      if (Object.keys(e).join() !== 'id,title,summary,when,keywords,body,sources,reviewed,evidence') say('fields');
      const { problems } = checkEntry(e, e.id);
      if (problems.length) say(JSON.stringify(problems));
      if (e.keywords.length < 8 || new Set(e.keywords).size !== e.keywords.length) say('keywords');
      if (e.sources.length < 2 || e.sources.some((s) => !s.startsWith('https://'))) say('sources');
      const heads = [...e.body.replace(/^```[\s\S]*?^```$/gm, '').matchAll(/^## (.+)$/gm)].map((h) => h[1]!);
      if (heads.slice(0, 5).join() !== 'Decision,Alternatives,Worked example,Failure modes,Checks')
        say(`parts ${heads}`);
      // A sixth part only for facts that will change, with the day they were read.
      if (heads.length > 6 || (heads[5] && !heads[5].includes('read 2026-12-30'))) say(`parts ${heads}`);
      const part = (name: string) => e.body.split(`\n## ${name}\n`)[1]?.split('\n## ')[0] ?? '';
      if ((part('Failure modes').match(/^- /gm) ?? []).length < 4) say('too few failure modes');
      const checks = part('Checks').match(/^- .*$/gm) ?? [];
      if (!checks.at(-1)?.includes('tests/unit/tools-depth.test.ts')) say('proof');
      if (checks.length < 4) say('too few checks');
      for (const c of checks.slice(0, -1)) if (!/\d/.test(c)) say(`a check without a number: ${c}`);
      if (e.body.length > 7000) say(`${e.body.length} characters`);
      if (e.evidence !== 'tested') say('evidence');
      const words = [e.title, e.summary, e.when, e.body, ...e.keywords, ...e.sources].join('\n');
      if (/[\u2013\u2014]/.test(words)) say('a long dash');
      if (/\b[A-Z]:[\\/]|\/home\/|\/Users\//.test(words)) say('a path');
    }
    expect(bad).toEqual([]);
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
    expect([...new Set(entries.map((e) => e.id.split('/')[1]))].sort()).toEqual(TOPICS);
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
      .filter((f) => f.endsWith('.json') && f !== 'tools-depth.json')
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
    expect(others.filter((o) => entries.some((e) => e.id === o.id))).toEqual([]);
  });

  it.skipIf(!existsSync(LAB))('is what the entries make', () => {
    const made = spawnSync(process.execPath, [path.join(LAB, 'build.mjs'), '--check'], { encoding: 'utf8' });
    expect(made.stderr + made.stdout).toContain('up to date');
  });
});

describe.skipIf(!existsSync(LAB))('found by the words people use', () => {
  const ask = (query: string) =>
    searchKnowledge(bundledKnowledge(), { query }, { allowRoblox: false, workspaces: ['tools'] }, new Date());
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
    for (const e of entries) expect(ask(e.title).hits[0]?.id, e.title).toBe(e.id);
  });

  // Written after the words of the guides, and the words weren't changed for them. The first two are the questions of
  // the audit (tests/qa/knowledge/coverage.json).
  const QUESTIONS = [
    ['will this change break people who use my library', 'versioning-compatibility'],
    ['give a model access to my program with an mcp server', 'mcp-servers'],
    ['how do I make a nice client for my web service that other coders enjoy', 'sdk-design'],
    ['our client library waits for good when the server is down', 'sdk-design'],
    ['do I have to call this version two or is one point five fine', 'versioning-compatibility'],
    ['I want to drop an old command but some people still use it', 'versioning-compatibility'],
    ['vs code takes ages to open since I installed my own extension', 'editor-extensions'],
    ['is it safe that my extension starts the linter of a repo I just cloned', 'editor-extensions'],
    ['the error squiggle sits two letters too far to the right', 'editor-extensions'],
    ['chrome web store asks why my extension wants to see all sites', 'browser-extensions'],
    ['my chrome extension got switched off for everybody after the last update', 'browser-extensions'],
    ['background script loses its variables', 'browser-extensions'],
    ['can a bad website send messages to my extension', 'browser-extensions'],
    ['the assistant keeps calling my tool with the wrong parameters', 'mcp-servers'],
    ['put our mcp server on the internet for the whole company', 'mcp-servers'],
    ['I think I published my api key to npm', 'package-publishing'],
    ['package works here but users get module not found', 'package-publishing'],
    ['publish to npm from github without saving a token', 'package-publishing'],
    ['the example in our readme has been wrong for months', 'documentation'],
    ['what pages does a good manual need', 'documentation'],
    ['git says every line of the file changed but I edited one word', 'cross-platform'],
    ['works on windows but linux cannot find the file', 'cross-platform'],
    ['start git from my program when the folder has a space in it', 'cross-platform'],
    ['spawn npm enoent on windows', 'cross-platform'],
    ['every build does all the work again', 'build-automation'],
    ['the build used an old file although I changed the source', 'build-automation'],
    ['zip has another checksum each time I make it', 'build-automation'],
    ['how can someone verify that my exe was made from this code', 'build-automation'],
    ['may I count how often a feature is used without asking', 'telemetry-consent'],
    ['users are angry that the app talks to a server in secret', 'telemetry-consent'],
  ] as const;
  it('finds nine of ten questions among the first three', () => {
    const missed = QUESTIONS.filter(
      ([query, topic]) =>
        !ask(query)
          .hits.slice(0, 3)
          .some((h) => h.id.startsWith(`tools/${topic}/`)),
    ).map(([query]) => query);
    if (process.env.KNOWLEDGE_NUMBERS)
      console.log(`${QUESTIONS.length - missed.length} of ${QUESTIONS.length}`, missed);
    expect(missed.length, missed.join('\n')).toBeLessThanOrEqual(QUESTIONS.length / 10);
  });
});

describe('SDK', () => {
  type Call = { url: string; id: string; signal: AbortSignal; sent?: unknown[] };
  const answer = (status: number, body: unknown, headers = {}) =>
    new Response(JSON.stringify(body), { status, headers });
  async function client(answers: (Response | Error | (() => Promise<Response>))[], options = {}) {
    const { ParcelClient } = await code('sdk-design/first-call-and-typed-errors');
    const calls: Call[] = [];
    const waits: number[] = [];
    let n = 0;
    const c = new ParcelClient({
      key: 'made-up-key',
      fetch: async (
        url: URL,
        o: { method: string; body?: string; headers: Record<string, string>; signal: AbortSignal },
      ) => {
        const sent = [o.method, o.body, o.headers.authorization];
        calls.push({ url: url.href, id: o.headers['idempotency-key']!, signal: o.signal, sent });
        const next = answers.shift()!;
        if (typeof next === 'function') return next();
        if (next instanceof Error) throw next;
        return next;
      },
      pause: async (ms: number) => void waits.push(ms),
      random: () => 1,
      newId: () => `op-${++n}`,
      now: () => Date.parse('2026-12-30T12:00:00Z'),
      ...options,
    });
    return { c, calls, waits };
  }

  it('says what is missing, and never prints the key', async () => {
    const { ParcelClient } = await code('sdk-design/first-call-and-typed-errors');
    for (const o of [undefined, {}, { key: ' ' }]) expect(() => new ParcelClient(o)).toThrow(/Pass \{ key \}/);
    const { c, calls } = await client([]);
    expect(inspect(c, { depth: 9, showHidden: true }) + JSON.stringify(c)).not.toContain('made-up-key');
    expect(() => c.create({ to: 'Ada', grams: 0 })).toThrow(expect.objectContaining({ code: 'invalid_request' }));
    expect(calls).toEqual([]);
  });

  it('retries with one id, waits longer each time and stops', async () => {
    const ok = await client([answer(503, {}), answer(200, { id: 'p1' })]);
    expect(await ok.c.create({ to: 'Ada', grams: 5 })).toEqual({ id: 'p1' });
    expect(ok.calls.map((x) => x.id)).toEqual(['op-1', 'op-1']);
    expect(ok.calls[1]!.sent).toEqual(['POST', '{"to":"Ada","grams":5}', 'Bearer made-up-key']);

    const down = await client(range(9).map(() => new TypeError('fetch failed')));
    await expect(down.c.get('a/b')).rejects.toMatchObject({ code: 'no_connection', requestId: 'op-1' });
    expect(down.waits).toEqual([800, 1600, 3200]);
    expect(down.calls).toHaveLength(4);
    expect(down.calls[0]!.url).toBe('https://api.parcels.example/v1/parcels/a%2Fb');
    expect(down.calls[0]!.sent!.slice(0, 2)).toEqual(['GET', undefined]);
    const early = await client([answer(500, {}), answer(200, 1)], { random: () => 0 });
    await early.c.get('a');
    expect(early.waits).toEqual([400]);
  });

  it('does not retry what cannot get better', async () => {
    for (const [status, name] of [
      [400, 'invalid_request'],
      [401, 'not_signed_in'],
      [404, 'not_found'],
      [418, 'service_failed'],
    ] as const) {
      const { c, calls } = await client([answer(status, { message: 'No.' }, { 'x-request-id': 'r7' })]);
      await expect(c.get('x')).rejects.toMatchObject({
        name: 'ParcelError',
        code: name,
        status,
        message: 'No.',
        requestId: 'r7',
      });
      expect(calls).toHaveLength(1);
    }
    const broken = await client([new Response('<html>', { status: 200 })]);
    await expect(broken.c.get('x')).rejects.toMatchObject({ code: 'bad_answer' });
    expect(broken.calls).toHaveLength(1);
  });

  it('keeps to the wait the service names, in seconds or as a date', async () => {
    const wait = (v: string, status = 429) => client([answer(status, {}, { 'retry-after': v }), answer(200, 'ok')]);
    for (const [v, ms] of [
      ['7', 7000],
      ['Wed, 30 Dec 2026 12:00:09 GMT', 9000],
      ['Wed, 30 Dec 2026 11:00:00 GMT', 0],
      ['soon', 800],
      ['60', 60_000],
    ] as const) {
      const { c, waits } = await wait(v);
      expect(await c.get('x')).toBe('ok');
      expect(waits, v).toEqual([ms]);
    }
    const four = await wait('1', 409);
    expect(await four.c.get('x')).toBe('ok');
    const long = await wait('61');
    await expect(long.c.get('x')).rejects.toMatchObject({ code: 'too_many_requests', waitMs: 61_000 });
    expect(long.waits).toEqual([]);
  });

  it('stops at its time limit, and at once when the caller says so', async () => {
    const never = (calls: Call[]) => () =>
      new Promise<Response>((_, stop) => {
        const { signal } = calls.at(-1)!;
        signal.addEventListener('abort', () => stop(signal.reason));
      });
    const calls: Call[] = [];
    const { ParcelClient } = await code('sdk-design/first-call-and-typed-errors');
    const c = new ParcelClient({
      key: 'k',
      timeoutInMs: 20,
      retries: 1,
      pause: async () => {},
      fetch: (_: URL, o: { signal: AbortSignal }) => (
        calls.push({ url: '', id: '', signal: o.signal }), never(calls)()
      ),
    });
    await expect(c.get('x')).rejects.toMatchObject({ code: 'timed_out' });
    expect(calls).toHaveLength(2);

    const stop = new AbortController();
    const waiting = c.get('x', { abortSignal: stop.signal });
    stop.abort(new Error('enough'));
    await expect(waiting).rejects.toThrow('enough');
    expect(calls).toHaveLength(3);
    await expect(c.get('x', { abortSignal: stop.signal })).rejects.toThrow('enough');
    expect(calls).toHaveLength(3); // not even one request

    // The real pause: a cancel during it sends nothing more.
    let tries = 0;
    const real = new ParcelClient({ key: 'k', fetch: async () => (tries++, answer(503, {}, { 'retry-after': '30' })) });
    const later = new AbortController();
    const began = Date.now();
    const call = real.get('x', { abortSignal: later.signal });
    setTimeout(() => later.abort(new Error('changed my mind')), 30);
    await expect(call).rejects.toThrow('changed my mind');
    expect([tries, Date.now() - began < 5000]).toEqual([1, true]);
    let n = 0;
    const quick = new ParcelClient({
      key: 'k',
      fetch: async () => (n++ ? answer(200, 'ok') : answer(503, {}, { 'retry-after': '0' })),
    });
    expect(await quick.get('x', { abortSignal: new AbortController().signal })).toBe('ok');
  });

  it('reads the pages one after the other, and only those that are needed', async () => {
    const pages = () => [answer(200, { items: [1, 2], next: 'b c' }), answer(200, { items: [3], next: '' })];
    const { c, calls } = await client(pages());
    const got: number[] = [];
    for await (const x of c.list()) got.push(x as number);
    expect(got).toEqual([1, 2, 3]);
    expect(calls.map((x) => new URL(x.url).search)).toEqual(['?after=', '?after=b%20c']);
    const first = await client(pages());
    for await (const x of first.c.list()) if (x === 1) break;
    expect(first.calls).toHaveLength(1);
  });
});

describe('versions', () => {
  it('finds breaks by the direction of a change', async () => {
    const { compare } = await code('versioning-compatibility/compare-the-public-surface');
    const was = {
      send: {
        needs: { to: 'string' },
        takes: { speed: 'slow|fast' },
        gives: { id: 'string', state: 'sent|failed' },
        errors: ['no_key'],
      },
    };
    const now = (change: object) => compare(was, { send: { ...was.send, ...change } });
    const none = { breaks: [], adds: [], asks: [] };
    expect(now({})).toEqual(none);
    const cases: [object, object][] = [
      [{ needs: { to: 'string', from: 'string' } }, { breaks: ['send now needs from'] }],
      [{ needs: { to: 'string|list' } }, { adds: ['send takes list for to'] }],
      [{ needs: { to: 'list' } }, { breaks: ['send refuses string for to'], adds: ['send takes list for to'] }],
      [{ needs: {}, takes: { ...was.send.takes, to: 'string' } }, { adds: ['send no longer needs to'] }],
      [{ needs: { to: 'string', speed: 'slow|fast' }, takes: {} }, { breaks: ['send now needs speed'] }],
      [{ takes: {} }, { breaks: ['send no longer takes speed'] }],
      [{ takes: { speed: 'slow' } }, { breaks: ['send refuses fast for speed'] }],
      [{ takes: { ...was.send.takes, note: 'string' } }, { adds: ['send takes note'] }],
      [{ gives: { id: 'string' } }, { breaks: ['send no longer gives state'] }],
      [{ gives: { id: 'string', state: 'sent' } }, {}],
      [{ gives: { id: 'string', state: 'sent|failed|held' } }, { breaks: ['send may give held for state'] }],
      [{ gives: { ...was.send.gives, cost: 'number' } }, { adds: ['send gives cost'] }],
      [{ errors: ['no_key', 'too_big'] }, { asks: ['send has a new error too_big'] }],
      [{ errors: [] }, {}],
    ];
    for (const [change, expected] of cases)
      expect(now(change), JSON.stringify(change)).toEqual({ ...none, ...expected });
    expect(compare(was, { list: {} })).toEqual({ breaks: ['send is gone'], adds: ['list is new'], asks: [] });
    // Names that every object has count only when they are really there.
    expect(compare({ toString: {} }, {}).breaks).toEqual(['toString is gone']);
    const open = { send: { ...was.send, open: ['state'] } };
    expect(compare(open, { send: { ...open.send, gives: { id: 'string', state: 'sent|failed|held' } } })).toEqual({
      ...none,
      adds: ['send may give held for state'],
    });
  });

  it('takes the version from the change', async () => {
    const { versionFor, highEnough } = await code('versioning-compatibility/compare-the-public-surface');
    const [fix, add, brk] = [
      { breaks: [], adds: [] },
      { breaks: [], adds: ['x'] },
      { breaks: ['x'], adds: ['x'] },
    ];
    expect([fix, add, brk].map((c) => versionFor('1.4.9', c))).toEqual(['1.4.10', '1.5.0', '2.0.0']);
    expect([fix, add, brk].map((c) => versionFor('0.4.9', c))).toEqual(['0.4.10', '0.4.10', '0.5.0']);
    const pairs = [
      ['2.0.0', '2.0.0'],
      ['2.0.0', '1.9.9'],
      ['1.10.0', '1.9.0'],
      ['1.9.0', '1.10.0'],
      ['1.9.9', '2.0.0'],
      ['1.2.3', '1.2.4'],
    ];
    expect(pairs.map(([a, b]) => highEnough(a, b))).toEqual([true, true, true, false, false, false]);
  });

  it('warns once and works as before', async () => {
    const { deprecate } = await code('versioning-compatibility/deprecate-then-remove');
    const told: unknown[][] = [];
    const box = {
      add: 2,
      old: deprecate(
        function (this: { add: number }, n: number) {
          return n + this.add;
        },
        { name: 'old()', use: 'fresh()', removeIn: '3.0.0', code: 'BOX_1' },
        (...a: unknown[]) => told.push(a),
      ),
    };
    expect(told).toEqual([]);
    expect(
      range(1000)
        .map((n) => box.old(n))
        .at(-1),
    ).toBe(1001);
    expect(told).toEqual([
      ['old() is deprecated and goes away in 3.0.0. Use fresh().', { type: 'DeprecationWarning', code: 'BOX_1' }],
    ]);
    // By default on stderr, never on stdout.
    const js = `${jsOf(entries.find((e) => e.id.endsWith('deprecate-then-remove'))!)}
      const f = deprecate(() => 1, { name: 'f', use: 'g', removeIn: '2.0.0', code: 'F1' }); f(); f(); console.log('out')`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-'], { input: js, encoding: 'utf8' });
    expect(r.stdout).toBe('out\n');
    expect(r.stderr.match(/\[F1\] DeprecationWarning: f is deprecated/g)).toHaveLength(1);
  });

  it('lets a name go only when the time has come', async () => {
    const { whyKeep, linesToTest } = await code('versioning-compatibility/deprecate-then-remove');
    const releases = [
      { version: '1.4.0', date: '2026-01-10' },
      { version: '1.5.0', date: '2026-06-01' },
    ];
    const ask = (o = {}, d = '1.4.0') =>
      whyKeep(
        { name: 'old', deprecatedIn: d },
        { next: '2.0.0', releases, consumers: [{ name: 'shop', uses: ['fresh'] }], today: '2026-12-30', ...o },
      );
    expect(ask()).toEqual([]);
    expect(ask({ next: '1.6.0' })).toEqual(["1.6.0 isn't a new major version"]);
    expect(ask({}, '1.6.0')).toEqual(['old was never deprecated in a published release']);
    expect(ask({ today: '2026-07-08' })).toEqual(['people had 179 days of notice, not 180']);
    expect(ask({ today: '2026-07-09' })).toEqual([]);
    expect(ask({ consumers: [{ name: 'shop', uses: ['old'] }] })).toEqual(['shop still uses it']);
    const v = (...list: string[]) => list.map((version) => ({ version }));
    expect(linesToTest(v('1.9.0', '1.10.2', '1.10.11', '1.8.7', '2.0.0', '1.7.0', '1.10.3'))).toEqual([
      '2.0.0',
      '1.10.11',
      '1.9.0',
    ]);
    expect(linesToTest(v('1.2.0', '2.2.1', '2.1.0', '3.2.0'))).toEqual(['3.2.0', '2.2.1', '2.1.0']);
  });
});

describe('editor extensions', () => {
  it('reads what a manifest promises', async () => {
    const { checkManifest } = await code('editor-extensions/cheap-start-and-untrusted-folders');
    const good = {
      main: './out.js',
      engines: { vscode: '^1.100.0' },
      activationEvents: ['onLanguage:clip'],
      capabilities: {
        untrustedWorkspaces: {
          supported: 'limited',
          description: 'Runs rules of the project.',
          restrictedConfigurations: ['paperclip.tool'],
        },
      },
      contributes: { configuration: { properties: { 'paperclip.tool': {}, 'paperclip.color': {} } } },
    };
    const run = { settingsThatRun: ['paperclip.tool'] };
    expect(checkManifest(good, run)).toEqual([]);
    expect(checkManifest({ ...good, contributes: { configuration: [good.contributes.configuration] } }, run)).toEqual(
      [],
    );
    expect(checkManifest({ ...good, activationEvents: ['*', 'onLanguage', 'onStartupFinished'] }, run)).toHaveLength(2);
    expect(checkManifest({ ...good, engines: {} }, run).join()).toContain('engines.vscode');
    expect(checkManifest({ ...good, capabilities: undefined }, run).join()).toContain('is missing: decide');
    const trust = (t: object) => checkManifest({ ...good, capabilities: { untrustedWorkspaces: t } }, run);
    expect(trust({ supported: false, description: 'x' })).toEqual([]);
    expect(trust({ supported: false })).toHaveLength(1);
    expect(trust({ supported: true })).toEqual([
      'paperclip.tool can start a program: put it in restrictedConfigurations',
    ]);
    expect(
      trust({ supported: 'limited', description: 'x', restrictedConfigurations: ['paperclip.tool', 'paperclip.tol'] }),
    ).toEqual(['paperclip.tol is held back but is no setting of this extension']);
    expect(checkManifest({ engines: { vscode: '^1.100.0' }, contributes: { themes: [] } })).toEqual([]);
    expect(checkManifest({ engines: { vscode: '^1.100.0' }, browser: './web.js' })).toHaveLength(1);
  });

  it('loads at the first use and does nothing in a folder nobody trusts', async () => {
    const { activate } = await code('editor-extensions/cheap-start-and-untrusted-folders');
    const said: string[] = [];
    const commands = new Map<string, () => Promise<unknown>>();
    const vscode = {
      workspace: { isTrusted: false },
      window: {
        activeTextEditor: undefined as undefined | { document: { uri: string } },
        showInformationMessage: (t: string) => void said.push(t),
        showWarningMessage: (t: string) => void said.push(t),
      },
      commands: {
        registerCommand: (name: string, f: () => Promise<unknown>) => (commands.set(name, f), { dispose() {} }),
      },
    };
    const context = { subscriptions: [] as unknown[] };
    let loads = 0;
    activate(context, vscode, async () => {
      if (++loads === 1) throw new Error('the disk was busy');
      return { check: (uri: string) => `checked ${uri}` };
    });
    const run = commands.get('paperclip.check')!;
    expect([loads, context.subscriptions.length]).toEqual([0, 1]);
    await run();
    vscode.window.activeTextEditor = { document: { uri: 'a.clip' } };
    await run();
    expect(said).toEqual([
      'Open a file to check first.',
      "Checking runs this project's own rules. Trust the folder first.",
    ]);
    expect(loads).toBe(0);
    vscode.workspace.isTrusted = true;
    await expect(run()).rejects.toThrow('busy');
    expect(await Promise.all([run(), run()])).toEqual(['checked a.clip', 'checked a.clip']);
    expect(await run()).toBe('checked a.clip');
    expect(loads).toBe(2);
  });

  it('counts characters the way both sides agreed', async () => {
    const { toOffset, toPosition, pickEncoding } = await code('editor-extensions/language-server-in-step');
    const text = 'a\r\n😀é!\rz\nend';
    const at = text.indexOf('!');
    for (const [encoding, character] of [
      ['utf-8', 6],
      ['utf-16', 3],
      ['utf-32', 2],
    ] as const) {
      expect(toPosition(text, at, encoding)).toEqual({ line: 1, character });
      expect(toOffset(text, { line: 1, character }, encoding)).toBe(at);
      for (const i of [0, 1, 3, 5, 6, 7, 8, 9, 10, 13])
        expect(toOffset(text, toPosition(text, i, encoding), encoding), `${encoding} ${i}`).toBe(i);
    }
    expect(toOffset(text, { line: 1, character: 1 })).toBe(3); // inside the emoji: before it
    expect(toOffset(text, { line: 0, character: 99 })).toBe(1); // past the end of a line
    expect(toOffset(text, { line: 9, character: 0 })).toBe(text.length);
    const offers = (...positionEncodings: string[]) => ({ general: { positionEncodings } });
    expect([
      pickEncoding(undefined),
      pickEncoding(offers('utf-8', 'utf-16')),
      pickEncoding(offers('utf-8', 'utf-16'), 'utf-8'),
      pickEncoding(offers('utf-16'), 'utf-8'),
    ]).toEqual(['utf-16', 'utf-16', 'utf-8', 'utf-16']);
  });

  it('has the same text as the editor after 1,000 random edits', async () => {
    const { Documents, toPosition } = await code('editor-extensions/language-server-in-step');
    const pieces = ['x', 'é', '😀', '\n', '\r\n', 'let a = 1', '', '\r', '漢'];
    for (const encoding of ['utf-8', 'utf-16', 'utf-32']) {
      const next = chance(7);
      const docs = new Documents(encoding);
      let editor = 'one\r\ntwo 😀\nthree';
      docs.open({ uri: 'f', version: 0, text: editor });
      const spot = () => {
        let i = next(editor.length + 1);
        if (/[\udc00-\udfff]/.test(editor[i] ?? '')) i--; // an editor never stops inside a character
        if (editor[i] === '\n' && editor[i - 1] === '\r') i--; // or inside a line end
        return i;
      };
      for (let version = 1; version <= 1000; version++) {
        const contentChanges = range(1 + next(2)).map(() => {
          const [a, b] = [spot(), spot()].sort((x, y) => x - y) as [number, number];
          const to = Math.min(b, a + next(3));
          const end = /[\udc00-\udfff\n]/.test(editor[to] ?? '') ? a : to;
          const change = {
            range: { start: toPosition(editor, a, encoding), end: toPosition(editor, end, encoding) },
            text: pieces[next(pieces.length)]!,
          };
          editor = editor.slice(0, a) + change.text + editor.slice(end);
          return change;
        });
        docs.change({ textDocument: { uri: 'f', version }, contentChanges });
        if (docs.text('f') !== editor) throw new Error(`${encoding}: different after ${version}`);
      }
      expect(editor.length).toBeGreaterThan(200);
    }
  });

  it('drops results for text that has changed', async () => {
    const { Documents } = await code('editor-extensions/language-server-in-step');
    const docs = new Documents();
    docs.open({ uri: 'f', version: 1, text: 'a' });
    const full = (version: number, text: string) =>
      docs.change({ textDocument: { uri: 'f', version }, contentChanges: [{ text }] });
    const check = (meanwhile = () => {}) =>
      docs.check('f', async (text: string) => {
        meanwhile();
        return [text];
      });
    expect(await check()).toEqual({ uri: 'f', version: 1, diagnostics: ['a'] });
    expect(await check(() => full(2, 'b'))).toBeNull();
    expect(await check(() => docs.close('f'))).toBeNull();
    expect(await check()).toBeNull();
    expect(() => full(3, 'c')).toThrow('never opened');
    docs.open({ uri: 'f', version: 5, text: 'x' });
    expect(await check(() => docs.open({ uri: 'f', version: 5, text: 'y' }))).toBeNull(); // closed and opened again
    for (const old of [5, 4]) expect(() => full(old, 'c')).toThrow('came after 5');
    expect(docs.text('f')).toBe('y');
  });
});

describe('browser extensions', () => {
  it('wants a reason and a use for each permission', async () => {
    const { audit, asksFor, newInUpdate } = await code('browser-extensions/each-permission-has-a-reason');
    const manifest = {
      manifest_version: 3,
      permissions: ['storage', 'activeTab'],
      host_permissions: ['https://notes.example/*'],
      optional_permissions: ['bookmarks'],
    };
    const reasons: Record<string, { why: string; seen?: string }> = {
      storage: { why: 'Keeps your notes on this computer.', seen: 'storage.local' },
      activeTab: { why: 'Reads the text you marked, when you click.', seen: 'executeScript' },
      bookmarks: { why: 'Makes a note from a bookmark, if you turn that on.', seen: 'bookmarks.get' },
      'https://notes.example/*': { why: 'Sends notes to your account.' },
    };
    const js = 'storage.local.get(); scripting.executeScript(); bookmarks.get()';
    expect(audit(manifest, reasons, js)).toEqual([]);
    expect(audit(manifest, reasons, js.replace('bookmarks.get()', ''))).toEqual([
      'bookmarks: nothing in the code uses it',
    ]);
    expect(audit(manifest, { ...reasons, bookmarks: { why: 'x' } }, `${js} undefined`)).toEqual([
      'bookmarks: nothing in the code uses it',
    ]);
    expect(audit({ ...manifest, permissions: ['storage', 'activeTab', 'constructor'] }, reasons, js)).toEqual([
      'constructor: no reason written',
    ]);
    expect(audit({ ...manifest, optional_permissions: [] }, reasons, js)).toEqual([
      "bookmarks: a reason, but it isn't asked for any more",
    ]);
    expect(audit({ ...manifest, manifest_version: 2 }, reasons, js)).toHaveLength(1);
    expect(audit(manifest, reasons, `${js}; eval('1')`)).toHaveLength(1);
    expect(audit(manifest, reasons, `${js}; evaluate('1'); retrieval(2)`)).toEqual([]);
    for (const site of ['<all_urls>', '*://*/*', 'https://*/*']) {
      const wide = audit(
        { ...manifest, content_scripts: [{ matches: [site] }] },
        { ...reasons, [site]: { why: 'x' } },
        js,
      );
      expect(wide, site).toEqual([expect.stringContaining('every site')]);
      expect(
        audit(
          { ...manifest, optional_host_permissions: [site] },
          { ...reasons, [site]: { why: 'x', seen: 'storage' } },
          js,
        ),
      ).toEqual([]);
    }
    expect(
      audit(
        { ...manifest, host_permissions: ['https://*.notes.example/*'] },
        { ...reasons, 'https://*.notes.example/*': { why: 'x' } },
        js,
      ),
    ).toHaveLength(1);
    expect(asksFor({}).sites).toEqual([]);
    const more = {
      ...manifest,
      permissions: ['storage', 'activeTab', 'tabs'],
      content_scripts: [{ matches: ['https://b.example/*'] }],
      optional_permissions: ['bookmarks', 'history'],
    };
    expect(newInUpdate(manifest, more)).toEqual(['tabs', 'https://b.example/*']);
    expect(newInUpdate({ host_permissions: ['<all_urls>'] }, more)).toEqual(['storage', 'activeTab', 'tabs']);
    expect(newInUpdate(more, manifest)).toEqual([]);
  });

  const ID = 'abcdefghijklmnop';
  const home = `chrome-extension://${ID}`;
  const senders = {
    own: { id: ID, origin: home, url: `${home}/options.html`, tab: { id: 2 } },
    popup: { id: ID, url: `${home}/popup.html` },
    page: { id: ID, origin: 'https://evil.example', url: `https://evil.example/${home}/`, tab: { id: 1 } },
    lookalike: { id: ID, origin: `${home}x`, tab: { id: 1 } },
    other: { id: 'ponmlkjihgfedcba', origin: home },
    odd: { id: ID },
  };

  it('knows its own pages from a page of the web', async () => {
    const { whoSent } = await code('browser-extensions/a-page-cannot-give-orders');
    const at = { id: ID, home };
    expect(Object.values(senders).map((s) => whoSent(s, at))).toEqual([
      'own',
      'own',
      'content',
      'content',
      'stranger',
      'stranger',
    ]);
    expect(whoSent(undefined, at)).toBe('stranger');
  });

  it('lets a page propose and only its own page accept', async () => {
    const { makeListener, noteActions } = await code('browser-extensions/a-page-cannot-give-orders');
    const disk: Record<string, unknown> = {};
    const store = {
      get: async (keys: string | string[]) =>
        Object.fromEntries(
          [keys]
            .flat()
            .filter((k) => k in disk)
            .map((k) => [k, structuredClone(disk[k])]),
        ),
      set: async (o: object) => void Object.assign(disk, structuredClone(o)),
    };
    let n = 0;
    const logged: string[] = [];
    const make = () =>
      makeListener({ id: ID, home, actions: noteActions(store, () => `n${++n}`), log: (t: string) => logged.push(t) });
    let listener = make();
    const send = (message: unknown, sender: object) =>
      new Promise<{ ok: boolean; error?: string; value?: unknown; open: boolean }>((done) => {
        let open = false;
        let reply: { ok: boolean } | undefined;
        const end = () => reply && done({ ...reply, open });
        open = listener(message, sender, (r: { ok: boolean }) => ((reply = r), queueMicrotask(end)));
      });
    expect(await send({ type: 'note.propose', text: 'buy tea' }, senders.page)).toEqual({
      ok: true,
      value: 'n1',
      open: true,
    });
    expect(await send({ type: 'note.accept', id: 'n1' }, senders.page)).toEqual({
      ok: false,
      error: 'refused',
      open: false,
    });
    for (const s of [senders.other, senders.odd])
      expect(await send({ type: 'note.propose', text: 'x' }, s)).toMatchObject({ error: 'refused' });
    expect(disk.notes).toBeUndefined();
    listener = make(); // the service worker was stopped and started again
    expect(await send({ type: 'note.accept', id: 'n1' }, senders.own)).toMatchObject({ ok: true, value: null });
    expect(disk).toEqual({ proposed: {}, notes: ['buy tea'] });
    expect(await send({ type: 'note.accept', id: 'n1' }, senders.own)).toMatchObject({ error: 'failed' });
    expect(await send({ type: 'note.accept', id: 'toString' }, senders.own)).toMatchObject({ error: 'failed' });
    for (const type of ['constructor', '__proto__', undefined, 7])
      expect(await send({ type }, senders.own)).toMatchObject({ error: 'refused' });
    expect(await send(null, senders.own)).toMatchObject({ error: 'refused' });
    for (const text of [undefined, '  ', 'x'.repeat(5001), { length: 1 }])
      expect(await send({ type: 'note.propose', text }, senders.page)).toEqual({
        ok: false,
        error: 'bad input',
        open: false,
      });
    for (const i of range(51))
      expect((await send({ type: 'note.propose', text: `t${i}` }, senders.page)).ok).toBe(i < 50);
    expect(logged.at(-1)).toBe('note.propose failed: too many are waiting');
    expect(logged.join()).not.toContain('buy tea');
  });
});

describe('MCP servers', () => {
  const VERSION = '2026-07-28';
  const _meta = {
    'io.modelcontextprotocol/protocolVersion': VERSION,
    'io.modelcontextprotocol/clientCapabilities': {},
  };
  const orders = range(300).map((i) => ({ id: i, state: i % 2 ? 'open' : 'paid', note: 'n'.repeat(100) }));
  async function server(log: string[] = []) {
    const m = await code('mcp-servers/refuse-with-a-useful-message');
    let changes = 0;
    const tools = [
      {
        name: 'find_orders',
        description: 'Finds orders by state.',
        annotations: { readOnlyHint: true },
        inputSchema: {
          type: 'object',
          required: ['state'],
          additionalProperties: false,
          properties: {
            state: { type: 'string', enum: ['open', 'paid'] },
            from: { type: 'integer', minimum: 0, maximum: 9999 },
          },
        },
        run: ({ state, from }: { state: string; from?: number }) =>
          m.page(
            orders.filter((o) => o.state === state),
            from,
          ),
      },
      {
        name: 'add_note',
        description: 'Adds a note to an order.',
        annotations: { readOnlyHint: false, destructiveHint: false },
        inputSchema: {
          type: 'object',
          required: ['order', 'text'],
          additionalProperties: false,
          properties: {
            order: { type: 'integer' },
            text: { type: 'string', maxLength: 10 },
            loud: { type: 'boolean' },
          },
        },
        run: async ({ text }: { text: string }) => {
          if (text === 'boom') throw new Error('SELECT secret FROM table');
          return { notes: ++changes };
        },
      },
    ];
    const answer = m.makeServer({ name: 'orders', version: '1.0.0', tools, log: (t: string) => log.push(t) });
    const call = (name: string, args?: unknown) =>
      answer({ method: 'tools/call', params: { name, arguments: args, _meta } });
    return { m, tools, answer, call, changes: () => changes };
  }

  it('tells what is wrong with an input, and does nothing', async () => {
    const { call, changes } = await server();
    const wrong: [unknown, string][] = [
      [{}, 'order is missing. text is missing.'],
      [undefined, 'order is missing. text is missing.'],
      [{ order: '7', text: 'x' }, 'order must be a whole number from -Infinity to Infinity, got "7".'],
      [{ order: 7, text: 5 }, 'text must be a string, got 5.'],
      [{ order: 7, text: '12345678901' }, 'text is longer than 10 characters.'],
      [{ order: 7, text: 'x', txt: 1 }, 'txt is not an input. There are: order, text, loud.'],
      [{ order: 7, text: 'x', constructor: 1 }, 'constructor is not an input.'],
      [{ order: 7, text: 'x', loud: 'yes' }, 'loud must be a boolean, got "yes".'],
      [[7, 'x'], 'the input must be an object.'],
    ];
    for (const [args, says] of wrong) {
      const { result } = await call('add_note', args);
      expect(result).toMatchObject({ isError: true, resultType: 'complete' });
      expect(result.content[0].text, JSON.stringify(args)).toContain(`Nothing was done. `);
      expect(result.content[0].text).toContain(says.replace('.There', '. There'));
    }
    expect(changes()).toBe(0);
    const state = await call('find_orders', { state: 'lost' });
    expect(state.result.content[0].text).toBe('Nothing was done. state must be one of open, paid, got "lost".');
    for (const from of [-1, 10_000, 1.5])
      expect((await call('find_orders', { state: 'open', from })).result.isError).toBe(true);
    for (const from of [0, 9999])
      expect((await call('find_orders', { state: 'open', from })).result.isError).toBe(false);
    expect((await call('add_note', { order: 7, text: '1234567890', loud: true })).result.structuredContent).toEqual({
      notes: 1,
    });
  });

  it('gives long results in pages that leave nothing out', async () => {
    const { call, m } = await server();
    const got: { id: number }[] = [];
    let from: number | null = 0;
    let pages = 0;
    while (from !== null) {
      const { result }: Code = await call('find_orders', { state: 'open', from });
      expect(result.content[0].text.length).toBeLessThan(20_100);
      expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
      got.push(...result.structuredContent.items);
      from = result.structuredContent.next;
      pages++;
    }
    expect(got).toEqual(orders.filter((o) => o.state === 'open'));
    expect(pages).toBe(2);
    expect(m.page(['x'.repeat(50), 'y'], 0, 10)).toMatchObject({ items: ['x'.repeat(50)], next: 1 }); // never stuck
    expect(m.page([], 0)).toEqual({ items: [], total: 0, next: null });
  });

  it('speaks the revision of July 2026 and says so to others', async () => {
    const log: string[] = [];
    const { answer, call, m, tools } = await server(log);
    expect(await answer({ method: 'server/discover', params: { _meta } })).toMatchObject({
      result: {
        resultType: 'complete',
        supportedVersions: [VERSION],
        capabilities: { tools: {} },
        cacheScope: 'private',
        _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'orders' } },
      },
    });
    const { result } = await answer({ method: 'tools/list', params: { _meta } });
    expect(result.tools.map((t: { name: string }) => t.name)).toEqual(['add_note', 'find_orders']);
    expect(result.tools.every((t: object) => !('run' in t) && 'annotations' in t)).toBe(true);
    const old = await answer({ method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } });
    expect(old.error).toMatchObject({ code: -32022, data: { supported: [VERSION], requested: '2025-11-25' } });
    const later = { ..._meta, 'io.modelcontextprotocol/protocolVersion': '2027-01-01' };
    expect((await answer({ method: 'tools/list', params: { _meta: later } })).error.code).toBe(-32022);
    expect((await answer({ method: 'tools/list' })).error.code).toBe(-32602);
    for (const c of [undefined, null, 'x'])
      expect(
        (
          await answer({
            method: 'tools/list',
            params: { _meta: { ..._meta, 'io.modelcontextprotocol/clientCapabilities': c } },
          })
        ).error.code,
      ).toBe(-32602);
    expect((await answer({ method: 'tools/burn', params: { _meta } })).error.code).toBe(-32601);
    expect((await call('constructor', {})).error).toMatchObject({ code: -32602, message: 'Unknown tool: constructor' });
    const failed = await call('add_note', { order: 1, text: 'boom' });
    expect(failed.result.isError).toBe(true);
    expect(JSON.stringify(failed)).not.toContain('SELECT');
    expect(log.join()).toContain('SELECT');
    expect(() => m.makeServer({ name: 'x', version: '1', tools: [{ ...tools[0], annotations: {} }] })).toThrow(
      'only reads',
    );
    expect(() => m.makeServer({ name: 'x', version: '1', tools: [{ ...tools[0], inputSchema: {} }] })).toThrow(
      'unknown inputs',
    );
  });

  it('writes one message per line, and nothing for what was cancelled', async () => {
    const { m } = await server();
    const [input, output] = [new PassThrough(), new PassThrough()];
    const free = new Map<number, (v: object) => void>();
    m.serve(input, output, ({ id }: { id: number }) => new Promise((done) => free.set(id, done)));
    const say = (o: unknown) => input.write(`${typeof o === 'string' ? o : JSON.stringify(o)}\n`);
    for (const id of [1, 2, 3]) say({ jsonrpc: '2.0', id, method: 'x' });
    say({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 2 } });
    say('{ no json');
    say('null');
    say({ jsonrpc: '2.0', method: 'a note without an id' });
    await vi.waitFor(() => expect(free.size).toBe(3));
    for (const id of [3, 2, 1]) free.get(id)!({ result: { id, text: 'a\nb' } });
    await vi.waitFor(() => expect(output.readableLength).toBeGreaterThan(150));
    const lines = (output.read() as Buffer)
      .toString()
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as Code);
    expect(lines.map((l) => l.id ?? l.error.code)).toEqual([-32700, 3, 1]);
    expect(lines.every((l) => l.jsonrpc === '2.0')).toBe(true);
  });

  it('refuses at the gate, in order, before a tool runs', async () => {
    const { makeGate } = await code('mcp-servers/remote-server-behind-a-login');
    const url = 'https://tools.example/mcp';
    let ran = 0;
    const people: Record<string, object> = {
      ada: { user: 'ada', audience: url, scopes: ['notes:read', 'notes:write'], expiresAt: 100 },
      reader: { user: 'bo', audience: url, scopes: ['notes:read'], expiresAt: 100 },
      elsewhere: { user: 'ada', audience: 'https://mail.example', scopes: ['notes:write'], expiresAt: 100 },
      old: { user: 'ada', audience: url, scopes: ['notes:write'], expiresAt: 50 },
    };
    const gate = makeGate({
      url,
      origins: ['https://app.example'],
      scopes: { add: ['notes:read', 'notes:write'] },
      verify: async (t: string) => people[t] ?? null,
      answer: async (_: unknown, user: string) => (ran++, { result: { user } }),
      now: () => 50,
    });
    const body = { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'add', _meta } };
    const headers = {
      authorization: 'Bearer ada',
      'mcp-protocol-version': VERSION,
      'mcp-method': 'tools/call',
      'mcp-name': 'add',
    };
    const go = (h: object = {}, b: unknown = body, method = 'POST') =>
      gate({ method, headers: { ...headers, ...h }, body: b });
    expect(await go()).toEqual({ status: 200, headers: {}, body: { jsonrpc: '2.0', id: 4, result: { user: 'ada' } } });
    expect((await go({ origin: 'https://app.example' })).status).toBe(200);
    expect(ran).toBe(2);
    for (const origin of ['https://evil.example', 'null', '']) expect((await go({ origin })).status).toBe(403);
    expect(await go({}, body, 'GET')).toMatchObject({ status: 405, headers: { allow: 'POST' } });
    const about = 'resource_metadata="https://tools.example/.well-known/oauth-protected-resource/mcp"';
    for (const authorization of [
      undefined,
      'Basic ada',
      'Bearer nobody',
      'Bearer elsewhere',
      'Bearer old',
      'Bearer ada x',
    ])
      expect(await go({ authorization }), String(authorization)).toMatchObject({
        status: 401,
        headers: { 'www-authenticate': `Bearer ${about}` },
      });
    for (const h of ['mcp-name', 'mcp-method', 'mcp-protocol-version'])
      for (const v of [undefined, 'other'])
        expect(await go({ [h]: v })).toMatchObject({ status: 400, body: { id: 4, error: { code: -32020 } } });
    expect((await go({ 'mcp-name': undefined }, { ...body, params: { _meta } })).status).toBe(400);
    expect((await go({}, null)).status).toBe(400);
    const denied = await go({ authorization: 'bearer reader' });
    expect(denied).toMatchObject({
      status: 403,
      headers: { 'www-authenticate': `Bearer error="insufficient_scope", scope="notes:read notes:write", ${about}` },
    });
    expect(ran).toBe(2);
    expect(
      (await go({ authorization: 'Bearer reader', 'mcp-method': 'tools/list' }, { ...body, method: 'tools/list' }))
        .status,
    ).toBe(200);
  });

  it('gives a state only to its owner, on any instance, for a while', async () => {
    const { makeHandles } = await code('mcp-servers/remote-server-behind-a-login');
    let now = 0;
    const store = new Map();
    const [one, two] = [0, 0].map(() => makeHandles({ ttlMs: 1000, now: () => now, store }));
    const basket = one!.open('ada', { items: 1 });
    expect(two!.get('ada', basket)).toEqual({ items: 1 });
    expect(two!.get('bo', basket)).toBeNull();
    expect(two!.get('ada', 'made-up')).toBeNull();
    expect(two!.get('ada', basket)).toEqual({ items: 1 });
    now = 999;
    expect(two!.get('ada', basket)).not.toBeNull();
    now = 1000;
    expect(two!.get('ada', basket)).toBeNull();
    expect(store.size).toBe(0);
    expect(new Set(range(100).map(() => one!.open('ada', 1))).size).toBe(100);
  });
});

describe('publishing', () => {
  /** A tar of the test's own, so the reader isn't tested with its own writer. */
  function tgz(files: Record<string, string>, pax: Record<string, string> = {}) {
    const block = (name: string, data: Buffer, type = '0', prefix = '') => {
      const head = Buffer.alloc(512);
      head.write(name);
      head.write(data.length.toString(8).padStart(11, '0'), 124);
      head.write(type, 156);
      head.write(prefix, 345);
      return Buffer.concat([head, data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
    };
    const parts = Object.entries(files).map(([n, d]) => {
      const [prefix, name] = n.includes('|') ? n.split('|') : ['', n];
      return block(`package/${name}`, Buffer.from(d), '0', prefix);
    });
    for (const [n, d] of Object.entries(pax)) {
      const line = ` path=package/${n}\n`;
      const size = Buffer.byteLength(line);
      parts.push(
        block('PaxHeader', Buffer.from(`${size + String(size + 2).length}${line}`), 'x'),
        block('package/cut', Buffer.from(d)),
      );
    }
    return gzipSync(Buffer.concat([...parts, block('package/dir', Buffer.alloc(0), '5'), Buffer.alloc(1024)]));
  }
  const manifest = {
    name: 'paperclip',
    version: '1.0.0',
    license: 'MIT',
    main: './dist/index.js',
    bin: { clip: 'dist/cli.js' },
    exports: {
      '.': { types: './dist/index.d.ts', default: './dist/index.js' },
      './rules/*': './dist/rules/*.js',
      './hidden': null,
    },
  };
  const good: Record<string, string> = {
    'package.json': JSON.stringify(manifest),
    'README.md': '# Paperclip ü',
    'dist/index.js': 'x'.repeat(512),
    'dist/index.d.ts': '',
    'dist/cli.js': 'y'.repeat(513),
    'dist/rules/a.js': 'z',
  };
  const allow = ['package.json', 'README.md', 'dist/'];

  it('reads the packed file as it is', async () => {
    const { readPackage } = await code('package-publishing/look-inside-the-packed-file');
    const long = `dist/${'long-'.repeat(30)}ü.js`;
    const files = readPackage(tgz(good, { [long]: 'far' })) as Map<string, Buffer>;
    expect([...files.keys()]).toEqual([...Object.keys(good), long]);
    for (const [name, text] of Object.entries(good)) expect(files.get(name)!.toString()).toBe(text);
    expect(files.get(long)!.toString()).toBe('far');
    expect([...(readPackage(tgz({ 'package/deep|a.js': '1' })) as Map<string, Buffer>).keys()]).toEqual([
      'deep/package/a.js',
    ]);
  });

  it('finds what should not be there, and what is missing', async () => {
    const { readPackage, checkPackage } = await code('package-publishing/look-inside-the-packed-file');
    const check = (change: Record<string, string | null> = {}, o = {}) => {
      const files = Object.fromEntries(
        Object.entries({ ...good, ...change }).filter((f): f is [string, string] => f[1] !== null),
      );
      return checkPackage(readPackage(tgz(files)), { allow, ...o }) as string[];
    };
    expect(check()).toEqual([]);
    expect(check({ 'src/index.ts': '' })).toEqual(['src/index.ts: not on the list']);
    expect(check({ 'README.md.bak': '' })).toEqual(['README.md.bak: not on the list']);
    const made: Record<string, string> = {
      'a private key': `-----BEGIN ${'RSA '}PRIVATE KEY-----`,
      'an npm token': `npm_${'a1B2'.repeat(9)}`,
      'a GitHub token': `ghp_${'a1B2'.repeat(9)}`,
      'an AWS key id': `AKIA${'ABCD'.repeat(4)}`,
      'a password in an address': ['postgres:/', 'app:hunter2@db.example/x'].join('/'),
    };
    for (const [what, secret] of Object.entries(made)) {
      const said = check({ 'dist/index.js': `const k = "${secret}";` });
      expect(said).toEqual([`dist/index.js: holds ${what}`]);
      expect(said.join()).not.toContain(secret.slice(5));
    }
    expect(check({ 'dist/index.js': 'see https://docs.example/a:b and npm_config_registry' })).toEqual([]);
    expect(check({ 'dist/index.js': '"sourcesContent"', 'dist/index.js.map': '{"mappings":""}' })).toEqual([]);
    expect(check({ 'dist/index.js.map': '{"sourcesContent":["x"]}' })).toEqual([
      'dist/index.js.map: holds your source code',
    ]);
    expect(check({ 'dist/index.js': null })).toEqual(
      Array(2).fill('./dist/index.js: named in package.json, not in the package'),
    );
    expect(check({ 'dist/rules/a.js': null })).toEqual([
      './dist/rules/*.js: named in package.json, not in the package',
    ]);
    const other = { ...manifest, license: undefined, scripts: { postinstall: 'node x', test: 'y' } };
    expect(check({ 'package.json': JSON.stringify(other) })).toEqual([
      'package.json: no license',
      expect.stringMatching(/^postinstall: npm 12/),
    ]);
    const size = Object.values(good).reduce((n, t) => n + Buffer.byteLength(t), 0);
    expect([check({}, { maxBytes: size }).length, check({}, { maxBytes: size - 1 }).length]).toEqual([0, 1]);
  });

  it('guards the release workflow of the guide', async () => {
    const { auditRelease, sameFile } = await code('package-publishing/nobody-holds-the-publish-key');
    const body = entries.find((e) => e.id.endsWith('nobody-holds-the-publish-key'))!.body;
    const yaml = /^```yaml\n([\s\S]*?)^```$/m
      .exec(body)![1]!
      .replaceAll('COMMIT', '0123456789abcdef0123456789abcdef01234567');
    expect(auditRelease(yaml)).toEqual([]);
    const change = (a: string, b: string) => {
      expect(yaml).toContain(a);
      return auditRelease(yaml.replace(a, b)) as string[];
    };
    expect(change('checkout@0123456789abcdef0123456789abcdef01234567', 'checkout@v6')).toEqual([
      'actions/checkout@v6: pin it to a full commit',
    ]);
    expect(change('permissions: {}', 'permissions:\n  id-token: write').join()).toContain('every job');
    expect(change('permissions: {}\n', '').join()).toContain('no permissions line');
    expect(change('    environment: release\n', '')).toEqual(['the job that can publish has no protected environment']);
    expect(change('npm stage publish', 'npm publish')).toEqual([expect.stringContaining('publishes at once')]);
    expect(change('      - run: npm stage', '      - run: npm ci\n      - run: npm stage')).toEqual([
      expect.stringContaining('runs project code'),
    ]);
    expect(change('contents: read', 'id-token: write')).toEqual(expect.arrayContaining(['2 jobs can publish, not 1']));
    expect(change('id-token: write', 'contents: read')).toEqual(['0 jobs can publish, not 1']);
    for (const cache of ['node-version: 24, cache: npm', 'node-version: 24,cache: npm'])
      expect(change('node-version: 24', cache)).toEqual([expect.stringContaining('cache')]);
    expect(change("tags: ['v*']", "tags: ['v*']\n  pull_request_target:")).toEqual(['strangers can start it']);
    expect(change('npm test', 'npm test # NPM_TOKEN')).toEqual([]);
    expect(change('- run: npm test', '- run: npm test\n        env: { NODE_AUTH_TOKEN: x }')).toEqual([
      'a stored token is used',
    ]);
    expect([sameFile(Buffer.from('ab'), Buffer.from('ab')), sameFile(Buffer.from('ab'), Buffer.from('abc'))]).toEqual([
      true,
      false,
    ]);
  });
});

describe('documentation', () => {
  const F = '```';
  it('runs the samples of a page and compares what they print', async () => {
    const { checkPage, runNode, samples } = await code('documentation/samples-that-run');
    const run = (js: string) => runNode(js, temp);
    const page = `# Clips\n\n${F}js\nimport path from 'node:path';\nconsole.log(path.posix.join('a', 'b')); // => a/b\nconsole.log('ü');\n// => ü\n${F}\n\n${F}sh\nnpm install\n${F}\n\n${F}js no-run: needs a paid account\nboom()\n${F}\n`;
    expect(checkPage(page, run)).toEqual({ ran: 1, say: [] });
    expect(checkPage(page.replaceAll('\n', '\r\n'), run)).toEqual({ ran: 1, say: [] });
    expect(checkPage(page.replace('=> a/b', '=> a-b'), run).say).toEqual([
      'line 3: prints ["a/b","ü"], the page says ["a-b","ü"]',
    ]);
    expect(checkPage(page.replace("'a'", 'missing'), run).say).toEqual([
      'line 3: fails: ReferenceError: missing is not defined',
    ]);
    expect(checkPage(page.replace(': needs a paid account', ''), run).say).toEqual(["line 14: say why it can't run"]);
    expect(checkPage(`${F}\nx\n${F}\n`, run)).toEqual({ ran: 0, say: ['line 1: name the language'] });
    expect(checkPage(`${F}js\nconsole.log(1) // => 1\n`, run).say).toEqual(['line 1: the block never ends']);
    // A longer fence can hold a shorter one.
    expect(samples(`${F}\`md\n${F}js\n1\n${F}\n${F}\`\n`)).toEqual([
      { lang: 'md', note: '', line: 1, ticks: 4, code: `${F}js\n1\n${F}\n` },
    ]);
    process.env.MADE_UP_KEY = 'secret';
    expect(run('console.log(process.env.MADE_UP_KEY)').out).toBe('undefined\n');
    delete process.env.MADE_UP_KEY;
  });

  it('finds public names nobody wrote about', async () => {
    const { referenceGaps } = await code('documentation/samples-that-run');
    expect(
      referenceGaps(
        ['open', 'Clip.close', 'shut'],
        '# Reference\n## `open`(path)\n### Clip.close\n#### gone\n##### deep\n',
      ),
    ).toEqual({ missing: ['shut'], gone: ['gone'] });
  });
});

describe('cross-platform', () => {
  it('knows the names one of the three systems refuses', async () => {
    const { nameProblem } = await code('cross-platform/names-that-work-everywhere');
    const fine = [
      'a',
      '.gitignore',
      'my file ü.txt',
      'console.txt',
      'com10',
      'com',
      'null',
      'auxiliary',
      'a.con',
      '漢字',
      'x'.repeat(255),
    ];
    expect(fine.filter((n) => nameProblem(n))).toEqual([]);
    const bad = [
      '',
      '.',
      '..',
      'a/b',
      'a\\b',
      'c:',
      'a?',
      'a*',
      '"a"',
      '<a>',
      'a|b',
      'a\u0000',
      'a\n',
      'a.',
      'a ',
      'CON',
      'nul.txt',
      'Com1',
      'lpt9.tar.gz',
      'com\u00b9',
      'aux .txt',
      'x'.repeat(256),
      'ü'.repeat(128),
      'a\ud83d',
    ];
    expect(bad.filter((n) => !nameProblem(n))).toEqual([]);
  });

  it('finds files that are one on another disk, and stays in its folder', async () => {
    const { collisions, inside } = await code('cross-platform/names-that-work-everywhere');
    expect(collisions(['a/B.js', 'a/b.js', 'c', 'é', 'e\u0301', 'd', 'd'])).toEqual([
      ['a/B.js', 'a/b.js'],
      ['é', 'e\u0301'],
    ]);
    expect(inside('/srv/x', 'a b/ü.txt', path.posix)).toBe('/srv/x/a b/ü.txt');
    const win = path.win32.join('Q:', 'x');
    expect(inside(win, 'a/b.txt', path.win32)).toBe(path.win32.join(win, 'a', 'b.txt'));
    for (const p of ['../x', 'a/../../x', '/etc/x', 'a//b', '', 'Q:/x', '..\\x', '\\\\server\\x', 'a/con'])
      for (const sys of [path.posix, path.win32]) expect(() => inside('/srv/x', p, sys), p).toThrow(`"${p}"`);
  });

  it('writes text back as it was', async () => {
    const { readText, writeText } = await code('cross-platform/names-that-work-everywhere');
    for (const text of ['a\nb\n', 'a\r\nb\r\n', '\ufeffa\r\nü', '\ufeff', '', 'one line 😀', 'a\rb\n']) {
      const bytes = Buffer.from(text);
      expect(writeText(readText(bytes)).equals(bytes), JSON.stringify(text)).toBe(true);
    }
    const file = readText(Buffer.from('\ufeffone\r\ntwo\r\n'));
    expect(file).toEqual({ text: 'one\ntwo\n', bom: true, eol: '\r\n' });
    expect(writeText({ ...file, text: file.text.replace('two', '2') }).toString()).toBe('\ufeffone\r\n2\r\n');
    expect(readText(Buffer.from('a\r\nb\nc\r\n')).eol).toBe('\r\n');
    expect(() => readText(Buffer.from([0x66, 0xfc, 0x72]))).toThrow(); // Windows-1252
  });

  it('passes every argument on as it is', async () => {
    const { run, RunError } = await code('cross-platform/run-programs-without-a-shell');
    const show = path.join(temp, 'show args.mjs');
    writeFileSync(show, 'process.stdout.write(JSON.stringify(process.argv.slice(2)))');
    const args = [
      'a b',
      '"q"',
      '$HOME',
      '%PATH%',
      '; echo x',
      'ü 😀',
      '',
      'x:\\dir\\',
      "it's",
      '`id`',
      '$(id)',
      '&& dir',
      '| more',
      '^',
      'a\nb',
      '\\"',
      '*',
    ];
    const { code: exit, out } = await run(process.execPath, [show, ...args], { cwd: temp });
    expect([exit, JSON.parse(out)]).toEqual([0, args]);
    for (const bad of [['a\0b'], [7], [undefined]]) await expect(run(process.execPath, bad)).rejects.toThrow(RunError);
    for (const p of ['npm.cmd', 'x.BAT']) await expect(run(p)).rejects.toThrow('needs a shell');
    await expect(run('no-such-program-7')).rejects.toThrow('no-such-program-7 was not found');
    await expect(run(process.execPath, ['-v'], { cwd: path.join(temp, 'nowhere') })).rejects.toThrow("isn't there");
  });

  it('gives the exit code, whole letters and stdin, and stops what takes too long', async () => {
    const { run } = await code('cross-platform/run-programs-without-a-shell');
    const js = (text: string, o = {}) => run(process.execPath, ['-e', text], o);
    expect(await js('console.error("no"); process.exitCode = 3')).toEqual({ code: 3, out: '', err: 'no\n' });
    expect((await js('process.stdin.pipe(process.stdout)', { input: 'ü'.repeat(200_001) })).out).toBe(
      'ü'.repeat(200_001),
    );
    const halves =
      'const b = Buffer.from("ü"); process.stdout.write(b.subarray(0, 1)); setTimeout(() => process.stdout.write(b.subarray(1)), 60)';
    expect((await js(halves)).out).toBe('ü');
    expect((await js('process.exit(0)', { input: 'x'.repeat(1e6) })).code).toBe(0); // it never read its input
    await expect(js('setInterval(() => {}, 1000)', { timeoutInMs: 300 })).rejects.toThrow('longer than 300 ms');
    await expect(js('for (;;) process.stdout.write("x".repeat(1000))', { maxChars: 5000 })).rejects.toThrow('too much');
    // A child of the child holds the output open: the caller still gets an answer in time.
    const began = Date.now();
    const nested = `require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 4000)'], { stdio: 'inherit' }); setInterval(() => {}, 1000)`;
    await expect(js(nested, { timeoutInMs: 500 })).rejects.toThrow('longer than');
    expect(Date.now() - began).toBeLessThan(3000);
  });

  it('runs a tool of npm with the Node that is already there', async () => {
    const { run, nodeTool } = await code('cross-platform/run-programs-without-a-shell');
    const folder = path.join(ROOT, 'node_modules/typescript');
    const manifest = JSON.parse(readFileSync(path.join(folder, 'package.json'), 'utf8')) as { version: string };
    const [node, script] = nodeTool(folder, manifest, 'tsc');
    expect((await run(node, [script, '--version'])).out).toContain(manifest.version);
    expect(nodeTool('f', { name: '@demo/clip', bin: 'c.js' }, 'clip')).toEqual([
      process.execPath,
      path.join('f', 'c.js'),
    ]);
    expect(() => nodeTool('f', { name: 'x', bin: {} }, 'toString')).toThrow('no command toString');
    expect(() => nodeTool('f', { name: 'x' }, 'x')).toThrow('no command x');
  });
});

describe('builds', () => {
  it('runs a step only when something changed, and says what', async () => {
    const { step } = await code('build-automation/second-run-does-nothing');
    const root = mkdtempSync(path.join(temp, 'build '));
    const at = (f: string) => path.join(root, f);
    const [read, write] = [
      (f: string) => readFileSync(at(f), 'utf8'),
      (f: string, t: string) => writeFileSync(at(f), t),
    ];
    write('a.txt', 'a');
    write('b.txt', 'b');
    let runs = 0;
    const place = { root, state: at('state'), environment: { MODE: 'x' } as Record<string, string> };
    const base = {
      name: 'join',
      inputs: ['a.txt', 'b.txt'],
      outputs: ['out.txt'],
      tool: 'join 1.0.0',
      env: ['MODE'],
      work: async () => (runs++, write('out.txt', read('a.txt') + read('b.txt'))),
    };
    const go = (o = {}, p = {}) => step({ ...base, ...o }, { ...place, ...p });
    const rest = { did: 'up to date', why: '' };
    expect(await go()).toEqual({ did: 'ran', why: 'first run' });
    expect(await go()).toEqual(rest);
    expect(await go({ inputs: ['b.txt', 'a.txt'] })).toEqual(rest); // the order says nothing
    const two = { name: 'two', env: ['MODE', 'A'] };
    await go(two);
    expect(await go({ ...two, env: ['A', 'MODE'] })).toEqual(rest);
    rmSync(path.join(place.state, 'two.json'));
    utimesSync(at('a.txt'), new Date(0), new Date(0));
    expect(await go({}, { environment: { MODE: 'x', OTHER: '1' } })).toEqual(rest); // neither do dates or other values
    write('b.txt', 'B');
    expect(await go()).toEqual({ did: 'ran', why: 'b.txt changed' });
    expect(read('out.txt')).toBe('aB');
    const settings = { did: 'ran', why: 'the tool, options or environment changed' };
    expect(await go({ tool: 'join 1.0.1' })).toEqual(settings);
    expect(await go()).toEqual(settings);
    expect(await go({ options: { minify: true } })).toEqual(settings);
    await go();
    expect(await go({}, { environment: {} })).toEqual(settings);
    expect(await go({}, { environment: { MODE: '' } })).toEqual(settings); // empty isn't absent
    await go();
    expect(await go({ inputs: ['a.txt'] })).toEqual({ did: 'ran', why: 'b.txt changed' });
    await go();
    write('out.txt', 'edited by hand');
    expect(await go()).toEqual({ did: 'ran', why: 'out.txt was changed or deleted' });
    rmSync(at('out.txt'));
    expect((await go()).why).toBe('out.txt was changed or deleted');
    for (const broken of ['{ cut o', '{}', '{"key":{}}']) {
      writeFileSync(path.join(place.state, 'join.json'), broken);
      expect((await go()).why).toBe('first run');
    }
    const before = runs;
    expect(await go()).toEqual(rest);
    expect(runs).toBe(before);
    expect(readdirSync(place.state)).toEqual(['join.json']); // no drafts left behind
  });

  it('remembers nothing it is not sure of', async () => {
    const { step } = await code('build-automation/second-run-does-nothing');
    const root = mkdtempSync(path.join(temp, 'unsure '));
    const at = (f: string) => path.join(root, f);
    writeFileSync(at('a.txt'), '1');
    const place = { root, state: at('state') };
    const make = (work: () => void) =>
      step({ name: 's', inputs: ['a.txt'], outputs: ['out'], tool: 't', work: async () => work() }, place);
    const good = () => writeFileSync(at('out'), 'x');
    await make(good);
    writeFileSync(at('a.txt'), '2');
    await expect(
      make(() => {
        throw new Error('stopped');
      }),
    ).rejects.toThrow('stopped');
    writeFileSync(at('a.txt'), '1'); // back to the state it knew: the files may be half done all the same
    expect((await make(good)).did).toBe('ran');
    writeFileSync(at('a.txt'), '3');
    expect(await make(() => (good(), writeFileSync(at('a.txt'), '4')))).toMatchObject({
      did: 'ran',
      note: 'an input changed meanwhile',
    });
    expect((await make(good)).did).toBe('ran');
    expect((await make(good)).did).toBe('up to date');
    rmSync(at('out'));
    await expect(make(() => {})).rejects.toThrow('did not make out');
    rmSync(at('a.txt'));
    await expect(make(good)).rejects.toThrow('the input a.txt is not there');
  });

  const files = [
    { path: 'b.txt', data: 'bee' },
    { path: 'a/ü.txt', data: 'x'.repeat(512) },
    { path: 'Z', data: '' },
    { path: 'run.sh', data: '#!/bin/sh\n', executable: true },
  ];
  it('writes the same archive whatever the order, and other tools can read it', async () => {
    const { archive, pack } = await code('build-automation/same-commit-same-bytes');
    const tar = archive(files, 1_767_052_800) as Buffer;
    expect(archive([...files].reverse(), 1_767_052_800).equals(tar)).toBe(true);
    expect(tar.length % 512).toBe(0);
    const heads = ['Z', 'a/ü.txt', 'b.txt', 'run.sh'].map((n) => tar.indexOf(`${n}\0`));
    expect(heads).toEqual([...heads].sort((a, b) => a - b));
    expect(heads.every((h) => h % 512 === 0)).toBe(true);
    expect(heads.map((h) => tar.toString('latin1', h + 100, h + 107))).toEqual([
      '0000644',
      '0000644',
      '0000644',
      '0000755',
    ]);
    expect(tar.toString('latin1', 257, 265)).toBe('ustar\x0000');
    // The checksum as the format defines it: the sum of the header with spaces in its own place.
    for (const h of heads) {
      const head = Buffer.from(tar.subarray(h, h + 512));
      const says = parseInt(head.toString('latin1', 148, 154), 8);
      head.fill(' ', 148, 156);
      expect(head.reduce((a, b) => a + b, 0)).toBe(says);
      expect(parseInt(head.toString('latin1', 136, 147), 8)).toBe(1_767_052_800);
      expect([head.toString('latin1', 108, 115), head.toString('latin1', 116, 123)]).toEqual(['0000000', '0000000']);
    }
    const { readPackage } = await code('package-publishing/look-inside-the-packed-file');
    const back = readPackage(pack(tar)) as Map<string, Buffer>;
    expect([...back].map(([n, d]) => [n, d.toString()])).toEqual([
      ['Z', ''],
      ['a/ü.txt', 'x'.repeat(512)],
      ['b.txt', 'bee'],
      ['run.sh', '#!/bin/sh\n'],
    ]);
    const gz = pack(tar) as Buffer;
    expect([...gz.subarray(0, 10)]).toEqual([31, 139, 8, 0, 0, 0, 0, 0, gz[8], 255]);
    expect(gunzipSync(gz).equals(tar)).toBe(true);
    for (const p of ['../x', '/x', 'a\\b', 'a/../b', 'x'.repeat(101)])
      expect(() => archive([{ path: p, data: '' }], 0), p).toThrow("can't go into");
    expect(archive([{ path: 'x'.repeat(100), data: '' }], 0)).toHaveLength(1536);
    expect(() => archive([files[0], files[0]], 0)).toThrow('there twice');
  });

  it('takes the time from outside and finds the first difference', async () => {
    const { buildTime, firstDifference } = await code('build-automation/same-commit-same-bytes');
    expect(buildTime({ SOURCE_DATE_EPOCH: '1767052800' })).toBe(1_767_052_800);
    expect(() => buildTime({})).toThrow('git log -1');
    for (const v of ['', '1.5', '-1', 'now', '1e9'])
      expect(() => buildTime({ SOURCE_DATE_EPOCH: v }), v).toThrow('whole seconds');
    const diff = (a: string, b: string) => firstDifference(Buffer.from(a), Buffer.from(b), 4);
    expect(diff('same', 'same')).toBeNull();
    expect(diff('built 2026\n', 'built 2027\n')).toEqual({ at: 9, a: ' 2026.', b: ' 2027.' });
    expect(diff('abc', 'abcd')).toEqual({ at: 3, a: 'abc', b: 'abcd' });
    expect(diff('abcd', 'abc')).toMatchObject({ at: 3 });
  });
});

describe('telemetry', () => {
  const event = { command: 'build', result: 'ok', time: 'under 1 s' };
  async function app(env: Record<string, string> = {}, choice?: object) {
    const m = await code('telemetry-consent/nothing-before-a-yes');
    const sent: string[] = [];
    const disk: { choice?: unknown; waiting?: unknown[] } = choice ? { choice } : {};
    const net = { up: true, during: () => {} };
    const send = async (text: string) => {
      sent.push(text);
      net.during();
      if (!net.up) throw new Error('offline');
    };
    return { m, sent, disk, net, t: m.makeTelemetry({ disk, send, env, today: () => '2026-12-30' }) };
  }

  it('keeps and sends nothing without a yes', async () => {
    const yes = { answer: 'yes', list: 2, day: '2026-12-01' };
    const cases: [Record<string, string>, object | undefined, string][] = [
      [{}, undefined, 'nobody was asked yet'],
      [{}, { ...yes, answer: 'no' }, 'you said no'],
      [{}, { ...yes, list: 1 }, 'the list changed since you said yes'],
      [{ DO_NOT_TRACK: '1' }, yes, 'switched off in the environment'],
      [{ PAPERCLIP_NO_TELEMETRY: 'true' }, yes, 'switched off in the environment'],
      [{ CI: 'true' }, yes, 'a build server has nobody to ask'],
    ];
    for (const [env, choice, why] of cases) {
      const { t, disk, sent } = await app(env, choice);
      expect(t.state()).toEqual({ yes: false, why });
      t.record('command_run', event);
      expect(disk.waiting).toBeUndefined();
      disk.waiting = [{ event: 'left over' }];
      expect(await t.flush()).toBe('not allowed');
      expect([disk.waiting, sent]).toEqual([[], []]);
    }
    for (const off of ['0', '', 'False']) expect((await app({ DO_NOT_TRACK: off }, yes)).t.state().yes).toBe(true);
  });

  it('sends exactly what the preview shows, and forgets it on a no', async () => {
    const { t, disk, sent, net } = await app();
    t.decide('yes');
    expect(disk.choice).toEqual({ answer: 'yes', list: 2, day: '2026-12-30' });
    expect(await t.flush()).toBe('nothing to send');
    t.record('command_run', event);
    const shown = t.preview();
    expect(JSON.parse(shown)).toEqual({ list: 2, events: [{ event: 'command_run', ...event }] });
    net.up = false;
    expect(await t.flush()).toBe('not sent');
    expect(disk.waiting).toHaveLength(1);
    net.up = true;
    net.during = () => t.record('setting_used', { setting: 'cache' }); // one more while it is on its way
    expect(await t.flush()).toBe('sent');
    expect(sent).toEqual([shown, shown]);
    expect(JSON.parse(t.preview()).events).toEqual([{ event: 'setting_used', setting: 'cache' }]);
    net.during = () => {};
    t.decide('no');
    expect([disk.waiting, await t.flush(), sent.length]).toEqual([[], 'not allowed', 2]);
    disk.waiting = [{ event: 'from an older list' }];
    t.decide('yes');
    expect(disk.waiting).toEqual([]);
    for (const i of range(120)) t.record('setting_used', { setting: i < 119 ? 'cache' : 'watch' });
    expect(disk.waiting).toHaveLength(100);
    expect(JSON.parse(t.preview()).events.at(-1)).toEqual({ event: 'setting_used', setting: 'watch' });
    expect(() => t.decide('maybe')).toThrow('yes or no');
  });

  /** A disk that keeps text, so nothing can rely on an object being the same one, and a send that ends when told to. */
  async function pending(max = 100) {
    const { makeTelemetry } = await code('telemetry-consent/nothing-before-a-yes');
    const kept: Record<string, string> = {};
    const disk = new Proxy({} as Record<string, unknown>, {
      get: (_, key: string) => (key in kept ? JSON.parse(kept[key]!) : undefined),
      set: (_, key: string, value) => ((kept[key] = JSON.stringify(value)), true),
    });
    const sends: { settings: string[]; ok: () => void; fail: () => void }[] = [];
    const send = (text: string) =>
      new Promise<void>((ok, stop) =>
        sends.push({ settings: settings(text), ok, fail: () => stop(new Error('offline')) }),
      );
    const settings = (text: string) =>
      (JSON.parse(text) as { events: { setting: string }[] }).events.map((e) => e.setting);
    const make = () => makeTelemetry({ disk, send, env: {}, max });
    const t = make();
    t.decide('yes');
    const use = (setting: string) => t.record('setting_used', { setting });
    return { t, make, sends, use, waiting: () => settings(t.preview()) };
  }

  it('loses no event that came in while older ones were pushed out during a send', async () => {
    const one = await pending(1);
    one.use('watch');
    const flush = one.t.flush();
    one.use('cache');
    expect(one.waiting()).toEqual(['cache']);
    one.sends[0]!.ok();
    expect(await flush).toBe('sent');
    expect(one.sends[0]!.settings).toEqual(['watch']);
    expect(one.waiting()).toEqual(['cache']);

    const three = await pending(3); // only part of what was sent is pushed out
    for (const s of ['watch', 'watch', 'watch']) three.use(s);
    const second = three.t.flush();
    for (const s of ['cache', 'watch']) three.use(s);
    three.sends[0]!.ok();
    await second;
    expect(three.waiting()).toEqual(['cache', 'watch']);
    const third = three.t.flush();
    three.sends[1]!.ok();
    expect(await third).toBe('sent');
    expect([three.sends[1]!.settings, three.waiting()]).toEqual([['cache', 'watch'], []]);
  });

  it('sends a batch once when two ask at the same time', async () => {
    const { t, sends, use, waiting } = await pending();
    use('watch');
    const both = [t.flush(), t.flush()];
    use('cache');
    both.push(t.flush());
    expect(sends.map((s) => s.settings)).toEqual([['watch']]);
    sends[0]!.ok();
    expect(await Promise.all(both)).toEqual(['sent', 'sent', 'sent']);
    expect(waiting()).toEqual(['cache']);
    const next = t.flush(); // the way is free again
    expect(sends[1]!.settings).toEqual(['cache']);
    sends[1]!.ok();
    expect([await next, await t.flush(), sends.length]).toEqual(['sent', 'nothing to send', 2]);
  });

  it('keeps everything when a send fails, and can try again', async () => {
    const { t, sends, use, waiting } = await pending(2);
    use('watch');
    const both = [t.flush(), t.flush()];
    use('cache');
    sends[0]!.fail();
    expect(await Promise.all(both)).toEqual(['not sent', 'not sent']);
    expect(waiting()).toEqual(['watch', 'cache']);
    const again = t.flush();
    expect(sends[1]!.settings).toEqual(['watch', 'cache']);
    use('cache'); // pushes "watch" out while it is on its way
    sends[1]!.fail();
    expect(await again).toBe('not sent');
    expect(waiting()).toEqual(['cache', 'cache']);
  });

  it('lets an old send end without touching what a new yes collected', async () => {
    for (const end of ['ok', 'fail'] as const) {
      const { t, sends, use, waiting } = await pending();
      use('watch');
      use('watch');
      const old = t.flush();
      t.decide('no');
      expect([waiting(), await t.flush(), sends.length]).toEqual([[], 'not allowed', 1]);
      t.decide('yes');
      use('cache');
      const fresh = t.flush(); // doesn't wait for the old one
      expect(sends.map((s) => s.settings)).toEqual([['watch', 'watch'], ['cache']]);
      sends[0]![end]();
      expect(await old).toBe(end === 'ok' ? 'sent' : 'not sent');
      expect(waiting()).toEqual(['cache']);
      const same = t.flush(); // the end of the old one didn't open the way for a second send
      expect(sends).toHaveLength(2);
      sends[1]!.ok();
      expect([await fresh, await same, waiting()]).toEqual(['sent', 'sent', []]);
    }
    // The same when the answer is given in another process, as with a command line tool.
    const { t, make, sends, use, waiting } = await pending();
    use('watch');
    const old = t.flush();
    const other = make();
    other.decide('no');
    other.decide('yes');
    other.record('setting_used', { setting: 'cache' });
    sends[0]!.ok();
    await old;
    expect(waiting()).toEqual(['cache']);
  });

  it('refuses what is not on the list, even when it is off', async () => {
    const { t } = await app();
    expect(() => t.record('file_opened', {})).toThrow('file_opened is not on the list');
    expect(() => t.record('constructor', {})).toThrow('not on the list');
    expect(() => t.record('command_run', { ...event, path: 'x' })).toThrow('path is not on the list');
    expect(() => t.record('command_run', { ...event, command: 'my-secret-project' })).toThrow('command has a value');
    expect(() => t.record('command_run', { command: 'build', result: 'ok' })).toThrow('time has a value');
  });

  it('asks a person at a keyboard, and never again after a no', async () => {
    const { m } = await app();
    const no = { answer: 'no', list: 1 };
    const yes = { answer: 'yes', list: 2 };
    expect([m.shouldAsk(undefined, {}, true), m.shouldAsk({ ...yes, list: 1 }, {}, true)]).toEqual([true, true]);
    expect([
      m.shouldAsk(undefined, {}, false),
      m.shouldAsk(undefined, { CI: '1' }, true),
      m.shouldAsk(undefined, { DO_NOT_TRACK: '1' }, true),
      m.shouldAsk(no, {}, true),
      m.shouldAsk(yes, {}, true),
    ]).toEqual(Array(5).fill(false));
  });
});

it('ran the code of every guide', () => {
  expect([...used].sort()).toEqual(entries.map((e) => e.id).sort());
  expect(statSync(path.join(PACKS, 'tools-depth.json')).size).toBeLessThan(200_000);
});
