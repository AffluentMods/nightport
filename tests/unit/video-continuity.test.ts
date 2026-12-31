import { expect, it } from 'vitest';
import { bundledKnowledge, type KnowledgeAccess } from '../../electron/knowledge/catalog';
import { knowledgeFor } from '../../electron/knowledge/retrieve';

const id = 'custom/media-production/video-continuity';
const query = 'generate a video with a consistent character across shots';
it(id, () => {
  const contexts: KnowledgeAccess[] = [{ workspaces: ['custom'] }, {}];
  for (const context of contexts) {
    const reader = knowledgeFor(context, bundledKnowledge());
    for (const q of [
      query,
      'my AI video flickers and changes the props between cuts',
      'how do I prompt a slow camera push in without zooming',
      'image to video motion continuity',
    ]) {
      const r = reader.search({ query: q });
      expect(r.hits[0]?.id, q).toBe(id);
      if (q === query) expect(r.gap).toBeNull();
    }
    const text = reader.read({ ids: [id] }).entries[0]!.body;
    for (const word of ['tile=6x2', 'dolly', 'glove', 'locked camera']) expect(text).toContain(word);
  }
});
