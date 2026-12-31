// The search in the built-in knowledge with ten million characters of made-up guides: it still finds the one guide
// that has a word, gives no more than it does today, stays quick, and shows nothing of Roblox while that is off. The
// guides are made in memory and never kept. Times and memory: tests/qa/search-scale/bench.mjs.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { catalogFromPacks, knowledgeMap, workspaceOf, type KnowledgeCatalog } from '../../electron/knowledge/catalog';
import {
  EXCERPT_MAX,
  READ_MAX,
  READ_MAX_CHARS,
  SEARCH_MAX,
  knowledgeText,
  readKnowledge,
  searchKnowledge,
} from '../../electron/knowledge/retrieve';

const LAB = path.join(import.meta.dirname, '../qa/search-scale/corpus.mjs');
const PACKS = path.join(import.meta.dirname, '../../electron/knowledge/packs');
const CHARS = 10_000_000;
const NOW = new Date('2026-12-30T12:00:00Z');

interface Lab {
  ROBLOX_ONLY: string;
  mark: (i: number) => string;
  makeCorpus: (o: { chars: number; packs: string }) => {
    files: Record<string, string>;
    entries: number;
    chars: number;
  };
  repeats: (files: Record<string, string>) => number;
}

// The public source comes without tests/qa.
describe.skipIf(!existsSync(LAB))('ten million characters of knowledge', () => {
  let lab: Lab;
  let made: ReturnType<Lab['makeCorpus']>;
  let catalog: KnowledgeCatalog;
  const ask = (query: string, access = {}, limit = 1000) => searchKnowledge(catalog, { query, limit }, access, NOW);

  beforeAll(async () => {
    lab = (await import(pathToFileURL(LAB).href)) as Lab;
    made = lab.makeCorpus({ chars: CHARS, packs: PACKS });
    catalog = catalogFromPacks(made.files);
  }, 120_000);

  it('is that much text, and none of it twice', () => {
    expect(made.chars).toBeGreaterThanOrEqual(CHARS);
    expect(catalog.entries.size).toBe(made.entries);
    expect(lab.repeats(made.files)).toBe(0);
  }, 60_000);

  it('finds the one guide that has a word', () => {
    const ids = [...catalog.entries.keys()];
    for (let i = 0; i < ids.length; i += 97) {
      const roblox = workspaceOf(catalog.entries.get(ids[i]!)!) === 'roblox';
      expect(ask(lab.mark(i), { allowRoblox: roblox }).hits.map((h) => h.id)).toEqual([ids[i]]);
    }
  }, 60_000);

  it('gives a few short pieces, however much fits', () => {
    // Words that hundreds of guides have.
    const r = ask('server state player request check failure data test');
    expect(r.total).toBeGreaterThan(20 * SEARCH_MAX);
    expect(r.hits).toHaveLength(SEARCH_MAX);
    for (const h of r.hits) expect(h.excerpt.length).toBeLessThanOrEqual(EXCERPT_MAX);
    expect(knowledgeText(r).length).toBeLessThan(15_000);

    const read = readKnowledge(catalog, { ids: [...catalog.entries.keys()].slice(0, 12) }, { allowRoblox: true }, NOW);
    expect(read.entries).toHaveLength(READ_MAX);
    expect(read.entries.reduce((n, e) => n + e.body.length, 0)).toBeLessThanOrEqual(READ_MAX_CHARS);
    expect(knowledgeText(knowledgeMap(catalog, { allowRoblox: true })).length).toBeLessThan(15_000);
  }, 60_000);

  it('shows nothing of Roblox while it is off, and answers as if it were not there', () => {
    expect(ask(lab.ROBLOX_ONLY)).toMatchObject({ hits: [], total: 0 });
    expect(JSON.stringify(ask(lab.ROBLOX_ONLY, { workspaces: ['roblox'] }).gap)).not.toMatch(/roblox\//);
    const allowed = ask(lab.ROBLOX_ONLY, { allowRoblox: true });
    expect(allowed.hits).toHaveLength(SEARCH_MAX);
    expect(allowed.hits.every((h) => h.workspace === 'roblox')).toBe(true);

    const without = catalogFromPacks(
      Object.fromEntries(
        Object.entries(made.files).map(([name, text]) => [
          name,
          JSON.stringify((JSON.parse(text) as { id: string }[]).filter((e) => !e.id.startsWith('roblox/'))),
        ]),
      ),
    );
    expect(without.entries.size).toBeLessThan(catalog.entries.size);
    for (const query of ['player data save failure', 'why does my server drop requests when many people join at once'])
      for (const access of [{}, { workspaces: ['game' as const] }])
        expect(ask(query, access)).toEqual(searchKnowledge(without, { query, limit: 1000 }, access, NOW));
  }, 60_000);

  it('answers at once when the first search is done', () => {
    ask('warm up');
    const times = Array.from({ length: 40 }, (_, i) => {
      const start = performance.now();
      ask(`server state player request check failure data ${lab.mark(i)}`);
      return performance.now() - start;
    }).sort((a, b) => a - b);
    // About 5 ms here; wide, for a slow or busy machine.
    expect(times[20]).toBeLessThan(150);
  }, 60_000);
});
