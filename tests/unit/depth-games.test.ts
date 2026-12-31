// Runs what was added to four game guides as it stands in electron/knowledge/packs. Each example is taken out of its
// guide, so the text a chat reads is what ran. Offline and with made-up measurements: no engine, phone or headset.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

// The examples and what they have to do are plain JavaScript, so they come without types.
const file = path.join(import.meta.dirname, 'knowledge/games-depth/cases.mjs');
const { CASES } = (await import(/* @vite-ignore */ pathToFileURL(file).href)) as {
  CASES: Record<string, (code: unknown) => void>;
};

const PACKS = path.join(import.meta.dirname, '../../electron/knowledge/packs');
const entries = readdirSync(PACKS)
  .filter((f) => f.endsWith('.json'))
  .flatMap(
    (f) =>
      JSON.parse(readFileSync(path.join(PACKS, f), 'utf8')) as {
        id: string;
        body: string;
      }[],
  );

describe('timing, heat, turning and throwing', () => {
  it.each(Object.entries(CASES))('%s', { timeout: 30_000 }, async (id, run) => {
    const { body } = entries.find((e) => e.id === id)!;
    expect(body).toContain('tests/unit/depth-games.test.ts');
    const js = [...body.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => m[1]).join('\n');
    run(await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`));
    // Other guides these point to are there.
    const named = [...body.matchAll(/`((?:game|mobile-game|vr)\/[a-z0-9-]+\/[a-z0-9-]+)`/g)].map((m) => m[1]);
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((n) => !entries.some((e) => e.id === n))).toEqual([]);
  });
});
