// Where dictated words go in the message box. Pure, so it is tested without a window.

/** Puts dictated words into text at the caret, with a space between them and what's around. */
export function insertDictation(text: string, caret: number, words: string): { text: string; caret: number } {
  const w = words.trim();
  if (!w) return { text, caret };
  const before = text.slice(0, caret);
  const after = text.slice(caret);
  const lead = before && !/\s$/.test(before) ? ' ' : '';
  const trail = after && !/^\s/.test(after) ? ' ' : '';
  const next = `${before}${lead}${w}${trail}${after}`;
  return { text: next, caret: before.length + lead.length + w.length + trail.length };
}
