import { expect, it } from 'vitest';
import { bundledKnowledge, type KnowledgeAccess } from '../../electron/knowledge/catalog';
import { knowledgeFor } from '../../electron/knowledge/retrieve';

for (const [id, query, key, alt] of [
  [
    'game/asset-pipeline/generated-models-worth-keeping',
    'should I use Blender or Tripo for hard surface props',
    '1 to 2 on Quest',
    'Tripo Meshy Blender mesh handoff',
  ],
  [
    'custom/media-production/live-captions-during-a-stream',
    'how do I provide live captions during a stream',
    'CART',
    'live captioner outage',
  ],
  [
    'custom/media-production/repair-lip-sync',
    'how do I fix lip sync drift in Blender',
    '48096',
    'audio slowly out of sync ffmpeg',
  ],
] as const) {
  it(id, () => {
    const contexts: KnowledgeAccess[] = [{ workspaces: [id.startsWith('game/') ? 'game' : 'custom'] }, {}];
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
