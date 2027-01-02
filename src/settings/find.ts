// Finding a setting: by what it is called now, by what it was called before, by other words for it, and with a typing
// mistake in it. Pure, so a test can hold it to every name there is.
import { OLD_PAGES, settingsPageLabel, type SettingEntry } from './catalog';

/** Lower case, accents off, and only letters and numbers between spaces. */
export const plain = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['\u2019]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Words that say nothing about which setting is meant. */
const SMALL = new Set(
  'a an the to of in on it is my i me us we our do how can where what for and or with be want change set turn make'.split(
    ' ',
  ),
);

/** How many typing mistakes lie between two words (a letter more, less, other or swapped), up to `most`. */
export function mistakes(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const other = a[i - 1] === b[j - 1] ? 0 : 1;
      let n = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + other);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) n = Math.min(n, before[j - 2]! + 1);
      row.push(n);
    }
    before = last;
    last = row;
  }
  return last[b.length]!;
}

/** How well one typed word fits one word of a setting: 0 is not at all. */
function fits(typed: string, word: string): number {
  if (word === typed) return 4;
  if (word.startsWith(typed)) return 3;
  // "screens" for "screen".
  if (word.length >= 4 && typed.startsWith(word) && typed.length - word.length <= 2) return 2;
  if (typed.length >= 4 && word.includes(typed)) return 2;
  const allowed = typed.length >= 8 ? 2 : typed.length >= 4 ? 1 : 0;
  if (!allowed || word.length < 4) return 0;
  if (mistakes(typed, word, allowed) <= allowed) return 1;
  // Still typing: the beginning of a longer word, with a mistake in it.
  return word.length > typed.length && mistakes(typed, word.slice(0, typed.length), allowed) <= allowed ? 1 : 0;
}

/** Each place a word can be found in, and what a hit there is worth. */
const fieldsOf = (s: SettingEntry): { words: string[]; worth: number }[] =>
  [
    { text: s.name, worth: 5 },
    { text: s.was ?? '', worth: 5 },
    { text: s.words ?? '', worth: 3 },
    { text: `${settingsPageLabel(s.page)} ${s.from ? (OLD_PAGES[s.from]?.label ?? '') : ''}`, worth: 1 },
  ].map((f) => ({ words: plain(f.text).split(' ').filter(Boolean), worth: f.worth }));

/** The settings that have every word in them, the best first. */
export function findSettings(query: string, all: readonly SettingEntry[]): SettingEntry[] {
  const whole = plain(query);
  const typed = whole.split(' ').filter(Boolean);
  const real = typed.filter((w) => !SMALL.has(w));
  const words = real.length ? real : typed;
  if (!words.length) return [];
  return all
    .map((s, order) => {
      const fields = fieldsOf(s);
      let score = plain(s.name) === whole || plain(s.was ?? '') === whole ? 100 : 0;
      for (const w of words) {
        const best = Math.max(0, ...fields.flatMap((f) => f.words.map((x) => fits(w, x) * f.worth)));
        if (!best) return { s, order, score: 0 };
        score += best;
      }
      return { s, order, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((x) => x.s);
}
