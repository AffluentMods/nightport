/** Turns free text into a safe FTS5 query: each word quoted, prefix-matched, all words required. */
export function ftsQuery(input: string): string | null {
  const words = input
    .split(/\s+/)
    .map((w) => w.replace(/["\u0000]/g, '').trim())
    .filter(Boolean)
    .slice(0, 12);
  if (!words.length) return null;
  return words.map((w) => `"${w}"*`).join(' ');
}
