// The guides in electron/knowledge/packs/starters-19.json: seven things beginners ask for. Each JavaScript example is
// taken out of the guide as it is written there and run here. tests/qa/kn19-starters/lab has the rest, on real servers.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { ASKED } from '../../../electron/knowledge/asked';
import { bundledKnowledge } from '../../../electron/knowledge/catalog';
import { searchKnowledge } from '../../../electron/knowledge/retrieve';
import { checkEntry } from '../../../electron/knowledge/schema';

const ROOT = path.join(import.meta.dirname, '../../..');
const PACKS = path.join(ROOT, 'electron/knowledge/packs');
const LAB = path.join(ROOT, 'tests/qa/kn19-starters');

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
const entries = readPack('starters-19.json');

// The examples are plain JavaScript, so their functions come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = any;
const used = new Set<string>();
const jsOf = (e: Entry) => [...e.body.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).join('\n');
async function code(id: string, from = entries): Promise<Record<string, Code>> {
  const entry = from.find((e) => e.id === id);
  if (!entry) throw new Error(`no guide ${id}`);
  used.add(entry.id);
  const text = Buffer.from(jsOf(entry)).toString('base64');
  return (await import(/* @vite-ignore */ `data:text/javascript;base64,${text}`)) as Record<string, Code>;
}

describe('the pack', () => {
  it('has seven guides in the agreed form', () => {
    const bad: string[] = [];
    for (const e of entries) {
      const say = (what: string) => bad.push(`${e.id}: ${what}`);
      if (Object.keys(e).join() !== 'id,title,summary,when,keywords,body,sources,reviewed,evidence') say('fields');
      const { problems } = checkEntry(e, e.id);
      if (problems.length) say(JSON.stringify(problems));
      if (e.keywords.length < 8 || new Set(e.keywords).size !== e.keywords.length) say('keywords');
      if (e.sources.length < 3 || new Set(e.sources).size !== e.sources.length) say('sources');
      const heads = [...e.body.replace(/^```[\s\S]*?^```$/gm, '').matchAll(/^## (.+)$/gm)].map((h) => h[1]!);
      if (heads.slice(0, 5).join() !== 'Decision,Alternatives,Worked example,Failure modes,Checks')
        say(`parts ${heads}`);
      if (heads.length !== 6 || !/^(Limits|Dates \(read 2026-12-31\))$/.test(heads[5]!)) say(`last part ${heads[5]}`);
      const part = (name: string) => e.body.split(`\n## ${name}\n`)[1]?.split('\n## ')[0] ?? '';
      const fails = part('Failure modes').match(/^- .*$/gm) ?? [];
      if (fails.length < 5 || fails.some((f) => !f.startsWith('- **') || !f.includes('Fix'))) say('failure modes');
      const checks = part('Checks').match(/^- .*$/gm) ?? [];
      if (!checks.at(-1)?.includes('tests/unit/knowledge/starters-19.test.ts')) say('proof');
      if (checks.length < 4) say('too few checks');
      if (e.body.length > 9000) say(`${e.body.length} characters`);
      if (e.evidence !== 'tested' || e.reviewed !== '2026-12-31') say('evidence');
      const words = [e.title, e.summary, e.when, e.body, ...e.keywords, ...e.sources].join('\n');
      if (/[\u2013\u2014]/.test(words)) say('a long dash');
      if (/\b[A-Z]:[\\/]|\/home\/|\/Users\//.test(words)) say('a path of somebody');
    }
    expect(bad).toEqual([]);
    expect(entries).toHaveLength(7);
  });

  it('names only guides that exist', () => {
    const ids = new Set(
      readdirSync(PACKS)
        .filter((f) => f.endsWith('.json'))
        .flatMap(readPack)
        .map((e) => e.id),
    );
    const named = entries.flatMap((e) =>
      [...e.body.matchAll(/\b(?:ai|backend|data|saas|vr|web)\/[a-z-]+\/[a-z0-9-]+\b/g)].map((m) => m[0]),
    );
    expect(named.filter((n) => !ids.has(n))).toEqual([]);
  });

  it('says nothing twice, neither here nor in another pack', () => {
    const runs = (e: Entry) => {
      const words = e.body
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/^- Proof.*$/gm, ' ')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      return new Set(words.slice(8).map((_, i) => words.slice(i, i + 9).join(' ')));
    };
    const others = readdirSync(PACKS)
      .filter((f) => f.endsWith('.json') && f !== 'starters-19.json')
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
  const json = (file: string) => JSON.parse(readFileSync(path.join(LAB, file), 'utf8'));
  const ask = (query: string) =>
    searchKnowledge(bundledKnowledge(), { query }, { allowRoblox: false }, new Date()).hits.map((h) => h.id);

  it('has 40 to 75 plain words for each guide, each once', () => {
    const words = json('asked.json') as Record<string, string>;
    expect(Object.keys(words).sort()).toEqual(entries.map((e) => e.id).sort());
    for (const [id, line] of Object.entries(words)) {
      expect(ASKED[id], id).toBe(line);
      const list = line.split(' ');
      expect(new Set(list).size, id).toBe(list.length);
      expect(list.length, id).toBeGreaterThanOrEqual(40);
      expect(list.length, id).toBeLessThanOrEqual(75);
      expect(line, id).toMatch(/^[a-z0-9 ]+$/);
    }
  });

  it('puts each guide first for its own title', () => {
    for (const e of entries) expect(ask(e.title)[0], e.title).toBe(e.id);
  });

  it('finds 18 of the 21 questions, written before the words, in the first three', () => {
    const questions = json('questions.json') as { q: string; id: string }[];
    // A formatter may change the line breaks, but nobody the questions.
    const lock = createHash('sha256').update(JSON.stringify(questions)).digest('hex');
    expect(lock).toBe(readFileSync(path.join(LAB, 'questions.sha256'), 'utf8').trim());
    expect(questions).toHaveLength(21);
    const rows = questions.map(({ q, id }) => ({ q, place: ask(q).indexOf(id) + 1, first: ask(q)[0] }));
    const late = rows.filter((r) => r.place !== 1).map((r) => `${r.q}: place ${r.place}, first ${r.first}`);
    expect(rows.filter((r) => r.place > 0 && r.place <= 3).length, late.join('\n')).toBeGreaterThanOrEqual(18);
  });
});

describe('the first hours after a break-in', () => {
  const id = 'backend/break-in/the-first-hours';
  it('changes the key that opens others first', async () => {
    const { changeOrder } = await code(id);
    const keys = [
      { name: 'database', abused: true },
      { name: 'payments' },
      { name: 'cloud', opens: ['database', 'payments'] },
      { name: 'mailbox', opens: ['cloud', 'code host'] },
      { name: 'code host', opens: ['payments'] },
    ];
    expect(changeOrder(keys)).toEqual(['mailbox', 'cloud', 'database', 'code host', 'payments']);
    expect(changeOrder([{ name: 'mail' }, { name: 'bank', abused: true }])).toEqual(['bank', 'mail']);
    expect(() =>
      changeOrder([
        { name: 'a', opens: ['b'] },
        { name: 'b', opens: ['a'] },
      ]),
    ).toThrow(/together.*a, b/);
  });

  it('gives the deadlines of the table', async () => {
    const { whoToTell } = await code(id);
    const aware = '2026-12-31T09:00Z';
    const all = whoToTell({ aware, risk: 'high', people: { eu: 10, california: 501, canada: 1, elsewhere: 3 } });
    expect(all.map((x: { by: string }) => x.by)).toEqual([
      '2027-01-03T09:00:00.000Z',
      'at once',
      '2027-01-30T09:00:00.000Z',
      '15 days after telling the people',
      'as soon as feasible',
      'today',
    ]);
    expect(whoToTell({ aware, risk: 'unlikely', people: { eu: 10 } })).toEqual([]);
    expect(whoToTell({ aware, risk: 'some', people: { california: 500 } })).toHaveLength(1);
    expect(whoToTell({ aware, risk: 'high', people: { eu: 9 }, forAnotherCompany: true })[0].law).toBe('GDPR 33(2)');
    expect(() => whoToTell({ aware: 'yesterday', people: {} })).toThrow(/write the time/);
  });
});

describe('search on a site', () => {
  const id = 'web/site-search/full-text-typos-and-ranking';
  const PRODUCTS = [
    [1, 'Electric kettle', 'water boiler', 'Boils a litre.'],
    [2, 'Mug', 'cup', 'For tea.'],
    [3, 'Lamp', 'light', 'Stands beside the kettle.'],
  ] as const;
  const shop = async (products: readonly (readonly (string | number)[])[]) => {
    const made = await code(id);
    const db = new DatabaseSync(':memory:');
    db.exec(made.SETUP);
    const add = db.prepare('INSERT INTO products VALUES (?, ?, ?, ?)');
    for (const p of products) add.run(...p);
    made.learnWords(db);
    return { ...made, db } as Record<string, Code>;
  };
  const names = (r: { rows: { name: string }[] }) => r.rows.map((x) => x.name);

  it('puts the name before the text, mends a typing mistake, and says so', async () => {
    const { search, db } = await shop(PRODUCTS);
    expect(names(search(db, 'kettle'))).toEqual(['Electric kettle', 'Lamp']);
    expect(search(db, 'kettle').shown).toBeNull();
    expect(search(db, 'ketlte')).toMatchObject({ shown: 'kettle' });
    expect(search(db, 'bicycle')).toEqual({ rows: [], shown: null });
  });

  it('follows changed and deleted products', async () => {
    const { search, db } = await shop(PRODUCTS);
    db.exec("UPDATE products SET name = 'Teapot' WHERE id = 1; DELETE FROM products WHERE id = 3");
    expect(names(search(db, 'teapot'))).toEqual(['Teapot']);
    expect(names(search(db, 'kettle'))).toEqual([]);
    expect(() => db.exec("INSERT INTO find(find) VALUES ('integrity-check')")).not.toThrow();
  });

  it('takes whatever is typed', async () => {
    const { search, db } = await shop(PRODUCTS);
    for (const odd of ['', '"', "it's", '-', 'NOT', 'a AND', '*', 'name:mug', 'x'.repeat(5000)])
      expect(() => search(db, odd), odd).not.toThrow();
  });

  it.skipIf(!existsSync(LAB))('has the numbers in the text', async () => {
    const { products, searches } = JSON.parse(readFileSync(path.join(LAB, 'lab/searches.json'), 'utf8'));
    const { search, failing, db } = await shop(products);
    const like = db.prepare("SELECT id FROM products WHERE name||' '||tags||' '||body LIKE '%'||?||'%' ORDER BY id");
    const index = (q: string) => {
      const r = search(db, q);
      return r.shown ? [] : r.rows;
    };
    const good = (find: (q: string) => unknown) => searches.length - failing(searches, find).length;
    expect([searches.length, good((q) => like.all(q)), good(index), good((q) => search(db, q).rows)]).toEqual([
      14, 5, 9, 14,
    ]);
    expect(failing([{ q: 'mug', want: null }], (q: string) => search(db, q).rows)).toHaveLength(1);
  });

  it.skipIf(!existsSync(LAB))('ran on Postgres with the SQL as it stands', () => {
    const body = entries.find((e) => e.id === id)!.body;
    const sql = [...body.matchAll(/^```sql\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).join('\n');
    const ran = JSON.parse(readFileSync(path.join(LAB, 'lab/ran.json'), 'utf8'));
    expect(Object.values(ran[id])).toEqual([createHash('sha256').update(sql).digest('hex')]);
  });
});

describe('a first website with a domain', () => {
  const id = 'web/first-website/online-with-your-own-domain';
  it('names the record that sends people to the wrong site', async () => {
    const { wrongRecords, GITHUB } = await code(id);
    const host = { ...GITHUB, name: 'demo.github.io' };
    const www = { a: GITHUB.a, aaaa: GITHUB.aaaa, cname: ['Demo.github.io.'] };
    const right = { a: GITHUB.a, aaaa: [], cname: [], www };
    expect(wrongRecords(right, host)).toEqual([]);
    expect(wrongRecords({ ...right, aaaa: ['2001:db8::1'] }, host)).toEqual([
      'the name itself: some visitors get the old site, delete 2001:db8::1',
    ]);
    expect(wrongRecords({ ...right, a: ['192.0.2.1'] }, host)[0]).toContain('another host, 192.0.2.1');
    expect(wrongRecords({ ...right, www: { a: [], aaaa: [], cname: [] } }, host)[0]).toContain('www: no record');
    expect(wrongRecords({ ...right, www: { ...www, cname: ['old.example.'] } }, host)[0]).toContain('old.example.');
  });

  it('tells "no record" from "no answer"', async () => {
    const { look } = await code(id);
    const dns = (why: string) => ({
      resolve: async (name: string, type: string) => {
        if (type === 'A' && name === 'example.com') return ['192.0.2.1'];
        throw Object.assign(new Error(why), { code: why });
      },
    });
    expect(await look('example.com', dns('ENODATA'))).toMatchObject({ a: ['192.0.2.1'], ns: [], www: { a: [] } });
    await expect(look('example.com', dns('ETIMEOUT'))).rejects.toThrow('ETIMEOUT');
  });

  it('adds up the years', async () => {
    const { costOver } = await code(id);
    expect([costOver(5, 11.81, 11.81), costOver(5, 2.57, 43.77)]).toEqual([59.05, 177.65]);
  });
});

describe('prices from other sites', () => {
  const id = 'data/web-collection/prices-and-pages-from-other-sites';
  const servers: http.Server[] = [];
  afterAll(() => servers.forEach((s) => s.close()));
  const site = async (
    answer: (url: string, n: number, req: http.IncomingMessage, res: http.ServerResponse) => void,
  ) => {
    let n = 0;
    const server = http.createServer((req, res) => answer(req.url!, ++n, req, res));
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };

  it('reads robots.txt answers as RFC 9309 says', async () => {
    const { robotsVerdict } = await code(id);
    expect([200, 404, 403, 500, 0].map(robotsVerdict)).toEqual([
      'read the rules',
      'all allowed',
      'all allowed',
      'keep out for now',
      'keep out for now',
    ]);
  });

  it('waits as long as the site says', async () => {
    const { waitAfter } = await code(id);
    const now = Date.parse('2026-12-31T09:00:00Z');
    expect(waitAfter(429, '120', 0, now)).toBe(120_000);
    expect(waitAfter(503, 'Thu, 31 Dec 2026 09:05:00 GMT', 0, now)).toBe(300_000);
    expect([0, 1, 2, 3, 4].map((t) => waitAfter(429, null, t, now))).toEqual([30_000, 60_000, 120_000, 240_000, null]);
    expect([waitAfter(403, null, 0), waitAfter(404, null, 0)]).toEqual([null, 0]);
  });

  it('goes easy on a real server, asks again after 429 and stops at 403', async () => {
    const { collect, priceOn } = await code(id);
    const seen: string[] = [];
    const base = await site((url, n, req, res) => {
      seen.push(`${url} ${req.headers['user-agent']}`);
      if (url === '/b' && n === 2) return void res.writeHead(429, { 'retry-after': '45' }).end();
      if (url === '/gone') return void res.writeHead(404).end();
      if (url === '/no') return void res.writeHead(403).end();
      if (req.headers['if-none-match'] === '"1"') return void res.writeHead(304).end();
      const offer = { '@graph': [{ '@type': 'Product', offers: [{ price: '1299.00', priceCurrency: 'EUR' }] }] };
      res.writeHead(200, { etag: '"1"' });
      res.end(
        `<script type="application/ld+json">{broken</script><script type="application/ld+json">${JSON.stringify(offer)}</script>`,
      );
    });
    const waits: number[] = [];
    const known = new Map();
    const options = {
      allowed: (u: string) => !u.endsWith('/private'),
      agent: 'demo',
      known,
      sleep: async (ms: number) => void waits.push(ms),
    };
    const first = await collect(
      ['/a', '/private', '/b', '/gone', '/no', '/later'].map((u) => base + u),
      options,
    );
    expect(waits).toEqual([5000, 45_000, 5000, 5000]);
    expect(first.stopped).toBe(`403 at ${base}/no`);
    expect(seen).toEqual(['/a demo', '/b demo', '/b demo', '/gone demo', '/no demo']);
    expect(first.pages.map((p: Code) => p.skipped ?? priceOn(p.html))).toEqual([
      { price: 1299, currency: 'EUR' },
      'robots.txt',
      { price: 1299, currency: 'EUR' },
      404,
    ]);
    const again = await collect([`${base}/a`], options);
    expect(again.pages[0]).toMatchObject({ same: true });
    expect(priceOn(again.pages[0].html)).toEqual({ price: 1299, currency: 'EUR' });
  });

  it('asks a person about odd prices', async () => {
    const { judge, priceOn } = await code(id);
    const eur = (price: number) => ({ price, currency: 'EUR' });
    expect([judge(eur(100), eur(95)), judge(eur(100), eur(100)), judge(null, eur(1))]).toEqual([
      '-5.0%',
      'same',
      'first price',
    ]);
    expect(judge(eur(100), eur(10))).toContain('yourself');
    expect(judge(eur(100), { price: 100, currency: 'USD' })).toContain('currency');
    expect(judge(eur(100), priceOn('<b>99</b>'))).toContain('no price');
  });
});

describe('a Discord bot', () => {
  const id = 'backend/chat-bots/first-discord-bot';
  it("knows Discord's rules for commands", async () => {
    const { commands, problems } = await code(id);
    expect(problems(commands)).toEqual([]);
    const o = (name: string, required = false) => ({ name, description: 'x', required });
    const bad = [
      { name: 'Roll It', description: '' },
      { name: 'a', description: 'x', options: [o('one'), o('two', true)] },
      { name: 'a', description: 'x'.repeat(101), options: Array.from({ length: 26 }, (_, i) => o(`o${i}`)) },
    ];
    expect(problems(bad)).toHaveLength(6);
  });

  it('always answers, and says that it is thinking when it takes long', async () => {
    const { answer } = await code(id);
    const use = async (run: () => unknown) => {
      const log: string[] = [];
      const say = (kind: string) => async (x?: { content: string }) => void log.push(x ? `${kind} ${x.content}` : kind);
      const i = {
        commandName: 'x',
        options: { data: [] },
        reply: say('reply'),
        deferReply: say('defer'),
        editReply: say('edit'),
      };
      await answer(i, [{ name: 'x', run }], 20);
      return log;
    };
    expect(await use(() => 'hi')).toEqual(['reply hi']);
    expect(await use(() => new Promise((r) => setTimeout(() => r('late'), 60)))).toEqual(['defer', 'edit late']);
    const quiet = console.error;
    console.error = () => {};
    try {
      expect((await use(() => Promise.reject(new Error('planned'))))[0]).toContain('did not work');
    } finally {
      console.error = quiet;
    }
  });
});

describe('a broken WordPress', () => {
  const id = 'web/wordpress/broken-after-a-change';
  // The first line is the one WordPress 7.2 wrote in lab/wordpress.sh.
  const LOG = [
    '[31-Dec-2026 09:00:00 UTC] PHP Fatal error:  Uncaught Error: Call to undefined function demo_form_missing() in /srv/wp/wp-content/plugins/demo-form/demo-form.php:4',
    '[31-Dec-2026 09:01:00 UTC] PHP Warning:  Undefined variable in /srv/wp/wp-content/plugins/harmless/a.php on line 1',
    '[31-Dec-2026 09:02:00 UTC] PHP Parse error:  syntax error in D:\\wp\\wp-content\\themes\\demo\\functions.php on line 3',
    '[31-Dec-2026 09:03:00 UTC] PHP Fatal error:  Allowed memory size exhausted in /srv/wp/wp-includes/a.php on line 9',
  ].join('\n');
  it('names the folder in the log', async () => {
    const { culprits } = await code(id);
    expect(culprits(LOG)).toEqual(['WordPress itself or PHP', 'themes/demo', 'plugins/demo-form']);
    expect(culprits('')).toEqual([]);
  });

  it('gives the first step for what the lab saw', async () => {
    const { firstStep } = await code(id);
    const step = (status: number, text: string, login = 200) => firstStep({ status, text }, { status: login });
    expect(step(500, 'There has been a critical error on this website.', 500)).toContain('mail');
    expect(step(200, '')).toContain('choose a theme');
    expect(step(200, '', 500)).toContain('debug.log');
    expect(step(503, 'Briefly unavailable for scheduled maintenance.')).toContain('.maintenance');
    expect(step(500, 'Error establishing a database connection')).toContain('wp-config.php');
    expect(step(500, '')).toContain('.htaccess');
    expect(step(200, 'Hello')).toContain('answers');
  });
});

describe('a headset that will not connect', () => {
  const id = 'vr/pc-connection/headset-will-not-connect';
  it('goes from the symptom to one next step', async () => {
    const { nextStep } = await code(id);
    const ok = { system: 'windows', restarted: true, ways: 1, card: 'fine' };
    const cable = { ...ok, way: 'cable' };
    const wifi = { ...ok, way: 'wifi' };
    const CASES = [
      [{ ...cable, system: 'mac' }, 'Mac'],
      [{ ...cable, restarted: false }, 'restart'],
      [{ ...cable, ways: 2 }, 'all ways but one'],
      [{ ...cable, listed: false }, 'another port'],
      [{ ...cable, listed: true, usb: 2 }, 'turn the plug'],
      [{ ...wifi, listed: false }, 'same network'],
      [{ ...wifi, listed: true, pcOnCable: false, drops: true }, 'router by cable'],
      [{ ...wifi, listed: true, pcOnCable: true, band: 2.4, drops: true }, '5 GHz'],
      [{ ...wifi, listed: true, pcOnCable: true, band: 5, drops: true }, '80 MHz'],
      [{ ...cable, listed: true, usb: 3, picture: false }, 'fast graphics card'],
      [{ ...wifi, listed: true, picture: true, game: 'on the monitor' }, 'runtime'],
      [{ ...ok }, 'ask the maker'],
    ] as const;
    for (const [s, words] of CASES) expect(nextStep(s), words).toContain(words);
  });

  it('goes on when a step did not help, and ends', async () => {
    const { nextStep } = await code(id);
    const s = { way: 'cable', listed: false };
    const tried: string[] = [];
    while (!nextStep(s, tried).includes('ask the maker')) tried.push(nextStep(s, tried));
    expect(tried).toHaveLength(2);
    expect(tried[1]).toContain('firewall');
  });
});

it('ran the code of every guide', () => {
  expect([...used].sort()).toEqual(entries.map((e) => e.id).sort());
});
