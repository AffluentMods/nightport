// About you and Your rules are ordinary Markdown files. The popups show only what the AIs read at their top: the
// properties and the hint the file came with stay in it, untouched. Pure, so it is unit-tested.

export const ABOUT_ME = 'memory/about-me.md';
export const MY_RULES = 'memory/rules.md';

/** An AI gets this much of one file, the rest is cut (MEMORY_MAX_CHARS in electron/vault/memory.ts). */
export const MEMORY_MAX = 20_000;

/** The properties and comments a file begins with, and the text after them. Together they are the whole file. */
export function splitMemory(raw: string): { head: string; text: string } {
  let at = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(raw)?.[0].length ?? 0;
  for (;;) {
    const m = /^\s*<!--[\s\S]*?-->[ \t]*(?:\r?\n)?/.exec(raw.slice(at));
    if (!m) break;
    at += m[0].length;
  }
  const blank = /^(?:[ \t]*\r?\n)*/.exec(raw.slice(at))![0].length;
  return { head: raw.slice(0, at + blank), text: raw.slice(at + blank) };
}

/** What the hints of both files say, a sentence each, under the app's name now and before (electron/vault/memory.ts). */
const HINTS = [
  'About you, for every model.',
  'Claude, ChatGPT, Gemini and Ollama read this file at the start of every chat.',
  // Before 2.0.
  'Claude, Codex, Gemini and Ollama read this file at the start of every chat.',
  'Write what you work on, how you like answers, the tools and setup you use.',
  'Your hard rules, one per line, for example "Never push to main" or "Ask before adding a dependency".',
  'Every model reads them at the start of every chat and is told to follow them.',
  'Nightport never changes it.',
  'Switchboard never changes it.',
  'This hint is a comment, so models never see it.',
];

/** A hint without the words somebody wrote into it, and those words. Any other comment is theirs, and stays. */
function emptyHint(comment: string): { hint: string; own: string } {
  if (!HINTS.some((h) => comment.includes(h))) return { hint: comment, own: '' };
  const own: string[] = [];
  const hint: string[] = [];
  const inside = comment.slice(4, -3);
  for (const line of inside.split('\n')) {
    let rest = line;
    const known: string[] = [];
    for (const h of HINTS)
      if (rest.includes(h)) {
        rest = rest.replace(h, '');
        known.push(h);
      }
    rest = rest.replace(/[ \t]{2,}/g, known.length ? ' ' : '$&').trim();
    own.push(rest);
    if (!rest) hint.push(line);
    else if (known.length) hint.push(known.join(' ') + (line.endsWith('\r') ? '\r' : ''));
  }
  const words = own
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!words) return { hint: comment, own: '' };
  const kept = hint.join('\n');
  return { hint: `<!--${kept.endsWith('\n') ? kept : `${kept}\n`}-->`, own: words };
}

/**
 * A file to change in its popup. Words that were written into the hint reach no AI: they come out of it and stand
 * before the rest of the text, so Save puts them where an AI gets them. `moved` says that there were some.
 */
export function openMemory(raw: string): { head: string; text: string; moved: boolean } {
  const { head, text } = splitMemory(raw);
  const found: string[] = [];
  const clean = head.replace(/<!--[\s\S]*?-->/g, (comment) => {
    const { hint, own } = emptyHint(comment);
    if (own) found.push(own);
    return hint;
  });
  if (!found.length) return { head, text, moved: false };
  return { head: clean, text: [...found, text.trim()].filter(Boolean).join('\n\n'), moved: true };
}

/** The file with new text under what it begins with. */
export function joinMemory(head: string, text: string): string {
  const body = text.replace(/\s+$/, '');
  const top = head && !head.endsWith('\n') ? `${head}\n` : head;
  return body ? `${top}${body}\n` : top;
}

/** How many rules the text holds: its list items, or its lines when it has no list. Headings aren't rules. */
export function countRules(text: string): number {
  const lines = text
    .replace(/<!--[\s\S]*?-->/g, '')
    .split(/\r?\n/)
    .filter((l) => l.trim() && !/^\s*(?:#|---+\s*$)/.test(l));
  const items = lines.filter((l) => /^\s{0,3}(?:[-*+]|\d+[.)])\s+\S/.test(l));
  return items.length || lines.length;
}
