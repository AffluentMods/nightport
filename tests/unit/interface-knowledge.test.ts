// The guides on interface design (electron/knowledge/packs/interface.json). The JavaScript of each guide is taken out
// of it as it is written there and run here, so "tested" is about the very text a chat reads. How the pages look and
// behave in a real browser is checked by tests/qa/knowledge-interface/check-browser.mjs. Made-up data only.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { bundledKnowledge } from '../../electron/knowledge/catalog';
import { searchKnowledge } from '../../electron/knowledge/retrieve';
import { checkEntry } from '../../electron/knowledge/schema';
import type { WorkspaceId } from '../../electron/shared/workspace';

const ROOT = path.join(import.meta.dirname, '../..');
const PACKS = path.join(ROOT, 'electron/knowledge/packs');
const LAB = path.join(ROOT, 'tests/qa/knowledge-interface');

// The everyday words of these guides, for as long as they aren't in asked.ts. The public source has no tests/qa.
vi.mock('../../electron/knowledge/asked', async (original) => {
  const { ASKED } = await original<{ ASKED: Record<string, string> }>();
  const file = path.join(import.meta.dirname, '../qa/knowledge-interface/asked.json');
  const words = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>) : {};
  return { ASKED: { ...words, ...ASKED } };
});

interface Entry {
  id: string;
  title: string;
  summary: string;
  when: string;
  keywords: string[];
  body: string;
  sources: string[];
  reviewed: string;
  evidence: string;
}
const readPack = (file: string) => JSON.parse(readFileSync(path.join(PACKS, file), 'utf8')) as Entry[];
const entries = readPack('interface.json');

// The examples are plain JavaScript, so their functions come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = any;
const used = new Set<string>();
async function code(topic: string): Promise<Record<string, Code>> {
  const entry = entries.find((e) => e.id.startsWith(`${topic}/`));
  if (!entry) throw new Error(`no guide ${topic}`);
  used.add(entry.id);
  const js = [...entry.body.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).join('\n');
  const text = Buffer.from(js).toString('base64');
  return (await import(/* @vite-ignore */ `data:text/javascript;base64,${text}`)) as Record<string, Code>;
}
/** A seeded random source of the test's own. */
function chance(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (((s >>> 8) ^ (s << 5)) >>> 0) / 4294967296;
  };
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
/** Timers that go off when the test says so. */
function clock() {
  let now = 0;
  let next = 1;
  const waiting = new Map<number, { at: number; run: () => void }>();
  return {
    now: () => now,
    later: (run: () => void, ms: number) => (waiting.set(next, { at: now + ms, run }), next++),
    stop: (id: number) => void waiting.delete(id),
    async pass(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...waiting].filter(([, w]) => w.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        waiting.delete(due[0]);
        now = due[1].at;
        due[1].run();
      }
      now = end;
      for (let i = 0; i < 5; i++) await Promise.resolve();
    },
  };
}

describe('the pack', () => {
  it('has guides in the agreed format', () => {
    const bad: string[] = [];
    for (const e of entries) {
      const say = (what: string) => bad.push(`${e.id}: ${what}`);
      if (Object.keys(e).join() !== 'id,title,summary,when,keywords,body,sources,reviewed,evidence') say('fields');
      if (!/^(web|desktop|mobile|data)\/[a-z0-9]+(-[a-z0-9]+)*\/[a-z0-9]+(-[a-z0-9]+)*$/.test(e.id)) say('id');
      const { problems } = checkEntry(e, e.id);
      if (problems.length) say(JSON.stringify(problems));
      if (e.keywords.length < 8 || new Set(e.keywords).size !== e.keywords.length) say('keywords');
      if (e.sources.length < 2 || e.sources.some((s) => !s.startsWith('https://'))) say('sources');
      const heads = [...e.body.replace(/^```[\s\S]*?^```$/gm, '').matchAll(/^## (.+)$/gm)].map((h) => h[1]);
      if (heads.join() !== 'Decision,Alternatives,Worked example,Failure modes,Checks') say(`parts ${heads}`);
      if (!/^```js\n/m.test(e.body) || !/^```html\n/m.test(e.body)) say('code and page');
      if (e.body.includes('Save the code as `guide.js`') !== e.body.includes("from './guide.js'")) say('guide.js');
      const part = (name: string) => e.body.split(`\n## ${name}\n`)[1]?.split('\n## ')[0] ?? '';
      if ((part('Failure modes').match(/^- /gm) ?? []).length < 4) say('too few failure modes');
      const checks = (part('Checks').match(/^- .*$/gm) ?? []).filter((c) => !c.startsWith('- Proof'));
      if (checks.length < 3) say('too few checks');
      for (const c of checks) if (!/\d/.test(c)) say(`a check without a number: ${c}`);
      if (e.body.length > 9000) say(`${e.body.length} characters`);
      if (e.evidence !== 'tested' || !e.body.includes('tests/unit/interface-knowledge.test.ts')) say('proof');
      const words = [e.title, e.summary, e.when, e.body, ...e.keywords, ...e.sources].join('\n');
      if (/[\u2013\u2014]/.test(words)) say('a long dash');
      if (/\b[A-Z]:[\\/]|\/home\/|\/Users\//.test(words)) say('a path');
    }
    expect(bad).toEqual([]);
    expect(entries.length).toBe(16);
    expect(new Set(entries.map((e) => e.id)).size).toBe(16);
  });

  it('says nothing twice, neither here nor in another pack', () => {
    const runs = (e: Entry) => {
      const words = e.body
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/^- Proof.*$/gm, ' ')
        .replace(/^Save the code as.*$/gm, ' ')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      return new Set(range(Math.max(0, words.length - 8)).map((i) => words.slice(i, i + 9).join(' ')));
    };
    const others = readdirSync(PACKS)
      .filter((f) => f.endsWith('.json') && f !== 'interface.json')
      .flatMap(readPack);
    const seen = new Map<string, string>();
    for (const e of others) for (const r of runs(e)) seen.set(r, e.id);
    const twice: string[] = [];
    for (const e of entries)
      for (const r of runs(e)) {
        if (seen.has(r)) twice.push(`${e.id} and ${seen.get(r)}: ${r}`);
        seen.set(r, e.id);
      }
    expect(twice).toEqual([]);
    expect(others.map((e) => e.id).filter((id) => entries.some((e) => e.id === id))).toEqual([]);
  });

  it.skipIf(!existsSync(LAB))('is what the entries make', () => {
    const made = spawnSync(process.execPath, [path.join(LAB, 'build.mjs'), '--check'], { encoding: 'utf8' });
    expect(made.stderr + made.stdout).toContain('up to date');
  });
});

describe.skipIf(!existsSync(LAB))('found by the words people use', () => {
  const ask = (query: string, workspace: WorkspaceId) =>
    searchKnowledge(bundledKnowledge(), { query }, { allowRoblox: false, workspaces: [workspace] }, new Date());
  const words = existsSync(LAB)
    ? (JSON.parse(readFileSync(path.join(LAB, 'asked.json'), 'utf8')) as Record<string, string>)
    : {};

  it('has 40 to 75 plain words for each guide, each once', () => {
    expect(Object.keys(words).sort()).toEqual(entries.map((e) => e.id).sort());
    for (const [id, line] of Object.entries(words)) {
      const list = line.split(' ');
      expect(new Set(list).size, id).toBe(list.length);
      expect(list.length, id).toBeGreaterThanOrEqual(40);
      // A guide that took another one in has the words of both.
      expect(list.length, id).toBeLessThanOrEqual(id === 'web/visual-quality/look-measure-fix' ? 100 : 75);
      expect(line, id).toMatch(/^[a-z0-9' ]+$/);
    }
  });

  it('puts each guide first for its own title', () => {
    for (const e of entries) expect(ask(e.title, e.id.split('/')[0] as WorkspaceId).hits[0]?.id, e.title).toBe(e.id);
  });

  // Written after the words of the guides were final, and measured once: 17 of 20 were found. The words weren't
  // changed for the other three, so that is the honest share.
  const QUESTIONS = [
    ['web', 'my grandma has to squint at our articles', 'web/typography'],
    ['web', 'how much room between a label and its input', 'web/spacing'],
    ['web', 'three bold buttons side by side, all shouting', 'web/visual-hierarchy'],
    ['web', 'keep figma and the code on the same values', 'web/design-tokens'],
    ['web', 'make a whole palette out of one logo colour', 'web/color'],
    ['web', 'title over a video is hard to see when the scene is bright', 'web/contrast'],
    ['web', 'the drawer jumps when I close it while it is still opening', 'web/motion'],
    ['web', 'a spinner flashes for a split second on every click', 'web/ui-states'],
    ['web', 'what do new customers see before they have added anything', 'web/ui-states'],
    ['web', 'too many entries in the top bar, they do not fit', 'web/navigation'],
    ['web', 'my boss says the page looks cheap', 'web/visual-quality'],
    ['web', 'things are a pixel or two out of line', 'web/visual-quality'],
    ['desktop', 'big screen but only ten entries fit', 'desktop/density'],
    ['desktop', 'show which agent reports to which as a tree', 'desktop/graph-layout'],
    ['desktop', 'side panel forgets how wide I made it', 'desktop/workflows'],
    ['desktop', 'change the order of items by pulling them', 'desktop/workflows'],
    ['mobile', 'list row disappears when I only wanted to scroll', 'mobile/touch-workflows'],
    ['data', 'start page with sales, orders and returns for the management', 'data/dashboards'],
    ['data', 'the bar chart makes a tiny difference look gigantic', 'data/charts'],
    ['data', 'one month is missing, do I connect the points anyway', 'data/charts'],
  ] as const;
  it('finds 17 of 20 everyday questions among the first three', () => {
    const missed = QUESTIONS.filter(([workspace, query, topic]) => {
      const ids = ask(query, workspace).hits.map((h) => h.id.split('/').slice(0, 2).join('/'));
      return !ids.slice(0, 3).includes(topic);
    });
    if (process.env.KNOWLEDGE_NUMBERS) console.log('missed', missed);
    expect(missed.length, missed.map((q) => q[1]).join('; ')).toBeLessThanOrEqual(3);
  });
});

describe('text, space and order', () => {
  it('typography: sizes on whole pixels, lines on the grid, and text that zoom can still double', async () => {
    const { scale, leading, fluid, zoomGain, stuck } = await code('web/typography');
    expect(scale(1.25, [-1, 0, 1, 2, 3])).toEqual([0.8125, 1, 1.25, 1.5625, 1.9375]);
    expect(scale(1.5, [1], 2)).toEqual([3]);
    for (const px of range(60).map((i) => i + 10)) {
      const height = leading(px) * px;
      expect(Math.abs(height - 4 * Math.round(height / 4)), `${px}`).toBeLessThan(0.05);
      expect(leading(px)).toBeGreaterThanOrEqual((px >= 24 ? 1.15 : 1.5) - 0.001);
    }
    expect([leading(16), leading(14), leading(23), leading(24), leading(16, 1.2)]).toEqual([
      1.5, 1.714, 1.565, 1.167, 1.25,
    ]);
    const type = fluid(2, 3.5);
    expect([type.at(200), type.at(360), type.at(820), type.at(1280), type.at(3000)]).toEqual([32, 32, 44, 56, 56]);
    expect(type.css).toBe('clamp(2rem, 1.413rem + 2.6087vw, 3.5rem)');
    expect(() => fluid(2, 1)).toThrow(/must grow/);
    expect(() => fluid(1, 2, 900, 900)).toThrow(/must grow/);
    expect(fluid(1, 1).at(700)).toBe(16);
    // Text of one size grows as much as the zoom. Fluid text grows less.
    expect(zoomGain(fluid(1, 1), 1280, 2)).toBe(2);
    expect(zoomGain(type, 1280, 2)).toBeCloseTo((type.at(640) * 2) / 56, 10);
    const widths = range(260).map((i) => 320 + i * 10);
    for (const min of [1, 1.5, 2, 3]) expect(stuck(fluid(min, min * 2.5), widths)).toEqual([]);
    expect(stuck(fluid(1, 2.6), widths)).toContain(1280);
    expect(stuck(fluid(1, 2.6), widths)).not.toContain(320);
  });

  it('spacing: the nearest step, and groups that fall apart are named', async () => {
    const { STEPS, snap, offScale, fallsApart, boxesOf } = await code('web/spacing');
    for (const s of STEPS) expect(snap(s)).toBe(s);
    expect([snap(1), snap(2), snap(13), snap(14), snap(20), snap(40), snap(500)]).toEqual([0, 4, 12, 16, 24, 48, 64]);
    expect(offScale([8, 13, 13, 24, 30])).toEqual(['13 is not a step, use 12', '30 is not a step, use 32']);
    const stack = (gaps: number[], groups: string) => {
      let y = 0;
      return [...groups].map((group, i) => {
        const top = i ? y + gaps[i - 1]! : 0;
        y = top + 10;
        return { group, top, bottom: y };
      });
    };
    expect(fallsApart(stack([8, 24, 8], 'aabb'))).toEqual([]);
    expect(fallsApart(stack([16, 24, 8], 'aabb'))).toEqual([]);
    expect(fallsApart(stack([17, 24, 8], 'aabb'))).toEqual(['a: 17 px inside, only 24 px to its neighbour']);
    expect(fallsApart(stack([8, 12, 4, 16], 'aabbc').reverse())).toEqual([]);
    expect(fallsApart(stack([8, 4, 20, 8, 30], 'aaabbc'))).toEqual([]);
    expect(fallsApart(stack([8, 11, 8], 'aabb'))).toHaveLength(2);
    expect(fallsApart(stack([8, 24, 8], 'aabb'), 4)).toHaveLength(2);
    expect(fallsApart(stack([90], 'aa'))).toEqual([]);
    // In any order, and with boxes that touch or lie over each other.
    expect(fallsApart(stack([17, 24, 8], 'aabb').reverse())).toEqual(['a: 17 px inside, only 24 px to its neighbour']);
    expect(fallsApart(stack([0, 0, 0], 'aabb'))).toEqual([]);
    expect(fallsApart(stack([0, 1, 0], 'aabb'))).toEqual([]);
    expect(fallsApart(stack([-3, 1, -3], 'aabb'))).toEqual([]);
    const el = { dataset: { group: 'a' }, getBoundingClientRect: () => ({ top: 1, bottom: 5, left: 0 }) };
    const root = { querySelectorAll: (s: string) => (s === '[data-group]' ? [el] : []) };
    expect(boxesOf(root)).toEqual([{ group: 'a', top: 1, bottom: 5 }]);
  });

  it('hierarchy: one thing first, and every disagreement with the plan has a name', async () => {
    const { loudness, hierarchyProblems } = await code('web/visual-hierarchy');
    expect(loudness({ size: 16, ratio: 12 })).toBe(1);
    expect(loudness({ size: 16, ratio: 21 })).toBe(1);
    expect(loudness({ size: 16, ratio: 6 })).toBe(0.5);
    expect(loudness({ size: 64, ratio: 12 })).toBe(8);
    expect(loudness({ size: 16, ratio: 12, weight: 700 })).toBe(1.5);
    expect(loudness({ size: 16, ratio: 12, weight: 300 })).toBe(1);
    expect(loudness({ size: 16, ratio: 12, filled: true })).toBe(1.6);
    expect(loudness({ size: 16, ratio: 12, area: 20_000 })).toBe(1.5);
    expect(loudness({ size: 16, ratio: 12, area: 900_000 })).toBe(2);
    const title = { name: 'title', level: 1, size: 28, weight: 700, ratio: 15 };
    const row = { name: 'row', level: 2, size: 16, ratio: 15 };
    const note = { name: 'note', level: 3, size: 13, ratio: 6 };
    expect(hierarchyProblems([title, row, note])).toEqual([]);
    expect(hierarchyProblems([row, note])).toEqual(['0 things want to be first']);
    expect(hierarchyProblems([title, { ...title, name: 'other' }, row])).toEqual(['2 things want to be first']);
    expect(hierarchyProblems([title, { ...row, size: 28, weight: 700 }])).toEqual(['row is as loud as title']);
    expect(hierarchyProblems([title, row, { ...note, size: 16, ratio: 15 }])).toEqual(['note is as loud as row']);
    // 1.15 times as loud is enough, and a step from 16 to 18 px is just that.
    expect(hierarchyProblems([title, { ...row, size: 18 }, { ...note, size: 16, ratio: 15 }])).toEqual([]);
    const [save, send] = ['save', 'send'].map((name) => ({ name, level: 2, size: 16, ratio: 7, filled: true }));
    expect(hierarchyProblems([title, save, send])).toEqual(['2 strong buttons: save, send']);
    expect(hierarchyProblems([title, row, { ...note, ratio: 4.4 }])).toEqual(['note is too faint to read']);
    expect(hierarchyProblems([title, row, { ...note, ratio: 4.5 }])).toEqual([]);
    expect(hierarchyProblems([{ ...title, size: 24, ratio: 3 }]).join()).toBe('');
    expect(hierarchyProblems([{ ...title, size: 24, ratio: 2.9 }])).toEqual(['title is too faint to read']);
    expect(hierarchyProblems([title, row, { ...note, size: 15 }])).toEqual([
      '15 and 16 px look like a mistake, not like a step',
    ]);
    const more = [18.5, 21].map((size, i) => ({ name: `more ${i}`, level: 0, size, ratio: 9 }));
    expect(hierarchyProblems([title, row, note, more[0]])).toEqual([]);
    expect(hierarchyProblems([title, row, note, ...more])).toEqual(['5 text sizes on one screen']);
  });
});

describe('colour', () => {
  it('tokens: modes over one base, aliases last, and a release that hurts nobody', async () => {
    const { flatten, resolve, toCss, breaks } = await code('web/design-tokens');
    const px = (value: number) => ({ $type: 'dimension', $value: { value, unit: 'px' } });
    expect(
      flatten({ size: { $type: 'number', $deprecated: 'use row', a: { $value: 1 }, b: { $value: 2, $type: 'x' } } }),
    ).toEqual({
      'size.a': { type: 'number', deprecated: 'use row', value: 1 },
      'size.b': { type: 'x', deprecated: 'use row', value: 2 },
    });
    expect(flatten({ $description: 'words', a: { $value: 0, $type: 'number', $deprecated: false } })).toEqual({
      a: { type: 'number', deprecated: false, value: 0 },
    });
    for (const name of ['a.b', '{a', 'a}']) expect(() => flatten({ [name]: px(1) })).toThrow(/can't be a name/);
    const grey = (l: number) => ({ $type: 'color', $value: { colorSpace: 'oklch', components: [l, 0, 0] } });
    const doc = {
      base: [{ text: grey(0.2), line: { $value: '{text}' }, edge: { $value: '{line}' }, row: px(48) }],
      modes: {
        theme: { default: 'light', contexts: { light: [], dark: [{ text: grey(0.9) }] } },
        density: { default: 'roomy', contexts: { roomy: [], compact: [{ row: px(32) }], tiny: [{ row: px(24) }] } },
      },
      order: ['theme', 'density'],
    };
    expect(toCss(resolve(doc))).toEqual([
      '--text: oklch(0.2 0 0);',
      '--line: oklch(0.2 0 0);',
      '--edge: oklch(0.2 0 0);',
      '--row: 48px;',
    ]);
    // The border follows the text into the dark theme.
    expect(toCss(resolve(doc, { theme: 'dark', density: 'compact' }))).toEqual([
      '--text: oklch(0.9 0 0);',
      '--line: oklch(0.9 0 0);',
      '--edge: oklch(0.9 0 0);',
      '--row: 32px;',
    ]);
    const lists = ['light', 'dark'].flatMap((theme) =>
      ['roomy', 'compact', 'tiny'].map((density) => Object.keys(resolve(doc, { theme, density })).join()),
    );
    expect([lists.length, new Set(lists).size]).toEqual([6, 1]);
    const base = (tree: object) => ({ base: [tree], modes: {}, order: [] });
    expect(() => resolve(doc, { them: 'dark' })).toThrow('unknown mode them');
    expect(() => resolve(doc, { theme: 'toString' })).toThrow('theme has no "toString"');
    expect(() => resolve(base({ a: { $value: '{b}' }, b: { $value: '{a}' } }))).toThrow('goes in a circle: a > b > a');
    expect(() => resolve(base({ a: { $value: '{b}' } }))).toThrow('a points to b, which is not there');
    expect(() => resolve(base({ a: { $value: 1 } }))).toThrow('a has no type');
    expect(() => resolve(base({ a: { $value: '{b}', $type: 'number' }, b: px(1) }))).toThrow(
      'a is a number and points to a dimension',
    );
    // Two modes for one token: the later one in the order wins.
    const both = {
      base: [{ row: px(1) }],
      modes: {
        a: { default: 'x', contexts: { x: [{ row: px(2) }] } },
        b: { default: 'x', contexts: { x: [{ row: px(3) }] } },
      },
    };
    expect(toCss(resolve({ ...both, order: ['a', 'b'] }))).toEqual(['--row: 3px;']);
    expect(toCss(resolve({ ...both, order: ['b', 'a'] }))).toEqual(['--row: 2px;']);
    const css = (type: string, value: unknown) => toCss({ 'a.b': { type, value } })[0];
    expect(css('duration', { value: 150, unit: 'ms' })).toBe('--a-b: 150ms;');
    expect(css('number', 1.5)).toBe('--a-b: 1.5;');
    expect(css('cubicBezier', [0.2, 0, 0, 1])).toBe('--a-b: cubic-bezier(0.2, 0, 0, 1);');
    expect(css('color', { colorSpace: 'srgb', components: [1, 0, 0], alpha: 0.5 })).toBe(
      '--a-b: color(srgb 1 0 0 / 0.5);',
    );
    expect(css('color', { colorSpace: 'oklch', components: [1, 0, 0], alpha: 0.5 })).toBe('--a-b: oklch(1 0 0 / 0.5);');
    expect(css('color', { colorSpace: 'hsl', components: [], hex: '#ff0000' })).toBe('--a-b: #ff0000;');
    expect(() => css('color', { colorSpace: 'hsl', components: [], hex: '#ff0000', alpha: 0.5 })).toThrow(
      "can't write hsl",
    );
    expect(() => css('shadow', {})).toThrow("a.b: can't write a shadow");
    const t = (type: string, deprecated?: string) => ({ type, deprecated });
    expect(
      breaks({ a: t('x'), b: t('x', 'use a'), c: t('x'), d: t('x') }, { a: t('x'), c: t('y') }, [
        'a',
        'b',
        'c',
        'd',
        'own',
      ]),
    ).toEqual(['b is gone', 'c was a x and is a y', 'd is gone, and was never marked as deprecated']);
  });

  it('colour: steps by contrast that every hue keeps', async () => {
    const { fit, hex, luminance, contrast, ramp, onColor } = await code('web/color');
    expect([hex(1, 0, 0), hex(0, 0, 0)]).toEqual(['#ffffff', '#000000']);
    // The three corners of the screen's colours, from their known OKLCH values.
    expect(hex(0.62796, 0.25768, 29.234)).toBe('#ff0000');
    expect(hex(0.86644, 0.29483, 142.495)).toBe('#00ff00');
    expect(hex(0.45201, 0.31321, 264.052)).toBe('#0000ff');
    expect(luminance('#ffffff')).toBeCloseTo(1, 10);
    expect(luminance('#ff0000')).toBeCloseTo(0.2126, 10);
    expect(luminance('#0a0a0a')).toBeCloseTo(10 / 255 / 12.92, 10);
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 10);
    expect(contrast('#ffffff', '#767676')).toBeCloseTo(4.54, 2);
    expect(fit(0.6, 0.05, 260)).toBe(0.05);
    expect(fit(0.97, 0.3, 260)).toBeLessThan(0.05);
    expect(fit(0.97, 0.3, 260)).toBeGreaterThan(0.005);
    const wanted = [1.08, 1.3, 3.1, 4.6, 7, 11];
    for (const hue of range(24).map((i) => i * 15))
      for (const chroma of [0, 0.08, 0.2]) {
        const steps = ramp(hue, chroma, wanted) as string[];
        steps.forEach((c, i) => {
          const got = contrast(c, '#ffffff');
          expect(Math.abs(got - wanted[i]!), `${hue} ${chroma} ${c}`).toBeLessThan(0.15);
          expect(got).toBeGreaterThanOrEqual(wanted[i]! - 1e-9);
        });
      }
    const random = chance(3);
    for (const _ of range(3000)) {
      const ground = `#${range(3)
        .map(() =>
          Math.floor(random() * 256)
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')}`;
      expect(contrast(onColor(ground), ground), ground).toBeGreaterThanOrEqual(4.5);
    }
    expect([onColor('#ffffff'), onColor('#000000')]).toEqual(['#000000', '#ffffff']);
  });

  it('contrast: the thinnest layer that is enough on the worst pixel', async () => {
    const { over, worst, scrim, ringLost } = await code('web/contrast');
    expect(over('#ff0000', 0.25, '#0000ff')).toEqual([63.75, 0, 191.25]);
    expect([over('#123456', 1, '#ffffff'), over('#123456', 0, '#ffffff')]).toEqual([
      [18, 52, 86],
      [255, 255, 255],
    ]);
    expect(worst('#ffffff', ['#000000', '#ffffff', '#767676'])).toBe(1);
    expect(worst('#ffffff', ['#000000'])).toBeCloseTo(21, 10);
    expect(scrim('#ffffff', ['#ffffff'])).toBe(0.54);
    expect(worst('#ffffff', ['#ffffff'], '#000000', 0.54)).toBeGreaterThanOrEqual(4.5);
    expect(worst('#ffffff', ['#ffffff'], '#000000', 0.53)).toBeLessThan(4.5);
    expect(scrim('#ffffff', ['#000000', '#333333'])).toBe(0);
    expect(scrim('#ffffff', ['#ffffff'], { least: 3 })).toBeLessThan(0.54);
    expect(scrim('#ffffff', ['#ffffff'], { layer: '#ffffff' })).toBe(null);
    expect(scrim('#000000', ['#000000'], { layer: '#ffffff', least: 21 })).toBe(1);
    const grounds = range(256).map((i) => `#${i.toString(16).padStart(2, '0').repeat(3)}`);
    expect(ringLost(['#ffffff', '#000000'], grounds)).toEqual([]);
    expect(ringLost(['#3450c4'], ['#ffffff', '#16181d', '#3450c4'])).toEqual(['#16181d', '#3450c4']);
  });
});

describe('movement', () => {
  it('motion: curves, springs that take over the speed, and boxes that travel', async () => {
    const { bezier, spring, settles, toLinear, flip } = await code('web/motion');
    const same = bezier(0.25, 0.25, 0.75, 0.75);
    for (const x of [0, 0.1, 0.5, 0.9, 1]) expect(same(x)).toBeCloseTo(x, 8);
    const ease = bezier(0.25, 0.1, 0.25, 1);
    expect(ease(0.5)).toBeCloseTo(0.8024, 3);
    expect([ease(-1), ease(2)]).toEqual([0, 1]);
    const calm = spring({});
    expect(calm.at(0)).toBe(0);
    expect(calm.at(2)).toBeCloseTo(1, 8);
    expect(Math.max(...range(400).map((i) => calm.at(i / 200)))).toBeLessThanOrEqual(1);
    const lively = spring({ damping: 0.8 });
    const top = Math.max(...range(1000).map((i) => lively.at(i / 1000)));
    expect(top).toBeCloseTo(1 + Math.exp((-0.8 * Math.PI) / 0.6), 4);
    // Each obeys the law of a spring: the pull and the brake make the change of speed.
    for (const [s, damping] of [
      [calm, 1],
      [lively, 0.8],
    ] as const)
      for (const t of [0.02, 0.05, 0.1]) {
        const h = 1e-4;
        const force = (s.at(t + h) - 2 * s.at(t) + s.at(t - h)) / h ** 2;
        expect(force / (700 * (1 - s.at(t)) - 2 * damping * Math.sqrt(700) * s.speedAt(t))).toBeCloseTo(1, 2);
      }
    for (const damping of [1, 0.8]) {
      const before = spring({ damping });
      const caught = spring({ from: before.at(0.06), to: 0, speed: before.speedAt(0.06), damping });
      expect(caught.at(0)).toBeCloseTo(before.at(0.06), 8);
      expect(caught.speedAt(0)).toBeCloseTo(before.speedAt(0.06), 2);
      expect(caught.at(3)).toBeCloseTo(0, 8);
    }
    const end = settles(calm);
    expect(end).toBeGreaterThan(0.2);
    expect(end).toBeLessThan(0.5);
    expect(Math.abs(calm.at(end) - 1)).toBeLessThanOrEqual(0.001);
    expect(Math.abs(calm.at(end - 0.002) - 1)).toBeGreaterThan(0.001);
    expect(settles(spring({ from: 1 }))).toBe(0);
    const css = toLinear(calm, end) as string;
    const list = css.slice('linear('.length, -1).split(', ').map(Number);
    expect([list.length, list[0]]).toEqual([25, 0]);
    expect(list[24]).toBeCloseTo(1, 2);
    expect(toLinear(calm, 1, 4).split(', ')).toHaveLength(5);
    expect(flip({ left: 10, top: 20, width: 100, height: 50 }, { left: 40, top: 0, width: 200, height: 200 })).toBe(
      'translate(-30px, 20px) scale(0.5, 0.25)',
    );
  });

  it('touch: a gesture is decided once, and anything that goes can come back', async () => {
    const { gesture, speedOf, landing, nearest, swiped, withUndo } = await code('mobile/touch-workflows');
    const go = (...list: [number, number, number][]) =>
      gesture(
        list.map(([x, y, t]) => ({ x, y, t })),
        390,
      );
    expect(go([100, 100, 0], [104, 103, 80])).toBe('tap');
    expect(go([100, 100, 0], [108, 100, 80])).toBe('tap');
    expect(go([100, 100, 0], [100, 100, 499])).toBe('tap');
    expect(go([100, 100, 0], [100, 100, 500])).toBe('hold');
    expect(go([100, 100, 0], [109, 100, 80])).toBe('swipe');
    expect(go([100, 100, 0], [100, 120, 80], [300, 120, 200])).toBe('scroll');
    expect(go([100, 100, 0], [120, 105, 80], [120, 400, 200])).toBe('swipe');
    expect(go([100, 100, 0], [110, 110, 80])).toBe('scroll');
    expect(go([100, 100, 0], [101, 100, 400], [150, 100, 500])).toBe('drag');
    expect(go([23, 100, 0], [90, 100, 80])).toBe('system');
    // The clock of a real event doesn't start at 0.
    expect(go([100, 100, 9000], [150, 100, 9080])).toBe('swipe');
    expect(go([100, 100, 9000], [101, 100, 9400], [150, 100, 9500])).toBe('drag');
    expect(go([24, 100, 0], [90, 100, 80])).toBe('swipe');
    expect(go([366, 100, 0], [300, 100, 80])).toBe('swipe');
    expect(go([367, 100, 0], [300, 100, 80])).toBe('system');
    const track = (...list: [number, number][]) => speedOf(list.map(([x, t]) => ({ x, y: 0, t })));
    expect(track([0, 0], [500, 100], [510, 150], [520, 200])).toBeCloseTo(0.2, 10);
    expect(track([0, 0], [200, 50], [200, 200])).toBe(0);
    expect(track([5, 7])).toBe(0);
    expect(landing(100, 0)).toBe(100);
    expect(landing(100, 2)).toBeCloseTo(298, 8);
    expect(landing(0, 1, 0.5)).toBe(1);
    expect(nearest(160, [0, 300, 700])).toBe(300);
    expect(nearest(150, [0, 300])).toBe(0);
    expect([swiped(200, 0, 390), swiped(190, 0, 390), swiped(60, 1.5, 390)]).toEqual([true, false, true]);
    // Thrown back, or let go while it was coming back.
    expect([swiped(250, -0.1, 390), swiped(100, -5, 390), swiped(-200, 0, 390)]).toEqual([false, false, true]);

    const c = clock();
    const log: string[] = [];
    const make = () =>
      withUndo({
        remove: (i: string) => log.push(`gone ${i}`),
        restore: (i: string) => log.push(`back ${i}`),
        commit: (i: string) => log.push(`sent ${i}`),
        later: c.later,
        stop: c.stop,
      });
    const undo = make();
    undo.act('a');
    await c.pass(5999);
    expect(log.splice(0)).toEqual(['gone a']);
    expect(undo.undo()).toBe(true);
    await c.pass(9000);
    expect([undo.undo(), log.splice(0)]).toEqual([false, ['back a']]);
    undo.act('b');
    await c.pass(6000);
    expect([undo.undo(), log.splice(0)]).toEqual([false, ['gone b', 'sent b']]);
    undo.act('c');
    undo.act('d');
    expect(log.splice(0)).toEqual(['gone c', 'sent c', 'gone d']);
    undo.finish();
    undo.finish();
    await c.pass(9000);
    expect(log).toEqual(['sent d']);
  });
});

describe('numbers', () => {
  it('charts: round marks, bars from zero, gaps, and names that never touch', async () => {
    const { ticks, axis, line, spread } = await code('data/charts');
    expect(ticks(62, 118)).toEqual([60, 70, 80, 90, 100, 110, 120]);
    expect(ticks(0, 1)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
    expect(ticks(-3, 7)).toEqual([-4, -2, 0, 2, 4, 6, 8]);
    expect(ticks(0, 0.3)).toEqual([0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3]);
    expect(ticks(0, 100, 2)).toEqual([0, 50, 100]);
    expect(ticks(5, 5)).toEqual(ticks(2.5, 7.5));
    expect(ticks(0, 0)).toEqual([-0.6, -0.4, -0.2, 0, 0.2, 0.4, 0.6]);
    const random = chance(11);
    for (const _ of range(2000)) {
      const low = (random() - 0.5) * 10 ** Math.floor(random() * 9 - 3);
      const high = low + random() * 10 ** Math.floor(random() * 9 - 3) + 1e-6;
      const marks = ticks(low, high) as number[];
      const step = marks[1]! - marks[0]!;
      const slack = step * 1e-6;
      expect(marks[0]!).toBeLessThanOrEqual(low + slack);
      expect(marks.at(-1)!).toBeGreaterThanOrEqual(high - slack);
      expect(marks.length).toBeGreaterThanOrEqual(3);
      expect(marks.length).toBeLessThanOrEqual(10);
      const lead = Number(step.toPrecision(3)) / 10 ** Math.floor(Math.log10(Number(step.toPrecision(3))) + 1e-9);
      expect(
        [1, 2, 5].some((n) => Math.abs(lead - n) < 0.01),
        `${low} ${high} ${step}`,
      ).toBe(true);
    }
    for (const values of [
      [62, 118],
      [-9, -4],
      [-3, 8],
    ])
      expect(axis(values, 'bars')).toContain(0);
    expect(axis([62, null, 118], 'line')).toEqual(ticks(62, 118));
    expect(axis([62, null, 118], 'bars')).toEqual([0, 20, 40, 60, 80, 100, 120]);
    expect(axis([null, null], 'line')).toBe(null);
    const [x, y] = [(i: number) => i * 10, (v: number) => 100 - v];
    expect(line([1, 2, null, 3, null, 4.04, 5], x, y)).toEqual({ path: 'M0,99L10,98M30,97M50,96L60,95', dots: [3] });
    expect(line([null, null], x, y)).toEqual({ path: '', dots: [] });
    expect(line([0, 0], x, y).path).toBe('M0,100L10,100');
    expect(spread([50, 10, 52], 18, 0, 200)).toEqual([50, 10, 68]);
    expect(spread([195, 199], 18, 0, 200)).toEqual([182, 200]);
    expect(spread([-5, 2], 18, 0, 200)).toEqual([0, 18]);
    expect(spread([5, 5, 5], 10, 0, 20)).toEqual([0, 10, 20]);
    expect(() => spread([5, 5, 5, 5], 10, 0, 20)).toThrow(/too many labels/);
    for (const _ of range(300)) {
      const got = spread(
        range(6).map(() => random() * 200),
        18,
        0,
        200,
      ) as number[];
      const sorted = [...got].sort((a, b) => a - b);
      expect(sorted[0]!).toBeGreaterThanOrEqual(-1e-9);
      expect(sorted.at(-1)!).toBeLessThanOrEqual(200);
      sorted.slice(1).forEach((v, i) => expect(v - sorted[i]!).toBeGreaterThanOrEqual(18 - 1e-9));
    }
  });

  it('dashboards: changes in words, honest about zero, old data and missing data', async () => {
    const { short, change, age, rows } = await code('data/dashboards');
    expect([short(1284), short(9999.96), short(1_284_000), short(-12_500), short(3.14)]).toEqual([
      '1,284',
      '10,000',
      '1.3M',
      '-12.5K',
      '3.1',
    ]);
    expect(short(10_000)).toBe('10K');
    expect(change(null, 5)).toEqual({ text: 'No data', tone: 'unknown' });
    expect(change(5, null).text).toBe('Nothing to compare from last week');
    expect(change(5, 5, { than: 'May' }).text).toBe('Same as May');
    expect(change(14, 9, { better: 'down' })).toEqual({ text: '5 more than last week', tone: 'bad' });
    expect(change(3, 0, { better: 'up' })).toEqual({ text: '3 more than last week', tone: 'good' });
    expect(change(109, 100)).toEqual({ text: '9% more than last week', tone: 'plain' });
    expect(change(50, 100, { better: 'down' })).toEqual({ text: '50% less than last week', tone: 'good' });
    expect(change(101, 100).text).toBe('About the same as last week');
    expect(change(102, 100).text).toBe('2% more than last week');
    expect(change(110, 100, { still: 0.2 }).text).toBe('About the same as last week');
    expect([change(22, 20).text, change(21, 19).text]).toEqual(['10% more than last week', '2 more than last week']);
    expect(change(-50, -100).text).toBe('50% more than last week');
    const ago = (min: number) => age(0, min * 60_000, 5 * 60_000).words;
    expect([ago(0.9), ago(1), ago(59), ago(60), ago(2879), ago(2880), ago(-3)]).toEqual([
      'just now',
      '1 min ago',
      '59 min ago',
      '1 h ago',
      '47 h ago',
      '2 days ago',
      'just now',
    ]);
    expect([age(0, 600_000, 300_000).old, age(0, 600_001, 300_000).old]).toEqual([false, true]);
    const card = (id: string, span: number, rank: number) => ({ id, span, rank });
    expect(rows([card('c', 2, 3), card('a', 2, 1), card('b', 1, 2)], 4)).toEqual([
      [
        { id: 'a', span: 2 },
        { id: 'b', span: 2 },
      ],
      [{ id: 'c', span: 4 }],
    ]);
    expect(rows([], 4)).toEqual([]);
    expect(rows([card('a', 2, 1), card('b', 2, 2)], 4)).toHaveLength(1);
    expect(rows([card('a', 9, 1), card('b', 0, 2)], 3)).toEqual([[{ id: 'a', span: 3 }], [{ id: 'b', span: 3 }]]);
    const random = chance(5);
    for (const _ of range(200)) {
      const cards = range(9).map((i) => card(`${i}`, 1 + Math.floor(random() * 4), i));
      const out = rows([...cards].reverse(), 4) as { id: string; span: number }[][];
      for (const r of out) expect(r.reduce((s, c) => s + c.span, 0)).toBe(4);
      expect(out.flat().map((c) => c.id)).toEqual(cards.map((c) => c.id));
    }
  });
});

describe('windows and places', () => {
  it('density: rows that fit, large text that grows, and the place that stays', async () => {
    const { rowOf, rowsVisible, keepPlace, chosen } = await code('desktop/density');
    expect(rowOf('roomy')).toEqual({ height: 60, gap: 24, second: true, text: 14 });
    expect(rowOf('compact')).toEqual({ height: 28, gap: 12, second: false, text: 14 });
    expect([rowsVisible(800, rowOf('roomy')), rowsVisible(800, rowOf('compact'))]).toEqual([13, 28]);
    expect(rowsVisible(-5, rowOf('roomy'))).toBe(0);
    expect(rowOf('compact', { textScale: 2 })).toEqual({ height: 48, gap: 12, second: false, text: 28 });
    expect(rowOf('roomy', { textScale: 1.33 }).height).toBe(27 + 22 + 24);
    expect(rowOf('compact', { line: 12 }).height).toBe(24);
    expect(rowOf('compact', { pointer: 'touch' })).toEqual(rowOf('roomy', { pointer: 'touch' }));
    expect(rowOf('compact', { pointer: 'touch', line: 6, small: 6 }).height).toBe(44);
    expect(keepPlace(600, { height: 60 }, { height: 28 })).toBe(280);
    expect(chosen({ all: 'roomy', tables: { orders: 'compact' } }, 'orders')).toBe('compact');
    expect(chosen({ all: 'compact', tables: { orders: 'huge' } }, 'orders')).toBe('compact');
    expect([chosen(null, 'orders'), chosen({}, 'orders'), chosen({ all: 'toString' }, 'x')]).toEqual([
      'roomy',
      'roomy',
      'roomy',
    ]);
  });

  it('graph: 200 random trees without an overlap, parents in the middle, the same each time', async () => {
    const { tidy, elbow, fitTo } = await code('desktop/graph-layout');
    interface Box {
      id: string;
      x: number;
      y: number;
      w: number;
      h: number;
    }
    interface Tree {
      id: string;
      w: number;
      h: number;
      children: Tree[];
    }
    const random = chance(7);
    const grow = (size: number) => {
      const all: Tree[] = range(size).map((i) => ({
        id: `${i}`,
        w: 40 + Math.floor(random() * 160),
        h: 20 + Math.floor(random() * 60),
        children: [],
      }));
      all.slice(1).forEach((n, i) => all[Math.floor(random() * (i + 1))]!.children.push(n));
      return all[0]!;
    };
    let overlaps = 0;
    for (const round of range(200)) {
      const down = round % 2 === 0;
      const tree = grow(60);
      const { nodes, edges, width, height } = tidy(tree, { down, gap: 16, level: 40 }) as {
        nodes: Box[];
        edges: { from: string; to: string }[];
        width: number;
        height: number;
      };
      expect([nodes.length, edges.length]).toEqual([60, 59]);
      nodes.forEach((a, i) =>
        nodes.slice(i + 1).forEach((b) => {
          if (a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.y < b.y + b.h && b.y < a.y + a.h) overlaps++;
          // Boxes of one level keep the gap between them.
          const [levelA, levelB] = down ? [a.y, b.y] : [a.x, b.x];
          if (levelA !== levelB) return;
          const [p, q] = down
            ? [
                [a.x, a.w],
                [b.x, b.w],
              ]
            : [
                [a.y, a.h],
                [b.y, b.h],
              ];
          expect(Math.max(q![0]! - p![0]! - p![1]!, p![0]! - q![0]! - q![1]!)).toBeGreaterThan(16 - 1e-6);
        }),
      );
      const at = new Map(nodes.map((n) => [n.id, n]));
      const middle = (n: Box) => (down ? n.x + n.w / 2 : n.y + n.h / 2);
      const check = (n: Tree): void => {
        if (n.children.length) {
          const ends = [n.children[0]!, n.children.at(-1)!].map((c) => middle(at.get(c.id)!));
          expect(middle(at.get(n.id)!)).toBeCloseTo((ends[0]! + ends[1]!) / 2, 6);
        }
        n.children.forEach(check);
      };
      check(tree);
      expect(Math.min(...nodes.map((n) => n.x))).toBeGreaterThanOrEqual(-1e-6);
      expect(Math.min(...nodes.map((n) => n.y))).toBeGreaterThanOrEqual(-1e-6);
      expect(Math.max(...nodes.map((n) => n.x + n.w))).toBe(width);
      expect(Math.max(...nodes.map((n) => n.y + n.h))).toBe(height);
      expect(tidy(tree, { down }).nodes).toEqual(nodes);
    }
    expect(overlaps).toBe(0);
    const box = (id: string, ...children: object[]) => ({ id, w: 100, h: 40, children });
    expect(tidy(box('a', box('b'), box('c')))).toEqual({
      nodes: [
        { id: 'a', x: 58, y: 0, w: 100, h: 40 },
        { id: 'b', x: 0, y: 80, w: 100, h: 40 },
        { id: 'c', x: 116, y: 80, w: 100, h: 40 },
      ],
      edges: [
        { from: 'a', to: 'b' },
        { from: 'a', to: 'c' },
      ],
      width: 216,
      height: 120,
    });
    expect(tidy({ id: 'a', w: 10, h: 10 }).nodes).toHaveLength(1);
    expect(() => tidy(box('a', box('b'), box('b')))).toThrow('b is there twice');
    const [a, b] = [
      { x: 0, y: 0, w: 100, h: 40 },
      { x: 200, y: 80, w: 100, h: 40 },
    ];
    expect(elbow(a, b)).toBe('M50,40V60H250V80');
    expect(elbow(a, b, false)).toBe('M100,20H150V100H200');
    expect(fitTo({ width: 100, height: 100 }, { width: 1000, height: 800 })).toEqual({
      zoom: 1,
      x: 450,
      y: 24,
      all: true,
    });
    expect(fitTo({ width: 1000, height: 100 }, { width: 848, height: 800 })).toEqual({
      zoom: 0.8,
      x: 24,
      y: 24,
      all: true,
    });
    expect(fitTo({ width: 100, height: 1000 }, { width: 848, height: 848 })).toMatchObject({
      zoom: 0.8,
      y: 24,
      all: true,
    });
    expect(fitTo({ width: 9000, height: 100 }, { width: 848, height: 800 })).toEqual({
      zoom: 0.6,
      x: 24,
      y: 24,
      all: false,
    });
  });

  it('desktop work: panes keep the wish, undo goes 30 steps back and forth, dragging keeps the order', async () => {
    const { panes, dividerKey, history, moveTo } = await code('desktop/workflows');
    const rules = { left: { least: 160, most: 420 }, right: { least: 200, most: 500 }, middle: 360 };
    const wish = { left: 240, right: 300 };
    expect(panes(1280, wish, rules)).toEqual({ left: 240, middle: 740, right: 300 });
    expect(panes(860, wish, rules)).toEqual({ left: 240, middle: 360, right: 260 });
    expect(panes(760, wish, rules)).toEqual({ left: 200, middle: 360, right: 200 });
    expect(panes(719, wish, rules)).toEqual({ left: 240, middle: 479, right: 0 });
    expect(panes(560, wish, rules)).toEqual({ left: 200, middle: 360, right: 0 });
    expect(panes(519, wish, rules)).toEqual({ left: 0, middle: 519, right: 0 });
    expect(panes(1280, { left: 0, right: 0 }, rules)).toEqual({ left: 0, middle: 1280, right: 0 });
    expect(panes(2000, { left: 9, right: 9000 }, rules)).toEqual({ left: 160, middle: 1340, right: 500 });
    for (const total of range(130).map((i) => 200 + i * 10)) {
      const p = panes(total, wish, rules);
      expect(p.left + p.middle + p.right).toBe(total);
      if (p.left || p.right) expect(p.middle).toBeGreaterThanOrEqual(360);
      expect(p.left === 0 || p.left >= 160).toBe(true);
      expect(p.right === 0 || p.right >= 200).toBe(true);
    }
    const limits = { least: 160, most: 420, usual: 240 };
    const key = (k: string, now: number) => dividerKey(k, now, limits);
    expect([key('ArrowRight', 240), key('ArrowLeft', 240), key('ArrowRight', 415), key('ArrowLeft', 165)]).toEqual([
      256, 224, 420, 160,
    ]);
    expect([key('Home', 240), key('End', 240), key('Enter', 300), key('Enter', 0), key('a', 240)]).toEqual([
      160,
      420,
      0,
      240,
      null,
    ]);

    let now = 0;
    let text = '';
    const h = history({ now: () => now });
    const type = (c: string, group: string | null = 'typing') =>
      h.run({ title: `Type ${c}`, group, do: () => (text += c), undo: () => (text = text.slice(0, -1)) });
    type('a');
    now += 999;
    type('b');
    now += 1000;
    type('c');
    expect(h.next()).toEqual({ undo: 'Type c', redo: null });
    expect([h.undo(), text, h.undo(), text, h.undo()]).toEqual(['Type c', 'ab', 'Type a', '', null]);
    expect([h.redo(), text, h.next().redo]).toEqual(['Type a', 'ab', 'Type c']);
    type('d');
    expect([h.redo(), text, h.undo(), text]).toEqual([null, 'abd', 'Type d', 'ab']);
    // What comes after a redo is a step of its own, even right after it.
    h.redo();
    type('e');
    expect([h.undo(), text]).toEqual(['Type e', 'abd']);
    const long = history({ now: () => 0, most: 30 });
    let sum = 0;
    for (const i of range(40)) long.run({ title: `${i}`, do: () => (sum += 2 ** i), undo: () => (sum -= 2 ** i) });
    const all = sum;
    expect(range(31).map(() => long.undo())).toEqual([...range(30).map((i) => `${39 - i}`), null]);
    expect(sum).toBe(2 ** 10 - 1);
    expect(range(31).filter(() => long.redo() !== null)).toHaveLength(30);
    expect(sum).toBe(all);

    const ids = ['a', 'b', 'c', 'd', 'e'];
    expect(moveTo(ids, ['d', 'b'], 'a')).toEqual(['b', 'd', 'a', 'c', 'e']);
    expect(moveTo(ids, ['a', 'c'], null)).toEqual(['b', 'd', 'e', 'a', 'c']);
    expect(moveTo(ids, ['b', 'c'], 'b')).toEqual(ids);
    expect(moveTo(ids, ['a', 'c'], 'c')).toEqual(['b', 'a', 'c', 'd', 'e']);
    expect(moveTo(ids, ['a', 'e'], 'e')).toEqual(['b', 'c', 'd', 'a', 'e']);
  });

  it('navigation: the form by the numbers, one open entry, and it never folds away', async () => {
    const { shape, current, trail, fold } = await code('web/navigation');
    const kind = (places: number, depth: number, width: number) => shape({ places, depth, width }).kind;
    expect([kind(5, 1, 640), kind(6, 1, 640), kind(4, 2, 640)]).toEqual(['bottom', 'drawer', 'drawer']);
    expect([kind(5, 1, 641), kind(6, 1, 1007), kind(6, 1, 1008), kind(4, 2, 1400)]).toEqual([
      'top',
      'side-icons',
      'side',
      'side',
    ]);
    expect([kind(3, 3, 1400), kind(3, 3, 300)]).toEqual(['rethink', 'rethink']);
    expect(shape({ places: 3, width: 900 })).toEqual({ kind: 'top' });
    const entries = [
      { id: 'home', path: '/' },
      { id: 'orders', path: '/orders' },
      { id: 'open', path: '/orders/open/' },
    ];
    const at = (p: string) => current(entries, p);
    expect([at('/'), at('/orders'), at('/orders/'), at('/orders/118?x=/'), at('/orders/open#top')]).toEqual([
      'home',
      'orders',
      'orders',
      'orders',
      'open',
    ]);
    expect([at('/orders-old'), at('/other'), at('?q=1')]).toEqual([null, null, 'home']);
    const tree: Record<string, { parent: string | null }> = {
      a: { parent: null },
      b: { parent: 'a' },
      c: { parent: 'b' },
      x: { parent: 'y' },
      y: { parent: 'x' },
      z: { parent: 'gone' },
    };
    expect([trail(tree, 'c'), trail(tree, 'a')]).toEqual([['a', 'b', 'c'], ['a']]);
    for (const id of ['x', 'z', 'none']) expect(() => trail(tree, id)).toThrow(`no way up from ${id}`);
    const tabs = ['a', 'b', 'c', 'd'].map((id) => ({ id, width: 100 }));
    expect(fold(tabs, 'a', 400)).toEqual({ shown: ['a', 'b', 'c', 'd'], hidden: [] });
    expect(fold(tabs, 'a', 399)).toEqual({ shown: ['a', 'b', 'c'], hidden: ['d'] });
    expect(fold(tabs, 'd', 399)).toEqual({ shown: ['a', 'b', 'd'], hidden: ['c'] });
    expect(fold(tabs, 'd', 272)).toEqual({ shown: ['a', 'd'], hidden: ['b', 'c'] });
    expect(fold(tabs, 'd', 271)).toEqual({ shown: ['d'], hidden: ['a', 'b', 'c'] });
    expect(fold(tabs, null, 399, 99)).toEqual({ shown: ['a', 'b', 'c'], hidden: ['d'] });
  });

  it('states: never "nothing here" before the answer, and no sign that only flashes', async () => {
    const { stateOf, waitingSign, failureText } = await code('web/ui-states');
    const kind = (s: object) => stateOf(s).kind;
    expect([kind({}), kind({ loading: true }), kind({ items: [], loading: true })]).toEqual([
      'loading',
      'loading',
      'loading',
    ]);
    expect([
      kind({ items: [] }),
      kind({ items: [], everHad: true }),
      kind({ items: [], filter: 'rye', everHad: true }),
    ]).toEqual(['first-time', 'all-done', 'no-match']);
    expect(stateOf({ error: {} })).toEqual({ kind: 'failed', retry: true });
    expect(stateOf({ items: [], filter: 'x', error: { retry: false } })).toEqual({ kind: 'failed', retry: false });
    expect(stateOf({ items: [1], error: {} })).toEqual({ kind: 'content', note: 'old' });
    expect(stateOf({ items: [1], loading: true })).toEqual({ kind: 'content', note: 'refreshing' });
    expect(stateOf({ items: [1] })).toEqual({ kind: 'content', note: null });
    expect(stateOf({ items: [1], allowed: false })).toEqual({ kind: 'not-allowed' });

    const c = clock();
    const log: [string, number][] = [];
    const wait = waitingSign({
      show: () => log.push(['show', c.now()]),
      hide: () => log.push(['hide', c.now()]),
      now: c.now,
      later: c.later,
      stop: c.stop,
    });
    const job = (ms: number, fails = false) =>
      wait(new Promise((done, no) => c.later(() => (fails ? no(new Error('broken')) : done(ms)), ms)));
    const quick = job(299);
    await c.pass(299);
    expect(await quick).toBe(299);
    await c.pass(1000);
    expect(log).toEqual([]);
    const start = c.now();
    const seen = () => log.splice(0).map(([what, t]) => [what, t - start]);
    void job(310);
    await c.pass(310);
    await c.pass(1000);
    expect(seen()).toEqual([
      ['show', 300],
      ['hide', 800],
    ]);
    const long = c.now() - start;
    void job(2000);
    void job(400);
    await c.pass(2000);
    await c.pass(1000);
    expect(seen()).toEqual([
      ['show', long + 300],
      ['hide', long + 2000],
    ]);
    // A second job in the short time before it goes: it stays, and doesn't blink.
    const next = c.now() - start;
    void job(310);
    await c.pass(310);
    await c.pass(100);
    void job(900);
    await c.pass(900);
    await c.pass(1000);
    expect(seen()).toEqual([
      ['show', next + 300],
      ['hide', next + 1310],
    ]);
    const broken = job(10, true);
    const caught = expect(broken).rejects.toThrow('broken');
    await c.pass(10);
    await caught;
    await c.pass(2000);
    expect(log).toEqual([]);

    expect(
      failureText({ what: 'The order was not sent', safe: 'Your text is still here', retry: true, code: 'K7' }),
    ).toEqual({
      line: 'The order was not sent. Your text is still here. Try again in a moment.',
      action: 'Try again',
      detail: 'Reference K7',
    });
    expect(failureText({ what: 'The order was not sent', retry: false })).toEqual({
      line: "The order was not sent. Trying again won't help.",
      action: 'Get help',
      detail: null,
    });
  });

  it('visual quality: each kind of fault is counted, and a clean screen has none', async () => {
    const { collect, nearly, faults } = await code('web/visual-quality');
    expect(nearly([16, 15, 16, 24], () => 2)).toEqual([[15, 16]]);
    expect(nearly([15, 17], () => 2)).toEqual([]);
    expect(nearly([], () => 2)).toEqual([]);
    const item = {
      name: 'a',
      text: true,
      left: 16,
      width: 100,
      height: 40,
      size: 16,
      color: 'rgb(20, 20, 20)',
      radius: 8,
      cut: false,
      press: false,
      inline: false,
    };
    const say = (...list: object[]) => faults(list.map((l) => ({ ...item, ...l })));
    expect(say({}, { size: 20 }, { size: 24, left: 21, radius: 4 }, { radius: 999, color: 'rgb(90, 90, 90)' })).toEqual(
      [],
    );
    expect(say(...[12, 14, 16, 20, 24, 32].map((size) => ({ size })))).toEqual([
      'Too many text sizes: 12, 14, 16, 20, 24, 32',
    ]);
    expect(say(...[12, 14, 16, 20, 24].map((size) => ({ size })))).toEqual([]);
    expect(say({ size: 15 })).toEqual([]);
    expect(say({ size: 15 }, {})).toEqual(['Text sizes almost the same: 15 and 16']);
    expect(say({ size: 11.9, name: 'note' })).toEqual(['Text under 12 px: note']);
    expect(say({ left: 18 }, {})).toEqual(['Left edges almost in line: 16 and 18']);
    expect(say({ left: 17 }, {})).toEqual(['Left edges almost in line: 16 and 17']);
    expect([say({ left: 16.9 }, {}), say({ left: 20.5 }, {}), say({ left: 18, text: false }, {})]).toEqual([
      [],
      [],
      [],
    ]);
    expect(say(...[2, 4, 8, 12].map((radius) => ({ radius })))).toEqual(['Too many kinds of corner: 2, 4, 8, 12']);
    expect(say(...[2, 4, 8, 0, 999].map((radius) => ({ radius })))).toEqual([]);
    expect(say({ color: 'rgb(25, 25, 25)' }, {})).toEqual([
      'Text colours almost the same: rgb(25, 25, 25) and rgb(20, 20, 20)',
    ]);
    expect(say({ cut: true, name: 'long' })).toEqual(['Text cut off: long']);
    expect(say({ press: true, height: 23, name: 'x' })).toEqual(['Too small to press: x']);
    expect(say({ press: true, width: 23, name: 'x' })).toEqual(['Too small to press: x']);
    expect([say({ press: true, height: 24, width: 24 }), say({ press: true, height: 9, inline: true })]).toEqual([
      [],
      [],
    ]);

    // `collect` with a page of the test's own. The real one is read in the browser check.
    const style = {
      visibility: 'visible',
      clipPath: 'none',
      fontSize: '14px',
      color: 'rgb(1, 2, 3)',
      borderTopLeftRadius: '6px',
      overflowX: 'hidden',
      display: 'block',
    };
    const el = (over: { [key: string]: unknown } = {}) => ({
      id: '',
      className: '',
      localName: 'p',
      childNodes: [{ nodeType: 3, data: ' words ' }],
      scrollWidth: 102,
      clientWidth: 100,
      getBoundingClientRect: () => ({ left: 5, width: 100, height: 20 }),
      matches: () => false,
      style,
      ...over,
    });
    vi.stubGlobal('getComputedStyle', (e: { style: object }) => e.style);
    const kids = [
      el({ id: 'shown' }),
      el({ className: 'fits', scrollWidth: 101 }),
      el({ style: { ...style, overflowX: 'visible' } }),
      el({ childNodes: [{ nodeType: 3, data: '  ' }], matches: () => true }),
      el({ style: { ...style, visibility: 'hidden' } }),
      el({ style: { ...style, clipPath: 'inset(50%)' } }),
      el({ getBoundingClientRect: () => ({ left: 0, width: 0, height: 20 }) }),
      el({ getBoundingClientRect: () => ({ left: 0, width: 20, height: 0 }) }),
    ];
    const got = collect({ ...el({ localName: 'main', childNodes: [] }), querySelectorAll: () => kids });
    vi.unstubAllGlobals();
    expect(got.map((g: { name: string }) => g.name)).toEqual(['main', 'shown', 'fits', 'p', 'p']);
    expect(got[1]).toEqual({
      name: 'shown',
      text: true,
      left: 5,
      width: 100,
      height: 20,
      size: 14,
      color: 'rgb(1, 2, 3)',
      radius: 6,
      cut: true,
      press: false,
      inline: false,
    });
    expect(
      got.map((g: { cut: boolean; text: boolean; press: boolean }) => [g.text, g.cut, g.press].map(Number).join('')),
    ).toEqual(['000', '110', '100', '100', '001']);
  });
});

it('ran the code of every guide', () => {
  expect([...used].sort()).toEqual(entries.map((e) => e.id).sort());
});
