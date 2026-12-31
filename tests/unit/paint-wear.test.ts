import { expect, it } from 'vitest';
import { bundledKnowledge, type KnowledgeAccess } from '../../electron/knowledge/catalog';
import { knowledgeFor } from '../../electron/knowledge/retrieve';

const id = 'game/materials/paint-wear';
const query = 'how do I make painted metal edge wear look realistic in Blender';
it(id, () => {
  const contexts: KnowledgeAccess[] = [{ workspaces: ['game'] }, {}];
  for (const context of contexts) {
    const reader = knowledgeFor(context, bundledKnowledge());
    for (const q of [
      query,
      'chipped paint on a steel prop',
      'Blender procedural edge wear mask',
      'worn enamel and exposed metal',
    ]) {
      const r = reader.search({ query: q });
      expect(r.hits[0]?.id, q).toBe(id);
      if (q === query) expect(r.gap).toBeNull();
    }
    expect(reader.search({ query: 'how to get rid of fireflies and flicker in Cycles animations' }).hits[0]?.id).toBe(
      'game/lighting/cycles-flicker',
    );
    const text = reader.read({ ids: [id] }).entries[0]!.body;
    for (const word of ['Mix Shader', '0.052', '0.52', 'Roughness']) expect(text).toContain(word);
  }
});
