import { expect, it } from 'vitest';
import { bundledKnowledge, type KnowledgeAccess } from '../../electron/knowledge/catalog';
import { knowledgeFor } from '../../electron/knowledge/retrieve';

const id = 'game/lighting/cycles-flicker';
const query = 'how to get rid of fireflies and flicker in Cycles animations';
it(id, () => {
  const contexts: KnowledgeAccess[] = [{ workspaces: ['game'] }, {}];
  for (const context of contexts) {
    const reader = knowledgeFor(context, bundledKnowledge());
    for (const q of [
      query,
      'blender noisy highlights sparkle between frames',
      'Cycles denoising smears small reflections',
      'should I clamp indirect light to remove bright specks',
    ]) {
      const r = reader.search({ query: q });
      expect(r.hits[0]?.id, q).toBe(id);
      if (q === query) expect(r.gap).toBeNull();
    }
    const text = reader.read({ ids: [id] }).entries[0]!.body;
    for (const word of ['OpenImageDenoise', 'Clamp Indirect', '128', 'seed']) expect(text).toContain(word);
  }
});
