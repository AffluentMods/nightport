import { expect, it } from 'vitest';
import { bundledKnowledge } from '../../electron/knowledge/catalog';
import { knowledgeFor } from '../../electron/knowledge/retrieve';
for (const [id, query, other, word] of [
  [
    'game/lighting/missing-reflection',
    'why are reflections missing in my Blender EEVEE mirror',
    'object behind camera disappears in mirror',
    'Screen Tracing',
  ],
  [
    'game/audio/giant-footstep',
    'how do I make monster footsteps sound heavy on phone speakers',
    'giant creature footstep has no bass',
    'asetrate=24000',
  ],
] as const)
  it(id, () => {
    for (const context of [{ workspaces: ['game'] as const }, {}]) {
      const reader = knowledgeFor(context, bundledKnowledge());
      for (const q of [query, other]) {
        const r = reader.search({ query: q });
        expect(r.hits[0]?.id, q).toBe(id);
        if (q === query) expect(r.gap).toBeNull();
      }
      if (id === 'game/lighting/missing-reflection') {
        const hit = reader.search({ query: 'reflection probes in a room with mirrors' });
        expect(hit.hits[0]?.id).toBe(id);
        expect(hit.gap).toBeNull();
        expect(
          reader.search({ query: 'how to get rid of fireflies and flicker in Cycles animations' }).hits[0]?.id,
        ).toBe('game/lighting/cycles-flicker');
      }
      expect(reader.read({ ids: [id] }).entries[0]?.body).toContain(word);
    }
  });
