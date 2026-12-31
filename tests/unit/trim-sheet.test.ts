import { expect, it } from 'vitest';
import { bundledKnowledge, type KnowledgeAccess } from '../../electron/knowledge/catalog';
import { knowledgeFor } from '../../electron/knowledge/retrieve';

const id = 'game/environment-art/trim-sheet';
it(id, () => {
  const contexts: KnowledgeAccess[] = [{}, { workspaces: ['game'] }];
  for (const context of contexts) {
    const reader = knowledgeFor(context, bundledKnowledge());
    for (const query of [
      'how do I make a trim sheet',
      'UV strips for modular walls',
      'trim texture bleeds at a distance',
      'reuse one texture on different length beams',
    ]) {
      const result = reader.search({ query });
      expect(result.hits[0]?.id, query).toBe(id);
      if (query === 'how do I make a trim sheet') expect(result.gap).toBeNull();
    }
    const text = reader.read({ ids: [id] }).entries[0]!.body;
    for (const value of ['0.0625', '0.4375', '0.5625', '0.9375', 'Follow Active Quads']) expect(text).toContain(value);
  }
});
