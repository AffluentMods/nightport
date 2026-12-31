import { expect, it } from 'vitest';
import { bundledKnowledge, type KnowledgeAccess } from '../../electron/knowledge/catalog';
import { knowledgeFor } from '../../electron/knowledge/retrieve';

const id = 'game/lighting/glossy-black-prop';
const query = 'how do I light a glossy dark product in Blender';
it(id, () => {
  const contexts: KnowledgeAccess[] = [{ workspaces: ['game'] }, {}];
  for (const context of contexts) {
    const reader = knowledgeFor(context, bundledKnowledge());
    for (const q of [
      query,
      'black object disappears on black background',
      'shape reflections on a perfume bottle',
      'Blender product photography strip lights',
    ]) {
      const r = reader.search({ query: q });
      expect(r.hits[0]?.id, q).toBe(id);
      if (q === query) expect(r.gap).toBeNull();
    }
    const text = reader.read({ ids: [id] }).entries[0]!.body;
    for (const word of ['AgX', 'Cool strip', 'Warm edge', 'roughness']) expect(text).toContain(word);
  }
});
