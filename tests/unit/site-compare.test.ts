import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUILTIN_SKILLS } from '../../electron/skills/builtin';

// The comparison pages against the checked facts. The pages are rendered here as the site's build renders them,
// so a cell that says something else than the file fails. It needs the site's own packages (npm ci in site).
const SITE = path.resolve(__dirname, '..', '..', 'site');
type Fact = {
  id: string;
  app: string;
  app_name: string;
  row: string;
  row_label: string;
  verdict: string;
  answer: string;
  url: string;
  read_on: string;
};
// The build fills in how many guides and skills there are. They are counted here apart from it.
const PACKS = path.resolve(SITE, '..', 'electron/knowledge/packs');
const COUNTS = {
  guides: readdirSync(PACKS)
    .filter((f) => f.endsWith('.json'))
    .reduce((n, f) => n + (JSON.parse(readFileSync(path.join(PACKS, f), 'utf8')) as unknown[]).length, 0),
  skills: BUILTIN_SKILLS.length,
};
// Our own version and its day come from the release notes, so a later day needs no change here.
const NEWEST = (
  JSON.parse(readFileSync(path.resolve(SITE, '..', 'release/notes.json'), 'utf8')) as {
    version: string;
    date: string;
  }[]
)[0]!;
const longDay = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
const FACTS = (JSON.parse(readFileSync(path.join(SITE, 'src/lib/data/compare-facts.json'), 'utf8')) as Fact[]).map(
  (f) => ({
    ...f,
    answer: f.answer
      .replace('{guides}', `${COUNTS.guides}`)
      .replace('{skills}', `${COUNTS.skills}`)
      .replace('{version}', NEWEST.version)
      .replace('{released}', longDay(NEWEST.date)),
  }),
);
const fact = (id: string) => FACTS.find((f) => f.id === id);
const unescape = (s: string) =>
  s
    .replace(/<!--.*?-->/gs, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');

describe('the facts', () => {
  it('have a known verdict, a source and a date in every cell', () => {
    expect(FACTS.length).toBeGreaterThan(0);
    for (const f of FACTS) {
      expect(['yes', 'partly', 'no', 'not found'], f.id).toContain(f.verdict);
      expect(f.url, f.id).toMatch(/^https:\/\//);
      expect(f.read_on, f.id).toMatch(/^\d{4}-\d\d-\d\d$/);
      expect(f.answer, f.id).not.toMatch(/[{}]/);
    }
  });
});

describe.skipIf(!existsSync(path.join(SITE, 'node_modules')))('the comparison pages', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let server: any;
  let words: { allClaims: () => { text: string; on: Record<string, string> }[] };
  const html: Record<string, string> = {};

  beforeAll(async () => {
    const before = process.cwd();
    const vite = pathToFileURL(path.join(SITE, 'node_modules/vite/dist/node/index.js')).href;
    const { createServer } = await import(/* @vite-ignore */ vite);
    process.chdir(SITE);
    try {
      server = await createServer({
        root: SITE,
        configFile: path.join(SITE, 'vite.config.js'),
        server: { middlewareMode: true, hmr: false, ws: false },
        appType: 'custom',
        logLevel: 'error',
      });
      const { render } = await server.ssrLoadModule('svelte/server');
      for (const page of ['compare', 'compare/t3-code', 'compare/orca']) {
        const mod = await server.ssrLoadModule(`/src/routes/${page}/+page.svelte`);
        html[page] = render(mod.default).body;
      }
      words = await server.ssrLoadModule('/src/lib/compare.js');
    } finally {
      process.chdir(before);
    }
  }, 120_000);
  afterAll(() => server?.close());

  const cells = (page: string) =>
    [...(html[page] ?? '').matchAll(/<td[^>]*data-fact="([^"]+)"[^>]*>(.*?)<\/td>/gs)].map(
      ([, id = '', body = '']) => ({
        id,
        verdict: unescape(/<strong[^>]*>.*?<\/svg>(.*?)<\/strong>/s.exec(body)?.[1] ?? '')
          .trim()
          .toLowerCase(),
        answer: unescape(/<p[^>]*>(.*?)<\/p>/s.exec(body)?.[1] ?? '').trim(),
        url: unescape(/<a href="([^"]+)"/.exec(body)?.[1] ?? ''),
      }),
    );

  it.each([
    ['compare/t3-code', ['nightport', 't3code']],
    ['compare/orca', ['nightport', 'orca']],
    ['compare', [...new Set(FACTS.map((f) => f.app))]],
  ])('%s shows every shared row with the verdict, answer and source of the file', (page, apps) => {
    const rows = FACTS.filter((f) => f.app === 'nightport' && apps.every((a) => fact(`${a}.${f.row}`))).map(
      (f) => f.row,
    );
    const want = rows
      .flatMap((r) => apps.map((a) => fact(`${a}.${r}`)!))
      .map(({ id, verdict, answer, url }) => ({ id, verdict, answer, url }));
    expect(want.length).toBe(rows.length * apps.length);
    expect(rows.length).toBeGreaterThan(20);
    expect(cells(page)).toEqual(want);
  });

  it.each(['compare/t3-code', 'compare/orca', 'compare'])(
    '%s has real row and column headings, and the day of the facts',
    (page) => {
      const tables = [...(html[page] ?? '').matchAll(/<table.*?<\/table>/gs)].map((m) => m[0]);
      expect(tables.length).toBeGreaterThan(5);
      for (const t of tables) {
        const body = /<tbody.*<\/tbody>/s.exec(t)![0];
        expect(t.match(/<th [^>]*scope="col"/g)!.length).toBe(
          1 + body.match(/<td /g)!.length / body.match(/<tr /g)!.length,
        );
        expect(body.match(/<th [^>]*scope="row"/g)!.length).toBe(body.match(/<tr /g)!.length);
      }
      const read = FACTS[0]?.read_on ?? '';
      const day = new Date(`${read}T00:00:00Z`).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      });
      if (FACTS.every((f) => f.read_on === read)) expect(unescape(html[page] ?? '')).toContain(`Checked ${day}`);
    },
  );

  it('rest every written sentence on cells that still say what they said', () => {
    for (const c of words.allClaims()) {
      for (const [id, verdict] of Object.entries(c.on))
        expect(`${id} ${fact(id)?.verdict}`, c.text).toBe(`${id} ${verdict}`);
    }
  });

  it('link only to rows that are on the page', () => {
    for (const [page, body] of Object.entries(html)) {
      const ids = new Set([...body.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
      for (const [, to] of body.matchAll(/<a href="#([^"]+)"/g)) expect(ids.has(to), `${page}#${to}`).toBe(true);
    }
  });
});
