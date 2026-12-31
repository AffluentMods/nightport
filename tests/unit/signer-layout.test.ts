import { expect, it } from 'vitest';
import { bundledKnowledge, type KnowledgeAccess } from '../../electron/knowledge/catalog';
import { knowledgeFor } from '../../electron/knowledge/retrieve';

const id = 'custom/media-production/sign-language-video';
const query = 'add a sign language interpreter to a video';
it(id, () => {
  const contexts: KnowledgeAccess[] = [{ workspaces: ['custom'] }, {}];
  for (const context of contexts) {
    const reader = knowledgeFor(context, bundledKnowledge());
    for (const q of [
      query,
      'show a BSL interpreter in a separate window',
      'ASL signer hands cut off in video',
      'Deaf audience signed video version',
    ]) {
      const r = reader.search({ query: q });
      expect(r.hits[0]?.id, q).toBe(id);
      if (q === query) expect(r.gap).toBeNull();
    }
    expect(reader.search({ query: 'convert video captions vtt to a transcript' }).hits[0]?.id).toBe(
      'custom/media-production/transcript-and-player-for-everyone',
    );
    const text = reader.read({ ids: [id] }).entries[0]!.body;
    for (const word of ['signing space', '6.25 percent', '1.2.6', 'Deaf signer']) expect(text).toContain(word);
  }
});
