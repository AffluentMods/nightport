import { expect, it } from 'vitest';
import { bundledKnowledge } from '../../electron/knowledge/catalog';
import { knowledgeFor, type KnowledgeText } from '../../electron/knowledge/retrieve';

// Only count what the tool can return, once per normalized paragraph or code block.
// This measures accessible material. Accuracy and usefulness still need separate review.
it('replays every bundled guide through the bounded reader and accounts for unique content', () => {
  const catalog = bundledKnowledge();
  expect(catalog.problems.filter((p) => p.level === 'error')).toEqual([]);
  const all = knowledgeFor({ allowRoblox: true }, catalog);
  const standard = knowledgeFor({}, catalog);
  const totals: Record<string, { guides: number; prose: number; code: number }> = {};
  const seen = new Set<string>();
  for (const [id, e] of [...catalog.entries].sort(
    ([a], [b]) => Number(a.startsWith('roblox/')) - Number(b.startsWith('roblox/')),
  )) {
    const workspace = id.split('/')[0]!;
    const reader = workspace === 'roblox' ? all : standard;
    if (reader === all) expect(standard.read({ ids: [id] }).entries).toHaveLength(0);
    let ref: string | null = id;
    let offset = 0;
    while (ref) {
      const page: KnowledgeText = reader.read({ ids: [ref] }).entries[0]!;
      expect(page.id).toBe(id);
      expect(page.body.length).toBeGreaterThan(0);
      expect(page.body.length).toBeLessThanOrEqual(12000);
      expect(e.body.startsWith(page.body, offset), id).toBe(true);
      offset += page.body.length;
      ref = page.next;
      const next = ref ? Number(ref.split('@').at(-1)) : e.body.length;
      expect(next).toBeGreaterThanOrEqual(offset);
      expect(e.body.slice(offset, next).trim(), id).toBe('');
      offset = next;
    }
    const row = (totals[workspace] ??= { guides: 0, prose: 0, code: 0 });
    row.guides++;
    const parts = e.body.split(/^\x60{3}[^\n]*$/gm);
    for (const [i, part] of parts.entries()) {
      const kind = i % 2 ? 'code' : 'prose';
      for (const block of i % 2 ? [part] : part.replace(/^#+ .+$/gm, '').split(/\n\s*\n/)) {
        const normalized = block.trim().replace(/\s+/g, ' ');
        if (!normalized || seen.has(normalized)) continue;
        seen.add(normalized);
        row[kind] += Array.from(normalized).length;
      }
    }
  }
  expect(catalog.entries.size).toBeGreaterThan(0);
  if (process.env.KNOWLEDGE_NUMBERS) {
    const rows = Object.values(totals);
    const prose = rows.reduce((sum, r) => sum + r.prose, 0);
    const code = rows.reduce((sum, r) => sum + r.code, 0);
    console.log(
      'Readable guides',
      JSON.stringify({ guides: catalog.entries.size, prose, code, characters: prose + code, workspaces: totals }),
    );
  }
});
