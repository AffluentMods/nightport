// The guides on maps, networks, pivots, native charts, load checks and database choice
// (electron/knowledge/packs/data-19.json). Each JavaScript and SQL example is taken out of the guide as it is written
// there and run here, so "tested" is about the very text a chat reads. Made-up data only, no network, no browser.
// tests/qa/kn19-data/README.md says how the sound, the spreadsheet, the native code and the databases were tried.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync as Database } from 'node:sqlite';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { bundledKnowledge } from '../../electron/knowledge/catalog';
import { searchKnowledge } from '../../electron/knowledge/retrieve';
import { checkEntry } from '../../electron/knowledge/schema';
import { WORKSPACE_IDS, type WorkspaceId } from '../../electron/shared/workspace';

// vite doesn't know node:sqlite as a built-in module yet, so it must not see the import.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const PACKS = path.join(import.meta.dirname, '../../electron/knowledge/packs');
const LAB = path.join(import.meta.dirname, '../qa/kn19-data');

// The everyday words of these guides, for as long as they aren't in asked.ts. The public source has no tests/qa.
vi.mock('../../electron/knowledge/asked', async (original) => {
  const { ASKED } = await original<{ ASKED: Record<string, string> }>();
  const file = path.join(import.meta.dirname, '../qa/kn19-data/asked.json');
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
const entries = readPack('data-19.json');
const SOUND = 'data/accessible-charts/hear-and-feel-the-line';
const DATABASE = 'data/database-choice/sqlite-duckdb-postgres-or-warehouse';
const SHEET = 'data/exports/formulas-that-calculate-again';
const ERASE = 'data/governance-privacy/gone-from-copies-and-backups';
const MAP = 'data/maps/areas-circles-and-clusters';
const NET = 'data/network-views/matrix-sankey-or-what-changed';
const BACKFILL = 'data/orchestration/a-year-of-history-again';
const GATE = 'data/quality/hold-the-load-until-it-adds-up';
const MULTIPLES = 'data/small-multiples/same-scale-and-notes-that-stay';
const ROWS = 'desktop/native-data-views/a-million-rows';
const CHARTS = 'desktop/native-data-views/charts-drawn-natively';
const PIVOT = 'web/data-grid/pivot-people-build-themselves';
const MEET = 'web/scheduling/a-time-that-suits-every-zone';
const IDS = [SOUND, DATABASE, SHEET, ERASE, MAP, NET, BACKFILL, GATE, MULTIPLES, ROWS, CHARTS, PIVOT, MEET];

const guide = (id: string) => entries.find((e) => e.id === id)!;
const blocks = (id: string, lang: string) =>
  [...guide(id).body.matchAll(new RegExp(`^\`\`\`${lang}\\n([\\s\\S]*?)^\`\`\`$`, 'gm'))].map((m) => m[1]!);
// The examples are plain JavaScript, so their functions come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = any;
async function code(id: string): Promise<Record<string, Code>> {
  const text = Buffer.from(blocks(id, 'js').join('\n')).toString('base64');
  return (await import(/* @vite-ignore */ `data:text/javascript;base64,${text}`)) as Record<string, Code>;
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
/** A seeded random source of the test's own. */
function chance(seed: number) {
  let s = seed >>> 0;
  return (below: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s >>> 8) % below;
  };
}
const day = (d: number) => new Date(Date.UTC(2026, 2, 2 + d)).toISOString().slice(0, 10);
const temp = mkdtempSync(path.join(tmpdir(), 'data 19 ü '));
afterAll(() => rmSync(temp, { recursive: true, force: true, maxRetries: 5 }));

describe('the pack', () => {
  it('has the thirteen guides in the agreed format', () => {
    const bad: string[] = [];
    for (const e of entries) {
      const say = (what: string) => bad.push(`${e.id}: ${what}`);
      if (Object.keys(e).join() !== 'id,title,summary,when,keywords,body,sources,reviewed,evidence') say('fields');
      const { problems } = checkEntry(e, e.id);
      if (problems.length) say(JSON.stringify(problems));
      if (e.keywords.length < 8 || new Set(e.keywords).size !== e.keywords.length) say('keywords');
      if (e.sources.length < 2 || e.sources.some((s) => !s.startsWith('https://'))) say('sources');
      const part = (name: string) => e.body.split(`\n## ${name}\n`)[1]?.split('\n## ')[0] ?? '';
      if (!e.body.startsWith('## Decision\n')) say('no decision first');
      for (const p of ['Alternatives', 'Worked example', 'Failure modes', 'Checks']) if (!part(p)) say(`no ${p}`);
      // The head of the table, its line, and at least five faults with their cause and what to do.
      if ((part('Failure modes').match(/^\| .* \| .* \| .* \|$/gm) ?? []).length < 7) say('too few failure modes');
      const checks = part('Checks').match(/^- .*$/gm) ?? [];
      if (!checks.some((c) => c.startsWith('- Proof: tests/unit/data-19-knowledge.test.ts'))) say('proof');
      if (!checks.some((c) => /^- (Not tried|Limits):/.test(c))) say('limits');
      if (e.body.length > 12_000) say(`${e.body.length} characters don't fit into one read`);
      if (e.evidence !== 'tested') say('evidence');
      const words = [e.title, e.summary, e.when, e.body, ...e.keywords, ...e.sources].join('\n');
      if (/[\u2013\u2014]/.test(words)) say('a long dash');
      if (/tests\/qa\b/.test(words)) say('a check that the public source has not');
      if (/\b[A-Z]:[\\/]|\/home\/|\/Users\//.test(words)) say('a path');
    }
    expect(bad).toEqual([]);
    expect(entries.map((e) => e.id).sort()).toEqual(IDS);
    expect(bundledKnowledge().problems).toEqual([]);
  });

  it('says nothing twice, neither here nor in another pack', () => {
    const runs = (e: Entry) => {
      const words = e.body
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/^- Proof.*$/gm, ' ')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      return new Set(range(Math.max(0, words.length - 8)).map((i) => words.slice(i, i + 9).join(' ')));
    };
    const seen = new Map<string, string>();
    for (const f of readdirSync(PACKS).filter((f) => f.endsWith('.json') && f !== 'data-19.json'))
      for (const e of readPack(f)) for (const r of runs(e)) seen.set(r, e.id);
    const twice: string[] = [];
    for (const e of entries)
      for (const r of runs(e)) {
        if (seen.has(r)) twice.push(`${e.id} and ${seen.get(r)}: ${r}`);
        seen.set(r, e.id);
      }
    expect(twice).toEqual([]);
  });

  it('only points at guides that exist', () => {
    const all = new Set(bundledKnowledge().entries.keys());
    const names = new RegExp(`\`((?:${WORKSPACE_IDS.join('|')})/[a-z0-9-]+/[a-z0-9-]+)\``, 'g');
    const lost = entries.flatMap((e) =>
      [...e.body.matchAll(names)].filter((m) => !all.has(m[1]!)).map((m) => `${e.id}: ${m[1]}`),
    );
    expect(lost).toEqual([]);
  });
});

describe(MAP, () => {
  it('gives every square kilometre the same room', async () => {
    const { equalEarth, mercatorStretch } = await code(MAP);
    // A cell of 1 by 1 degree: its room on the map against its room on the globe.
    const share = (lon: number, lat: number) => {
      const c = [
        equalEarth(lon, lat),
        equalEarth(lon + 1, lat),
        equalEarth(lon + 1, lat + 1),
        equalEarth(lon, lat + 1),
      ];
      const flat = c.reduce((s, p, i) => s + p.x * c[(i + 1) % 4].y - c[(i + 1) % 4].x * p.y, 0) / 2;
      const r = Math.PI / 180;
      return flat / (r * (Math.sin((lat + 1) * r) - Math.sin(lat * r)));
    };
    for (const [lon, lat] of [
      [0, 0],
      [10, 50],
      [-120, -60],
      [170, 80],
    ] as const)
      expect(share(lon, lat)).toBeCloseTo(1, 3);
    expect(mercatorStretch(60)).toBeCloseTo(4, 9);
    expect(mercatorStretch(70)).toBeCloseTo(8.55, 2);
  });

  it('loses no point at any zoom, whatever their order', async () => {
    const { cluster } = await code(MAP);
    const next = chance(1);
    const points = range(3000).map((id) => ({
      id,
      lon: next(3600) / 10 - 180,
      lat: next(1700) / 10 - 85,
      value: id % 7,
    }));
    const value = points.reduce((s, p) => s + p.value, 0);
    for (const zoom of range(19)) {
      const groups = cluster(points, zoom) as { count: number; value: number; ids: number[] }[];
      expect(groups.reduce((s, g) => s + g.count, 0)).toBe(3000);
      expect(groups.reduce((s, g) => s + g.value, 0)).toBe(value);
      expect(new Set(groups.flatMap((g) => g.ids)).size).toBe(3000);
    }
    expect(cluster(points.toReversed(), 4)).toEqual(cluster(points, 4));
    expect(() => cluster([{ id: 'x', lon: 52, lat: 113 }], 3)).toThrow(/Longitude comes first/);
  });

  it('closes the map at the date line', async () => {
    const { cluster, box } = await code(MAP);
    const two = cluster(
      [
        { id: 1, lon: 179.9, lat: 0 },
        { id: 2, lon: -179.9, lat: 0 },
      ],
      3,
    );
    expect(two).toHaveLength(1);
    expect(Math.abs(two[0].lon)).toBeCloseTo(180, 6);
    const places = (...lons: number[]) => lons.map((lon, i) => ({ lon, lat: i }));
    expect(box(places(170, -170))).toEqual([170, 0, -170, 1]);
    expect(box(places(10, 20))).toEqual([10, 0, 20, 1]);
  });

  it('paints rates, and draws a count as the area of a circle', async () => {
    const { rate, radius } = await code(MAP);
    expect(radius(400, 400)).toBe(2 * radius(100, 400));
    expect(rate({ count: 5, base: 1000 })).toEqual({ kind: 'rate', value: 5, base: 1000 });
    expect(rate({ count: 1, base: 3 }).kind).toBe('too few');
    expect(rate({ count: undefined, base: 3 }).kind).toBe('no data');
  });
});

describe(NET, () => {
  it('finds loops and leaks, and folds small flows without losing them', async () => {
    const { flow } = await code(NET);
    const f = flow([
      { from: 'shop', to: 'bank', value: 100 },
      { from: 'bank', to: 'rent', value: 60 },
      { from: 'bank', to: 'pay', value: 30 },
      { from: 'bank', to: 'pens', value: 1 },
      { from: 'bank', to: 'tea', value: 1 },
    ]);
    expect(f).toMatchObject({ loop: null, all: 100, hidden: 2, leaks: [{ at: 'bank', took: 100, gave: 92 }] });
    expect(f.links).toContainEqual({ from: 'bank', to: 'Other (from bank)', value: 2 });
    expect(f.links.reduce((s: number, l: { value: number }) => s + l.value, 0)).toBe(192);
    const ring = flow(['ab', 'bc', 'ca'].map(([from, to]) => ({ from, to, value: 1 })));
    expect(new Set(ring.loop)).toEqual(new Set(['a', 'b', 'c']));
    expect(() => flow([{ from: 'a', to: 'b', value: 0 }])).toThrow(/above 0/);
  });

  it('brings groups together in the matrix, as far as the guide says', async () => {
    const { rowOrder } = await code(NET);
    const far = (order: string[], links: { from: string; to: string }[]) =>
      links.reduce((s, l) => s + Math.abs(order.indexOf(l.from) - order.indexOf(l.to)), 0) / links.length;
    const mixedFar: number[] = [];
    for (const seed of range(10)) {
      const next = chance(seed + 1);
      const links = range(4).flatMap((g) =>
        range(10).flatMap((a) =>
          range(a).flatMap((b) => (next(10) < 7 ? [{ from: `${g}-${a}`, to: `${g}-${b}` }] : [])),
        ),
      );
      const mixed = range(4).flatMap((g) => range(10).map((a) => `${g}-${a}`));
      for (let i = mixed.length - 1; i > 0; i--) {
        const j = next(i + 1);
        [mixed[i], mixed[j]] = [mixed[j]!, mixed[i]!];
      }
      const order = rowOrder(mixed, links);
      expect(order.toSorted()).toEqual(mixed.toSorted());
      expect(far(order, links)).toBeLessThan(6);
      mixedFar.push(far(mixed, links));
    }
    expect(Math.round(mixedFar.reduce((a, b) => a + b, 0) / 10)).toBeOneOf([13, 14]);
  });

  it('compares two networks, and the other way round', async () => {
    const { compareGraphs } = await code(NET);
    const a = { nodes: ['a', 'b'], links: [{ from: 'a', to: 'b', value: 1 }] };
    const b = {
      nodes: ['a', 'b', 'c'],
      links: [
        { from: 'a', to: 'b', value: 3 },
        { from: 'b', to: 'c', value: 2 },
      ],
    };
    const marks = (x: Code) => [...x.nodes, ...x.links].map((m: { mark: string }) => m.mark);
    expect(new Set(marks(compareGraphs(a, a)))).toEqual(new Set(['same']));
    expect(marks(compareGraphs(a, b))).toEqual(['same', 'same', 'added', 'changed', 'added']);
    expect(marks(compareGraphs(b, a))).toEqual(['same', 'same', 'removed', 'changed', 'removed']);
  });

  it('leads a bundled line through the tree', async () => {
    const { throughTree } = await code(NET);
    expect(throughTree({ a: 'x', c: 'y', x: 'r', y: 'r' }, 'a', 'c')).toEqual(['a', 'x', 'r', 'y', 'c']);
    expect(() => throughTree({ a: 'x', b: 'y' }, 'a', 'b')).toThrow(/nothing above them/);
    expect(() => throughTree({ a: 'b', b: 'a' }, 'a', 'b')).toThrow(/loop/);
  });
});

describe(MULTIPLES, () => {
  it('gives one scale to all, and a grid without a lonely last chart', async () => {
    const { spans, columns } = await code(MULTIPLES);
    const panels = [
      {
        id: 'a',
        points: [
          { x: 1, y: 5 },
          { x: 2, y: null },
        ],
      },
      { id: 'b', points: [{ x: 1, y: 50 }] },
      { id: 'c', points: [] },
    ];
    expect([...spans(panels, { zero: true }).values()]).toEqual(range(3).map(() => [0, 50]));
    expect([...spans(panels, { own: true }).values()]).toEqual([[4, 6], [49, 51], null]);
    expect([columns(7, 1000), columns(1, 900), columns(5, 300)]).toEqual([5, 1, 1]);
    for (const n of [5, 7, 9, 10, 13]) expect(n % columns(n, 1000)).not.toBe(1);
  });

  it('keeps every note, and says what became of it', async () => {
    const { placeNotes } = await code(MULTIPLES);
    const points = [
      { x: 1, y: 105 },
      { x: 2, y: null },
    ];
    const note = (of: string, x: number, panel = 'a') => ({ id: `${of}${x}${panel}`, panel, x, y: 100, of, text: '' });
    const notes = [note('value', 1), note('moment', 1), note('value', 2), note('value', 3), note('value', 1, 'z')];
    const out = placeNotes(notes, [{ id: 'a', points }]);
    expect(out.map((n: Code) => n.state)).toEqual(['changed', 'holds', 'gone', 'gone', 'gone']);
    expect(out[0].why).toBe('was 100, is 105');
    expect(placeNotes(notes, [])).toHaveLength(5);
  });

  it('moves labels apart inside the chart, or says there are too many', async () => {
    const { spread } = await code(MULTIPLES);
    const next = chance(3);
    const labels = (n: number) => range(n).map((id) => ({ id, y: next(100), height: 12 }));
    for (const _ of range(200)) {
      const out = spread(labels(6), 100) as { at: number }[];
      expect(out[0]!.at).toBeGreaterThanOrEqual(0);
      expect(out.at(-1)!.at + 12).toBeLessThanOrEqual(100);
      for (const i of range(5)) expect(out[i + 1]!.at - out[i]!.at).toBeGreaterThanOrEqual(14);
    }
    expect(spread(labels(9), 100)).toBeNull();
  });
});

describe(PIVOT, () => {
  const fields = { region: 'text', month: 'text', shop: 'text', cents: 'number' };
  const next = chance(9);
  const data = range(1000).map((id) => ({
    id,
    region: ['North', 'South', null][next(3)],
    month: `2026-0${1 + next(4)}`,
    shop: `s${next(20)}`,
    cents: next(10) ? next(5000) : null,
  }));

  it('takes each total from the rows, in all four ways', async () => {
    const { pivot, faults } = await code(PIVOT);
    const plan = { rows: ['region'], columns: ['month'], values: [{ field: 'cents', how: 'sum' }] };
    expect(faults(plan, fields, data)).toEqual([]);
    const p = pivot(plan, data);
    const known = data.filter((r) => r.cents !== null).map((r) => r.cents!);
    const sum = known.reduce((a, b) => a + b, 0);
    const corner = (field: string, how: string) => p.cell('all', 'all', { field, how }).value;
    expect(corner('cents', 'sum')).toBe(sum);
    expect(corner('cents', 'average')).toBe(sum / known.length);
    expect(corner('cents', 'count')).toBe(1000);
    expect(corner('shop', 'distinct')).toBe(20);
    const inner = p.rows.flatMap(([r]: [string]) => p.columns.map(([c]: [string]) => p.cell(r, c)));
    const ids = inner.flatMap((c: Code) => c.rows.map((r: { id: number }) => r.id));
    expect([ids.length, new Set(ids).size]).toEqual([1000, 1000]);
    const turned = pivot({ ...plan, rows: ['month'], columns: ['region'] }, data);
    for (const [r] of p.rows) for (const [c] of p.columns) expect(turned.cell(c, r).value).toBe(p.cell(r, c).value);
    expect(p.cell('["West"]', '["2026-01"]')).toEqual({ value: null, rows: [] });
  });

  it('refuses in plain words', async () => {
    const { faults } = await code(PIVOT);
    const say = (plan: object, most?: number) =>
      faults({ rows: [], columns: [], values: [{ field: 'cents', how: 'sum' }], ...plan }, fields, data, most).join();
    expect(say({ rows: ['colour'] })).toBe('colour is not in this data any more');
    expect(say({ rows: ['constructor'] })).toMatch(/not in this data/);
    expect(say({ rows: ['region'], columns: ['region'] })).toMatch(/in the rows and in the columns/);
    expect(say({ values: [] })).toBe('Put a field under Values');
    expect(say({ values: [{ field: 'shop', how: 'sum' }] })).toBe('shop can be counted, not added up');
    expect(say({ rows: ['shop'], columns: ['month'] }, 50)).toMatch(/20 rows and 4 columns/);
  });
});

describe(SHEET, () => {
  /** The files in an uncompressed zip, by its own list at the end. */
  const unzip = (b: Buffer): Record<string, string> => {
    const end = b.lastIndexOf('PK\x05\x06', undefined, 'latin1');
    let at = b.readUInt32LE(end + 16);
    return Object.fromEntries(
      range(b.readUInt16LE(end + 10)).map(() => {
        const [size, name, start] = [b.readUInt32LE(at + 24), b.readUInt16LE(at + 28), b.readUInt32LE(at + 42)];
        const key = b.toString('utf8', at + 46, at + 46 + name);
        at += 46 + name;
        return [key, b.toString('utf8', start + 30 + name, start + 30 + name + size)];
      }),
    );
  };

  it('writes formulas with their right values, and text that stays text', async () => {
    const { salesReport, workbook } = await code(SHEET);
    const files = unzip(
      salesReport([
        { region: '=1+1', paid: true, cents: 1010 },
        { region: '<b>', paid: false, cents: 20 },
        { region: '<b>', paid: true, cents: 5 },
      ]),
    );
    const sheet = files['xl/s1.xml']!;
    expect(sheet).toContain('<t xml:space="preserve">=1+1</t>');
    expect(sheet).toContain('<t xml:space="preserve">&lt;b&gt;</t>');
    expect(sheet).toContain(`<c r="B2"><f>SUMIFS('Rows'!$C$2:$C$4,'Rows'!$A$2:$A$4,&quot;=&quot;&amp;SUBSTITUTE(`);
    expect(sheet).toContain(`A2,&quot;~&quot;,&quot;~~&quot;)`);
    expect(sheet).toContain('</f><v>0.25</v></c>');
    expect(sheet).toContain(`'Rows'!$B$2:$B$4,&quot;yes&quot;)</f><v>0.05</v>`);
    expect(sheet).toContain(`<f>SUBTOTAL(109,'Rows'!$C$2:$C$4)</f><v>10.35</v>`);
    expect(files['xl/workbook.xml']).toContain('fullCalcOnLoad="1"');
    expect(unzip(workbook([{ name: 'A', rows: [[{ formula: '1+1' }]] }]))['xl/s1.xml']).toContain('<f>1+1</f></c>');
    expect(() => workbook([{ name: 'A', rows: [[Number.NaN]] }])).toThrow(/A1/);
    expect(unzip(salesReport([]))['xl/s2.xml']).toContain('Region');
  });

  it('names columns and quotes sheets', async () => {
    const { columnName, inSheet, quoted } = await code(SHEET);
    expect([0, 25, 26, 701, 702, 16383].map(columnName)).toEqual(['A', 'Z', 'AA', 'ZZ', 'AAA', 'XFD']);
    expect(inSheet("Q1 'net'", 'A1')).toBe("'Q1 ''net'''!A1");
    expect(quoted('say "hi"')).toBe('"say ""hi"""');
  });
});

describe(SOUND, () => {
  const points = (...ys: (number | null)[]) => ys.map((y, i) => ({ x: 'abcdef'[i], y }));

  it('makes equal steps for the ear, and a hole that isn’t a low value', async () => {
    const { toNotes, buzz, walk } = await code(SOUND);
    const notes = toNotes(points(0, 5, null, 10));
    expect(notes.map((n: Code) => Math.round(n.pitch))).toEqual([220, 440, 90, 880]);
    expect(notes.map((n: Code) => buzz(n).length)).toEqual([1, 5, 1, 9]);
    expect(buzz(notes[2])).toEqual([200]);
    const keys = ['h', 'l', 'End', 'ArrowLeft', 'ArrowRight', 'q'];
    expect(keys.map((k) => walk(k, 0, notes))).toEqual([3, 0, 3, 0, 1, null]);
    expect(toNotes(points(7, 7)).map((n: Code) => n.share)).toEqual([0.5, 0.5]);
  });

  it('plays each note once with soft edges, and stops', async () => {
    const { toNotes, play } = await code(SOUND);
    vi.useFakeTimers();
    try {
      const calls: [string, number][] = [];
      const param = (name: string) => ({
        value: 0,
        setValueAtTime: (v: number) => calls.push([`${name} set`, v]),
        linearRampToValueAtTime: (v: number) => calls.push([`${name} ramp`, v]),
        setTargetAtTime: (v: number) => calls.push([`${name} fade`, v]),
      });
      const connect = (to: unknown) => to;
      const stops: number[] = [];
      const ctx = {
        currentTime: 1,
        destination: {},
        createGain: () => ({ gain: param('gain'), connect }),
        createOscillator: () => ({
          frequency: param('pitch'),
          connect,
          start: () => {},
          stop: (at: number) => stops.push(at),
        }),
      };
      const heard: string[] = [];
      const stop = play(ctx, toNotes(points(1, 2, 3)), { onNote: (n: Code) => heard.push(n.x) });
      vi.advanceTimersByTime(300);
      stop();
      vi.advanceTimersByTime(5000);
      expect(heard).toEqual(['a', 'b']);
      expect(calls.filter(([n]) => n === 'pitch set')).toHaveLength(3);
      expect(calls.filter(([n, v]) => n === 'gain ramp' && v === 0)).toHaveLength(3);
      expect(stops.at(-1)! - ctx.currentTime).toBeLessThan(0.2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe(MEET, () => {
  const week = (k: number, minutes = 30) => ({
    from: Date.UTC(2026, 2, 2 + 7 * k),
    to: Date.UTC(2026, 2, 7 + 7 * k),
    minutes,
  });
  const ana = { name: 'Ana', zone: 'America/Los_Angeles' };
  const ben = { name: 'Ben', zone: 'Europe/Berlin' };
  const priya = { name: 'Priya', zone: 'Asia/Kolkata' };
  const sam = { name: 'Sam', zone: 'Australia/Sydney' };

  it('gets the table of the guide', async () => {
    const { meetingTimes, whyNone, wall, rotate } = await code(MEET);
    const clocks = (people: { zone: string }[], at: number) => people.map((p) => wall(p.zone, at).time);
    const near = meetingTimes([ben, priya], week(0));
    expect([near.length, near[0].each]).toEqual([185, [0, 0]]);
    const two = meetingTimes([ana, ben], week(0));
    expect([two.length, ...clocks([ana, ben], two[0].at)]).toEqual([95, '08:30', '17:30']);
    const three = meetingTimes([ana, ben, priya], week(0));
    expect([three.length, ...clocks([ana, ben, priya], three[0].at)]).toEqual([5, '07:00', '16:00', '20:30']);
    expect(meetingTimes([ana, ben, priya, sam], week(0))).toEqual([]);
    expect(whyNone([ana, ben, priya, sam], week(0))).toEqual([['Ana', 'Ben', 'Priya', 'Sam']]);
    const turns = rotate(
      [ana, ben, priya].map((p) => ({ ...p, stretch: [6, 23] })),
      range(5).map((k) => week(k)),
    );
    const starts = turns.map((t: Code) => new Date(t.at).toISOString().slice(11, 16)).sort();
    expect([starts[0], starts.at(-1)]).toEqual(['14:15', '15:00']);
    const end = turns.at(-1).so;
    expect(Math.abs(end.Ana - end.Priya)).toBeLessThan(1);
  });

  it('knows when clocks change, and quarters of an hour', async () => {
    const { wall, lines } = await code(MEET);
    const gap = (date: number) => {
      const at = Date.UTC(2026, 2, date, 15);
      return wall('Europe/London', at).hour - wall('America/New_York', at).hour;
    };
    expect([gap(2), gap(9)]).toEqual([5, 4]);
    expect(wall('Asia/Kathmandu', Date.UTC(2026, 2, 9, 3)).time).toBe('08:45');
    const line = 'Sam: Tue 2026-03-03 01:00 to 01:30 (Australia/Sydney)';
    expect(lines([sam], Date.UTC(2026, 2, 2, 14), 30)).toEqual([line]);
  });

  it('never goes outside what somebody can do', async () => {
    const { meetingTimes, wall } = await code(MEET);
    const next = chance(5);
    const zones = [ana, ben, priya, sam]
      .map((p) => p.zone)
      .concat('Asia/Kathmandu', 'America/Sao_Paulo', 'Pacific/Auckland');
    let results = 0;
    for (const g of range(60)) {
      const minutes = 15 * (1 + next(6));
      const busyFrom = Date.UTC(2026, 2, 2 + next(5), next(24));
      const people = range(2).map((i) => ({
        name: `p${i}`,
        zone: zones[next(zones.length)]!,
        stretch: [6 + next(3), 20 + next(3)] as const,
        days: [1, 2, 3, 4],
        busy: [[busyFrom, busyFrom + 7_200_000]] as const,
      }));
      for (const t of meetingTimes(people, { ...week(0, minutes) }).slice(0, 20)) {
        results++;
        for (const p of people) {
          const [a, b] = [wall(p.zone, t.at), wall(p.zone, t.at + minutes * 60_000)];
          expect(a.hour).toBeGreaterThanOrEqual(p.stretch[0]);
          expect(b.hour).toBeLessThanOrEqual(p.stretch[1] + 1e-9);
          expect([a.day, p.days.includes(a.weekday)]).toEqual([b.day, true]);
          expect(t.at < p.busy[0][1] && p.busy[0][0] < t.at + minutes * 60_000, `group ${g}`).toBe(false);
        }
      }
    }
    expect(results).toBeGreaterThan(300);
  });
});

describe('desktop/native-data-views', () => {
  it.skipIf(!existsSync(LAB))('shows the code that was compiled and run', () => {
    const lab = (file: string) =>
      readFileSync(path.join(LAB, 'lab', file), 'utf8')
        .replace(/\r\n/g, '\n')
        .trim();
    for (const [id, files] of [
      [ROWS, ['flutter/table.dart', 'wpf/Table.cs', 'compose/Table.kt']],
      [CHARTS, ['flutter/chart.dart', 'wpf/Chart.cs', 'compose/Chart.kt']],
    ] as const) {
      const shown = ['dart', 'csharp', 'kotlin'].flatMap((lang) => blocks(id, lang)).map((b) => b.trim());
      expect(shown).toEqual(files.map(lab));
    }
  });
});

describe(GATE, () => {
  interface Row {
    day: string;
    id: string;
    shop: string;
    customer: string | null;
    cents: number | string;
  }
  const sales = (d: number): Row[] =>
    range(100).map((i) => ({
      day: day(d),
      id: `${d}-${i}`,
      shop: 'ABCD'[i % 4]!,
      customer: i % 20 ? `c${i}` : null,
      cents: 100 + i,
    }));
  const without = (shop: string) => sales(28).filter((r) => r.shop !== shop);
  async function start() {
    const { gate, release } = await code(GATE);
    const db = new DatabaseSync(':memory:');
    db.exec(blocks(GATE, 'sql')[0]!);
    let n = 0;
    const send = (rows: Row[], d: number, slip = {}) => {
      const batch = `b${n++}`;
      const add = db.prepare('INSERT INTO incoming VALUES (?, ?, ?, ?, ?, ?)');
      for (const r of rows) add.run(batch, r.day, r.id, r.shop, r.customer, r.cents);
      const cents = rows.reduce((s, r) => s + Number(r.cents), 0);
      const full = { batch, day: day(d), rows: rows.length, cents, ...slip };
      return { slip: full, ...(gate(db, full) as { state: string; found: { name: string; stop: boolean }[] }) };
    };
    for (const d of [0, 7, 14, 21]) expect(send(sales(d), d).state).toBe('published');
    const published = () => JSON.stringify(db.prepare('SELECT * FROM sales ORDER BY day, id').all());
    return { db, gate, release, send, published };
  }

  it('stops six of the seven faults, warns of the seventh, and leaves the old rows alone', async () => {
    const { send, published } = await start();
    const before = published();
    const good = sales(28);
    const few = good.map((r, i) => (i % 3 ? r : { ...r, customer: null }));
    const wrongType = good.map((r, i) => (i ? r : { ...r, cents: '1,5' }));
    const faults: [string, ReturnType<typeof send>][] = [
      ['rows are those of this day', send(sales(27), 28)],
      ['each sale once', send([...good, good[0]!], 28)],
      ['the sums are those the source sent', send(good.slice(0, 90), 28, { rows: 100 })],
      ['every shop is there', send(without('B'), 28)],
      ['customers are as often empty as before', send(few, 28)],
      ['every shop is there', send([], 28)],
      ['every row fits the table', send(wrongType, 28, { cents: 0 })],
    ];
    for (const [name, r] of faults) {
      expect(r.state, name).toBe('stopped');
      expect(r.found.filter((f) => f.stop).map((f) => f.name)).toContain(name);
    }
    expect(published()).toBe(before);
    const third = send(
      good.filter((r, i) => r.shop !== 'B' || i % 3 === 0),
      28,
    );
    expect([third.state, third.found.map((f) => f.name)]).toEqual(['published', ['no shop sells half or double']]);
    expect(send(good, 28)).toMatchObject({ state: 'published', found: [] });
  });

  it('takes a batch once, and lets a person release one with a name and a reason', async () => {
    const { db, gate, release, send, published } = await start();
    const held = send(without('B'), 28);
    expect(gate(db, held.slip)).toMatchObject({ state: 'stopped', again: true });
    expect(() => release(db, held.slip.batch, 'Kim', ' ')).toThrow(/who and why/);
    release(db, held.slip.batch, 'Kim', 'shop B is closed today');
    expect(JSON.parse(published())).toHaveLength(475);
    expect(() => release(db, held.slip.batch, 'Kim', 'again')).toThrow(/not waiting/);
    // What the table itself refuses stays refused, and the batch stays held.
    const twice = send([...sales(35), sales(35)[0]!], 35);
    const before = published();
    expect(() => release(db, twice.slip.batch, 'Kim', 'it is fine')).toThrow(/UNIQUE/);
    expect(published()).toBe(before);
    const state = db.prepare('SELECT state FROM gate WHERE batch = ?').get(twice.slip.batch);
    expect(state).toMatchObject({ state: 'stopped' });
  });
});

describe(BACKFILL, () => {
  const one = (db: Database, sql: string) => Object.values(db.prepare(sql).get()!)[0];
  async function start() {
    const m = await code(BACKFILL);
    const db = new DatabaseSync(':memory:');
    db.exec(blocks(BACKFILL, 'sql')[0]!);
    const add = db.prepare('INSERT INTO sale VALUES (?, ?, ?, ?, 1)');
    for (const i of range(300)) add.run(`s${i}`, day(i % 30), 100, i % 10 === 0 ? 30 : 0);
    db.exec('INSERT INTO daily_1 SELECT day, sum(cents) FROM sale GROUP BY day');
    const planned = range(2).map(() => m.plan(db, 'refunds', [day(0), day(29)]));
    expect(planned).toEqual([30, 0]);
    return { m, db };
  }
  const refunded = (r: { was: number; is_now: number }) => r.was > r.is_now;

  it('goes on after a dead worker, catches a late sale, and changes over only when all is explained', async () => {
    const { m, db } = await start();
    expect(m.take(db, 'refunds', 'dead', 0)).toMatchObject({ day: day(29), tries: 1 });
    await Promise.all(['w1', 'w2'].map((w) => m.work(db, 'refunds', w, m.WITHOUT_REFUNDS, { now: () => 100_000 })));
    expect(one(db, "SELECT count(*) FROM chunk WHERE state = 'done'")).toBe(30);
    expect(() => m.build(db, 'refunds', 'dead', day(29), m.WITHOUT_REFUNDS)).toThrow(/another worker/);
    expect(m.change(db, 'refunds', () => false)).toMatchObject({ ready: false, open: 0, unexplained: { length: 3 } });
    db.prepare("INSERT INTO sale VALUES ('late', ?, 500, 0, 2)").run(day(3));
    db.prepare('UPDATE daily_1 SET cents = cents + 500 WHERE day = ?').run(day(3));
    expect(m.change(db, 'refunds', refunded)).toMatchObject({ ready: false, open: 1 });
    expect(one(db, 'SELECT sum(cents) FROM daily')).toBe(30_500);
    await m.work(db, 'refunds', 'w1', m.WITHOUT_REFUNDS);
    expect(m.change(db, 'refunds', refunded)).toEqual({ ready: true, open: 0, unexplained: [] });
    expect(one(db, 'SELECT sum(cents) FROM daily')).toBe(one(db, 'SELECT sum(cents - refund) FROM sale'));
    expect(one(db, 'SELECT count(*) - count(DISTINCT day) FROM daily')).toBe(0);
  });

  it('gives up a day that always fails, goes on with the rest, and waits while the database is busy', async () => {
    const { m, db } = await start();
    db.prepare("INSERT INTO sale VALUES ('bad', ?, -100000, 0, 1)").run(day(10));
    db.exec(`CREATE TRIGGER no BEFORE INSERT ON daily_2 WHEN NEW.cents < 0
      BEGIN SELECT RAISE(ABORT, 'below zero'); END`);
    const waits: number[] = [];
    let busy = 2;
    await m.work(db, 'refunds', 'w', m.WITHOUT_REFUNDS, {
      ease: async () => (busy-- > 0 ? 250 : 0),
      wait: async (ms: number) => void waits.push(ms),
    });
    expect(waits).toEqual([250, 250]);
    expect(db.prepare("SELECT day, state, tries, error FROM chunk WHERE state <> 'done'").all()).toMatchObject([
      { day: day(10), state: 'given up', tries: 3, error: 'below zero' },
    ]);
    expect(one(db, 'SELECT count(*) FROM daily_2')).toBe(29);
    expect(m.change(db, 'refunds', refunded)).toMatchObject({ ready: false, open: 1 });
  });
});

describe(ERASE, () => {
  it('names the day of the last trace, and refuses a copy without an end', async () => {
    const { erasure, COPIES } = await code(ERASE);
    const out = erasure(COPIES, '2026-03-02');
    expect([out.gone, out.ask]).toEqual(['2026-04-06', ['mail provider']]);
    expect(out.steps).toHaveLength(COPIES.length);
    expect(() => erasure([...COPIES, { name: 'old laptop', way: 'delete' }], '2026-03-02')).toThrow(/old laptop/);
  });

  it('finds the deleted text in the bytes, until the file is scrubbed', async () => {
    const { scrub, eraseAgain } = await code(ERASE);
    const file = path.join(temp, 'notes.db');
    const db = new DatabaseSync(file);
    const reader = new DatabaseSync(file);
    try {
      db.exec('PRAGMA journal_mode = WAL; CREATE TABLE note (person TEXT, text TEXT)');
      const add = db.prepare('INSERT INTO note VALUES (?, ?)');
      for (const i of range(500)) add.run(`p${i}`, `Secret-${i}-`.repeat(20));
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      const traces = () =>
        ['', '-wal'].map((s) => existsSync(file + s) && readFileSync(file + s).includes('Secret-250-'));
      db.exec("DELETE FROM note WHERE person = 'p250'");
      expect(traces()).toEqual([true, true]);
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      expect(traces()).toEqual([true, false]);
      // Somebody who still reads holds the old pages, and is named instead of passed over.
      reader.exec('BEGIN');
      reader.prepare('SELECT count(*) FROM note').get();
      expect(() => scrub(db)).toThrow(/still reads/);
      reader.exec('COMMIT');
      scrub(db);
      expect(traces()).toEqual([false, false]);
      // A restored copy brings somebody back.
      add.run('p250', 'back again');
      const again = () => eraseAgain(db, [{ person: 'p250' }, { person: 'p1' }], { note: 'person' });
      expect([again(), again()]).toEqual([2, 0]);
    } finally {
      reader.close();
      db.close();
    }
  });

  it('can’t read a sealed text once its key is gone, or under another name', async () => {
    const { seal, unseal } = await code(ERASE);
    const keys = new Map<string, Buffer>();
    const text = seal(keys, 'p1', 'Grüße');
    expect(unseal(keys, 'p1', text)).toBe('Grüße');
    keys.set('p2', keys.get('p1')!);
    expect(() => unseal(keys, 'p2', text)).toThrow();
    keys.delete('p1');
    expect(unseal(keys, 'p1', text)).toBeNull();
  });
});

describe(DATABASE, () => {
  const { body } = guide(DATABASE);

  it('calculates the price that it says', async () => {
    const { scanCost } = await code(DATABASE);
    const at = { runsPerDay: 20 * 12 * 24, pricePerTiB: 6.25, columns: [8, 4, 6, 8] };
    expect(scanCost({ ...at, rows: 10_000_000 })).toEqual({ mbPerRun: 260, perMonth: 255.39 });
    expect(scanCost({ ...at, rows: 240 })).toEqual({ mbPerRun: 10, perMonth: 9.82 });
    expect(body).toContain('$255 a month');
    expect(body).toContain('$9.82');
  });

  it.skipIf(!existsSync(LAB))('has the numbers that were measured', () => {
    const m = JSON.parse(readFileSync(path.join(LAB, 'lab/choose_db.json'), 'utf8')) as Record<string, Code>;
    const all = ['sqlite', 'duckdb', 'postgres'].map((n) => m[n]);
    const row = (name: string) => {
      const line = body.split('\n').find((l) => l.startsWith(`| ${name}`))!;
      return [...line.replace(/[*,]/g, '').matchAll(/\| (\d+(?:\.\d+)?)/g)].map((x) => Number(x[1]));
    };
    const to = (places: number, field: string) => all.map((d) => Number(d[field].toFixed(places)));
    expect(m.rows).toBe(10_000_000);
    expect(row('Load with indexes')).toEqual(to(1, 'loadSeconds'));
    expect(row('Size on disk')).toEqual(to(0, 'MB'));
    expect(row('Report:')).toEqual(to(0, 'reportMs'));
    expect(row('One week by country')).toEqual(to(1, 'weekMs'));
    expect(row('One customer')).toEqual([0.06, 4.7, 0.19]);
    expect(to(2, 'lastOrdersMs')).toEqual([0.06, 4.69, 0.19]);
    expect(row('Safe single writes')).toEqual(to(0, 'commitsOneWriter'));
    expect(row('The same with 8 writers')).toEqual([m.sqlite.commitsEightWriters, m.postgres.commitsEightWriters]);
    const d = m.duckdb;
    expect(body).toContain(`asked by DuckDB: ${Math.round(d.reportFromSqliteFileMs)} ms`);
    expect(body).toContain(`${Math.round(m.sqlite.reportMs / d.reportFromSqliteFileMs)} times as fast`);
    expect(body).toContain(`from a Parquet file: ${Math.round(d.reportFromParquetMs)} ms.`);
    expect(body).toContain(`On one thread: ${Math.round(d.reportOneThreadMs)} ms`);
    expect(body).toContain(`are ${m.parquetMB} MB as Parquet`);
  });
});

describe.skipIf(!existsSync(LAB))('found by the words people use', () => {
  const words = existsSync(LAB)
    ? (JSON.parse(readFileSync(path.join(LAB, 'asked.json'), 'utf8')) as Record<string, string>)
    : {};
  const first = (query: string, id: string) =>
    searchKnowledge(
      bundledKnowledge(),
      { query },
      { allowRoblox: false, workspaces: [id.split('/')[0] as WorkspaceId] },
      new Date('2026-12-31T12:00:00Z'),
    ).hits[0]?.id;

  it('has 40 to 75 plain words for each guide, each once', () => {
    expect(Object.keys(words).sort()).toEqual(IDS);
    for (const [id, line] of Object.entries(words)) {
      const list = line.split(' ');
      expect(
        list.filter((w, i) => list.indexOf(w) !== i),
        id,
      ).toEqual([]);
      expect(list.length, id).toBeGreaterThanOrEqual(40);
      expect(list.length, id).toBeLessThanOrEqual(75);
      expect(line, id).toMatch(/^[a-z0-9 ]+$/);
    }
  });

  it('puts each guide first for its own title', () => {
    for (const e of entries) expect(first(e.title, e.id), e.title).toBe(e.id);
  });

  // The first eight are the open probes of the audit (tests/qa/knowledge-lineage/findings.json).
  it.each([
    ['draw a map of customers by country', MAP],
    ['sankey diagram of where money goes', NET],
    ['play a chart as sound for blind people', SOUND],
    ['small multiples with the same axis', MULTIPLES],
    ['plan a meeting for people in three time zones', MEET],
    ['let users build their own pivot table', PIVOT],
    ['table with a million rows in Flutter or WPF', ROWS],
    ['spreadsheet formula that adds up green cells', SHEET],
    ['my map has so many pins that nobody can read it', MAP],
    ['what is different between last month’s network and this one', NET],
    ['my note on the chart points to the wrong spot after new numbers came in', MULTIPLES],
    ['the excel file I export shows zero for every total', SHEET],
    ['draw a line graph myself in Compose without a web view', CHARTS],
    ['the nightly import ran but half the shops were missing from the report', GATE],
    ['we changed how revenue is counted and have to redo all past days', BACKFILL],
    ['a customer wants to be deleted but they are still in our backups', ERASE],
    ['should I use sqlite or postgres or duckdb for my app', DATABASE],
  ])('%s', (question, id) => {
    expect(first(question, id)).toBe(id);
  });

  // Questions next door belong to the guides that were there before.
  it.each([
    [
      'the same meeting every Tuesday moves by an hour when the clocks change',
      'backend/data-modelling/recurring-meetings',
    ],
    ['my subtotals do not add up to the total shown', 'data/grouping/totals-that-add-up'],
    ['csv export does not match what I see on the screen', 'data/exports/a-file-that-matches-the-screen'],
    ['describe a chart in words for a screen reader', 'web/accessibility/a-chart-in-words'],
    ['put rows that break the contract into quarantine', 'data/quality/contracts-quarantine'],
    ['events arrive hours late and my counts change', 'data/pipelines/late-events'],
    ['export everything we know about one person', 'saas/privacy-data-lifecycle/erase-and-export'],
    ['run the same day again without double rows', 'data/orchestration/idempotent-backfill'],
  ])('next door: %s', (question, id) => {
    expect(first(question, id)).toBe(id);
  });
});
