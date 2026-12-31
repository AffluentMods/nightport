import { it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localKnowledge, revision } from '../../electron/knowledge/local';
import { bundledKnowledge } from '../../electron/knowledge/catalog';
import { knowledgeForChat } from '../../electron/knowledge/chat';
import { knowledgeFor } from '../../electron/knowledge/retrieve';

it('applies only reviewed exact changes to one profile, refreshes live and restores on removal', () => {
  const dir = mkdtempSync(join(tmpdir(), 'np-guides-'));
  const db = new DatabaseSync(join(dir, 'test.db'));
  const other = new DatabaseSync(':memory:');
  const file = db.location() + '.knowledge.json';
  try {
    const base = bundledKnowledge();
    const id = 'desktop/ui/dialog-focus';
    const e = base.entries.get(id)!;
    const before = e.body.split('\n')[1]!;
    const patch = {
      id,
      baseRevision: revision(e),
      before,
      after: 'Local example check $&.',
      source: 'https://example.org/check',
      reviewed: e.reviewed,
    };
    const set = (p: object) => writeFileSync(file, JSON.stringify([{ ...patch, ...p }]));
    expect(localKnowledge(db)).toBe(base);
    set({});
    const catalog = localKnowledge(db);
    expect(localKnowledge(db)).toBe(catalog);
    expect(localKnowledge(other)).toBe(base);
    expect(catalog.entries.get(id)?.evidence).toBe('draft');
    expect(knowledgeForChat(db, null, { ids: [id] })).toContain(patch.after);
    expect(
      knowledgeFor({}, catalog)
        .search({ query: 'dialog focus' })
        .hits.find((h) => h.id === id)?.title,
    ).toContain('[Local]');
    expect(e.body).not.toContain(patch.after);
    for (const p of [
      { source: 'http://example.org' },
      { source: 'https://u:p@example.org' },
      { reviewed: '2999-01-01' },
      { baseRevision: 'outdated' },
      { before: 'not found' },
      { before: ' ' },
      { id: 'unknown' },
    ]) {
      set(p);
      expect(localKnowledge(db).entries.get(id)).toBe(e);
    }
    writeFileSync(file, '{');
    expect(localKnowledge(db)).toBe(base);
    set({ after: 'Different text' });
    expect(knowledgeForChat(db, null, { ids: [id] })).toContain('Different text');
    rmSync(file);
    expect(localKnowledge(db)).toBe(base);
    const game = [...base.entries.values()].find((v) => v.id.startsWith('roblox/'))!;
    set({ id: game.id, baseRevision: revision(game), before: game.body, reviewed: game.reviewed });
    const k = localKnowledge(db);
    expect(knowledgeFor({ allowRoblox: true }, k).read({ ids: [game.id] }).entries[0]?.body).toBe(patch.after);
    expect(knowledgeFor({}, k).read({ ids: [game.id] }).entries).toHaveLength(0);
  } finally {
    db.close();
    other.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Optional maintainer output, never bundled with the app. */
it.skipIf(!process.env.NIGHTPORT_KNOWLEDGE_REVIEW_DIR)('writes the offline next-release review queue', () => {
  const root = process.env.NIGHTPORT_KNOWLEDGE_REVIEW_DIR!;
  const read = (name: string) => JSON.parse(readFileSync(join('tests/qa/knowledge', name + '.json'), 'utf8'));
  const topics = read('coverage').topics as { id: string; title: string; acceptance: string[] }[];
  const aliases = read('pack-map').entries as Record<string, string[]>;
  const entries = [...bundledKnowledge().entries.values()];
  const now = new Date();
  const missing = topics.filter(
    (t) => !entries.some((e) => e.id.startsWith(t.id + '/') || aliases[e.id]?.includes(t.id)),
  );
  const due = entries.filter(
    (e) =>
      !e.reviewed ||
      e.evidence === 'draft' ||
      Date.parse(e.reviewed) > +now ||
      +now - Date.parse(e.reviewed) >
        86400000 *
          (/billing|store|pricing|policy|compliance|publishing|certification|licensing|mcp|monetization/i.test(
            e.id + ' ' + e.title,
          )
            ? 30
            : 180),
  );
  const lines = [
    '# Next release research queue',
    now.toISOString().slice(0, 10),
    entries.length +
      ' guides checked against ' +
      topics.length +
      ' topics. ' +
      missing.length +
      ' have no direct or mapped guide. Check the existing cards and skills before commissioning research. A match does not establish expert depth.',
    '## Topics to check',
    ...missing.map((t) => '- ' + t.id + ' — ' + t.title + ' | ' + t.acceptance[0]),
    '## Source reviews due (' + due.length + ')',
    ...due.map((e) => '- ' + e.id + ' | ' + (e.reviewed || 'never reviewed') + ' | ' + (e.sources[0] || 'no source')),
    '## Specialist questions beyond the original inventory',
    '- Console and XR — hardware-only evidence, save conflicts, controller disconnects, accessibility and public certification boundaries.',
    '- Creative production — source asset rights, color-managed round trips, animation retargeting and accessible delivery.',
    '- Marketing — attribution with partial consent, incrementality, regional changes and customer acquisition costs.',
    '- Embedded — brownout recovery, flash wear, offline upgrade rollback and real-device acceptance.',
    '- Cross-device work — intermittent networks, conflict resolution, accessibility and repeatable recovery drills.',
    '## Before inclusion',
    'Verify primary sources and dates, check alternatives, failure recovery and a runnable example. Test natural-language retrieval and cases with no answer. Recheck this queue after integrating the current reports.',
  ];
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'next-release.md'), lines.join('\n\n'));
  writeFileSync(
    join(root, 'revisions.json'),
    JSON.stringify(Object.fromEntries(entries.map((e) => [e.id, revision(e)])), null, 2),
  );
});
