// Matching what I type against file paths (@) and Ctrl+K's rows. No React.

/** Subsequence match with a bonus for matches at path segment starts; lower is better, null is no match. */
export function fuzzyScore(query: string, path: string): number | null {
  const q = query.toLowerCase();
  const p = path.toLowerCase();
  if (!q) return p.length;
  let score = 0;
  let last = -1;
  for (const ch of q) {
    const i = p.indexOf(ch, last + 1);
    if (i < 0) return null;
    const boundary = i === 0 || '/\\._-'.includes(p[i - 1]!);
    score += i - last - 1 - (boundary ? 2 : 0);
    last = i;
  }
  return score + p.length / 100;
}

/**
 * How well a row answers what I typed: lower is better, null is no match. The words as I typed them come
 * before letters scattered over a long label, and rows that match as well stay in the order they came.
 */
export function commandRank(query: string, c: { label: string; hint?: string }): number | null {
  const q = query.trim().toLowerCase();
  const label = c.label.toLowerCase();
  if (label === q) return 0;
  if (label.startsWith(q)) return 1;
  const words = q.split(/\s+/);
  const starts = (w: string) => label.startsWith(w) || label.includes(` ${w}`) || label.includes(`(${w}`);
  if (words.every(starts)) return 2;
  if (words.every((w) => label.includes(w))) return 3;
  const s = fuzzyScore(query, `${c.label} ${c.hint ?? ''}`);
  return s === null ? null : 100 + s;
}
