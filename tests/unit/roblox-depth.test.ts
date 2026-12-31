// The second Roblox pack: economy, genres and tools. Checks that each guide can be used, names its sources, claims no
// more than was run, and repeats neither another guide nor a Roblox card. The Luau in it is tested by its own tests
// under tests/unit/knowledge/roblox-depth/tests; they, the real builds and the real checkers run here when they are asked for.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { knowledgeFor } from '../../electron/knowledge/retrieve';
import { checkEntry } from '../../electron/knowledge/schema';

const ROOT = join(__dirname, '../..');
const PACKS = join(ROOT, 'electron/knowledge/packs');
const LAB = join(ROOT, 'tests/qa/roblox-depth');
const CODE = join(ROOT, 'tests/unit/knowledge/roblox-depth');
const CARDS = join(ROOT, 'electron/roblox/vault-template');
// The published source leaves tests/qa out: what needs that folder is skipped there.
const hasLab = existsSync(LAB);

// The everyday words of these guides, for as long as they aren't in asked.ts.
vi.mock('../../electron/knowledge/asked', async (original) => {
  const { ASKED } = await original<{ ASKED: Record<string, string> }>();
  const file = join(__dirname, '../qa/roblox-depth/asked.json');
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

const read = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const entries = JSON.parse(read(join(PACKS, 'roblox-depth.json'))) as Entry[];
const luau = (dir: string) => readdirSync(join(CODE, dir)).filter((f) => f.endsWith('.luau'));
const part = (e: Entry, name: string) =>
  e.body
    .split(/^## /m)
    .slice(1)
    .find((p) => p.startsWith(name)) ?? '';

/** Runs of nine words outside code, for finding text that is there twice. */
function runs(text: string): Set<string> {
  const words = text
    .replace(/```[\s\S]*?```/g, ' ')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const out = new Set<string>();
  for (let i = 0; i + 9 <= words.length; i++) out.add(words.slice(i, i + 9).join(' '));
  return out;
}

function markdown(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? markdown(join(dir, e.name)) : e.name.endsWith('.md') ? [join(dir, e.name)] : [],
  );
}

describe('the Roblox pack for economy, genres and tools', () => {
  it('covers the three topics with entries the library accepts', () => {
    const topics = entries.map((e) => e.id.split('/')[1]);
    for (const [topic, least] of [
      ['economy-monetization', 6],
      ['genre-library', 6],
      ['tooling', 5],
    ] as const)
      expect(topics.filter((t) => t === topic).length, topic).toBeGreaterThanOrEqual(least);
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
    for (const e of entries) {
      const checked = checkEntry(e, e.id);
      expect(checked.problems, e.id).toEqual([]);
      expect(checked.entry, e.id).toEqual(e);
      expect(new Set(e.keywords).size, e.id).toBe(e.keywords.length);
      expect(e.keywords.length, e.id).toBeGreaterThanOrEqual(6);
      expect(e.body.length, e.id).toBeLessThan(10_000);
      expect(e.body, e.id).not.toContain('{{');
    }
  });

  it('belongs to Roblox work only: without that, no entry can be found or read', () => {
    for (const e of entries) expect(e.id).toMatch(/^roblox\/[a-z-]+\/[a-z0-9-]+$/);
    const closed = knowledgeFor({ allowRoblox: false, workspaces: ['game'] });
    const open = knowledgeFor({ allowRoblox: true, workspaces: ['roblox'] });
    for (const e of entries) {
      expect(
        closed.search({ query: e.title }).hits.map((h) => h.id),
        e.id,
      ).not.toContain(e.id);
      expect(JSON.stringify(closed.read({ ids: [e.id] })), e.id).not.toContain(e.body.slice(0, 60));
      expect(
        open.search({ query: e.title }).hits.map((h) => h.id),
        e.id,
      ).toContain(e.id);
    }
  });

  it('gives a decision, an example, what goes wrong, and checks with numbers', () => {
    for (const e of entries) {
      for (const name of ['Decision and alternatives', 'Worked example', 'Failure modes', 'Checks', 'Proof and gaps'])
        expect(part(e, name).length, `${e.id}: ${name}`).toBeGreaterThan(80);
      expect(part(e, 'Failure modes').match(/^- /gm)?.length ?? 0, e.id).toBeGreaterThanOrEqual(4);
      const checks = part(e, 'Checks').match(/^- .*$/gm) ?? [];
      expect(checks.length, e.id).toBeGreaterThanOrEqual(3);
      expect(checks.filter((c) => /\d/.test(c)).length, e.id).toBeGreaterThanOrEqual(2);
    }
  });

  it('says of each genre that nobody measured a playtest, and what to build first', () => {
    const genres = entries.filter((e) => e.id.startsWith('roblox/genre-library/'));
    for (const e of genres) {
      expect(part(e, 'Proof and gaps'), e.id).toContain('There is no measured playtest for this guide');
      expect(part(e, 'Worked example'), e.id).toContain('**First session:**');
    }
  });

  it('dates the limits of Roblox where it names them', () => {
    // These change; a number without a day is worth nothing.
    for (const slug of [
      'odds-people-can-check',
      'who-may-see-which-offer',
      'pass-product-or-subscription',
      'videos-for-a-reward',
      'receipts-that-arrive-twice',
    ]) {
      const e = entries.find((x) => x.id === `roblox/economy-monetization/${slug}`);
      expect(e?.body, slug).toMatch(/pages? of 18 December 2026/);
    }
  });

  it('names primary pages, and no person, path or long dash', () => {
    const hosts = ['create.roblox.com', 'luau.org', 'rojo.space', 'kampfkarren.github.io'];
    for (const e of entries) {
      expect(e.sources.length, e.id).toBeGreaterThan(0);
      for (const s of e.sources) expect(hosts, `${e.id}: ${s}`).toContain(new URL(s).host);
      const all = JSON.stringify(e);
      expect(all, e.id).not.toMatch(/[\u2013\u2014]/);
      expect(all, e.id).not.toMatch(/[A-Z]:\\\\|\/Users\/|AppData|@[a-z0-9-]+\.(com|dev)/);
    }
  });

  it('says what was run and what was not, and names a test that is there', () => {
    for (const e of entries) {
      const proof = part(e, 'Proof and gaps');
      expect(proof, e.id).toMatch(/\bnot (run|proven)/i);
      const named = /`(tests\/[\w/.-]+\.test\.(?:luau|ts))`/.exec(proof)?.[1];
      expect(Boolean(named), e.id).toBe(e.evidence === 'tested');
      if (!named) continue;
      const test = read(join(ROOT, named));
      if (named.endsWith('.luau')) expect(proof, e.id).toContain('plain Luau');
      for (const m of e.body.matchAll(/^## Reference module: (\w+)$/gm))
        expect(test, `${e.id}: ${named} tests ${m[1]}`).toContain(`require("../modules/${m[1]}")`);
      if (e.body.includes('## Studio side: ')) expect(e.body, e.id).toContain('Type-checked only.');
    }
  });

  it('repeats neither itself, nor another pack, nor a Roblox card', () => {
    const seen = new Map<string, string>();
    for (const file of markdown(CARDS)) for (const r of runs(read(file))) seen.set(r, file.slice(CARDS.length + 1));
    for (const pack of readdirSync(PACKS).filter((f) => f !== 'roblox-depth.json'))
      for (const e of JSON.parse(read(join(PACKS, pack))) as Entry[]) for (const r of runs(e.body)) seen.set(r, e.id);
    const twice: string[] = [];
    for (const e of entries) {
      // The last section and the note over Studio code are the same sentence on purpose.
      const own = e.body.slice(0, e.body.indexOf('## Proof and gaps')).replace(/^Type-checked only\..*$/gm, '');
      for (const r of runs(own)) {
        const where = seen.get(r);
        if (where && where !== e.id) twice.push(`${e.id} and ${where}: ${r}`);
        seen.set(r, e.id);
      }
    }
    expect(twice).toEqual([]);
  });

  it("is found by the library's search in the words of each guide", () => {
    const library = knowledgeFor({ allowRoblox: true, workspaces: ['roblox'] });
    for (const [query, want] of [
      ['developer product receipt granted twice', 'economy-monetization/receipts-that-arrive-twice'],
      ['egg odds percentage with luck boost and pity', 'economy-monetization/odds-people-can-check'],
      ['paid random items restricted region PolicyService', 'economy-monetization/who-may-see-which-offer'],
      ['economy inflation simulation of coins and prices', 'economy-monetization/a-month-of-coins-on-paper'],
      ['game pass free trial gives permanent items', 'economy-monetization/pass-product-or-subscription'],
      ['trading duplication of pets', 'economy-monetization/trades-a-crash-cant-split'],
      ['rewarded video ads', 'economy-monetization/videos-for-a-reward'],
      ['tycoon droppers and buy buttons pacing', 'genre-library/tycoon-that-never-stalls'],
      ['tower defense waves balance', 'genre-library/tower-defense-waves'],
      ['obby jump distance', 'genre-library/obby-jumps-by-numbers'],
      ['rng aura collection drop chance', 'genre-library/collecting-that-has-an-end'],
      ['horror monster chase tension', 'genre-library/horror-that-lets-you-breathe'],
      ['murder mystery hidden role', 'genre-library/hidden-roles-without-leaks'],
      ['dress up voting', 'genre-library/dress-up-votes-that-feel-fair'],
      ['rojo reproducible build in CI', 'tooling/a-build-that-repeats'],
      ['strict type checking any casts', 'tooling/strict-types-and-a-short-list'],
      ['selene lint rules', 'tooling/which-check-finds-which-mistake'],
      ['mock data store in unit tests', 'tooling/a-store-that-fails-on-purpose'],
      ['ConfigService feature flag kill switch', 'tooling/switches-for-a-live-game'],
    ] as const) {
      const answer = library.search({ query });
      expect(answer.hits[0]?.id, query).toBe(`roblox/${want}`);
      expect(answer.gap, query).toBeNull();
    }
  });
});

describe('what is behind the pack', () => {
  // Written before the first search with them, and neither they nor the guides were changed to fit.
  const QUESTIONS = JSON.parse(hasLab ? read(join(LAB, 'questions.json')) : '[]') as [string, string][];
  it.skipIf(!hasLab)('finds nine of ten everyday questions among the first three', () => {
    const library = knowledgeFor({ allowRoblox: true, workspaces: ['roblox'] });
    const missed = QUESTIONS.filter(
      ([query, want]) =>
        !library
          .search({ query })
          .hits.slice(0, 3)
          .some((h) => h.id === `roblox/${want}`),
    );
    expect(QUESTIONS.length).toBeGreaterThanOrEqual(entries.length * 2);
    expect(new Set(QUESTIONS.map((q) => q[1])).size).toBe(entries.length);
    expect(missed.length, missed.join('\n')).toBeLessThanOrEqual(QUESTIONS.length / 10);
  });

  it.skipIf(!hasLab)('is in the pack word for word, and has everyday words for each guide', async () => {
    const { build } = (await import(/* @vite-ignore */ `file://${join(LAB, 'build.mjs').replaceAll('\\', '/')}`)) as {
      build: () => [string, string][];
    };
    for (const [path, made] of build()) expect(read(path) === made, `run build.mjs: ${path}`).toBe(true);
    const asked = JSON.parse(read(join(LAB, 'asked.json'))) as Record<string, string>;
    expect(Object.keys(asked)).toEqual(entries.map((e) => e.id));
    for (const [id, words] of Object.entries(asked)) {
      const list = words.split(' ');
      expect(words, id).toMatch(/^[a-z0-9 ]+$/);
      expect(list.length, id).toBeGreaterThanOrEqual(40);
      expect(list.length, id).toBeLessThanOrEqual(75);
    }
  });

  it('is used: each module has a guide and a test, each adapter a guide', () => {
    const bodies = entries.map((e) => e.body).join('\n');
    const tests = luau('tests')
      .map((f) => read(join(CODE, 'tests', f)))
      .join('\n');
    for (const f of luau('modules')) {
      const name = f.replace('.luau', '');
      expect(bodies, name).toContain(`## Reference module: ${name}\n`);
      expect(tests, name).toContain(`require("../modules/${name}")`);
      // No engine, clock or chance in a module, so that a test can replay it.
      expect(read(join(CODE, 'modules', f)).replace(/--.*$/gm, ''), name).not.toMatch(
        /\b(game|workspace|task|os|script)\s*[.:]|\bmath\.random|\bInstance\.new|\brequire\(/,
      );
    }
    for (const f of luau('adapters')) expect(bodies, f).toContain(`## Studio side: ${f.replace('.luau', '')}\n`);
  });

  // The tools are programs of this computer, so this runs only when it is asked for, like the other Roblox checks.
  const tools = join(process.env.LOCALAPPDATA ?? '', 'AffluentLabs/roblox-tools');
  const real = process.env.NIGHTPORT_REAL_ROBLOX_TOOLS === '1' && existsSync(join(tools, 'luau.exe'));
  const run = (exe: string, args: string[], cwd = CODE) => {
    const r = spawnSync(join(tools, exe), args, { cwd, encoding: 'utf8', windowsHide: true });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  };
  const analyze = (files: string[], cwd = CODE) =>
    run(
      'luau-lsp.exe',
      [
        'analyze',
        `--definitions=${join(tools, 'globalTypes.d.luau')}`,
        `--settings=${join(tools, 'lsp-settings.json')}`,
        ...files,
      ],
      cwd,
    );

  it.skipIf(!real)('passes its own tests in the real Luau', { timeout: 120_000 }, () => {
    for (const f of luau('tests').filter((n) => n.endsWith('.test.luau'))) {
      const r = run('luau.exe', [`tests/${f}`]);
      expect(r.status, `${f}\n${r.out}`).toBe(0);
      expect(r.out, f).toMatch(/: \d+ passed/);
    }
  });

  it.skipIf(!real)('is formatted and has no type error, adapters included', { timeout: 240_000 }, () => {
    const dirs = ['modules', 'tests', 'adapters'];
    const format = run('stylua.exe', ['--check', ...dirs]);
    expect(format.status, format.out).toBe(0);
    const types = analyze(dirs.flatMap((dir) => luau(dir).map((f) => `${dir}/${f}`)));
    expect(types.status, types.out).toBe(0);
    expect(types.out).not.toContain('Error:');
  });

  it.skipIf(!real)('type-checks the Luau that stands only in the text', { timeout: 120_000 }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'np-luau-'));
    try {
      const files: string[] = [];
      for (const e of entries)
        for (const [i, block] of [...e.body.matchAll(/```luau\n([\s\S]*?)```/g)].entries()) {
          if (!block[1]!.startsWith('--!strict\nlocal MarketplaceService') || block[1]!.includes('../modules/'))
            continue;
          files.push(`${e.id.split('/')[2]}-${i}.luau`);
          writeFileSync(join(dir, files.at(-1)!), block[1]!);
        }
      expect(files).toHaveLength(1);
      const types = analyze(files, dir);
      expect(types.status, types.out).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(!real)('builds the same place from two folders that differ in name, dates and line endings', () => {
    const dir = mkdtempSync(join(tmpdir(), 'np-rojo-'));
    try {
      const hashes = ['one', 'two with spaces'].flatMap((name, i) => {
        const at = join(dir, name);
        cpSync(join(CODE, 'project'), at, { recursive: true });
        if (i) {
          const config = join(at, 'src/shared/Config.luau');
          writeFileSync(config, read(config).replaceAll('\n', '\r\n'));
          utimesSync(config, new Date(0), new Date(0));
        }
        return ['rbxl', 'rbxlx'].map((kind) => {
          const out = join(dir, `${i}.${kind}`);
          const r = run('rojo.exe', ['build', 'default.project.json', '-o', out], at);
          expect(r.status, r.out).toBe(0);
          return createHash('sha256').update(readFileSync(out)).digest('hex');
        });
      });
      expect(hashes.slice(2)).toEqual(hashes.slice(0, 2));
      // And a changed line changes it, so the comparison can fail.
      const config = join(dir, 'one/src/shared/Config.luau');
      writeFileSync(config, read(config).replace('120', '121'));
      const out = join(dir, 'other.rbxl');
      run('rojo.exe', ['build', 'default.project.json', '-o', out], join(dir, 'one'));
      expect(createHash('sha256').update(readFileSync(out)).digest('hex')).not.toBe(hashes[0]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(!real)('finds the mistakes of the lint guide with exactly the tools its table names', () => {
    const at = join(CODE, 'project/lint');
    const selene = run('selene.exe', ['--display-style=quiet', 'seven-mistakes.luau'], at);
    const lsp = analyze(['seven-mistakes.luau'], at);
    expect(selene.status).not.toBe(0);
    expect(lsp.status).not.toBe(0);
    for (const [bySelene, byLsp] of [
      ['duplicate_keys', 'TableLiteral'],
      ['compare_nan', null],
      ['suspicious_reverse_loop', 'ForRange'],
      [null, 'ComparisonPrecedence'],
      ['`coinz` is not defined', "Unknown global 'coinz'"],
      ['why is defined, but never used', "Variable 'why' is never used"],
      ['empty_if', null],
    ] as const) {
      if (bySelene) expect(selene.out).toContain(bySelene);
      if (byLsp) expect(lsp.out).toContain(byLsp);
    }
    expect(selene.out).not.toMatch(/:19:/); // not list == item
    expect(lsp.out).not.toMatch(/\((6|27),/); // 0 / 0 and the empty if
  });
});
