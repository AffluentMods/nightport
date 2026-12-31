import { expect, it } from 'vitest';
import { bundledKnowledge, type KnowledgeAccess } from '../../electron/knowledge/catalog';
import { knowledgeFor } from '../../electron/knowledge/retrieve';

const id = 'backend/data-modelling/recurring-meetings';
const query = 'repeating appointments with guests in several time zones';
it(id, () => {
  const contexts: KnowledgeAccess[] = [{ workspaces: ['backend'] }, {}];
  for (const context of contexts) {
    const reader = knowledgeFor(context, bundledKnowledge());
    for (const q of [
      query,
      'weekly meeting time changes after daylight saving',
      'calendar event missing hour DST',
      'move one occurrence of a recurring meeting',
    ]) {
      const r = reader.search({ query: q });
      expect(r.hits[0]?.id, q).toBe(id);
      if (q === query) expect(r.gap).toBeNull();
    }
    const text = reader.read({ ids: [id] }).entries[0]!.body;
    for (const word of ['RECURRENCE-ID', 'EXDATE', 'America/New_York', 'Europe/London']) expect(text).toContain(word);
  }
});
