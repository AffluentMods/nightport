import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILTIN_SKILLS } from '../../electron/skills/builtin';
import { GUIDE } from '../../electron/shared/guide';

// What the website says against what is true: which pages run a script, how much comes with Nightport, and how new
// chats start. The source is read here in its own way, not with the site's scripts/counts.mjs.
const ROOT = path.resolve(__dirname, '..', '..');
const ROUTES = path.join(ROOT, 'site/src/routes');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)],
  );
const sources = files(path.join(ROOT, 'site/src'))
  .filter((f) => /\.(svelte|js|json|html)$/.test(f))
  .map((f) => ({ file: path.relative(ROOT, f).replaceAll('\\', '/'), text: readFileSync(f, 'utf8') }));

/** A script a visitor's browser runs: a tag with a file, one written into the page, or the whole page (csr). */
const runs = (text: string) =>
  /<script\b[^>]*\bsrc=/.test(text) ||
  /<script(?![^>]*(ld\+json|module|lang=))[^>]*>/.test(/<svelte:head>.*<\/svelte:head>/s.exec(text)?.[0] ?? '') ||
  /export const csr = true/.test(text);
const route = (file: string) =>
  `/${path.relative(ROUTES, path.dirname(file)).replaceAll('\\', '/')}`.replace(/\/$/, '') || '/';

describe('the privacy page', () => {
  const section = /<h2 id="website">.*?<h2/s.exec(read('site/src/routes/privacy/+page.svelte'))?.[0] ?? '';
  const named = [...section.matchAll(/href="([^"]+)"/g)].map(([, to = '']) => (to === '#signin' ? '/signin' : to));

  it('names every page that runs a script, and none that does not', () => {
    const withOne = files(ROUTES)
      .filter((f) => /\+page(\.svelte|\.js|\.server\.js)$/.test(f) && runs(readFileSync(f, 'utf8')))
      .map(route);
    expect(withOne).toContain('/signin');
    expect(withOne.length).toBeGreaterThan(3);
    expect([...new Set(named)].sort()).toEqual([...new Set([...withOne, '/demo/'])].sort());
  });

  it('can speak of single pages because nothing shared by all of them runs one', () => {
    for (const f of [
      ...files(ROUTES).filter((f) => /\+layout/.test(f)),
      ...files(path.join(ROOT, 'site/src/lib/components')),
    ])
      expect(runs(readFileSync(f, 'utf8')), f).toBe(false);
    expect(read('site/src/routes/+layout.js')).toMatch(/export const csr = false/);
    expect(read('site/src/app.html')).not.toMatch(/<script/);
  });
});

describe('the counts', () => {
  const packs = path.join(ROOT, 'electron/knowledge/packs');
  const guides = readdirSync(packs)
    .filter((f) => f.endsWith('.json'))
    .reduce((n, f) => n + (JSON.parse(readFileSync(path.join(packs, f), 'utf8')) as unknown[]).length, 0);
  const skills = BUILTIN_SKILLS.length;

  it.skipIf(!existsSync(path.join(ROOT, 'site/node_modules')))(
    'that the site is built with are those of the source',
    async () => {
      const script = '../../site/scripts/counts.mjs';
      const { readCounts } = (await import(/* @vite-ignore */ script)) as { readCounts: () => Promise<unknown> };
      expect(await readCounts()).toEqual({ guides, skills });
    },
  );

  it('are not written by hand on the site', () => {
    for (const { file, text } of sources)
      expect(
        text
          .match(/\b\d{2,4} (built-in )?(guides|skills)\b/gi)
          ?.filter((m) => !(file.endsWith('facts.json') && m === `${skills} skills`)) ?? [],
        file,
      ).toEqual([]);
  });

  it('are right in the app guide and the public README', () => {
    for (const text of [JSON.stringify(GUIDE), read('README.public.md')]) {
      const said = [...text.matchAll(/\b(\d+) skills\b/g)].map((m) => Number(m[1]));
      expect(said.length).toBeGreaterThan(0);
      expect(new Set(said)).toEqual(new Set([skills]));
      for (const [, n] of text.matchAll(/\b(\d+) (?:built-in )?guides\b/g)) expect(Number(n)).toBe(guides);
    }
  });
});

describe('how new chats start', () => {
  it('is said the same way everywhere: Auto only for those who had it before 2.0', () => {
    const guide = JSON.stringify(GUIDE);
    expect(guide).toMatch(/a new Claude chat starts on \*\*Asks first\*\*/);
    for (const { file, text } of [
      ...sources,
      { file: 'guide.ts', text: guide },
      { file: 'README.public.md', text: read('README.public.md') },
    ])
      for (const m of text.matchAll(/\bstarts? on \**Auto/gi))
        expect(text.slice(Math.max(0, m.index - 130), m.index), file).toMatch(/before 2\.0/);
  });
});
