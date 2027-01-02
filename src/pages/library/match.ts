// The Library's search: one way to match what I type against facts, skills and things on the map. Every word must
// be found, a word with a typing mistake too. Pure, so it is unit-tested.

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** How many typing mistakes a word of this length may have. */
const allowed = (length: number) => (length < 4 ? 0 : length < 8 ? 1 : 2);

/**
 * How many letters are wrong, missing, extra or swapped between two words; `most + 1` as soon as it is more than
 * `most`.
 */
export function mistakes(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      let n = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) n = Math.min(n, before[j - 2]! + 1);
      row.push(n);
      if (n < best) best = n;
    }
    if (best > most) return most + 1;
    before = last;
    last = row;
  }
  return last[b.length]!;
}

/** One word against the words of a text: 0 the word itself, 1 the start of one, 2 inside one, 3 with a mistake. */
function wordRank(word: string, hay: readonly string[]): number | null {
  let best: number | null = null;
  const most = allowed(word.length);
  for (const h of hay) {
    if (h === word) return 0;
    const rank = h.startsWith(word)
      ? 1
      : word.length > 2 && h.includes(word)
        ? 2
        : // The first letter is hardly ever the wrong one, and half a word may still be being typed.
          most && h[0] === word[0] && (mistakes(word, h, most) <= most || typedSoFar(word, h, most))
          ? 3
          : null;
    if (rank !== null && (best === null || rank < best)) best = rank;
  }
  return best;
}

const typedSoFar = (word: string, h: string, most: number) =>
  h.length > word.length && mistakes(word, h.slice(0, word.length), most) <= most;

/**
 * How well a thing answers what I typed: lower is better, null is no match. What its name says counts for more than
 * what the rest of it says.
 */
export function matchRank(query: string, name: string, rest = ''): number | null {
  const asked = wordsOf(query);
  if (!asked.length) return null;
  const inName = wordsOf(name);
  const inRest = wordsOf(rest);
  let sum = 0;
  for (const w of asked) {
    const a = wordRank(w, inName);
    const b = wordRank(w, inRest);
    const rank = Math.min(a ?? Infinity, b === null ? Infinity : b + 4);
    if (rank === Infinity) return null;
    sum += rank;
  }
  // The very words, in that order.
  if (name.toLowerCase().includes(query.trim().toLowerCase())) sum -= 1;
  return sum;
}

/** The things that match, best first; those that match as well stay in the order they came. */
export function bestOf<T>(list: readonly T[], query: string, text: (x: T) => { name: string; rest?: string }): T[] {
  return list
    .map((x, i) => {
      const t = text(x);
      return { x, i, rank: matchRank(query, t.name, t.rest) };
    })
    .filter((r): r is { x: T; i: number; rank: number } => r.rank !== null)
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((r) => r.x);
}
