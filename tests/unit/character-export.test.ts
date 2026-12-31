import { expect, it } from 'vitest';
import { bundledKnowledge, type KnowledgeAccess } from '../../electron/knowledge/catalog';
import { knowledgeFor } from '../../electron/knowledge/retrieve';

for (const [id, query, key, alt] of [
  ['game/rigging/face-shapes-and-correctives', 'blend shapes for a talking face', 'jawOpen', 'ARKit corrective shapes'],
  [
    'game/rigging/hair-cards',
    'make hair cards from groom strands',
    '2,000 synthetic strands',
    'hair cards scalp clumps',
  ],
] as const) {
  it(id, () => {
    const contexts: KnowledgeAccess[] = [{ workspaces: ['game'] }, {}];
    for (const context of contexts) {
      const reader = knowledgeFor(context, bundledKnowledge());
      for (const q of [query, alt]) {
        const r = reader.search({ query: q });
        expect(r.hits[0]?.id, q).toBe(id);
        if (q === query) expect(r.gap).toBeNull();
      }
      expect(reader.read({ ids: [id] }).entries[0]!.body).toContain(key);
    }
  });
}
