// Runs the JavaScript of the two worked guides in core.json exactly as it stands there, so "tested" is about the very
// text a chat reads. Offline, with a made-up provider and a database in memory. core-guides/cases.mjs says what the
// code has to do; core-guides/check-browser.mjs draws the page in a real browser and is started by hand.
// While the guides are only staged (replacements.json beside this file), it reads them from there.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

interface Entry {
  id: string;
  body: string;
}
// The examples are plain JavaScript, so they come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = Record<string, any>;
interface Case {
  run: (code: Code, others: Code) => unknown;
  breaks: [string, string][];
}

const HERE = import.meta.dirname;
let root = HERE;
while (!existsSync(path.join(root, 'package.json'))) root = path.dirname(root);
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as Entry[];
const pack = (name: string) => read(path.join(root, 'electron/knowledge/packs', `${name}.json`));
const staged = path.join(HERE, 'replacements.json');
const entries = existsSync(staged) ? read(staged) : pack('core');

const cases = (
  (await import(/* @vite-ignore */ pathToFileURL(path.join(HERE, 'core-guides/cases.mjs')).href)) as {
    CASES: Record<string, Case>;
  }
).CASES;
const jsOf = (e: Entry) => [...e.body.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).join('\n');
const asModule = async (js: string) =>
  (await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`)) as Code;
// The guide on billing events leaves the levels to the guide on access, so the two are run together.
const others = await asModule(
  jsOf(pack('services').find((e) => e.id === 'saas/subscription-billing/access-follows-the-invoice')!),
);

describe('the worked guides in core.json', () => {
  it.each(Object.entries(cases))('%s does what it says', { timeout: 60_000 }, async (id, { run }) => {
    await run(await asModule(jsOf(entries.find((e) => e.id === id)!)), others);
  });

  it.each(Object.entries(cases))('%s: planted mistakes are noticed', { timeout: 240_000 }, async (id, c) => {
    const js = jsOf(entries.find((e) => e.id === id)!);
    const missed: string[] = [];
    for (const [from, to] of c.breaks) {
      expect(js.split(from), from).toHaveLength(2);
      const code = await asModule(js.replace(from, () => to));
      let timer: NodeJS.Timeout | undefined;
      const hangs = new Promise((_, no) => {
        timer = setTimeout(() => no(new Error('hangs')), 10_000);
      });
      const noticed = await Promise.race([Promise.resolve(code).then((x) => c.run(x, others)), hangs]).then(
        () => false,
        () => true,
      );
      clearTimeout(timer);
      if (!noticed) missed.push(`${from}  ->  ${to}`);
    }
    expect(missed).toEqual([]);
  });
});
