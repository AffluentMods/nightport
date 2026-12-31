import { expect, it } from 'vitest';
import { bundledKnowledge, type KnowledgeAccess } from '../../electron/knowledge/catalog';
import { knowledgeFor } from '../../electron/knowledge/retrieve';

const id = 'game/animation/cloth-cape';
it(id, () => {
  const contexts: KnowledgeAccess[] = [{}, { workspaces: ['game'] }];
  for (const access of contexts) {
    const reader = knowledgeFor(access, bundledKnowledge());
    for (const query of [
      'cloth simulation for a cape',
      'my cloak falls off the shoulders',
      'Blender cape clips through the floor',
      'cape keeps replaying the old bake',
    ]) {
      const result = reader.search({ query });
      expect(result.hits[0]?.id, query).toBe(id);
      if (query === 'cloth simulation for a cape') expect(result.gap).toBeNull();
    }
    const guide = reader.read({ ids: [id] }).entries[0]!;
    for (const term of ['Pin Group', 'Collision', '0.01995', 'Free Bake']) expect(guide.body).toContain(term);
  }
});
