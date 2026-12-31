import { describe, it, expect } from 'vitest';
import { bundledKnowledge } from '../../electron/knowledge/catalog';
import { searchKnowledge } from '../../electron/knowledge/retrieve';

describe('process videos', () => {
  const examples = [
    ['sound-layers', 'show each sound layer in a reel', 'how do I show three waveforms playing together'],
    ['blender-breakdown', 'blender scene coming together', 'film a timelapse from gray blocks to final render'],
    ['app-walkthrough', 'record an app demo', 'show how my desktop app works without exposing private chats'],
  ];
  for (const [slug, ...queries] of examples) {
    const id = 'custom/marketing/' + slug;
    it(id, () => {
      const catalog = bundledKnowledge();
      for (const query of queries)
        expect(searchKnowledge(catalog, { query }, { allowRoblox: false }, new Date()).hits[0]?.id, query).toBe(id);
      const entry = catalog.entries.get(id)!;
      expect(entry.sources.length).toBeGreaterThanOrEqual(2);
      expect(entry.body).toContain('## Checks');
    });
  }
});
