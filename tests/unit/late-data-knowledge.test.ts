// Late, repeated and corrected data (data/pipelines/late-events), and gaps against clock changes in a time line
// (data/charts/honest-and-labelled). The SQL and JavaScript are taken out of the packs as they stand there and run.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

interface Entry {
  id: string;
  body: string;
}
interface Case {
  run: (code: unknown, sql: string[]) => void;
  breaks: [string, string][];
}
const PACKS = path.join(import.meta.dirname, '../../electron/knowledge/packs');
const entries = readdirSync(PACKS)
  .filter((f) => f.endsWith('.json'))
  .flatMap((f) => JSON.parse(readFileSync(path.join(PACKS, f), 'utf8')) as Entry[]);
const { CASES } = (await import(
  /* @vite-ignore */ pathToFileURL(path.join(import.meta.dirname, 'knowledge/data/late.mjs')).href
)) as { CASES: Record<string, Case> };
const blocks = (body: string, lang: string) =>
  [...body.matchAll(new RegExp(`^\`\`\`${lang}\\n([\\s\\S]*?)^\`\`\`$`, 'gm'))].map((m) => m[1]!);
const load = async (js: string): Promise<unknown> =>
  import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);

describe.each(Object.entries(CASES))('%s', (id, { run, breaks }) => {
  const { body } = entries.find((e) => e.id === id)!;
  const js = blocks(body, 'js').join('\n');

  it('does what the guide says', async () => {
    run(await load(js), blocks(body, 'sql'));
  });

  it('would be noticed if it did not', { timeout: 60_000 }, async () => {
    const missed: string[] = [];
    for (const [from, to] of breaks) {
      expect(js.split(from), from).toHaveLength(2);
      const code = await load(js.replace(from, () => to));
      try {
        run(code, blocks(body, 'sql'));
        missed.push(`${from}  ->  ${to}`);
      } catch {
        // noticed
      }
    }
    expect(missed).toEqual([]);
  });
});
