// The whole built-in knowledge together, once the advanced guides of tests/qa/expansion-* are in it: that they went in as
// they were reviewed, repeat nobody, name checks that the public source has too, and are found the way the app and a chat
// look for them. The questions were written for each pack before it was here and are only measured, never tuned on.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ASKED } from '../../electron/knowledge/asked';
import { bundledKnowledge, workspaceOf } from '../../electron/knowledge/catalog';
import { knowledgeTool } from '../../electron/knowledge/chat';
import { knowledgeFor } from '../../electron/knowledge/retrieve';
import type { KnowledgeEntry } from '../../electron/knowledge/schema';
import { WORKSPACE_IDS, type WorkspaceId } from '../../electron/shared/workspace';

const ROOT = path.join(import.meta.dirname, '../..');
const PACKS = path.join(ROOT, 'electron/knowledge/packs');
const QA = path.join(ROOT, 'tests/qa');
// The public source leaves tests/qa out: what needs it is skipped there.
const hasQa = existsSync(QA);
const json = <T>(file: string) => JSON.parse(readFileSync(file, 'utf8')) as T;
const module = async (file: string) =>
  (await import(/* @vite-ignore */ pathToFileURL(path.join(QA, file)).href)) as Record<string, unknown>;

/** Pack -> how many guides it brought. */
const ADVANCED = {
  'backend-advanced.json': 25,
  'creative-advanced.json': 26,
  'data-advanced.json': 25,
  'desktop-advanced.json': 24,
  'mobile-advanced.json': 25,
  'mobile-game-advanced.json': 14,
};
const packs = Object.fromEntries(
  readdirSync(PACKS)
    .filter((f) => f.endsWith('.json'))
    .map((f) => [f, json<KnowledgeEntry[]>(path.join(PACKS, f))]),
);
const all = Object.values(packs).flat();
const added = Object.keys(ADVANCED).flatMap((f) => packs[f]!);
const catalog = bundledKnowledge();
const inside = (id: WorkspaceId) => ({ allowRoblox: id === 'roblox', workspaces: [id] });

describe('all packs together', () => {
  it('has every guide of every pack, each id and title once, in all 13 kinds of work', () => {
    expect(Object.fromEntries(Object.keys(ADVANCED).map((f) => [f, packs[f]!.length]))).toEqual(ADVANCED);
    expect(catalog.entries.size).toBe(all.length);
    expect(new Set(all.map((e) => e.title)).size).toBe(all.length);
    expect(new Set(all.map((e) => workspaceOf(e)))).toEqual(new Set(WORKSPACE_IDS));
  });

  it.skipIf(!hasQa)('has the advanced ones as they were reviewed, with their everyday words', async () => {
    const { pending } = (await module('knowledge-combined/integrate.mjs')) as { pending: () => [string, string][] };
    expect(pending().map(([file]) => path.basename(file))).toEqual([]);
    expect(added.filter((e) => !ASKED[e.id]).map((e) => e.id)).toEqual([]);
  });

  it('names only checks that are there, also in the public source', () => {
    // scripts/release/export-public.mjs leaves these folders out, so a guide can't give one as its proof.
    const bad = all.flatMap((e) =>
      [...e.body.matchAll(/\b(?:tests|docs|scripts)\/(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.(?:[cm]?[jt]s|luau|sh|py)\b/g)]
        .map((m) => m[0])
        .filter(
          (f) => /^(tests|docs|scripts)\/qa\//.test(f) || (f.startsWith('tests/') && !existsSync(path.join(ROOT, f))),
        )
        .map((f) => `${e.id}: ${f}`),
    );
    expect(bad).toEqual([]);
    expect(all.filter((e) => /\b(tests|docs|scripts)\/qa\b/.test(JSON.stringify(e))).map((e) => e.id)).toEqual([]);
  });

  it('says nothing twice: no nine words in a row of an advanced guide are in any other', () => {
    const runs = (e: KnowledgeEntry) => {
      const w = e.body
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/^## .*$/gm, ' ')
        .replace(/^- (Proof|Real engine|The C compiles).*$/gm, ' ')
        .replace(/It ran in desktop Chrome and Edge on \S+/g, ' ')
        .replace('Save the code as `guide.js` beside this page', ' ')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      return new Set(w.slice(8).map((_, i) => w.slice(i, i + 9).join(' ')));
    };
    const mine = new Set(added);
    const seen = new Map<string, string>();
    for (const e of all) if (!mine.has(e)) for (const r of runs(e)) seen.set(r, e.id);
    const twice: string[] = [];
    for (const e of added)
      for (const r of runs(e)) {
        if (seen.has(r)) twice.push(`${e.id} and ${seen.get(r)}: ${r}`);
        seen.set(r, e.id);
      }
    expect(twice).toEqual([]);
  });

  it('points only to guides that are there', () => {
    const kinds = WORKSPACE_IDS.join('|');
    const known = new Set(all.map((e) => e.id));
    const bad = added.flatMap((e) =>
      [
        ...e.body
          .replace(/```[\s\S]*?```/g, ' ')
          .matchAll(new RegExp(`\\((?:[^()]*\\s)?((?:${kinds})/[a-z0-9-]+/[a-z0-9-]+)\\)`, 'g')),
      ]
        .filter((m) => !known.has(m[1]!))
        .map((m) => `${e.id}: ${m[1]}`),
    );
    expect(bad).toEqual([]);
  });
});

describe('finding them', () => {
  it('the Brain gets each advanced guide first for its title, and lists it under its topic', () => {
    const missed: string[] = [];
    for (const e of added) {
      const workspace = workspaceOf(e);
      const k = knowledgeFor(inside(workspace));
      if (k.search({ query: e.title }).hits[0]?.id !== e.id) missed.push(`title: ${e.id}`);
      if (!JSON.stringify(k.topics({ workspace, topic: e.id.split('/')[1]! })).includes(e.id))
        missed.push(`topic: ${e.id}`);
    }
    expect(missed).toEqual([]);
  });

  it('a chat finds each with dev_knowledge and can read it to the end', () => {
    const missed: string[] = [];
    for (const e of added) {
      const access = inside(workspaceOf(e));
      if (!knowledgeTool(access, { query: e.title }).includes(e.id)) missed.push(`query: ${e.id}`);
      // A long guide comes in pieces, and each says where the next one begins.
      let text = '';
      for (let ref: string | undefined = e.id, n = 0; ref && n < 5; n++) {
        const piece: string = knowledgeTool(access, { ids: [ref] });
        text += piece;
        ref = /^\(It goes on: read (\S+)\)$/m.exec(piece)?.[1];
      }
      const last = e.body.trimEnd().split('\n').at(-1)!;
      if (!text.includes(last)) missed.push(`read: ${e.id}`);
    }
    expect(missed).toEqual([]);
  });

  it('has the Roblox guides only where that is on: in the map, topics, search and reading, in every kind of work', () => {
    const roblox = all.filter((e) => workspaceOf(e) === 'roblox');
    const said = (access: { allowRoblox?: boolean; workspaces?: WorkspaceId[] }, e: KnowledgeEntry) =>
      [{}, { workspace: 'roblox' }, { query: e.title }, { ids: [e.id] }].map((args) => knowledgeTool(access, args));
    for (const e of roblox) {
      const [, topics, search, read] = said(inside('roblox'), e);
      expect(topics, e.id).toContain(e.id.split('/')[1]);
      expect(search, e.id).toContain(e.id);
      expect(read, e.id).toContain(e.title);
    }
    // Asked by title from each other kind of work, as a chat with the opt-in off.
    const leaks: string[] = [];
    for (const id of [undefined, ...WORKSPACE_IDS])
      for (const e of id ? roblox.filter((_, i) => i % 6 === 0) : roblox) {
        const access = { allowRoblox: false, workspaces: id ? [id] : [] };
        const text = said(access, e).join('\n').replaceAll(e.id, '');
        if (/\broblox\/[a-z-]+\/[a-z0-9-]+/.test(text) || text.includes(e.summary)) leaks.push(`${id}: ${e.id}`);
      }
    expect(leaks).toEqual([]);
  });
});

/** The questions of each pack, in one form. */
async function questions(): Promise<{ pack: string; query: string; want: string[] }[]> {
  const file = <T>(folder: string, name = 'questions.json') => json<T>(path.join(QA, `expansion-${folder}`, name));
  const mobile = (await module('expansion-mobile/questions.mjs')).questions as Record<string, string[]>;
  type Wanted = { questions: { query: string; wanted: string }[] };
  return [
    ...file<{ new: { ask: string; expect: string[] }[] }>('backend').new.map(
      (q) => ['backend', q.ask, q.expect] as const,
    ),
    ...file<Wanted>('creative').questions.map((q) => ['creative', q.query, [q.wanted]] as const),
    ...file<{ q: string; id: string | null }[]>('data')
      .filter((q) => q.id)
      .map((q) => ['data', q.q, [q.id!]] as const),
    ...['questions.json', 'questions-independent.json'].flatMap((name) =>
      file<{ query: string; id: string }[]>('desktop', name).map((q) => ['desktop', q.query, [q.id]] as const),
    ),
    ...Object.entries(mobile).flatMap(([id, list]) => list.map((q) => ['mobile', q, [`mobile/${id}`]] as const)),
    ...file<Wanted>('mobile-game').questions.map((q) => ['mobile-game', q.query, [q.wanted]] as const),
  ].map(([pack, query, want]) => ({ pack, query, want: [...want] }));
}

const share = (n: number, of: number) => Math.round((n / of) * 1000) / 10;
function measure(list: { group: string; query: string; want: string[] }[]) {
  const out: Record<
    string,
    { questions: number; first: number; inFive: number; openFirst: number; openInFive: number }
  > = {};
  for (const group of new Set(list.map((q) => q.group))) {
    const own = list.filter((q) => q.group === group);
    const places = (open: boolean) =>
      own.map((q) => {
        const workspace = workspaceOf(catalog.entries.get(q.want[0]!)!);
        const access = open ? { allowRoblox: workspace === 'roblox', workspaces: [] } : inside(workspace);
        return (
          knowledgeFor(access)
            .search({ query: q.query })
            .hits.findIndex((h) => q.want.includes(h.id)) + 1
        );
      });
    const count = (p: number[], most: number) => share(p.filter((n) => n >= 1 && n <= most).length, own.length);
    const [here, open] = [places(false), places(true)];
    out[group] = {
      questions: own.length,
      first: count(here, 1),
      inFive: count(here, 5),
      openFirst: count(open, 1),
      openInFive: count(open, 5),
    };
  }
  return out;
}

describe.skipIf(!hasQa)('the questions of the advanced packs, among all guides', () => {
  it('finds nine of ten in the first five, pack by pack', async () => {
    const list = (await questions()).map((q) => ({ ...q, group: q.pack }));
    const found = measure(list);
    if (process.env.KNOWLEDGE_NUMBERS) console.table(found);
    expect(Object.keys(found)).toHaveLength(6);
    expect(new Set(list.flatMap((q) => q.want)).size).toBeGreaterThanOrEqual(added.length);
    for (const [pack, r] of Object.entries(found)) expect(r.inFive, pack).toBeGreaterThanOrEqual(90);
  });
});

it.runIf(process.env.KNOWLEDGE_NUMBERS)('prints the plain questions of the library by kind of work', () => {
  const list = json<{ kind: string; query: string; expect: string[] }[]>(
    path.join(ROOT, 'tests/fixtures/knowledge-questions.json'),
  )
    .filter((q) => q.kind === 'plain' && catalog.entries.has(q.expect[0]!))
    .map((q) => ({ query: q.query, want: q.expect, group: q.expect[0]!.split('/')[0]! }));
  console.table(measure(list));
  const size = (id: string) => all.filter((e) => e.id.startsWith(`${id}/`));
  console.table(
    Object.fromEntries(
      WORKSPACE_IDS.map((id) => [
        id,
        { guides: size(id).length, body: size(id).reduce((n, e) => n + e.body.length, 0) },
      ]),
    ),
  );
});
