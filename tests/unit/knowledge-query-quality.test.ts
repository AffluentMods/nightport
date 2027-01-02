// How well a search in the built-in knowledge understands people who don't know the technical words.
// The questions (tests/fixtures/knowledge-questions.json) were written from the guides' titles, summaries
// and situations by somebody who saw neither the search nor its word lists. Those of the set "tuning" were
// read while the search was made better. Those of "held-out" were not: they were measured once it was done,
// so their share is the honest one. Keep it so: tune on the first, and only measure with the second.
// Questions about a guide that isn't here are left out. KNOWLEDGE_PACKS=<folder> checks other packs.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ASKED } from '../../electron/knowledge/asked';
import { bundledKnowledge, catalogFromPacks, workspaceOf } from '../../electron/knowledge/catalog';
import { EVERYDAY } from '../../electron/knowledge/everyday';
import { searchKnowledge } from '../../electron/knowledge/retrieve';
import { WORKSPACE_IDS, type WorkspaceId } from '../../electron/shared/workspace';

interface Question {
  set: 'tuning' | 'held-out';
  kind: 'plain' | 'keywords' | 'unrelated' | 'uncovered';
  query: string;
  expect: string[];
}
const from = process.env.KNOWLEDGE_PACKS;
const catalog = from
  ? catalogFromPacks(
      Object.fromEntries(
        readdirSync(from)
          .filter((f) => f.endsWith('.json'))
          .map((f) => [f, readFileSync(path.join(from, f), 'utf8')]),
      ),
    )
  : bundledKnowledge();
const questions = (
  JSON.parse(readFileSync(path.join(import.meta.dirname, '../fixtures/knowledge-questions.json'), 'utf8')) as Question[]
).filter((q) => !q.expect.length || catalog.entries.has(q.expect[0]!));
const NOW = new Date('2026-12-29T12:00:00Z');

/** As a chat of this workspace asks; Roblox only where it is on. */
const ask = (query: string, workspace?: WorkspaceId, allowRoblox = workspace === 'roblox') =>
  searchKnowledge(catalog, { query }, { allowRoblox, workspaces: workspace ? [workspace] : [] }, NOW);

function found(set: Question['set'], kind: Question['kind'], inWorkspace = true) {
  const list = questions.filter((q) => q.set === set && q.kind === kind);
  const ranks = list.map((q) => {
    const workspace = workspaceOf(catalog.entries.get(q.expect[0]!)!);
    const { hits } = ask(q.query, inWorkspace ? workspace : undefined, workspace === 'roblox');
    return hits.findIndex((h) => q.expect.includes(h.id)) + 1;
  });
  const share = (n: number) => Math.round((n / list.length) * 1000) / 10;
  const result = {
    questions: list.length,
    first: share(ranks.filter((r) => r === 1).length),
    inFive: share(ranks.filter((r) => r >= 1 && r <= 5).length),
  };
  if (process.env.KNOWLEDGE_NUMBERS) console.log(set, kind, inWorkspace ? 'in its workspace' : 'in none', result);
  return result;
}

describe('questions in everyday words', () => {
  it('keeps the same confidence when requesting more alternatives', () => {
    const changed: string[] = [];
    for (const kind of ['plain', 'keywords'] as const) {
      let total = 0,
        right = 0,
        sureRight = 0,
        sureWrong = 0;
      for (const q of questions.filter((q) => q.set === 'held-out' && q.kind === kind)) {
        const workspace = workspaceOf(catalog.entries.get(q.expect[0]!)!);
        const access = { allowRoblox: workspace === 'roblox', workspaces: [workspace] };
        const one = searchKnowledge(catalog, { query: q.query, limit: 1 }, access, NOW);
        const many = searchKnowledge(catalog, { query: q.query }, access, NOW);
        if (one.gap?.level !== many.gap?.level) changed.push(q.query);
        total++;
        if (q.expect.includes(many.hits[0]?.id ?? '')) {
          right++;
          if (!many.gap) sureRight++;
        } else if (!many.gap) sureWrong++;
      }
      if (process.env.KNOWLEDGE_NUMBERS) console.log(kind, { total, right, sureRight, sureWrong });
    }
    expect(changed).toEqual([]);
  });
  it.each(['held-out', 'tuning'] as const)('finds the guide in the first five for nine of ten (%s)', (set) => {
    for (const inWorkspace of [true, false]) {
      const { questions: n, first, inFive } = found(set, 'plain', inWorkspace);
      expect(n).toBeGreaterThan(20);
      expect(inFive).toBeGreaterThanOrEqual(90);
      expect(first).toBeGreaterThanOrEqual(65);
    }
  });

  it('still finds every guide by its own technical words', () => {
    for (const set of ['held-out', 'tuning'] as const)
      expect(found(set, 'keywords')).toMatchObject({ inFive: 100, first: expect.toSatisfy((n: number) => n >= 90) });
  });

  it('puts the guide that says the word itself before one it only might mean', () => {
    for (const e of catalog.entries.values()) {
      const workspace = workspaceOf(e);
      expect(ask(e.title, workspace).hits[0]?.id, e.title).toBe(e.id);
    }
  });

  it('sees through one wrong letter', () => {
    for (const [wrong, id] of [
      ['subscripton renewals and cancelation', 'saas/billing/subscription-events'],
      ['responsve form clips buttons', 'web/ui/responsive-reflow'],
    ] as const)
      expect(ask(wrong).hits[0]?.id).toBe(id);
  });

  it('says that a find by everyday words alone may be about something else', () => {
    const r = ask('my phone burns in my hand after playing for a bit', 'mobile-game');
    expect(r.hits.map((h) => h.id)).toContain('mobile-game/thermal-battery/step-down-before-throttling');
    expect(r.gap?.level).toBe('weak');
    expect(r.gap?.message).toMatch(/may be about it|only touch on it/);
  });
});

describe('questions it has no answer to', () => {
  // A real key in a real lock reads the same as the guide on locked doors in a dungeon, to a word search.
  const SAME_WORDS = /\bkey\b.*\block\b/;

  it('gives no sure answer, whatever the chat is about', () => {
    const none = questions.filter((q) => q.kind === 'unrelated' || q.kind === 'uncovered');
    expect(none.length).toBeGreaterThan(100);
    const sure = none.flatMap((q) =>
      [undefined, ...WORKSPACE_IDS]
        .filter((w) => {
          const r = ask(q.query, w);
          return r.hits.length > 0 && !r.gap;
        })
        .map((w) => `${w}: ${q.query}`),
    );
    expect(sure.filter((s) => !(s.startsWith('roblox: ') && SAME_WORDS.test(s)))).toEqual([]);
  });
});

describe('Roblox while it is off', () => {
  it('shows in no answer, and changes none', () => {
    const open = catalogFromPacks({
      'open.json': JSON.stringify([...catalog.entries.values()].filter((e) => workspaceOf(e) !== 'roblox')),
    });
    expect(open.entries.size).toBeLessThan(catalog.entries.size);
    for (const q of questions)
      for (const workspaces of [[], ['game'], ['roblox']] as WorkspaceId[][]) {
        const r = searchKnowledge(catalog, { query: q.query }, { workspaces }, NOW);
        // With the closed guides gone altogether it says the very same.
        expect(r, q.query).toEqual(searchKnowledge(open, { query: q.query }, { workspaces }, NOW));
        expect(JSON.stringify({ ...r, query: '' }), q.query).not.toContain('"roblox');
      }
  });
});

const MERGED = new Set([
  'ai/local-inference/pick-for-your-hardware',
  'game/accessibility/options-people-need-most',
  'game/asset-pipeline/generated-models-worth-keeping',
  'mobile-game/thermal-battery/step-down-before-throttling',
  'roblox/art-direction/one-page-of-style',
  'roblox/environment-design/landmarks-by-sightline',
  'roblox/testing/what-a-round-leaves-behind',
  'tools/cli-design/help-flags-and-exit-codes',
  'vr/comfort-locomotion/turning-teleport-and-vignette',
  'web/visual-quality/look-measure-fix',
]);

describe('the everyday words', () => {
  it('are there for every guide, enough of them and each once', () => {
    for (const id of catalog.entries.keys()) {
      const words = (ASKED[id] ?? '').split(' ');
      expect(words.length, `${id} needs its everyday words in electron/knowledge/asked.ts`).toBeGreaterThanOrEqual(40);
      // A guide that took another one in has the words of both.
      expect(words.length, id).toBeLessThanOrEqual(MERGED.has(id) ? 100 : 75);
      expect(new Set(words).size, id).toBe(words.length);
    }
  });

  it('are plain words without long dashes, and no whole test question', () => {
    const text = JSON.stringify([ASKED, EVERYDAY]);
    expect(text).not.toMatch(/[\u2013\u2014]/);
    for (const q of questions) expect(text).not.toContain(q.query);
    for (const [said, means] of EVERYDAY) expect(said.length * means.length).toBeGreaterThan(0);
  });
});
