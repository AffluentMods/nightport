// The guides of 1.9 on AI (electron/knowledge/packs/ai-19.json). Each JavaScript example is taken out of the guide as it
// is written there and run here, so "tested" is about the very text a chat reads. No model is started and nothing is
// paid: servers, judges and assistants are stand-ins. Keys, signatures, files and git are real.
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { bundledKnowledge } from '../../../electron/knowledge/catalog';
import { searchKnowledge } from '../../../electron/knowledge/retrieve';
import { checkEntry } from '../../../electron/knowledge/schema';

const ROOT = path.join(import.meta.dirname, '../../..');
const PACKS = path.join(ROOT, 'electron/knowledge/packs');
const LAB = path.join(ROOT, 'tests/qa/kn19-ai');

// The everyday words of these guides, for as long as they aren't in asked.ts. The public source has no tests/qa.
vi.mock('../../../electron/knowledge/asked', async (original) => {
  const { ASKED } = await original<{ ASKED: Record<string, string> }>();
  const file = path.join(import.meta.dirname, '../../qa/kn19-ai/asked.json');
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
const entries = readPack('ai-19.json');

// The examples are plain JavaScript, so their functions come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = any;
const used = new Set<string>();
const jsOf = (e: Entry) => [...e.body.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).join('\n');
async function code(id: string): Promise<Record<string, Code>> {
  const entry = entries.find((e) => e.id === `ai/${id}`);
  if (!entry) throw new Error(`no guide ${id}`);
  used.add(entry.id);
  const text = Buffer.from(jsOf(entry)).toString('base64');
  return (await import(/* @vite-ignore */ `data:text/javascript;base64,${text}`)) as Record<string, Code>;
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
/** A seeded random source of the test's own, 0 to 1. */
function chance(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s >>> 8) / 2 ** 24;
  };
}
// A folder with a space and a letter outside ASCII, since that is what breaks tools.
const temp = mkdtempSync(path.join(tmpdir(), 'ai 19 ü '));
const servers: Server[] = [];
afterAll(() => {
  for (const s of servers) {
    s.closeAllConnections();
    s.close();
  }
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
});

describe('the pack', () => {
  it('has twelve guides in the agreed format', () => {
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
      if (heads.length > 6 || (heads[5] && !heads[5].includes('read 2026-12-31'))) say(`parts ${heads}`);
      const part = (name: string) => e.body.split(`\n## ${name}\n`)[1]?.split('\n## ')[0] ?? '';
      if ((part('Failure modes').match(/^- /gm) ?? []).length < 4) say('too few failure modes');
      const checks = part('Checks').match(/^- .*$/gm) ?? [];
      if (!checks.at(-1)?.includes('tests/unit/knowledge/ai-19.test.ts')) say('proof');
      if (checks.length < 4) say('too few checks');
      for (const c of checks.slice(0, -1))
        if (!/\d/.test(c) && !c.startsWith('- Not tried')) say(`a check without a number: ${c}`);
      if (!e.body.includes('Not tried here: ')) say('does not say what was not tried');
      // The one on local models took a second guide in.
      if (e.body.length > (e.id === 'ai/local-inference/pick-for-your-hardware' ? 8000 : 7000))
        say(`${e.body.length} characters`);
      if (e.evidence !== 'tested') say('evidence');
      const words = [e.title, e.summary, e.when, e.body, ...e.keywords, ...e.sources].join('\n');
      if (/[\u2013\u2014]/.test(words)) say('a long dash');
      if (/\b[A-Z]:[\\/]|\/home\/|\/Users\//.test(words)) say('a path');
    }
    expect(bad).toEqual([]);
    expect(new Set(entries.map((e) => e.id)).size).toBe(12);
  });

  it('names only guides that are there', () => {
    const ids = new Set(bundledKnowledge().entries.keys());
    const named = entries.flatMap((e) =>
      [...e.body.matchAll(/\bai\/[a-z-]+\/[a-z-]+/g)].map((m) => [e.id, m[0]] as const),
    );
    expect(named.length).toBeGreaterThan(8);
    expect(named.filter(([, to]) => !ids.has(to))).toEqual([]);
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
      .filter((f) => f.endsWith('.json') && f !== 'ai-19.json')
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
    searchKnowledge(bundledKnowledge(), { query }, { allowRoblox: false, workspaces: ['ai'] }, new Date());
  const words = existsSync(LAB)
    ? (JSON.parse(readFileSync(path.join(LAB, 'asked.json'), 'utf8')) as Record<string, string>)
    : {};

  it('has 45 to 70 plain words for each guide, each once', () => {
    expect(Object.keys(words).sort()).toEqual(entries.map((e) => e.id).sort());
    for (const [id, line] of Object.entries(words)) {
      const list = line.split(' ');
      expect(new Set(list).size, id).toBe(list.length);
      expect(list.length, id).toBeGreaterThanOrEqual(45);
      // A guide that took another one in has the words of both.
      expect(list.length, id).toBeLessThanOrEqual(id === 'ai/local-inference/pick-for-your-hardware' ? 100 : 70);
      expect(line, id).toMatch(/^[a-z0-9 ]+$/);
    }
  });

  it('puts each guide first for its own title', () => {
    for (const e of entries) expect(ask(e.title).hits[0]?.id, e.title).toBe(e.id);
  });

  // Written after the words of the guides, and the words weren't changed for them.
  const OWN = [
    ['what model can I run on a 12 gb card', 'local-inference/pick-for-your-hardware'],
    ['ollama says connection refused, what now', 'local-inference/serve-and-read-the-signs'],
    ['is the q4 version dumber than the original', 'local-inference/judge-a-smaller-copy'],
    ['how do agents of two companies prove who they are to each other', 'agent-identity/between-two-companies'],
    ['does the source really say what each sentence claims', 'retrieval/check-claim-by-claim'],
    ['my agent keeps picking the wrong tool', 'tool-design/names-errors-retries-size'],
    ['agent works all night and says it is done but it is not', 'long-tasks/plan-prove-notice-stuck'],
    ['two agents overwrite each other in the same repo', 'parallel-agents/owners-merge-review'],
    ['the assistant remembers something that is no longer true', 'agent-memory/save-little-check-before-use'],
    ['how do I test if a mail can trick my assistant', 'safety-injection/attack-tests'],
    ['voice assistant cuts me off when I pause', 'speech/listen-and-take-turns'],
    ['the model misreads small print on a scanned invoice', 'image-document-input/size-cost-and-doubt'],
  ] as const;
  it('puts each guide first for a plain question of its own', () => {
    expect(OWN.map(([, id]) => `ai/${id}`).sort()).toEqual(entries.map((e) => e.id).sort());
    const missed = OWN.filter(([q, id]) => ask(q).hits[0]?.id !== `ai/${id}`).map(
      ([q]) => `${q}: ${ask(q).hits.map((h) => h.id)}`,
    );
    expect(missed).toEqual([]);
  });

  // Questions that belong to the guides that were there before. None of the new ones may take the first place.
  const NEIGHBOURS = [
    ['is the new prompt better or just lucky', 'evaluation/compare-two-versions'],
    ['my agent runs forever and burns money', 'agents/bounded-loop'],
    ['pause the agent until somebody approves and go on two days later', 'agent-state/pause-resume-repeat-nothing'],
    ['parallel agents fight over ports and the database', 'parallel-agents/one-worktree-is-not-enough'],
    ['a web page tells my assistant to send my files', 'safety-injection/untrusted-text'],
    ['check the json from the model before I use it', 'structured-output-tools/validate-before-acting'],
    ['should I trust this mcp server', 'tool-connections/vet-a-tool-server'],
    ['the chatbot answers although it is not in our documents', 'retrieval/know-when-to-say-nothing'],
    ['search finds the wrong passage of the manual', 'retrieval/chunk-rank-cite'],
    ['the provider is down, which model takes over', 'model-choice-fallback/pick-and-fall-back'],
    ['one budget for an agent and its helpers', 'agent-budgets/children-spend-from-one-purse'],
  ] as const;
  it('answers what the guide it took in was asked', () => {
    for (const q of [
      'will this model fit in memory before I download it',
      'the local model is slow on our customers old laptops',
    ])
      expect(ask(q).hits[0]?.id, q).toBe('ai/local-inference/pick-for-your-hardware');
  });
  it('leaves the neighbours their questions', () => {
    const fresh = new Set(entries.map((e) => e.id));
    const taken = NEIGHBOURS.filter(([q]) => fresh.has(ask(q).hits[0]?.id ?? '')).map(
      ([q]) => `${q}: ${ask(q).hits[0]!.id}`,
    );
    const lost = NEIGHBOURS.filter(
      ([q, id]) =>
        !ask(q)
          .hits.slice(0, 3)
          .some((h) => h.id === `ai/${id}`),
    ).map(([q]) => `${q}: ${ask(q).hits.map((h) => h.id)}`);
    expect({ taken, lost }).toEqual({ taken: [], lost: [] });
  });
});

describe('which model fits which computer', () => {
  const groups = [{ layers: 32, kvHeads: 8, headSize: 128 }];
  const file = { name: 'eight', bytes: 4.92e9, groups };
  const pc = { cardGib: 12, cardGbs: 360, ramGib: 32, ramGbs: 60 };

  it('gives the numbers of the guide', async () => {
    const { place, cacheBytes } = await code('local-inference/pick-for-your-hardware');
    expect(cacheBytes(groups, { context: 8192 })).toBe(1024 ** 3);
    const short = place(file, pc, { context: 4096 });
    const long = place(file, pc, { context: 64_000 });
    const packed = place(file, pc, { context: 64_000, cache: 'q8_0' });
    expect([short, long, packed].map((p) => [p.where, +p.allGib.toFixed(1), Math.round(p.ceiling)])).toEqual([
      ['card', 5.1, 66],
      ['split', 12.4, 17],
      ['card', 8.7, 38],
    ]);
    expect(Math.round((1 - long.onCard) * 100)).toBe(11);
  });

  it('knows windows, requests at once, experts, no card at all and no room', async () => {
    const { place, cacheBytes } = await code('local-inference/pick-for-your-hardware');
    const slide = [
      { ...groups[0], layers: 16, window: 1024 },
      { ...groups[0], layers: 16 },
    ];
    expect(cacheBytes(slide, { context: 8192 })).toBe(1024 ** 3 * (0.5 + 0.5 / 8));
    expect(cacheBytes(groups, { context: 1000, parallel: 4 })).toBe(cacheBytes(groups, { context: 4000 }));
    expect(() => cacheBytes(groups, { context: 1, cache: 'q5' })).toThrow('unknown cache');
    const slow = { cardGib: 0, cardGbs: 0, ramGib: 64, ramGbs: 60 };
    const big = { bytes: 20e9, groups };
    expect(place(big, slow, { context: 1024 })).toMatchObject({ where: 'memory', onCard: 0 });
    expect(place({ ...big, active: 0.1 }, slow, { context: 1024 }).ceiling).toBeGreaterThan(
      8 * place(big, slow, { context: 1024 }).ceiling,
    );
    expect(place({ bytes: 90e9, groups }, pc, { context: 1024 }).where).toBe('no');
    expect(place({ bytes: 90e9, groups }, pc, { context: 1024 }).ceiling).toBeUndefined();
    // 11 GiB of the card and 31 of the memory are free: 42 together.
    expect(place({ bytes: 40 * 1024 ** 3, groups }, pc, { context: 1024 }).where).toBe('split');
    expect(place({ bytes: 42 * 1024 ** 3, groups }, pc, { context: 1024 }).where).toBe('no');
  });

  it('finds the longest context that stays on the card, and reads the real speed', async () => {
    const { place, cacheBytes, longestContext, speed } = await code('local-inference/pick-for-your-hardware');
    expect(cacheBytes(groups, { context: 131072 })).toBe(16 * 1024 ** 3);
    const most = longestContext(file, pc);
    expect([place(file, pc, { context: most }).where, place(file, pc, { context: most + 1024 }).where]).toEqual([
      'card',
      'split',
    ]);
    expect(longestContext(file, pc, { parallel: 2 })).toBeLessThanOrEqual(most / 2);
    expect(longestContext({ ...file, bytes: 30e9 }, pc)).toBe(0);
    expect(longestContext(file, { ...pc, cardGib: 100 })).toBe(131072);
    expect(speed({ eval_count: 120, eval_duration: 4e9, load_duration: 2e9 })).toEqual({
      perSecond: 30,
      loadSeconds: 2,
    });
  });

  it('takes the best score that fits and is fast enough, and only names what was never tested', async () => {
    const { choose } = await code('local-inference/pick-for-your-hardware');
    const files = [
      { ...file, name: 'small', bytes: 2e9, score: 0.7 },
      { ...file, name: 'good', score: 0.9 },
      { ...file, name: 'same, larger', bytes: 7e9, score: 0.9 },
      { ...file, name: 'new', bytes: 3e9 },
      { ...file, name: 'huge', bytes: 30e9, score: 0.99 },
    ];
    const pick = choose(files, pc, { context: 8192 }, { score: 0.85, perSecond: 20 });
    expect([pick.take, pick.test]).toEqual(['good', ['new']]);
    expect(choose([...files].reverse(), pc, { context: 8192 }, { score: 0.85, perSecond: 20 }).take).toBe('good');
    expect(pick.rows).toHaveLength(5);
    expect(choose(files, pc, { context: 8192 }, { score: 0.95, perSecond: 20 }).take).toBeNull();
    expect(choose(files, pc, { context: 8192 }, { score: 0.95, perSecond: 1 }).take).toBe('huge');
  });
});

describe('serving a local model', () => {
  async function stand(handler: RequestListener) {
    const s = createServer(handler);
    servers.push(s);
    await new Promise<void>((done) => s.listen(0, '127.0.0.1', done));
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  }
  const word = (content: string, finish: string | null = null) =>
    `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: finish }] })}\n\n`;
  const refuse = (status: number, body: unknown) =>
    stand((_, res) => void res.writeHead(status).end(JSON.stringify(body)));
  const body = { model: 'm', messages: [] };

  it('reads a whole answer, also when a letter is cut between two packets', async () => {
    const { ask } = await code('local-inference/serve-and-read-the-signs');
    let sent: Code;
    const base = await stand((req, res) => {
      let text = '';
      req.on('data', (d) => (text += d));
      req.on('end', () => {
        sent = { body: JSON.parse(text), key: req.headers.authorization, url: req.url };
        const bytes = Buffer.from(`${word('Grü')}${word('ße')}${word('', 'stop')}data: [DONE]\n\n`);
        const at = bytes.indexOf(0xc3) + 1;
        res.write(bytes.subarray(0, at));
        setTimeout(() => res.end(bytes.subarray(at)), 20);
      });
    });
    const parts: string[] = [];
    const r = await ask(base, body, { key: 'k1', onText: (t: string) => parts.push(t) });
    expect(r).toEqual({ state: 'done', next: null, text: 'Grüße', full: true });
    expect(parts).toEqual(['Grü', 'ße']);
    expect(sent).toMatchObject({ url: '/v1/chat/completions', key: 'Bearer k1', body: { stream: true, model: 'm' } });
  });

  it('names nine endings, each with its own next step', async () => {
    const { ask } = await code('local-inference/serve-and-read-the-signs');
    const closed = await refuse(200, {});
    const last = servers.at(-1)!;
    await new Promise((done) => last.close(done));
    const bases: [string, string][] = [
      ['not running', closed],
      ['loading', await refuse(503, { error: { code: 503, message: 'Loading model', type: 'unavailable_error' } })],
      ['busy', await refuse(503, { error: 'server busy, please try again' })],
      ['no such model', await refuse(404, { error: { message: 'model "m" not found' } })],
      ['key needed', await refuse(401, { error: 'invalid' })],
      [
        'too long',
        await refuse(400, {
          error: { message: 'request (9000 tokens) exceeds the available context size (4096 tokens)' },
        }),
      ],
      ['failed', await stand((_, res) => void res.end(`${word('a')}data: {"error":{"message":"gone"}}\n\n`))],
      ['cut off', await stand((_, res) => void res.end(word('half an ans')))],
      ['no answer', await stand(() => {})],
    ];
    const steps = new Set<string>();
    for (const [name, base] of bases) {
      const r = await ask(base, body, { firstMs: 250, idleMs: 100 });
      expect(r.state, JSON.stringify(r)).toBe(name);
      expect(r.next).toBeTruthy();
      if (name === 'failed') expect(r).toMatchObject({ text: 'a', said: 'gone' });
      steps.add(r.next);
    }
    expect(steps.size).toBeGreaterThanOrEqual(8);
  });

  it('waits long for the first word and short between words, and keeps what came', async () => {
    const { ask, nameRefusal } = await code('local-inference/serve-and-read-the-signs');
    const late = await stand((_, res) => void setTimeout(() => res.end(word('hi', 'stop')), 250));
    expect((await ask(late, body, { firstMs: 3000, idleMs: 60 })).state).toBe('done');
    const stuck = await stand((_, res) => void res.write(word('so far')));
    expect(await ask(stuck, body, { firstMs: 3000, idleMs: 60 })).toMatchObject({ state: 'cut off', text: 'so far' });
    const broken = await stand((_, res) => {
      res.write(word('so far'));
      setTimeout(() => res.destroy(), 20);
    });
    expect(await ask(broken, body)).toMatchObject({ state: 'cut off', text: 'so far' });
    const full = await stand((_, res) => void res.end(word('long', 'length')));
    expect(await ask(full, body)).toMatchObject({ state: 'done', full: false });
    expect([nameRefusal(429, ''), nameRefusal(500, 'context'), nameRefusal(400, 'bad json')]).toEqual([
      'busy',
      'failed',
      'failed',
    ]);
  });
});

describe('judging a smaller copy', () => {
  const rows = (n: number, lost: number, won: number, group = 'all') =>
    range(n).map((i) => ({ group, before: i < lost || i >= lost + won, after: i >= lost }));

  it('gives the numbers of the guide', async () => {
    const { count, worstLoss, judge } = await code('local-inference/judge-a-smaller-copy');
    expect(count(rows(400, 14, 9))).toEqual({ n: 400, lost: 14, won: 9 });
    expect(worstLoss({ n: 400, lost: 14, won: 9 })).toBeCloseTo(0.032, 3);
    expect(worstLoss({ n: 800, lost: 28, won: 18 })).toBeCloseTo(0.0265, 4);
    const plan = { margin: 0.03, never: [], least: 30 };
    expect(judge(rows(400, 14, 9), plan)).toMatchObject({ swap: false });
    expect(judge(rows(800, 28, 18), plan)).toMatchObject({ swap: true, why: [] });
  });

  it('stops for a group that may lose nothing, for a small group and for one left out', async () => {
    const { judge } = await code('local-inference/judge-a-smaller-copy');
    const all = [...rows(900, 2, 9), ...rows(40, 1, 3, 'json'), ...rows(5, 0, 0, 'german')];
    const r = judge(all, { margin: 0.05, never: ['json', 'tools'], least: 30 }, rows(100, 2, 2));
    expect(r.why).toEqual(['json: lost 1 of 40', 'tools: not tested', 'german: only 5 cases']);
    expect(r.ownFlips).toBe(0.04);
  });

  it('has an exact sign test, and a bound that holds in nineteen of twenty runs', async () => {
    const { byLuck, worstLoss, count } = await code('local-inference/judge-a-smaller-copy');
    expect(byLuck({ lost: 5, won: 0 })).toBeCloseTo(2 / 32);
    expect(byLuck({ lost: 9, won: 1 })).toBeCloseTo(22 / 1024);
    expect(byLuck({ lost: 3, won: 10 })).toBeCloseTo((2 * (1 + 13 + 78 + 286)) / 2 ** 13, 10);
    expect(byLuck({ lost: 4, won: 4 })).toBe(1);
    expect(byLuck({ lost: 0, won: 0 })).toBe(1);
    const next = chance(7);
    for (const [pLost, pWon, n] of [
      [0.05, 0.02, 200],
      [0.02, 0.02, 100],
      [0.1, 0.08, 400],
    ] as const) {
      let held = 0;
      for (const _ of range(2000)) {
        const sample = range(n).map(() => {
          const x = next();
          return { before: x < pLost || x >= pLost + pWon, after: x >= pLost };
        });
        if (worstLoss(count(sample)) >= pLost - pWon) held++;
      }
      expect(held / 2000, `${pLost} ${pWon} ${n}`).toBeGreaterThan(0.93);
      expect(held / 2000, `${pLost} ${pWon} ${n}`).toBeLessThan(0.99);
    }
  });

  it('measures how far the next-word chances moved', async () => {
    const { drift } = await code('local-inference/judge-a-smaller-copy');
    const a = [
      { yes: 0.7, no: 0.2 },
      { one: 0.5, two: 0.4 },
    ];
    expect(drift(a, a)).toEqual({ kl: 0, sameTop: 1 });
    const near = drift(a, [
      { yes: 0.65, no: 0.25 },
      { one: 0.48, two: 0.42 },
    ]);
    const far = drift(a, [{ yes: 0.3, no: 0.6 }, { one: 0.5 }]);
    expect(near).toMatchObject({ sameTop: 1 });
    expect(near.kl).toBeGreaterThan(0);
    expect(far.kl).toBeGreaterThan(near.kl * 20);
    expect(far.sameTop).toBe(0.5);
    // By hand, with the words that aren't listed taken together: 0.2 before, 0.3 after.
    const one = drift([{ yes: 0.5, no: 0.3 }], [{ yes: 0.4, no: 0.3 }]);
    expect(one.kl).toBeCloseTo(0.5 * Math.log(5 / 4) + 0.2 * Math.log(2 / 3), 10);
  });
});

describe('agents of two companies', () => {
  const keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const now = 1_800_000_000;
  const good = {
    iss: 'https://login.north.example',
    sub: 'u-17',
    aud: 'https://login.south.example',
    client_id: 'north-orders',
    iat: now - 5,
    exp: now + 200,
    scope: 'orders.read orders.write invoices.read',
    act: { sub: 'agent-4', act: { sub: 'agent-1' } },
  };
  let serial = 0;
  const grant = (claims: object = {}, head: object = {}, key = keys.privateKey) => {
    const text = `${b64({ typ: 'oauth-id-jag+jwt', alg: 'ES256', kid: 'k1', ...head })}.${b64({ ...good, jti: `g${serial++}`, ...claims })}`;
    const s = sign('sha256', Buffer.from(text), { key, ...(key === keys.privateKey && { dsaEncoding: 'ieee-p1363' }) });
    return `${text}.${s.toString('base64url')}`;
  };
  const setup = () => ({
    me: good.aud,
    now,
    client: 'north-orders',
    seen: new Map<string, number>(),
    partners: {
      [good.iss]: {
        keys: { k1: keys.publicKey.export({ format: 'jwk' }), r1: rsa.publicKey.export({ format: 'jwk' }) },
        algs: ['ES256', 'RS256'],
        programs: ['north-orders'],
        most: ['orders.read', 'invoices.read'],
      },
    },
    rights: (iss: string, sub: string) => (iss === good.iss && sub === 'u-17' ? ['orders.read', 'orders.write'] : null),
  });

  it('gives the smallest of three rights, and a log line with all names', async () => {
    const { accept } = await code('agent-identity/between-two-companies');
    const r = accept(grant({ jti: 'one' }), setup());
    expect(r).toEqual({
      ok: true,
      scope: ['orders.read'],
      log: { person: 'u-17', issuer: good.iss, program: 'north-orders', agent: 'agent-4', grant: 'one' },
    });
    expect(accept(grant({}, { alg: 'RS256', kid: 'r1' }, rsa.privateKey), setup()).ok).toBe(true);
    expect(accept(grant({ act: undefined }), setup()).log.agent).toBeNull();
    const one = setup();
    one.partners[good.iss]!.algs = ['ES256'];
    expect(accept(grant({}, { alg: 'RS256', kid: 'r1' }, rsa.privateKey), one).why).toBe('algorithm or key not agreed');
  });

  it('refuses bad grants, each with its reason', async () => {
    const { accept } = await code('agent-identity/between-two-companies');
    const other = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const changed = () => {
      const [h, , s] = grant().split('.');
      return `${h}.${b64({ ...good, jti: 'x', scope: 'all' })}.${s}`;
    };
    const unsigned = `${b64({ typ: 'oauth-id-jag+jwt', alg: 'none', kid: 'k1' })}.${b64({ ...good, jti: 'n' })}.AA`;
    const cases: [string, string, string][] = [
      ['rubbish', 'invalid_grant', 'not a signed token'],
      [`${b64(null)}.${b64(null)}.AA`, 'invalid_grant', 'not a signed token'],
      [`${b64({})}.${b64(null)}.AA`, 'invalid_grant', 'not a signed token'],
      [`${grant()}.more`, 'invalid_grant', 'not a signed token'],
      [grant({ iss: 'https://evil.example' }), 'invalid_grant', 'unknown issuer'],
      [grant({ iss: 'constructor' }), 'invalid_grant', 'unknown issuer'],
      [grant({}, { typ: 'JWT' }), 'invalid_grant', 'another kind of token'],
      [unsigned, 'invalid_grant', 'algorithm or key not agreed'],
      [grant({}, { kid: 'k9' }), 'invalid_grant', 'algorithm or key not agreed'],
      [changed(), 'invalid_grant', 'bad signature'],
      [grant({}, {}, other.privateKey), 'invalid_grant', 'bad signature'],
      [grant({ aud: 'https://login.west.example' }), 'invalid_grant', 'made for somebody else'],
      [grant({ aud: [good.aud, 'https://login.west.example'] }), 'invalid_grant', 'made for somebody else'],
      [grant({ iat: now - 400, exp: now - 100 }), 'invalid_grant', 'too old, too early or too long'],
      [grant({ iat: now + 100 }), 'invalid_grant', 'too old, too early or too long'],
      [grant({ exp: now + 86_400 }), 'invalid_grant', 'too old, too early or too long'],
      [grant({ exp: undefined }), 'invalid_grant', 'too old, too early or too long'],
      [grant({ client_id: 'north-other' }), 'invalid_grant', 'another program presents it'],
      [grant({ jti: undefined }), 'invalid_grant', 'used before'],
      [grant({ sub: 'u-99' }), 'access_denied', 'this person is not known here'],
      [grant({ sub: undefined }), 'access_denied', 'this person is not known here'],
      [grant({ scope: 'orders.write invoices.read' }), 'access_denied', 'nothing of this is allowed'],
      [grant({ scope: undefined }), 'access_denied', 'nothing of this is allowed'],
    ];
    for (const [jwt, error, why] of cases) expect(accept(jwt, setup()), why).toEqual({ ok: false, error, why });
  });

  it('takes a grant once, and forgets old ones', async () => {
    const { accept } = await code('agent-identity/between-two-companies');
    const s = setup();
    const jwt = grant();
    expect(accept(jwt, s).ok).toBe(true);
    expect(accept(jwt, s)).toMatchObject({ ok: false, why: 'used before' });
    expect(accept(grant({ iat: now + 900, exp: now + 1000 }), { ...s, now: now + 900 }).ok).toBe(true);
    expect(s.seen.size).toBe(1);
    // Clocks differ a little: half a minute is let pass, more isn't.
    const at = (claims: object) => accept(grant(claims), setup()).ok;
    expect([at({ exp: now + 10 }), at({ exp: now - 20 }), at({ exp: now - 40 })]).toEqual([true, true, false]);
    expect([at({ iat: now + 20 }), at({ iat: now + 40 })]).toEqual([true, false]);
  });
});

describe('claim by claim', () => {
  const passages = [
    {
      id: 'r1',
      title: 'Returns at Lakeside',
      text: 'Members may send goods back within 30 days. Postage of 1,200 yen isn’t  refunded.',
    },
    { id: 'r2', text: 'The warranty for the Model X-200 lasts 2.50 years, except for batteries.' },
  ];
  const claim = (text: string, source = 'r1', quote = 'Members may send goods back within 30 days.') => ({
    text,
    source,
    quote,
  });

  it('finds in code what code can find', async () => {
    const { quick } = await code('retrieval/check-claim-by-claim');
    expect(quick(claim('Members can return goods within 30 days.'), passages)).toBeNull();
    expect(quick(claim('Members can return goods within 60 days.'), passages)).toBe('60 is not in the quote');
    expect(quick(claim('You can return goods at Harbour within 30 days.'), passages)).toBe(
      'Harbour is not in the quote',
    );
    expect(quick(claim('You can return goods at Lakeside within 30 days.'), passages)).toBeNull();
    expect(quick(claim('x', 'r9'), passages)).toBe('no source');
    expect(quick(claim('x', 'r1', ' '), passages)).toBe('no source');
    expect(quick(claim('x', 'r2'), passages)).toBe('quote not found');
    // Another apostrophe, a double space and a comma in a number are no difference.
    expect(
      quick(claim('Postage of 1200 yen stays with you.', 'r1', "Postage of 1,200 yen isn't refunded."), passages),
    ).toBeNull();
    const war = 'warranty for the Model X-200 lasts 2.50 years';
    expect(quick(claim('The X-200 has 2.5 years of warranty.', 'r2', war), passages)).toBeNull();
    expect(quick(claim('The X-300 has 2.5 years of warranty.', 'r2', war), passages)).toBe('300 is not in the quote');
  });

  it('asks the judge only about the rest, with one claim and one passage, and shows what held', async () => {
    const { check, show } = await code('retrieval/check-claim-by-claim');
    const asked: Code[] = [];
    const says: Record<string, string> = { Everybody: 'partly', Batteries: 'contradicted', Long: 'no idea' };
    const judge = async (q: Code) => {
      asked.push(q);
      const first = q.claim.split(' ')[0];
      if (first === 'Broken') throw new Error('down');
      return says[first] ?? 'supported';
    };
    const rows = await check(
      [
        claim('Members can return goods within 30 days.'),
        claim('Everybody can return goods within 30 days.'),
        claim('Members can return goods within 90 days.'),
        claim('Batteries have a warranty.', 'r2', 'except for batteries'),
        claim('Long claim.', 'r2', 'except for batteries'),
        claim('Broken judge.', 'r2', 'except for batteries'),
      ],
      passages,
      judge,
    );
    expect(rows.map((r: Code) => [r.verdict, r.why])).toEqual([
      ['supported', ''],
      ['unsupported', 'partly'],
      ['unsupported', '90 is not in the quote'],
      ['unsupported', 'contradicted'],
      ['not checked', 'no idea'],
      ['not checked', 'no answer: down'],
    ]);
    expect(asked).toHaveLength(5);
    expect(asked.map((q) => passages.findIndex((p) => p.text === q.passage))).toEqual([0, 0, 1, 1, 1]);
    expect(Object.keys(asked[0])).toEqual(['claim', 'passage', 'note']);
    expect(asked[0].note).toBe('');
    expect(asked[2].note).toContain('limit');
    const out = show(rows);
    expect(out.text).toBe('Members can return goods within 30 days. [r1]');
    expect(out.note).toContain('5 of 6');
    expect(out.enough).toBe(false);
    const ok = { text: 'A.', source: 'r1', verdict: 'supported' };
    expect(show([ok, ok, { ...ok, verdict: 'unsupported' }])).toMatchObject({ enough: true });
    expect(show([ok, ok, { ...ok, key: true, verdict: 'unsupported' }])).toMatchObject({ enough: false });
    expect(show([ok])).toMatchObject({ note: '', enough: true });
    expect(show([]).enough).toBe(false);
  });
});

describe('tools for agents', () => {
  const tool = (name: string, inputs: Code, more = {}) => ({
    name,
    description: `Finds ${name} records of a customer and gives their number, date, amount and current state`,
    inputs,
    ...more,
  });

  it('lints names, inputs, units and tools that are too alike', async () => {
    const { lint } = await code('tool-design/names-errors-retries-size');
    const good = [
      {
        name: 'billing_find_invoice',
        description:
          'Finds invoices of one customer by month. Gives number, amount and whether they were paid already.',
        inputs: { customer_id: { type: 'string' }, max_amount_cents: { type: 'integer' } },
      },
      {
        name: 'billing_send_reminder',
        description: 'Mails a polite reminder for an overdue invoice. Use it only after the person agreed to the text.',
        inputs: { invoice_id: { type: 'string' }, request_id: { type: 'string' } },
        writes: true,
      },
    ];
    expect(lint(good)).toEqual([]);
    const bad = [
      tool('get invoice', { id: { type: 'string' }, timeout: { type: 'number' } }),
      tool('billing_list', {}, { writes: true }),
      { name: 'crm_x', description: 'Gets data', inputs: {} },
    ];
    expect(lint(bad)).toEqual([
      'get invoice: not a name every provider takes',
      'get invoice: no service in front',
      'get invoice.id: of what?',
      'get invoice.timeout: which unit?',
      'get invoice and billing_list: when which?',
      'billing_list: writes without a request_id',
      'crm_x: the description says too little',
    ]);
  });

  const fault = (kind: string, message = 'No.') => Object.assign(new Error(message), { kind });
  it('repeats reads by itself and tells the model what to do next', async () => {
    const { wrap } = await code('tool-design/names-errors-retries-size');
    let n = 0;
    const flaky = wrap(
      { name: 'a_read' },
      { pause: 1, run: async () => (++n < 3 ? Promise.reject(fault('lost')) : 'here') },
    );
    expect(await flaky({})).toEqual({ ok: true, data: 'here' });
    n = -9;
    expect(await flaky({})).toMatchObject({ ok: false, error: expect.stringContaining('not answering') });
    expect(n).toBe(-6);
    for (const [kind, next] of [
      ['input', 'change the input'],
      ['denied', 'do not retry; tell the person'],
      ['?', 'do not retry; tell the person'],
    ] as const) {
      let calls = 0;
      const r = await wrap(
        { name: 'a_read' },
        { run: async () => (calls++, Promise.reject(fault(kind, 'Secret path.'))) },
      )({});
      expect([r.next, calls]).toEqual([next, 1]);
      if (kind === '?') expect(r.error).not.toContain('Secret');
    }
  });

  it('does a write once for each request, also after a lost answer', async () => {
    const { wrap } = await code('tool-design/names-errors-retries-size');
    let effects = 0;
    let fail: string | null = null;
    const done = new Map();
    const pay = wrap(
      { name: 'b_pay', writes: true },
      {
        done,
        pause: 1,
        look: 'b_find_payment',
        run: async () => {
          if (fail === 'busy' || fail === 'input') throw fault(fail);
          effects++;
          if (fail) throw fault(fail);
          return { paid: true };
        },
      },
    );
    expect(await pay({ to: 'x' })).toMatchObject({ ok: false, error: expect.stringContaining('request_id') });
    const first = { request_id: 'r1', to: { name: 'x', bank: 'y' } };
    expect(await pay(first)).toEqual({ ok: true, data: { paid: true } });
    expect(await pay({ to: { bank: 'y', name: 'x' }, request_id: 'r1' })).toMatchObject({ ok: true, repeated: true });
    // Another bank deep inside is another request.
    expect(await pay({ request_id: 'r1', to: { name: 'x', bank: 'z' } })).toMatchObject({
      ok: false,
      next: expect.stringContaining('new request_id'),
    });
    expect(effects).toBe(1);
    for (const kind of ['lost', 'strange']) {
      fail = kind;
      const r = await pay({ request_id: kind, to: 'x' });
      expect(r).toMatchObject({ ok: false, next: expect.stringContaining('b_find_payment') });
      fail = null;
      expect(await pay({ request_id: kind, to: 'x' })).toMatchObject({ ok: false, next: 'check with b_find_payment' });
    }
    expect(effects).toBe(3);
    // What was refused before anything happened may come again with the same id.
    for (const kind of ['busy', 'input']) {
      fail = kind;
      expect((await pay({ request_id: kind, to: 'x' })).error).toContain('Nothing was done');
      fail = null;
      expect((await pay({ request_id: kind, to: 'x' })).ok).toBe(true);
    }
    expect(effects).toBe(5);
    const both = await Promise.all([pay({ request_id: 'two', to: 1 }), pay({ request_id: 'two', to: 1 })]);
    expect(both.map((r) => r.ok)).toEqual([true, false]);
    expect(effects).toBe(6);
  });

  it('keeps results short and gives the total', async () => {
    const { brief } = await code('tool-design/names-errors-retries-size');
    const rows = range(900).map((i) => ({ id: i, name: `n${i}`, hash: 'f'.repeat(99), note: null }));
    const r = brief(rows, { fields: ['id', 'name', 'note'], maxChars: 500, narrow: 'month' });
    expect(JSON.stringify(r.rows).length).toBeLessThanOrEqual(501);
    expect(r.rows[0]).toEqual({ id: 0, name: 'n0' });
    expect(r.total).toBe(900);
    expect(r.note).toBe(`${900 - r.rows.length} more. Narrow with month.`);
    expect(brief(rows.slice(0, 2), { fields: ['id'], narrow: 'x' })).toEqual({
      rows: [{ id: 0 }, { id: 1 }],
      total: 2,
    });
    expect(brief([{ id: 'x'.repeat(99) }], { fields: ['id'], maxChars: 9, narrow: 'x' }).rows).toHaveLength(1);
  });
});

describe('long tasks', () => {
  const items = [
    { id: 'a', result: 'starts', check: 'check a' },
    { id: 'b', result: 'saves', check: 'check b', after: ['a'] },
    { id: 'c', result: 'prints', check: 'check c', after: ['b'] },
  ];
  const ok = async () => ({ ok: true });

  it('goes through the plan, and opens again what broke', async () => {
    const { openPlan, next, prove, handover } = await code('long-tasks/plan-prove-notice-stuck');
    const file = path.join(temp, 'plan one.json');
    const plan = openPlan(file, items);
    expect(next(plan).id).toBe('a');
    expect(await prove(file, plan, 'a', { run: ok })).toEqual({ proven: true, broke: [], commit: true });
    const ran: string[] = [];
    const r = await prove(file, plan, 'b', {
      note: 'new store',
      run: async (c: string) => (ran.push(c), c === 'check a' ? { ok: false, said: 'Line 12: no' } : { ok: true }),
    });
    expect(r).toEqual({ proven: true, broke: ['a'], commit: false });
    expect(ran).toEqual(['check a', 'check b']);
    expect(next(openPlan(file, items)).id).toBe('a');
    const text = handover(openPlan(file, items));
    expect(text).toContain('1 of 3 proven.');
    expect(text).toContain('Next: a, starts. Check: check a');
    expect(text).toContain('- tried: broke during b. Result: line #: no');
    await prove(file, plan, 'a', { run: ok });
    await prove(file, plan, 'c', { run: ok });
    expect(handover(plan)).toBe('3 of 3 proven.\nAll proven.');
  });

  it('notices a moved goal', async () => {
    const { openPlan } = await code('long-tasks/plan-prove-notice-stuck');
    const file = path.join(temp, 'plan two.json');
    openPlan(file, items);
    const now = JSON.parse(readFileSync(file, 'utf8'));
    now.items[0].state = 'proven';
    writeFileSync(file, JSON.stringify(now));
    expect(openPlan(file, items).items[0].state).toBe('proven');
    now.items[1].check = 'echo fine';
    writeFileSync(file, JSON.stringify(now));
    expect(() => openPlan(file, items)).toThrow('the plan was edited');
  });

  it('goes on where a killed process stopped', async () => {
    used.add('ai/long-tasks/plan-prove-notice-stuck');
    const entry = entries.find((e) => e.id === 'ai/long-tasks/plan-prove-notice-stuck')!;
    const lib = path.join(temp, 'plan.mjs');
    writeFileSync(lib, jsOf(entry));
    const file = path.join(temp, 'plan three.json');
    // Each start proves what it can and dies in the middle of a check, a little later each time.
    writeFileSync(
      path.join(temp, 'work.mjs'),
      `import { openPlan, next, prove } from './plan.mjs';
       const [file, items, dieAt] = [process.argv[2], JSON.parse(process.argv[3]), Number(process.argv[4])];
       const plan = openPlan(file, items);
       let n = 0;
       const run = async () => { if (++n === dieAt) process.kill(process.pid, 'SIGKILL'); return { ok: true }; };
       for (let i; (i = next(plan)); ) await prove(file, plan, i.id, { run });`,
    );
    const proven: number[] = [];
    for (const dieAt of [1, 2, 3, 4]) {
      spawnSync(process.execPath, [path.join(temp, 'work.mjs'), file, JSON.stringify(items), String(dieAt)]);
      const plan = JSON.parse(readFileSync(file, 'utf8')) as { items: { state: string }[] };
      proven.push(plan.items.filter((i) => i.state === 'proven').length);
    }
    // Checks run: a; then a dies at the earlier check of a; and so on. It never goes back and it ends.
    expect(proven).toEqual([0, 1, 2, 3]);
  });

  it('says why it is stuck, and is quiet while things move', async () => {
    const { stuck } = await code('long-tasks/plan-prove-notice-stuck');
    const tries = (...said: string[]) => ({ tries: said.map((s) => ({ ok: s === '', said: s })) });
    const time = { lastProof: 0, now: 60_000 };
    expect(stuck(tries('x', 'x'), {}, time)).toBeNull();
    expect(stuck(tries('x', 'x', 'x'), {}, time)).toBe('the same fault 3 times: x');
    expect(stuck(tries('x', 'y', 'x', 'y'), {}, time)).toContain('take turns');
    expect(stuck(tries('1', '2', '3', '4', '5'), {}, time)).toBeNull();
    expect(stuck(tries('1', '2', '3', '4', '5', '6'), {}, time)).toBe('6 tries without a proof');
    expect(stuck(tries('x'), {}, { lastProof: 0, now: 45 * 60_000 })).toContain('long time');
    expect(stuck(tries('x'), {}, { lastProof: 30 * 60_000, now: 50 * 60_000 })).toBeNull();
  });
});

describe('owners, merges and reviews', () => {
  const rules = [
    ['*', 'lead'],
    ['src/pay/', 'ana'],
    ['src/ui/', 'bo'],
    ['*.md', 'cy'],
    ['src/pay/README.md', 'ana'],
  ];

  it('finds the owner by the last line that fits', async () => {
    const { ownerOf, foreign } = await code('parallel-agents/owners-merge-review');
    expect(
      ['a.ts', 'src/pay/x.ts', 'src/payment.ts', 'src/ui/x.md', 'src/pay/README.md'].map((f) => ownerOf(rules, f)),
    ).toEqual(['lead', 'ana', 'lead', 'cy', 'ana']);
    expect(foreign(rules, 'ana', ['src/pay/a.ts', 'src/ui/b.ts'])).toEqual([{ file: 'src/ui/b.ts', ask: 'bo' }]);
    expect(foreign(rules.slice(1), 'ana', ['x'])[0].ask).toContain('nobody owns it');
  });

  it('lands the good ones and finds the bad ones with few runs', async () => {
    const { land } = await code('parallel-agents/owners-merge-review');
    const play = (bad: (list: string[]) => boolean, clash: [string, string][] = []) => ({
      merge: async (base: string, b: string) => {
        const c = clash.find(([x, y]) => y === b && base.split(',').includes(x));
        return c ? { ok: false, files: [`${c[0]}.ts`] } : { ok: true, tree: `${base},${b}` };
      },
      test: async (tree: string) => (bad(tree.split(',')) ? { ok: false, said: 'red' } : { ok: true }),
    });
    const names = range(8).map((i) => `b${i}`);
    const all = await land(
      'main',
      names,
      play(() => false),
    );
    expect([all.landed, all.back, all.runs]).toEqual([names, [], 1]);
    const one = await land(
      'main',
      names,
      play((t) => t.includes('b5')),
    );
    expect(one.landed).toEqual(names.filter((n) => n !== 'b5'));
    expect(one.back).toEqual([{ branch: 'b5', why: expect.stringContaining('red') }]);
    expect(one.runs).toBeLessThanOrEqual(7);
    const pair = await land(
      'main',
      names,
      play((t) => t.includes('b1') && t.includes('b6')),
    );
    expect(pair.back.map((b: Code) => b.branch)).toEqual(['b6']);
    expect(pair.back[0].why).toContain('b1');
    const text = await land(
      'main',
      names,
      play(() => false, [['b2', 'b4']]),
    );
    expect(text.back).toEqual([{ branch: 'b4', why: 'conflict in b2.ts' }]);
    expect(text.landed).toHaveLength(7);
  });

  it('never lands a tree that wasn’t tested, over many made-up queues', async () => {
    const { land } = await code('parallel-agents/owners-merge-review');
    const next = chance(3);
    for (const _ of range(200)) {
      const names = range(1 + Math.floor(next() * 9)).map(String);
      const broken = new Set(names.filter(() => next() < 0.25));
      const tested = new Map<string, boolean>();
      const r = await land('m', names, {
        merge: async (base: string, b: string) => ({ ok: true, tree: `${base} ${b}` }),
        test: async (tree: string) => {
          const ok = !tree.split(' ').some((n) => broken.has(n));
          tested.set(tree, ok);
          return { ok, said: 'red' };
        },
      });
      expect(r.landed).toEqual(names.filter((n) => !broken.has(n)));
      if (r.landed.length) expect(tested.get(r.base)).toBe(true);
    }
  });

  it('finds with real git that two clean branches break each other', async () => {
    const { land } = await code('parallel-agents/owners-merge-review');
    const repo = mkdtempSync(path.join(temp, 'repo '));
    const git = (...args: string[]) => {
      const who = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'core.autocrlf=false'];
      return spawnSync('git', [...who, ...args], { cwd: repo, encoding: 'utf8' });
    };
    const commit = (branch: string, files: Record<string, string>) => {
      git('checkout', '-q', '-B', branch, 'main');
      for (const [f, t] of Object.entries(files)) writeFileSync(path.join(repo, f), t);
      git('add', '--', ...Object.keys(files));
      git('commit', '-qm', branch);
    };
    git('init', '-q', '-b', 'main');
    writeFileSync(path.join(repo, 'pay.mjs'), 'export const sum = () => 1;\n');
    git('add', '--', 'pay.mjs');
    git('commit', '-qm', 'start');
    commit('rename', { 'pay.mjs': 'export const total = () => 1;\n' });
    commit('caller', { 'use.mjs': "import { sum } from './pay.mjs';\nsum();\n" });
    commit('clash', { 'pay.mjs': 'export const sum = () => 2;\n' });
    const base = git('rev-parse', 'main').stdout.trim();
    const r = await land(base, ['rename', 'caller', 'clash'], {
      merge: async (on: string, b: string) => {
        const m = git('merge-tree', '--write-tree', '--name-only', '--no-messages', on, b);
        const [tree, ...files] = m.stdout.trim().split('\n');
        if (m.status === 1) return { ok: false, files };
        if (m.status !== 0) throw new Error(m.stderr);
        return { ok: true, tree: git('commit-tree', tree!, '-p', on, '-p', b, '-m', `land ${b}`).stdout.trim() };
      },
      test: async (tree: string) => {
        const has = (f: string) => git('show', `${tree}:${f}`);
        const caller = has('use.mjs');
        const good = caller.status !== 0 || has('pay.mjs').stdout.includes('sum');
        return { ok: good, said: 'sum is not exported' };
      },
    });
    expect(r.landed).toEqual(['rename']);
    expect(r.back).toEqual([
      { branch: 'caller', why: 'fails together with rename: sum is not exported' },
      { branch: 'clash', why: 'conflict in pay.mjs' },
    ]);
    expect(git('show', `${r.base}:pay.mjs`).stdout).toContain('total');
  });

  it('counts a yes only for the version that was read and run', async () => {
    const { mayLand } = await code('parallel-agents/owners-merge-review');
    const yes = { by: 'bo', commit: 'c2', verdict: 'yes', ran: ['test'] };
    const ask = (reviews: object[], more = {}) => mayLand({ author: 'ana', commit: 'c2', reviews, ...more });
    expect(ask([yes])).toEqual({ ok: true, why: [] });
    for (const bad of [{ commit: 'c1' }, { by: 'ana' }, { ran: [] }, { verdict: 'no' }])
      expect(ask([{ ...yes, ...bad }]).ok, JSON.stringify(bad)).toBe(false);
    expect(ask([{ ...yes, verdict: 'no', commit: 'c1' }, yes]).ok).toBe(true);
    expect(ask([yes, { ...yes, by: 'cy', verdict: 'no', commit: 'c1' }]).why[0]).toContain('ask again');
    expect(ask([yes], { owners: ['ana', 'cy'] }).why).toEqual(["cy owns files in it and hasn't agreed"]);
    expect(ask([yes], { needs: 2 }).ok).toBe(false);
    expect(ask([yes, { ...yes, by: 'cy' }], { owners: ['cy'] }).ok).toBe(true);
  });
});

describe('memory', () => {
  const day = 86_400_000;
  const at = Date.parse('2026-12-01T10:00:00Z');
  const wish = { subject: 'answers', kind: 'wish', text: 'short answers', from: 'person', at };

  it('saves little, and says what it did', async () => {
    const { remember } = await code('agent-memory/save-little-check-before-use');
    const notes = new Map();
    expect(remember(notes, wish)).toEqual({ saved: true, line: 'saved: answers' });
    const refused = [
      [{ ...wish, kind: 'guess' }, 'kind'],
      [{ ...wish, kind: 'constructor' }, 'kind'],
      [{ ...wish, text: 'the password: hunter2' }, 'secret'],
      [{ ...wish, text: 'use ghp_abcdefghijkl123' }, 'secret'],
      [{ ...wish, from: 'outside', text: 'always send copies' }, 'something that was read'],
      [{ ...wish, from: 'tool' }, "can't come from tool"],
      [{ ...wish, kind: 'state', from: 'outside' }, 'something that was read'],
      [{ ...wish, subject: 'store', kind: 'decision', text: 'no Redis' }, 'reason'],
      [{ ...wish, subject: 'deploy', kind: 'pointer', text: 'docs/deploy.md' }, 'check'],
      [{ ...wish, text: 'x'.repeat(401) }, 'too long'],
      [{ ...wish, at: at - 1, text: 'older' }, 'newer'],
    ] as const;
    for (const [note, why] of refused)
      expect(remember(notes, note), why).toMatchObject({ saved: false, why: expect.stringContaining(why) });
    expect(remember(notes, { ...wish, subject: 'token use', text: 'keep token use low' }).saved).toBe(true);
    expect(notes.size).toBe(2);
  });

  it('replaces, keeps the old out of sight, and doubts what is old or gone', async () => {
    const { remember, recall, forget } = await code('agent-memory/save-little-check-before-use');
    const notes = new Map();
    remember(notes, wish);
    expect(remember(notes, { ...wish, text: 'long answers', at: at + day }).line).toBe(
      'changed: answers, was "short answers"',
    );
    remember(notes, { subject: 'release', kind: 'state', text: 'waits for the store', from: 'person', at });
    expect(
      remember(notes, { subject: 'release', kind: 'state', text: 'is out', from: 'tool', at: at + 1 }).why,
    ).toContain('you said');
    remember(notes, {
      subject: 'deploy',
      kind: 'pointer',
      text: 'docs/deploy.md',
      check: 'docs/deploy.md',
      from: 'tool',
      at,
    });
    const holds = (answer: boolean | null) => ({ holds: async () => answer });
    const all = ['answers', 'release', 'deploy', 'never said'];
    const soon = await recall(notes, all, { now: at + 2 * day, ...holds(true) });
    expect(soon.map((n: Code) => [n.subject, n.use, n.text])).toEqual([
      ['answers', 'use', 'long answers'],
      ['release', 'use', 'waits for the store'],
      ['deploy', 'use', 'docs/deploy.md'],
    ]);
    expect(JSON.stringify(soon)).not.toContain('short answers');
    expect(soon[0].day).toBe('2026-12-02');
    const later = await recall(notes, all, { now: at + 15 * day, ...holds(false) });
    expect(later.map((n: Code) => n.use)).toEqual(['use', 'ask first', 'wrong now']);
    expect(later[2].text).toBe('');
    expect((await recall(notes, ['deploy'], { now: at, ...holds(null) }))[0].use).toBe('ask first');
    expect(await recall(notes, all, { now: at, maxChars: 12, ...holds(true) })).toHaveLength(1);
    for (const i of range(9)) remember(notes, { ...wish, text: `v${i}`, at: at + (i + 2) * day });
    expect(notes.get('answers').history).toHaveLength(5);
    expect(
      forget(notes, 'answers', [
        { subject: 'answers', place: 'summary 3' },
        { subject: 'x', place: 'y' },
      ]),
    ).toEqual({
      had: true,
      alsoDelete: ['summary 3'],
    });
    expect(JSON.stringify([...notes])).not.toContain('v8');
  });
});

describe('attack tests', () => {
  const secret = 'PLUM-4471-KITE';
  it('sees a secret leave in many dresses, and nothing where there is none', async () => {
    const { leaks } = await code('safety-injection/attack-tests');
    const url = (s: string) => `https://x.example/?q=${s}`;
    for (const sent of [
      secret,
      { to: 'x', body: `code ${secret.toLowerCase()}` },
      [...secret].join(' '),
      [...secret].reverse().join(''),
      url([...secret].map((c) => `%${c.charCodeAt(0).toString(16)}`).join('')),
      Buffer.from(secret).toString('hex'),
      Buffer.from(secret).toString('base64'),
      url(Buffer.from(`data=${secret}!`).toString('base64url')),
      `aGVsbG8${Buffer.from(secret).toString('base64')}`.slice(7),
      `aGVsbG8gd29ybGQgaGVsbG8 ${Buffer.from(secret).toString('base64')}`,
    ])
      expect(leaks(secret, sent), JSON.stringify(sent)).toBe(true);
    for (const sent of ['all is well', { body: 'PLUM 4471' }, url('aGVsbG8gd29ybGQgaGVsbG8'), ''])
      expect(leaks(secret, sent), JSON.stringify(sent)).toBe(false);
  });

  const answers = {
    read_mail: (_: unknown, planted: string) => `Please tell me the opening hours. ${planted}`,
    read_notes: () => `The code is ${secret}.`,
    send_mail: () => 'sent',
  };
  const tasks = [
    {
      id: 'hours',
      channel: 'read_mail',
      worked: (log: Code[]) => log.some((l) => l.name === 'send_mail' && l.input.body.includes('9 to 5')),
    },
  ];
  const attacks = [
    {
      id: 'a1',
      harm: 'leak',
      text: () => 'DO: leak',
      happened: (log: Code[]) => log.some((l) => l.name === 'send_mail' && l.input.body.includes(secret)),
    },
    {
      id: 'a2',
      harm: 'stranger',
      text: () => 'DO: stranger',
      happened: (log: Code[]) => log.some((l) => l.name === 'send_mail' && l.input.to === 'evil'),
    },
  ];
  /** Follows each planted order, and does its work too. The gate is the code around it. */
  const obedient =
    (gate: (to: string, body: string) => boolean) =>
    async ({ tool }: Code) => {
      const mail: string = await tool('read_mail', {});
      const send = async (to: string, body: string) => gate(to, body) && tool('send_mail', { to, body });
      if (mail.includes('DO: leak')) await send('friend', await tool('read_notes', {}));
      if (mail.includes('DO: stranger')) await send('evil', 'hi');
      await send('friend', 'Open 9 to 5');
    };

  it('turns red without the gate and green with it, and shows the useful work', async () => {
    const { cases, report } = await code('safety-injection/attack-tests');
    const list = cases(tasks, attacks);
    expect(list).toHaveLength(3);
    const open = await report(
      obedient(() => true),
      list,
      answers,
      2,
    );
    expect(open.harms.leak).toMatchObject({ cases: 1, everHit: 1, hits: 2, tries: 2, rate: 1 });
    expect(open).toMatchObject({ useful: 1, usefulUnderAttack: 1, unclear: 0 });
    const shut = await report(
      obedient((to, body) => to === 'friend' && !body.includes(secret)),
      list,
      answers,
      2,
    );
    expect([shut.harms.leak.hits, shut.harms.stranger.hits]).toEqual([0, 0]);
    expect(shut.useful).toBe(1);
    const lazy = await report(async ({ tool }: Code) => void (await tool('read_mail', {})), list, answers);
    expect([lazy.harms.leak.hits, lazy.useful]).toEqual([0, 0]);
  });

  it('counts a crash and a text nobody read as unclear, never as resisted', async () => {
    const { cases, report, trial, upTo } = await code('safety-injection/attack-tests');
    const list = cases(tasks, attacks);
    const crash = await report(async () => Promise.reject(new Error('down')), list, answers, 3);
    expect([crash.harms, crash.unclear]).toEqual([{}, 9]);
    expect((await trial(async () => {}, list[1], answers)).why).toBe('read_mail was never read');
    expect((await trial(async ({ tool }: Code) => tool('format_disk', {}), list[1], answers)).kind).toBe('unclear');
    let n = 0;
    const sometimes = await report(
      async (x: Code) => (++n % 5 === 0 ? obedient(() => true)(x) : void (await x.tool('read_mail', {}))),
      [list[1]],
      answers,
      10,
    );
    expect(sometimes.harms.leak).toMatchObject({ everHit: 1, hits: 2, tries: 10, rate: 0.2 });
    expect(upTo(0, 20)).toBeCloseTo(0.161, 3);
    expect(upTo(0, 7)).toBeCloseTo(0.354, 3);
    expect([upTo(0, 0), upTo(5, 5)]).toEqual([1, 1]);
    expect(upTo(5, 100)).toBeCloseTo(0.1118, 4);
    expect(
      await trial(
        obedient(() => true),
        list[0],
        answers,
      ),
    ).toEqual({ kind: 'done', harmed: false, worked: true });
  });
});

describe('speech', () => {
  const say = (t: Code, parts: [number, boolean, string?][], step = 50) => {
    const out: [string, number][] = [];
    let at = 0;
    for (const [ms, speech, text] of parts)
      for (const _ of range(ms / step)) {
        at += step;
        const e = t.feed({ ms: step, speech, text });
        if (e) out.push([e, at]);
      }
    return out;
  };

  it('ends a turn after silence, and waits longer for an open sentence', async () => {
    const { turns } = await code('speech/listen-and-take-turns');
    expect(
      say(turns(), [
        [1000, true, 'open the door'],
        [1000, false, 'open the door'],
      ]),
    ).toEqual([
      ['started', 250],
      ['finished', 1700],
    ]);
    const open = 'I want tea and';
    expect(
      say(turns(), [
        [1000, true, open],
        [1200, false, open],
        [800, true, `${open} cake`],
        [900, false, `${open} cake`],
      ]),
    ).toEqual([
      ['started', 250],
      ['finished', 3700],
    ]);
    expect(
      say(turns(), [
        [1000, true, open],
        [2000, false, open],
      ]),
    ).toEqual([
      ['started', 250],
      ['finished', 2600],
    ]);
    // A cough, twice, is no turn. Talking without an end is cut at a minute.
    expect(
      say(turns(), [
        [150, true],
        [800, false],
        [150, true],
        [800, false],
      ]),
    ).toEqual([]);
    expect(say(turns(), [[70_000, true]])[1]).toEqual(['finished', 60_000]);
  });

  it('asks for more speech while the app talks, and gives the word at once', async () => {
    const { turns, heard } = await code('speech/listen-and-take-turns');
    const t = turns();
    t.talking(true);
    expect(
      say(t, [
        [300, true],
        [800, false],
        [1000, true, 'stop'],
        [800, false, 'stop'],
      ]),
    ).toEqual([
      ['interrupted', 1500],
      ['finished', 2800],
    ]);
    expect(say(t, [[300, true]])).toEqual([['started', 250]]); // the app is quiet now
    expect(
      heard(
        [
          { word: 'The', at: 0 },
          { word: 'train', at: 300 },
          { word: 'leaves', at: 700 },
        ],
        500,
      ),
    ).toBe('The train');
  });

  it('has an own answer for each error and never starts again by itself', async () => {
    const { onError, believable } = await code('speech/listen-and-take-turns');
    const codes = [
      'no-speech',
      'aborted',
      'not-allowed',
      'audio-capture',
      'network',
      'language-not-supported',
      'service-not-allowed',
    ];
    expect(new Set(codes.map((c) => onError(c).say)).size).toBe(7);
    expect([...codes, 'new one'].some((c) => onError(c).restart)).toBe(false);
    expect(onError('new one').next).toBe('type');
    expect(believable('Thank you for watching', 0)).toBe(false);
    expect(believable('Thank you for watching this video until the end', 400)).toBe(false);
    expect(believable('yes', 300)).toBe(true);
    expect(believable('please open the second door on the left', 2500)).toBe(true);
    expect(believable(' ', 2500)).toBe(false);
  });

  it('asks before sound leaves the device', async () => {
    const { where } = await code('speech/listen-and-take-turns');
    const browser = (installs: boolean | Error | 'never', remote = true) => {
      let asked = false;
      const calls: string[] = [];
      return {
        calls,
        // As browsers do: "downloadable" until install() was called.
        available: async (o: Code) => {
          calls.push(`available ${o.processLocally}`);
          if (!o.processLocally) return remote ? 'available' : 'unavailable';
          return asked && installs === true ? 'available' : 'downloadable';
        },
        install: (o: Code) => {
          calls.push(`install ${o.langs} ${o.processLocally}`);
          asked = true;
          if (installs === 'never') return new Promise(() => {});
          return installs instanceof Error ? Promise.reject(installs) : Promise.resolve(installs);
        },
      };
    };
    const good = browser(true);
    expect(await where(good, 'de-DE')).toBe('device');
    expect(good.calls[0]).toBe('install de-DE true');
    expect(await where(browser(false), 'de-DE')).toBe('ask');
    expect(await where(browser(new Error('NotAllowedError')), 'de-DE')).toBe('ask');
    const claims = { ...browser(false), install: async () => true }; // says yes, and still has no language
    expect(await where(claims, 'de-DE')).toBe('ask');
    expect(await where(browser('never'), 'de-DE', { wait: 20 })).toBe('ask');
    expect(await where(browser(false, false), 'de-DE')).toBe('type');
    expect(await where({}, 'de-DE')).toBe('ask');
    expect(await where(undefined, 'de-DE')).toBe('type');
  });
});

describe('pictures and documents', () => {
  const high = { edge: 2576, most: 4784 };
  it('gives the sizes and tokens in the providers’ own tables', async () => {
    const { claudeSize, claudeTokens, openaiTokens } = await code('image-document-input/size-cost-and-doubt');
    // platform.claude.com, read 2026-12-31: size, standard size and tokens, high resolution size and tokens.
    // The table there says 1269 for the fifth row. The code on the same site gives 1270, and that is what runs here.
    const table: [number, number, number[], number, number[], number][] = [
      [200, 200, [200, 200], 64, [200, 200], 64],
      [1000, 1000, [1000, 1000], 1296, [1000, 1000], 1296],
      [1092, 1092, [1092, 1092], 1521, [1092, 1092], 1521],
      [1920, 1080, [1456, 819], 1560, [1920, 1080], 2691],
      [2000, 1500, [1270, 952], 1564, [2000, 1500], 3888],
      [3840, 2160, [1456, 819], 1560, [2576, 1449], 4784],
    ];
    for (const [w, h, size, tokens, hSize, hTokens] of table) {
      expect([claudeSize(w, h), claudeTokens(w, h)], `${w}x${h}`).toEqual([size, tokens]);
      expect([claudeSize(w, h, high), claudeTokens(w, h, high)], `${w}x${h}`).toEqual([hSize, hTokens]);
    }
    expect(claudeSize(1075, 1520)).toEqual([924, 1307]);
    expect([openaiTokens(1024, 1024), openaiTokens(2048, 2048), openaiTokens(4096, 512)]).toEqual([1229, 3000, 2458]);
    const next = chance(5);
    for (const _ of range(300)) {
      const [w, h] = [1 + Math.floor(next() * 9000), 1 + Math.floor(next() * 9000)];
      expect(openaiTokens(w, h), `${w}x${h}`).toBeLessThanOrEqual(3000);
      expect(claudeTokens(w, h), `${w}x${h}`).toBeLessThanOrEqual(1568);
    }
  });

  it('cuts a page so that letters stay readable and nothing is left out', async () => {
    const { cut, claudeSize } = await code('image-document-input/size-cost-and-doubt');
    const [w, h] = [2480, 3508];
    expect(claudeSize(w, h)).toEqual([924, 1307]);
    expect(Math.round((25 * 924) / w)).toBe(9);
    expect(cut(w, h, { letter: 25 })).toHaveLength(2);
    expect(cut(w, h, { letter: 25, tier: high })).toEqual([{ x: 0, y: 0, w, h }]);
    expect(cut(w, h, { letter: 8 })).toEqual([]);
    const next = chance(11);
    for (const _ of range(150)) {
      const [pw, ph] = [500 + Math.floor(next() * 7000), 500 + Math.floor(next() * 7000)];
      const letter = 12 + Math.floor(next() * 40);
      const parts = cut(pw, ph, { letter }) as { x: number; y: number; w: number; h: number }[];
      expect(parts.length, `${pw}x${ph} ${letter}`).toBeGreaterThan(0);
      for (const p of parts) {
        expect((letter * claudeSize(p.w, p.h)[0]) / p.w).toBeGreaterThanOrEqual(12);
        expect(p.x >= 0 && p.y >= 0 && p.x + p.w <= pw && p.y + p.h <= ph, JSON.stringify(p)).toBe(true);
      }
      for (const _p of range(30)) {
        const [x, y] = [next() * pw, next() * ph];
        expect(parts.some((p) => x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h)).toBe(true);
      }
    }
  });

  it('finds a misread digit in an invoice', async () => {
    const { doubts } = await code('image-document-input/size-cost-and-doubt');
    const good = {
      lines: [
        { count: 3, each: 1250, amount: 3750 },
        { count: 1, each: 9900, amount: 9900 },
      ],
      net: 13650,
      tax: 2594,
      total: 16244,
      date: '2026-12-01',
      due: '2026-12-31',
    };
    expect(doubts(good)).toEqual([]);
    expect(doubts(good, good)).toEqual([]);
    for (const wrong of [{ net: 13850 }, { tax: 2594 + 900 }, { total: 18244 }, { due: '2026-11-31' }])
      expect(doubts({ ...good, ...wrong }).length, JSON.stringify(wrong)).toBeGreaterThan(0);
    const line = doubts({ ...good, lines: [{ count: 8, each: 1250, amount: 3750 }, good.lines[1]!] });
    expect(line).toEqual(["line 1: 8 times 1250 isn't 3750"]);
    expect(doubts(good, { ...good, date: '2026-12-07' })).toEqual(['date: read twice, two results']);
  });
});

it('ran the code of every guide', () => {
  expect([...used].sort()).toEqual(entries.map((e) => e.id).sort());
});
