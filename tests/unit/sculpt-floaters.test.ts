import { expect, it } from 'vitest';
import { bundledKnowledge, type KnowledgeAccess } from '../../electron/knowledge/catalog';
import { knowledgeFor } from '../../electron/knowledge/retrieve';

const id = 'game/asset-pipeline/sculpt-floaters';
it(id, () => {
  const contexts: KnowledgeAccess[] = [{}, { workspaces: ['game'] }];
  for (const context of contexts) {
    const reader = knowledgeFor(context, bundledKnowledge());
    for (const query of [
      'bake a sculpt with floating details',
      'match high and low meshes by name',
      'separate bake cages for each part',
      'rivets missing from my normal bake',
    ]) {
      const r = reader.search({ query });
      expect(r.hits[0]?.id, query).toBe(id);
      if (query.startsWith('bake a sculpt')) expect(r.gap).toBeNull();
    }
    const body = reader.read({ ids: [id] }).entries[0]!.body;
    for (const token of ['Selected to Active', 'Panel_cage', 'Max Ray Distance']) expect(body).toContain(token);
  }
});
