import { expect, it } from 'vitest';
import { bundledKnowledge, type KnowledgeAccess } from '../../electron/knowledge/catalog';
import { knowledgeFor } from '../../electron/knowledge/retrieve';

const id = 'game/lighting/camera-distance-and-focus';
const query = 'Blender camera focal length and depth of field for a cinematic close up';
it(id, () => {
  const contexts: KnowledgeAccess[] = [{ workspaces: ['game'] }, {}];
  for (const context of contexts) {
    const reader = knowledgeFor(context, bundledKnowledge());
    for (const q of [
      query,
      'match framing between wide and telephoto lenses',
      'how to do a dolly zoom in Blender',
      'keep the subject sharp and blur the background',
    ]) {
      const r = reader.search({ query: q });
      expect(r.hits[0]?.id, q).toBe(id);
      if (q === query) expect(r.gap).toBeNull();
    }
    const text = reader.read({ ids: [id] }).entries[0]!.body;
    for (const word of ['Sensor Fit', 'label plane', 'f/1.4', 'f/8']) expect(text).toContain(word);
  }
});
