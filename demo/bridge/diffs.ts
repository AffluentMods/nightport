// What the made-up changes look like: each file's diff, from which its line counts are read.

export interface Change {
  path: string;
  diff: string;
  isNew?: boolean;
}

/** A diff as git writes it, from its lines after the header. */
function change(path: string, lines: string[], isNew = false): Change {
  const count = (signs: string) => lines.filter((l) => signs.includes(l[0] ?? ' ')).length;
  const head = isNew
    ? `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${count('+')} @@`
    : `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,${count(' -')} +1,${count(' +')} @@`;
  return { path, diff: `${head}\n${lines.join('\n')}\n`, ...(isNew ? { isNew } : {}) };
}

export const added = (c: Change): number => c.diff.split('\n').filter((l) => /^\+(?!\+\+)/.test(l)).length;
export const removed = (c: Change): number => c.diff.split('\n').filter((l) => /^-(?!--)/.test(l)).length;
export const counts = (all: readonly Change[]) => ({
  files: all.length,
  added: all.reduce((n, c) => n + added(c), 0),
  removed: all.reduce((n, c) => n + removed(c), 0),
});

// ---- Story 1: the unit is kept for each city ----

export const UNITS: Change[] = [
  change('src/units.ts', [
    "-let unit: Unit = 'celsius';",
    '+const units = new Map<City, Unit>(load());',
    ' ',
    '-export const setUnit = (next: Unit) => {',
    '-  unit = next;',
    '+export const setUnit = (city: City, next: Unit) => {',
    '+  units.set(city, next);',
    '+  save([...units]);',
    ' };',
    ' ',
    '-export const unitFor = () => unit;',
    "+export const unitFor = (city: City) => units.get(city) ?? 'celsius';",
  ]),
  change('tests/units.test.ts', [
    " test('starts in Celsius', () => {",
    "-  expect(unitFor()).toBe('celsius');",
    "+  expect(unitFor('lisbon')).toBe('celsius');",
    ' });',
    '+',
    "+test('a city keeps its own unit', () => {",
    "+  setUnit('austin', 'fahrenheit');",
    "+  expect(unitFor('austin')).toBe('fahrenheit');",
    "+  expect(unitFor('lisbon')).toBe('celsius');",
    '+});',
  ]),
];

// ---- Story 2: two attempts at the same task ----

export const SEARCH_SHORT: Change[] = [
  change('src/search.ts', [
    ' export function findCity(typed: string, cities: City[]) {',
    '-  return cities.filter((c) => c.name === typed);',
    '+  const plain = (s: string) => s.normalize("NFD").replace(/\\p{M}/gu, "").toLowerCase().trim();',
    '+  return cities.filter((c) => plain(c.name).startsWith(plain(typed)));',
    ' }',
  ]),
  change('tests/search.test.ts', [
    " test('finds a city', () => {",
    "   expect(findCity('Lisbon', cities)).toHaveLength(1);",
    ' });',
    "+test('finds it without the accent, in small letters', () => {",
    "+  expect(findCity('sao p', cities)[0]?.name).toBe('São Paulo');",
    '+});',
  ]),
];

export const SEARCH_LONG: Change[] = [
  change(
    'src/text.ts',
    [
      '+const ACCENTS: Record<string, string> = {',
      "+  ã: 'a',",
      "+  á: 'a',",
      "+  é: 'e',",
      "+  í: 'i',",
      "+  ó: 'o',",
      "+  ü: 'u',",
      "+  ç: 'c',",
      '+};',
      '+',
      '+export function normalize(text: string): string {',
      "+  let out = '';",
      '+  for (const letter of text.trim().toLowerCase()) {',
      '+    out += ACCENTS[letter] ?? letter;',
      '+  }',
      '+  return out;',
      '+}',
    ],
    true,
  ),
  change('src/search.ts', [
    "+import { normalize } from './text';",
    '+',
    ' export function findCity(typed: string, cities: City[]) {',
    '-  return cities.filter((c) => c.name === typed);',
    '+  const wanted = normalize(typed);',
    '+  return cities.filter((c) => normalize(c.name).startsWith(wanted));',
    ' }',
  ]),
  change('tests/search.test.ts', [
    " test('finds a city', () => {",
    "   expect(findCity('Lisbon', cities)).toHaveLength(1);",
    ' });',
    "+test('ignores accents', () => {",
    "+  expect(findCity('sao', cities)[0]?.name).toBe('São Paulo');",
    '+});',
  ]),
];

// ---- Story 3: what the team builds ----

export const CACHE: Change[] = [
  change('src/cache.ts', [
    ' export const SIX_HOURS = 6 * 60 * 60 * 1000;',
    '+',
    '+export const keep = (city: City, forecast: Forecast) => store.set(city, { forecast, at: Date.now() });',
    '+export const kept = (city: City) => store.get(city) ?? null;',
    '+export const isOld = (at: number) => Date.now() - at > SIX_HOURS;',
  ]),
];
export const AGE: Change[] = [
  change(
    'src/age.ts',
    [
      '+export function ageWords(at: number, now = Date.now()): string {',
      '+  const hours = Math.floor((now - at) / 3_600_000);',
      "+  return hours < 1 ? 'just updated' : `updated ${hours} h ago`;",
      '+}',
    ],
    true,
  ),
];
export const SHOW: Change[] = [
  change('src/forecast.ts', [
    ' export async function forecast(city: string) {',
    '+  const last = kept(city);',
    '+  if (last && !isOld(last.at)) return last.forecast;',
    '   const res = await get(`/forecast/${city}`);',
    '-  return res.json();',
    '+  const fresh = await res.json();',
    '+  keep(city, fresh);',
    '+  return fresh;',
    ' }',
  ]),
];
