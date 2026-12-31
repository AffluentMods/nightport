// Runs the JavaScript of the advanced guides exactly as it stands in electron/knowledge/packs, so "tested" is about the
// very text a chat reads. What each example has to do stands under tests/unit/knowledge, with the checks that need a real
// program (Blender, PostgreSQL, Kotlin, a browser) beside it: those are started by hand and are not part of this run.
// The desktop guides have a file of their own, desktop-advanced.test.ts. Offline, with made-up data.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

interface Entry {
  id: string;
  body: string;
}
// The examples and what they have to do are plain JavaScript, so they come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = Record<string, any>;
type Run = (code: Code) => unknown;

const HERE = import.meta.dirname;
const packOf = (name: string) =>
  JSON.parse(readFileSync(path.join(HERE, '../../electron/knowledge/packs', `${name}.json`), 'utf8')) as Entry[];
const load = async (file: string) =>
  (await import(/* @vite-ignore */ pathToFileURL(path.join(HERE, 'knowledge', file)).href)) as Code;
const jsOf = (e: Entry) => [...e.body.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).join('\n');
const asModule = async (js: string) =>
  (await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`)) as Code;

const backend = (await load('backend/examples.mjs')).examples as Record<
  string,
  { run: Run; before?: string; breaks: [string, string][] }
>;
const data = (await load('data/index.mjs')).cases as Record<string, { code: (c: Code, a: typeof assert) => unknown }>;
const mobile = {
  ...(await load('mobile/examples-flow.mjs')).flow,
  ...(await load('mobile/examples-layout.mjs')).layout,
} as Record<string, Run>;

const runs: Record<string, Record<string, Run>> = {
  'backend-advanced': Object.fromEntries(Object.entries(backend).map(([id, e]) => [id, (c: Code) => e.run(c)])),
  'creative-advanced': (await load('creative/cases.mjs')).CASES as Record<string, Run>,
  'data-advanced': Object.fromEntries(Object.entries(data).map(([id, e]) => [id, (c: Code) => e.code(c, assert)])),
  'mobile-advanced': Object.fromEntries(Object.entries(mobile).map(([id, run]) => [`mobile/${id}`, run])),
  'mobile-game-advanced': (await load('mobile-game/cases.mjs')).CASES as Record<string, Run>,
};

describe.each(Object.entries(runs))('%s', (name, cases) => {
  const withCode = packOf(name).filter((e) => jsOf(e));

  it('has a case for each guide with JavaScript, and no other', () => {
    expect(Object.keys(cases).sort()).toEqual(withCode.map((e) => e.id).sort());
  });

  it.each(withCode.map((e) => [e.id, e] as const))('%s', { timeout: 120_000 }, async (id, entry) => {
    await cases[id]!(await asModule(jsOf(entry)));
  });
});

describe('the cases for servers and services', () => {
  // Each mistake put into a guide's code has to be noticed by its case, or the case tests nothing.
  it.each(packOf('backend-advanced').map((e) => [e.id, e] as const))(
    '%s: notices planted mistakes',
    { timeout: 240_000 },
    async (id, entry) => {
      const { run, breaks, before = '' } = backend[id]!;
      expect(breaks.length).toBeGreaterThanOrEqual(4);
      const js = jsOf(entry);
      const missed: string[] = [];
      for (const [from, to] of breaks) {
        expect(js.split(from), from).toHaveLength(2);
        const code = await asModule(before + js.replace(from, () => to));
        let timer: NodeJS.Timeout | undefined;
        const hangs = new Promise((_, no) => {
          timer = setTimeout(() => no(new Error('hangs')), 20_000);
        });
        const noticed = await Promise.race([Promise.resolve(code).then(run), hangs]).then(
          () => false,
          () => true,
        );
        clearTimeout(timer);
        if (!noticed) missed.push(`${from}  ->  ${to}`);
      }
      expect(missed).toEqual([]);
    },
  );
});
