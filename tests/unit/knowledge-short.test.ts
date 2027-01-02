// Short, vague questions as beginners type them, with no workspace set: a choice of guides instead of a sure wrong one.
// The questions are in tests/qa/kn19-short. One half was worked with; the other was locked before anything changed.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { bundledKnowledge } from '../../electron/knowledge/catalog';
import { searchKnowledge } from '../../electron/knowledge/retrieve';

const QA = path.join(import.meta.dirname, '../qa/kn19-short');
const NOW = new Date('2026-12-31T12:00:00Z');
const ask = (query: string, allowRoblox = false) =>
  searchKnowledge(bundledKnowledge(), { query }, { allowRoblox, workspaces: [] }, NOW);

interface Question {
  q: string;
  workspace: string;
  kind: 'answer' | 'ambiguous' | 'none';
  accept: string[];
}
// The questions are locked. A guide that went into another one since counts as that one.
const LEDGER = path.join(import.meta.dirname, '../qa/knowledge-lineage/ledger.json');
const retired = existsSync(LEDGER)
  ? (JSON.parse(readFileSync(LEDGER, 'utf8')) as { retired: Record<string, { into?: string }> }).retired
  : {};
const read = (file: string) => readFileSync(path.join(QA, file), 'utf8');
function measure(file: string) {
  const list = JSON.parse(read(file)) as Question[];
  // Questions that had no guide when they were written and locked, and the guide that answers them since.
  const since = JSON.parse(read('since.json')) as Record<string, string>;
  let answerable = 0;
  let inThree = 0;
  const sureAndWrong: string[] = [];
  for (const { q, workspace, kind, accept: named } of list) {
    const accept = named.map((id) => retired[id]?.into ?? id);
    const { hits, gap } = ask(q, workspace === 'roblox');
    if (kind === 'answer') answerable++;
    if (kind === 'answer' && hits.slice(0, 3).some((h) => accept.includes(h.id))) inThree++;
    const right = (kind === 'answer' && accept.includes(hits[0]?.id ?? '')) || since[q] === hits[0]?.id;
    if (hits.length && !gap && !right) sureAndWrong.push(q);
  }
  return { questions: list.length, share: inThree / answerable, sureAndWrong };
}

describe('short questions', () => {
  it.skipIf(!existsSync(QA))(
    'has a guide that helps in the first three for eight of ten, and is hardly ever sure of a wrong one',
    () => {
      // As split.mjs wrote it: a formatter may change the line breaks, but nobody the questions.
      const lines = (JSON.parse(read('held-out.json')) as Question[]).map((q) => `  ${JSON.stringify(q)}`);
      const asSplit = `[\n${lines.join(',\n')}\n]\n`;
      expect(createHash('sha256').update(asSplit).digest('hex')).toBe(read('held-out.sha256').trim());
      for (const file of ['work.json', 'held-out.json']) {
        const { questions, share, sureAndWrong } = measure(file);
        expect(questions).toBe(75);
        expect(share, file).toBeGreaterThanOrEqual(0.8);
        expect(sureAndWrong.length, `${file}: ${sureAndWrong.join(' | ')}`).toBeLessThanOrEqual(2);
      }
    },
  );

  it.each([
    'my app is slow',
    'how do i save data so its not lost',
    'app crashes when i open it',
    'the page jumps around while loading',
  ])('offers several guides and is sure of none: %s', (q) => {
    const { hits, gap } = ask(q);
    expect(hits.length).toBeGreaterThanOrEqual(3);
    expect(gap?.level).toBe('weak');
  });

  it('is still sure where the words say what is meant', () => {
    for (const [q, id] of [
      ['barcode scanner', 'mobile/camera-scanning/the-systems-scanner-first'],
      ['holster moves when I look down', 'vr/hands-interactions/holsters-that-follow-the-body'],
    ] as const) {
      const { hits, gap } = ask(q);
      expect(hits[0]?.id).toBe(id);
      expect(gap).toBeNull();
    }
  });
});

describe('spelling', () => {
  it.each([
    ['judge a quantised model', 'judge a quantized model'],
    ['colour contrast too low', 'color contrast too low'],
    ['customer cancelled, behaviour of the licence', 'customer canceled, behavior of the license'],
    ['optimise the centre of a dialogue', 'optimize the center of a dialog'],
    ['analyse grey pictures', 'analyze gray pictures'],
  ])('finds the same for "%s" and "%s"', (british, american) => {
    const found = (q: string) => ask(q).hits.map((h) => [h.id, h.score]);
    expect(found(british).length).toBeGreaterThan(0);
    expect(found(british)).toEqual(found(american));
  });
});

it('names a word that no guide has once, also when it was taken apart', () => {
  const missing = ask('print receipts on a TM-T88 with QLoRA').gap?.missing ?? [];
  expect(missing.length).toBeGreaterThan(0);
  expect(missing).toEqual([...new Set(missing)]);
});
