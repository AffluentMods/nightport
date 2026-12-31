import { expect, it } from 'vitest';
import { bundledKnowledge, type KnowledgeAccess } from '../../electron/knowledge/catalog';
import { knowledgeFor } from '../../electron/knowledge/retrieve';

const id = 'custom/marketing/hold-through-reveal';
const query = 'how do I stop people swiping away from my reels';
it(id, () => {
  const contexts: KnowledgeAccess[] = [{ workspaces: ['custom'] }, {}];
  for (const context of contexts) {
    const reader = knowledgeFor(context, bundledKnowledge());
    for (const q of [
      query,
      'what should I change when viewers leave before the reveal',
      'test two hooks for my short video',
      'shorts audience retention drop off',
    ]) {
      const r = reader.search({ query: q });
      expect(r.hits[0]?.id, q).toBe(id);
      if (q === query) expect(r.gap).toBeNull();
    }
    const text = reader.read({ ids: [id] }).entries[0]!.body;
    for (const word of ['Stayed to watch', 'Why add a person?', 'frame 288', 'reached']) expect(text).toContain(word);
  }
});

it(id + ' checks the example against the actual guide', () => {
  const body = knowledgeFor({}, bundledKnowledge()).read({ ids: [id] }).entries[0]!.body;
  const match = body.match(
    /(\d+) of (\d+) for A and (\d+) of (\d+) for B means (\d+)% and (\d+)%, a (\d+) percentage point gap/,
  );
  expect(match).toBeTruthy();
  const [a, n, b, m, first, second, gap] = match!.slice(1).map(Number);
  expect((100 * a!) / n!).toBe(first);
  expect((100 * b!) / m!).toBe(second);
  expect(second! - first!).toBe(gap);
});
