// Several guides in one read: they share 12,000 characters. As many as fit come whole, none is starved, a cut one stops
// at the end of a section where that is sensible, and going on from `next` gives every character that is left.
import { describe, expect, it } from 'vitest';
import { buildCatalog, bundledKnowledge, type KnowledgeCatalog } from '../../electron/knowledge/catalog';
import {
  READ_MAX,
  READ_MAX_CHARS,
  knowledgeText,
  readKnowledge,
  type KnowledgeText,
} from '../../electron/knowledge/retrieve';
import type { KnowledgeEntry } from '../../electron/knowledge/schema';

const NOW = new Date('2026-12-30T12:00:00Z');
const entry = (id: string, body: string): KnowledgeEntry => ({
  id,
  title: `Guide ${id}`,
  summary: 'What it says.',
  when: 'When it helps.',
  keywords: ['one', 'two', 'three'],
  body,
  sources: ['https://example.com/'],
  reviewed: '2026-12-01',
  evidence: 'source',
});
/** Lines that are all different, so a lost or repeated one shows. */
const lines = (name: string, chars: number) => {
  let text = '';
  for (let n = 0; text.length < chars; n++) text += `${name} line ${n} says something of its own.\n`;
  return `${text.slice(0, chars - 1).trimEnd()}\n`.padEnd(chars, '\n');
};
const section = (title: string, chars: number) => `## ${title}\n${lines(title, chars - title.length - 4)}`;
const guide = (...sizes: number[]) => sizes.map((n, i) => section(`Part${i + 1}`, n)).join('');
const catalogOf = (bodies: string[]) => buildCatalog(bodies.map((b, i) => entry(`web/a/g${i}`, b)));
const read = (catalog: KnowledgeCatalog, ids: string[]) =>
  readKnowledge(catalog, { ids }, { allowRoblox: true }, NOW).entries;
const of = (...bodies: string[]) =>
  read(
    catalogOf(bodies),
    bodies.map((_, i) => `web/a/g${i}`),
  );
const sum = (entries: KnowledgeText[]) => entries.reduce((n, e) => n + e.body.length, 0);

/**
 * Reads on, all that is unfinished in one read, until nothing is left. Puts the pieces at the places their pointers
 * name: whatever is then missing between two of them has to be blank.
 */
function readAll(catalog: KnowledgeCatalog, ids: string[]): number {
  const at = new Map(ids.map((id) => [id, 0]));
  let refs = ids;
  let calls = 0;
  while (refs.length) {
    if (++calls > 60) throw new Error(`no end: ${refs.join(', ')}`);
    const got = read(catalog, refs);
    expect(got.map((e) => e.id)).toEqual(refs.map((r) => r.split('@')[0]));
    expect(sum(got)).toBeLessThanOrEqual(READ_MAX_CHARS);
    for (const e of got) {
      const body = catalog.entries.get(e.id)!.body;
      const from = at.get(e.id)!;
      const to = e.next ? Number(e.next.split('@')[1]) : body.length;
      expect(to, `${e.id} goes on`).toBeGreaterThan(from);
      expect(body.startsWith(e.body, from), `${e.id} at ${from}`).toBe(true);
      expect(body.slice(from + e.body.length, to).trim(), `${e.id} leaves out`).toBe('');
      at.set(e.id, to);
    }
    refs = got.flatMap((e) => e.next ?? []);
  }
  for (const [id, to] of at) expect(to).toBe(catalog.entries.get(id)!.body.length);
  return calls;
}

describe('sharing one read', () => {
  it('gives one of two long guides whole and the other to the end of a section, by order when they are as long', () => {
    const [one, two] = of(guide(1000, 6000), guide(1200, 1200, 1200, 3400));
    expect(one).toMatchObject({ next: null, sections: [] });
    expect(two!.next).toBe('web/a/g1@3600');
    expect(two!.body.trimEnd().split('\n').at(-1)).toMatch(/^Part3 /);
  });

  it('gives both whole in either order when they fit together', () => {
    // The old way gave a long one before a short one half of the read, and left the rest unused.
    const [long, short] = [guide(1000, 7500), guide(1000, 2000)];
    for (const pair of [of(long, short), of(short, long)]) expect(pair.map((e) => e.next)).toEqual([null, null]);
  });

  it('finishes those that lack the least first, wherever they stand', () => {
    const got = of(guide(800, 1400, 6000), guide(800, 2200), guide(800, 1700), guide(800, 1900));
    expect(got.map((e) => e.next)).toEqual(['web/a/g0@2200', null, null, null]);
    // Finishing the first one here would leave both others cut.
    expect(of(guide(2000, 5500), guide(2000, 3000), guide(2000, 1000)).map((e) => e.next === null)).toEqual([
      false,
      true,
      true,
    ]);
  });

  it('starves nobody next to a guide longer than a whole read', () => {
    for (const n of [2, 3, 4]) {
      const others = Array.from({ length: n - 1 }, () => guide(900, 900, 900));
      const got = of(guide(1000, 14_000), ...others);
      for (const e of got.slice(1)) expect(e.next).toBeNull();
      expect(got[0]!.body.length).toBeGreaterThan((READ_MAX_CHARS / n) * 0.9);
      expect(sum(got)).toBeLessThanOrEqual(READ_MAX_CHARS);
    }
    const all = of(...Array.from({ length: READ_MAX }, () => guide(1000, 14_000)));
    for (const e of all) expect(e.body.length).toBeGreaterThanOrEqual(998);
  });

  it('keeps the first section whole when it fits in an even share', () => {
    // Half of an even share is 1,500 here, and each first section is longer.
    const got = of(guide(2800, 9000), guide(2700, 9000), guide(2900, 9000), guide(2600, 9000));
    for (const e of got) expect(e.body).toMatch(/^Part1 line \d+ says/m);
    expect(got.map((e) => e.next)).toEqual(['web/a/g0@2800', 'web/a/g1@2700', 'web/a/g2@2900', 'web/a/g3@2600']);
  });

  it('keeps that first section also when the others could use its room to come whole', () => {
    const got = of(guide(2800, 9000), guide(400, 3600), guide(400, 3600), guide(400, 3600));
    expect(Number(got[0]!.next!.split('@')[1])).toBeGreaterThanOrEqual(2800);
  });

  it('gives what a later guide leaves over to an earlier one, for one more section', () => {
    // Each has room for 6,000. The first stops at 3,000, the second at 5,000, and then 6,800 fits.
    expect(of(guide(3000, 3800, 6000), guide(5000, 7000)).map((e) => e.next)).toEqual([
      'web/a/g0@6800',
      'web/a/g1@5000',
    ]);
  });

  it('stops at a line when the end of the last section would waste most of the room', () => {
    const [, two] = of(guide(1000, 14_000), guide(500, 14_000));
    expect(two!.body.length).toBeGreaterThan(3000);
    expect(two!.body.endsWith('of its own.')).toBe(true);
  });

  it('shares the same way between sections and pages', () => {
    const catalog = catalogOf([guide(1000, 7000, 500), guide(1000, 7000, 500)]);
    const got = read(catalog, ['web/a/g0#part2', 'web/a/g1@1000']);
    expect(got[0]).toMatchObject({ section: 'Part2', next: null });
    expect(got[0]!.body).not.toContain('Part3');
    expect(Number(got[1]!.next!.split('@')[1])).toBeGreaterThan(1000);
    // The same guide twice, once in part.
    const twice = read(catalog, ['web/a/g0', 'web/a/g0#part1']);
    expect(twice.map((e) => e.next)).toEqual([null, null]);
  });

  it('gives one guide alone as before: whole up to 12,000 characters', () => {
    const whole = guide(1000, READ_MAX_CHARS - 1000);
    expect(of(whole)[0]).toMatchObject({ next: null, sections: [], body: whole.trimEnd() });
    // A longer one is filled up, not stopped at the end of a section.
    expect(of(guide(6000, 9000))[0]!.body.length).toBeGreaterThan(11_900);
  });

  it('says in the text how to go on, for each that is cut', () => {
    const catalog = catalogOf([guide(1000, 9000), guide(1000, 9000), guide(1000, 9000)]);
    const answer = readKnowledge(catalog, { ids: ['web/a/g0', 'web/a/g1', 'web/a/g2'] }, {}, NOW);
    const cut = answer.entries.flatMap((e) => e.next ?? []);
    expect(cut).toHaveLength(3);
    const text = knowledgeText(answer);
    for (const next of cut) expect(text).toContain(`(It goes on: read ${next})`);
    expect(text).toContain('Read one id at a time to get a long guide whole.');
    // A single-guide read or a multi-guide read where everything fits omits the sharing note.
    expect(knowledgeText(readKnowledge(catalog, { ids: ['web/a/g0'] }, {}, NOW))).not.toContain(
      'Read one id at a time',
    );
    const small = catalogOf([guide(500, 500), guide(500, 500)]);
    expect(knowledgeText(readKnowledge(small, { ids: ['web/a/g0', 'web/a/g1'] }, {}, NOW))).not.toContain(
      'Read one id at a time',
    );
  });
});

describe('going on', () => {
  it('skips and repeats nothing in long made-up guides', () => {
    const fenced = `## Decision\nUse it.\n\n## Example\n\`\`\`js\n${'const a = 1;\n\n// # not a heading\n'.repeat(900)}\`\`\`\n\n## Checks\n- one\n`;
    const bodies = [
      guide(900, 400, 9000, 700, 500, 6000),
      fenced,
      '\u{1F9ED}'.repeat(15_000),
      Array.from({ length: 700 }, (_, i) => `Paragraph ${i} of a text without headings.`).join('\n\n'),
      `## Blank\n${'\n'.repeat(9000)}end`,
      guide(...Array.from({ length: 40 }, (_, i) => 200 + i * 10)),
      'short',
    ];
    const catalog = catalogOf(bodies);
    const ids = bodies.map((_, i) => `web/a/g${i}`);
    for (let a = 0; a < ids.length; a++)
      for (let n = 1; n <= READ_MAX; n++)
        readAll(
          catalog,
          Array.from({ length: n }, (_, k) => ids[(a + k) % ids.length]!),
        );
  });

  it('goes on inside code without taking its blank lines for the end of a paragraph', () => {
    const code = `${lines('a', 5000)}\n${lines('b', 20_000)}`;
    const catalog = catalogOf([`## Example\n\`\`\`js\n${code}\`\`\`\n`]);
    expect(read(catalog, ['web/a/g0@100'])[0]!.body.length).toBeGreaterThan(11_900);
  });

  it('never cuts a character in half', () => {
    const catalog = catalogOf(Array.from({ length: 4 }, (_, i) => `${'x'.repeat(i)}${'\u{1F9ED}'.repeat(9000)}`));
    for (const e of read(catalog, [...catalog.entries.keys()])) expect(e.body).not.toMatch(/[\uD800-\uDBFF]$/);
  });

  it('gives every bundled guide to its end, the longest four at a time and all in pairs', () => {
    const catalog = bundledKnowledge();
    const long = [...catalog.entries.values()].sort((a, b) => b.body.length - a.body.length).map((e) => e.id);
    for (let i = 0; i < 40; i += 4) readAll(catalog, long.slice(i, i + 4));
    for (let i = 0; i + 1 < long.length; i++)
      readAll(
        catalog,
        [long[i]!, long[(i * 7 + 1) % long.length]!].filter((x, k, l) => l.indexOf(x) === k),
      );
  });
});
