// The Roblox knowledge pack: that every entry can be used, says where it comes from, claims no more than was run, and
// repeats neither another entry nor one of the Roblox cards. The Luau in it is tested by its own tests under
// tests/unit/knowledge/roblox/tests, which run here too when the Roblox tools are on this computer.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WORKSPACE_IDS } from '../../electron/shared/workspace';

const ROOT = join(__dirname, '../..');
const PACK = join(ROOT, 'electron/knowledge/packs/roblox.json');
const LAB = join(ROOT, 'tests/qa/knowledge-roblox');
const CODE = join(ROOT, 'tests/unit/knowledge/roblox');
const CARDS = join(ROOT, 'electron/roblox/vault-template');
// The published source leaves tests/qa out: only making the pack anew is skipped there.
const hasLab = existsSync(LAB);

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

const entries = JSON.parse(readFileSync(PACK, 'utf8')) as Entry[];
const prose = (body: string) => body.replace(/```[\s\S]*?```/g, ' ');
const luau = (dir: string) => readdirSync(join(CODE, dir)).filter((f) => f.endsWith('.luau'));

/** Runs of `size` words, for finding text that is there twice. */
function runs(text: string, size: number): Set<string> {
  const words = prose(text)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const out = new Set<string>();
  for (let i = 0; i + size <= words.length; i++) out.add(words.slice(i, i + size).join(' '));
  return out;
}

function markdown(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? markdown(join(dir, e.name)) : e.name.endsWith('.md') ? [join(dir, e.name)] : [],
  );
}

describe('the Roblox knowledge pack', () => {
  it('has entries in the agreed format, each id once', () => {
    expect(entries.length).toBeGreaterThanOrEqual(30);
    expect(WORKSPACE_IDS).toContain('roblox');
    for (const e of entries) {
      expect(Object.keys(e).sort(), e.id).toEqual(
        ['body', 'evidence', 'id', 'keywords', 'reviewed', 'sources', 'summary', 'title', 'when'].sort(),
      );
      expect(e.id).toMatch(/^roblox\/[a-z0-9]+(-[a-z0-9]+)*\/[a-z0-9]+(-[a-z0-9]+)*$/);
      for (const f of ['title', 'summary', 'when', 'body'] as const) expect(e[f].trim(), `${e.id} ${f}`).not.toBe('');
      expect(e.keywords.length, e.id).toBeGreaterThanOrEqual(6);
      expect(new Set(e.keywords).size, e.id).toBe(e.keywords.length);
      expect(e.reviewed, e.id).toMatch(/^20\d\d-[01]\d-[0-3]\d$/);
      expect(['source', 'tested'], e.id).toContain(e.evidence);
    }
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
    // These are in the packs of the shared library already.
    for (const taken of [
      'npc-navigation/door-and-ferry',
      'procedural-worlds/voxel-chunk-edges',
      'animation/hand-contact',
    ])
      expect(entries.map((e) => e.id)).not.toContain(`roblox/${taken}`);
  });

  it('passes the check of the library itself where that is in this copy', async () => {
    const found = import.meta.glob('../../electron/knowledge/schema.ts');
    for (const load of Object.values(found)) {
      const { checkEntry } = (await load()) as {
        checkEntry: (raw: unknown, where: string) => { entry: unknown; problems: unknown[] };
      };
      for (const e of entries) {
        const checked = checkEntry(e, e.id);
        expect(checked.problems, e.id).toEqual([]);
        expect(checked.entry, e.id).toEqual(e);
      }
    }
  });

  it("is found first by the library's own search where that is in this copy, next to the other packs", async () => {
    const found = import.meta.glob('../../electron/knowledge/retrieve.ts');
    for (const load of Object.values(found)) {
      const { knowledgeFor } = (await load()) as {
        knowledgeFor: (access: { allowRoblox: boolean; workspaces: string[] }) => {
          search: (args: { query: string }) => { hits: { id: string; score: number }[]; gap: unknown };
        };
      };
      const library = knowledgeFor({ allowRoblox: true, workspaces: ['roblox'] });
      for (const [query, want] of [
        ['players lose their data when they hop servers', 'roblox/player-data/hop-servers-without-loss'],
        ['player data session lock datastore', 'roblox/player-data/hop-servers-without-loss'],
        ['remote rate limit validation', 'roblox/remotes-security/one-gate-for-all-remotes'],
        ['exploiter fires my remote a thousand times', 'roblox/remotes-security/one-gate-for-all-remotes'],
      ] as const) {
        const answer = library.search({ query });
        expect(answer.hits[0]?.id, query).toBe(want);
        expect(answer.gap, query).toBeNull();
      }
    }
  });

  it('gives a decision, other ways, an example, what goes wrong and checks with numbers', () => {
    for (const e of entries) {
      const parts = e.body.split(/^## /m).slice(1);
      const part = (name: string) => parts.find((p) => p.startsWith(name)) ?? '';
      for (const name of ['Decision and alternatives', 'Worked example', 'Failure modes', 'Checks', 'Proof and gaps'])
        expect(part(name).length, `${e.id}: ${name}`).toBeGreaterThan(80);
      expect(part('Failure modes').match(/^- /gm)?.length ?? 0, `${e.id}: failure modes`).toBeGreaterThanOrEqual(4);
      const checks = part('Checks').match(/^- .*$/gm) ?? [];
      expect(checks.length, `${e.id}: checks`).toBeGreaterThanOrEqual(3);
      expect(checks.filter((c) => /\d/.test(c)).length, `${e.id}: checks with a number`).toBeGreaterThanOrEqual(2);
      // One read gives 12,000 characters at most.
      expect(e.body.length, e.id).toBeLessThan(10_000);
      expect(e.body, e.id).not.toMatch(/\{\{/);
    }
  });

  it('names public primary pages, and no person, path or long dash', () => {
    const hosts = [
      'create.roblox.com',
      'luau.org',
      'www.w3.org',
      'bottosson.github.io',
      'www.redblobgames.com',
      'gafferongames.com',
      'selfdeterminationtheory.org',
    ];
    for (const e of entries) {
      expect(e.sources.length, e.id).toBeGreaterThan(0);
      for (const s of e.sources) {
        expect(s, e.id).toMatch(/^https:\/\/\S+$/);
        expect(hosts, `${e.id}: ${s}`).toContain(new URL(s).host);
      }
      const all = JSON.stringify(e);
      expect(all, e.id).not.toMatch(/[\u2013\u2014]/);
      expect(all, e.id).not.toMatch(/[A-Z]:\\\\|\/Users\/|AppData|@[a-z0-9-]+\.(com|dev)/);
    }
  });

  it('says what was run and what was not, and claims "tested" only with a test that is there', () => {
    for (const e of entries) {
      const proof = e.body.slice(e.body.indexOf('## Proof and gaps'));
      expect(proof, e.id).toMatch(/\bnot (run|proven)|nothing (here )?was/i);
      const named = /tests\/unit\/knowledge\/roblox\/tests\/[a-z]+\.test\.luau/.exec(proof)?.[0];
      expect(Boolean(named), e.id).toBe(e.evidence === 'tested');
      if (!named) continue;
      expect(proof, e.id).toContain('plain Luau');
      const test = readFileSync(join(ROOT, named), 'utf8');
      const modules = [...e.body.matchAll(/^## Reference module: (\w+)$/gm)].map((m) => m[1]!);
      if (!modules.length) expect(e.id).toBe('roblox/reference-implementations/a-fight-in-one-test');
      for (const m of modules) expect(test, `${e.id}: ${named} tests ${m}`).toContain(`require("../modules/${m}")`);
    }
  });

  it('says of code for Studio that it was only type-checked', () => {
    const withAdapter = entries.filter((e) => e.body.includes('## Studio side: '));
    expect(withAdapter.length).toBeGreaterThanOrEqual(5);
    for (const e of withAdapter) expect(e.body.toLowerCase(), e.id).toContain('type-checked');
  });

  it('repeats neither itself nor the Roblox cards', () => {
    const SIZE = 9;
    const seen = new Map<string, string>();
    for (const file of markdown(CARDS))
      for (const r of runs(readFileSync(file, 'utf8'), SIZE)) seen.set(r, file.slice(CARDS.length + 1));
    const twice: string[] = [];
    for (const e of entries) {
      // The last section and the note over Studio code are the same sentence on purpose.
      const own = e.body.slice(0, e.body.indexOf('## Proof and gaps')).replace(/^Type-checked only\..*$/gm, '');
      for (const r of runs(own, SIZE)) {
        const where = seen.get(r);
        if (where && where !== e.id) twice.push(`${e.id} and ${where}: ${r}`);
        seen.set(r, e.id);
      }
    }
    expect(twice).toEqual([]);
  });

  it('answers the questions people ask with the right entry first', () => {
    // A plain count of words, much weaker than the library's search: what it finds, that one finds.
    const weight = (e: Entry, w: string) =>
      (e.title.toLowerCase().includes(w) ? 6 : 0) +
      (e.keywords.some((k) => k.toLowerCase().includes(w)) ? 5 : 0) +
      (e.when.toLowerCase().includes(w) ? 4 : 0) +
      (e.summary.toLowerCase().includes(w) ? 3 : 0);
    const best = (q: string) => {
      const words = q
        .toLowerCase()
        .split(/\W+/)
        .filter((w) => w.length > 3);
      return [...entries]
        .map((e) => ({ id: e.id, n: words.reduce((sum, w) => sum + weight(e, w), 0) }))
        .sort((a, b) => b.n - a.n)
        .slice(0, 3)
        .map((e) => e.id);
    };
    for (const [q, want] of [
      ['build a town that looks designed and not random', 'roblox/procedural-worlds/city-blocks'],
      ['npcs should chase the player around walls', 'roblox/npc-navigation/crowds-around-walls'],
      [
        "menu doesn't fit on a phone and works badly with a controller",
        'roblox/interface-devices/menus-without-a-mouse',
      ],
      ["menu doesn't fit on a phone", 'roblox/interface-devices/a-hud-for-each-screen'],
      ['combo attacks that feel fair with lag', 'roblox/combat/combo-timing'],
      ['combo attacks that feel fair with lag', 'roblox/combat/lag-fair-melee'],
      [
        'how can I tell whether my game looks unfinished',
        'roblox/quality-evaluation/what-gives-an-unfinished-game-away',
      ],
      ['players lose their data when they hop servers', 'roblox/player-data/hop-servers-without-loss'],
      ['remote rate limit validation', 'roblox/remotes-security/one-gate-for-all-remotes'],
      ['exploiter fires my remote a thousand times', 'roblox/remotes-security/one-gate-for-all-remotes'],
      ['map landmarks greybox', 'roblox/environment-design/landmarks-by-sightline'],
      ['dash and jump feel', 'roblox/movement/dash-and-jump-feel'],
      ['save a player base without losing it', 'roblox/genre-survival/bases-that-come-back'],
    ] as const)
      expect(best(q), q).toContain(want);
  });
});

describe('the Luau behind the pack', () => {
  it.skipIf(!hasLab)('is in the pack word for word: the pack is built from what is tested', async () => {
    const { buildPack } = (await import(
      /* @vite-ignore */ `file://${join(LAB, 'build.mjs').replaceAll('\\', '/')}`
    )) as {
      buildPack: () => string;
    };
    expect(readFileSync(PACK, 'utf8').replaceAll('\r\n', '\n') === buildPack(), 'run build.mjs').toBe(true);
  });

  it('is used: each module has an entry and a test, each adapter an entry', () => {
    const bodies = entries.map((e) => e.body).join('\n');
    const tests = luau('tests')
      .map((f) => readFileSync(join(CODE, 'tests', f), 'utf8'))
      .join('\n');
    for (const f of luau('modules')) {
      const name = f.replace('.luau', '');
      expect(bodies, name).toContain(`## Reference module: ${name}\n`);
      expect(tests, name).toContain(`require("../modules/${name}")`);
    }
    for (const f of luau('adapters')) expect(bodies, f).toContain(`## Studio side: ${f.replace('.luau', '')}\n`);
  });

  it('knows no engine, clock or chance in its modules, so that a test can replay them', () => {
    for (const f of luau('modules')) {
      const code = readFileSync(join(CODE, 'modules', f), 'utf8').replace(/--.*$/gm, '');
      expect(code, f).toMatch(/^\s*local /);
      expect(code, f).not.toMatch(
        /\b(game|workspace|task|os|script)\s*[.:]|\bmath\.random|\bInstance\.new|\brequire\(/,
      );
    }
  });

  // The tools are programs of this computer, so this runs only when it is asked for, like the other Roblox checks.
  const tools = join(process.env.LOCALAPPDATA ?? '', 'AffluentLabs/roblox-tools');
  const real = process.env.NIGHTPORT_REAL_ROBLOX_TOOLS === '1' && existsSync(join(tools, 'luau.exe'));
  const run = (exe: string, args: string[]) => {
    const r = spawnSync(join(tools, exe), args, { cwd: CODE, encoding: 'utf8', windowsHide: true });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  };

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
    const files = dirs.flatMap((dir) => luau(dir).map((f) => `${dir}/${f}`));
    const types = run('luau-lsp.exe', [
      'analyze',
      `--definitions=${join(tools, 'globalTypes.d.luau')}`,
      `--settings=${join(tools, 'lsp-settings.json')}`,
      ...files,
    ]);
    expect(types.status, types.out).toBe(0);
    expect(types.out).not.toContain('Error:');
  });
});
