import { expect, it } from 'vitest';
import { bundledKnowledge, type KnowledgeAccess } from '../../electron/knowledge/catalog';
import { knowledgeFor } from '../../electron/knowledge/retrieve';

const id = 'game/environment-art/prop-atlas';
it(id, () => {
  const contexts: KnowledgeAccess[] = [{}, { workspaces: ['game'] }];
  for (const context of contexts) {
    const reader = knowledgeFor(context, bundledKnowledge());
    for (const query of [
      'pack separate prop textures into an atlas and remap their UVs',
      'combine several prop images into one texture',
      'atlas gutters leaking into adjacent tiles',
      'remap UV coordinates to a rectangle',
    ]) {
      const result = reader.search({ query });
      expect(result.hits[0]?.id, query).toBe(id);
      if (query.startsWith('pack separate')) expect(result.gap).toBeNull();
    }
    const text = reader.read({ ids: [id] }).entries[0]!.body;
    for (const value of ['0.640625', '0.84375', 'Pack Islands', 'mip 6']) expect(text).toContain(value);
  }
});
