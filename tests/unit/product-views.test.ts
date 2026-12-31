import { expect, it } from 'vitest';
import { bundledKnowledge, type KnowledgeAccess } from '../../electron/knowledge/catalog';
import { knowledgeFor } from '../../electron/knowledge/retrieve';

const id = 'custom/media-production/product-views';
const query = 'how do I keep the same product consistent across different camera angles';
it(id, () => {
  const contexts: KnowledgeAccess[] = [{ workspaces: ['custom'] }, {}];
  for (const context of contexts) {
    const reader = knowledgeFor(context, bundledKnowledge());
    for (const q of [
      query,
      'product photography side view changes logo',
      'preserve product details in AI backgrounds',
      'same packshot multiple angles',
    ]) {
      const r = reader.search({ query: q });
      expect(r.hits[0]?.id, q).toBe(id);
      if (q === query) expect(r.gap).toBeNull();
    }
    expect(
      reader.search({ query: 'same character looks different every time in AI illustrations style drifts' }).hits[0]
        ?.id,
    ).toBe('custom/media-production/one-look-across-a-set');
    const text = reader.read({ ids: [id] }).entries[0]!.body;
    for (const word of ['Cryptomatte', '0.952', 'screw', 'pixel lock']) expect(text).toContain(word);
  }
});

it('finds product views from a game chat and when searching custom explicitly', () => {
  const game = knowledgeFor({ workspaces: ['game'] }, bundledKnowledge());
  expect(game.search({ query }).hits[0]?.id).toBe(id);
  expect(game.search({ workspace: 'custom', query: 'product photography side view changes logo' }).hits[0]?.id).toBe(
    id,
  );
});
