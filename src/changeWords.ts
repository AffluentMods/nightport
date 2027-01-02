// What each changed file does now, in a sentence, taken from what the AI that changed it already wrote in the chat.
// Nothing is asked and nothing is paid here. When it wrote nothing about a file, a plain line that is true.
import { startWithCapital } from '../electron/shared/sentence';
import type { GitFile, HistoryItem } from '../electron/shared/types';

/** A longer sentence is cut, at a word. */
const LONGEST = 180;
const ENDS = /(?<=[.!?])\s+(?=["'`(*]*[A-Z0-9`])/;
/** Said about work still to come, or asked: no account of what a file does now. */
const AHEAD =
  /\b(?:I['’]?ll|I will|I am going to|I['’]m going to|let me|I['’]?d (?:suggest|recommend|like)|should I|shall I|would you|do you want|want me to|next step|next,? I|could|might|TODO|not yet|still needs?)\b|\?\s*$/i;
/** Steps that only look at a file: naming it there is no change. */
export const ONLY_LOOKS = /^(?:read|grep|glob|ls|list|search|view|find|cat|websearch|webfetch|todowrite|agent|task)/i;

const slashes = (p: string) => p.replace(/\\/g, '/');
export const baseName = (p: string): string => slashes(p).replace(/\/+$/, '').split('/').at(-1) ?? p;
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Markdown taken off a line: marks, links and emphasis, not the words. */
export function plainLine(line: string): string {
  return line
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/(^|\s)[*_](\S[^*_]*\S|\S)[*_](?=\s|[.,:;]|$)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

interface Line {
  text: string;
  heading: boolean;
  /** The words it began a piece of code with: once the marks are off, nothing else tells. */
  code: ReadonlySet<string>;
}

/** The lines of an answer without its code blocks, each with its list mark off. A table row comes as `first: rest`. */
function linesOf(text: string): Line[] {
  const out: Line[] = [];
  let code = false;
  for (const raw of text.split(/\r?\n/)) {
    if (/^\s*(?:```|~~~)/.test(raw)) {
      code = !code;
      continue;
    }
    if (code) continue;
    const heading = /^\s*#{1,6}\s/.test(raw);
    let line = raw.replace(/^\s*(?:>\s*)*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?/, '');
    if (/^\s*\|/.test(raw)) {
      const cells = raw.split('|').map((c) => c.trim());
      if (cells.every((c) => /^:?-*:?$/.test(c))) continue;
      const [first, ...rest] = cells.filter(Boolean);
      if (!first || rest.length === 0) continue;
      line = `${first}: ${rest.at(-1)}`;
    }
    const words = plainLine(line);
    if (words)
      out.push({ text: words, heading, code: new Set([...line.matchAll(/`([^`\s]+)[^`]*`/g)].map((m) => m[1]!)) });
  }
  return out;
}

function tidy(sentence: string, code: ReadonlySet<string>): string | null {
  let s = sentence
    .trim()
    .replace(/^[\s:;,.)\]-]+|^(?:is|are)\s+now\s+/, '')
    .trim();
  if (!/[a-z]{2}/i.test(s) || s.split(' ').length < 2 || AHEAD.test(s)) return null;
  s = startWithCapital(s, code);
  if (s.length > LONGEST) s = `${s.slice(0, LONGEST).replace(/\s+\S*$/, '')}...`;
  return /[.!?]$/.test(s) ? s : `${s.replace(/[:;,]$/, '')}.`;
}

/** What one answer says about one file, or null. `names`: what the file may be called in it, the longest first. */
function saidOf(text: string, names: readonly string[]): string | null {
  // Not a part of a longer name: app.ts isn't in myapp.ts, nor in app.tsx.
  const named = names.map((n) => `(?<![\\w./-])(?:\\./)?${escaped(n)}(?![\\w/-]|\\.\\w)`).join('|');
  const starts = new RegExp(
    `^(?:${named})(?::\\d+)?\\s*(?:\\([^)]{0,40}\\))?\\s*(?::|,|-|\\u2013|\\u2014|=>|->)\\s*(.+)$`,
    'i',
  );
  const holds = new RegExp(named, 'i');
  let sentence: string | null = null;
  const lines = linesOf(text);
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n]!;
    const own = starts.exec(line.text);
    // "forecast.ts: shows the saved one first." is the best there is.
    if (own) {
      const first = tidy(own[1]!.split(ENDS)[0]!, line.code);
      if (first) return first;
    }
    if (!holds.test(slashes(line.text))) continue;
    if (line.heading || new RegExp(`^(?:${named})\\s*:?$`, 'i').test(line.text)) {
      // A name on a line of its own, and what it does below it.
      const below = lines[n + 1];
      const first = below && !below.heading ? tidy(below.text.split(ENDS)[0]!, below.code) : null;
      if (first) return first;
      continue;
    }
    for (const s of line.text.split(ENDS)) if (!sentence && holds.test(slashes(s))) sentence = tidy(s, line.code);
  }
  return sentence;
}

/** Everything in a step's input as text, to see whether it names a file. */
const inputText = (input: unknown): string => {
  try {
    return slashes((JSON.stringify(input) ?? '').replace(/\\\\/g, '/'));
  } catch {
    return '';
  }
};

/**
 * For each file, the newest sentence an answer has on it, but only from an answer written after a step that could
 * have changed the file: what was said about it before is no account of what it does now.
 */
export function changeSentences(items: readonly HistoryItem[], paths: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  const names = paths.map(baseName);
  const wanted = paths.map((path, i) => {
    const clean = slashes(path);
    const alone = names.filter((n) => n.toLowerCase() === names[i]!.toLowerCase()).length === 1;
    return { path, name: names[i]!, names: alone ? [...new Set([clean, names[i]!])] : [clean] };
  });
  /** Where in the list each file was first touched. */
  const touched = new Map<string, number>();
  items.forEach((item, at) => {
    if (
      item.type !== 'tool' ||
      ONLY_LOOKS.test(item.tool) ||
      item.ok === false ||
      item.decision === 'denied' ||
      item.decision === 'rule_denied'
    )
      return;
    const input = inputText(item.input);
    for (const w of wanted) if (!touched.has(w.path) && input.includes(w.name)) touched.set(w.path, at);
  });
  for (const w of wanted) {
    const from = touched.get(w.path);
    if (from === undefined) continue;
    for (let at = items.length - 1; at > from; at--) {
      const item = items[at]!;
      if (item.type !== 'message' || item.author === 'affluent' || item.author === 'app') continue;
      const said = saidOf(item.text, w.names);
      if (!said) continue;
      out.set(w.path, said);
      break;
    }
  }
  return out;
}

/** What the last answer after a change says it all comes to: its first whole sentence, or null. */
export function overallSentence(items: readonly HistoryItem[]): string | null {
  const lastStep = items.findLastIndex((i) => i.type === 'tool' && !ONLY_LOOKS.test(i.tool) && i.ok !== false);
  if (lastStep < 0) return null;
  for (let at = items.length - 1; at > lastStep; at--) {
    const item = items[at]!;
    if (item.type !== 'message' || item.author === 'affluent' || item.author === 'app') continue;
    for (const line of linesOf(item.text)) {
      if (line.heading) continue;
      for (const s of line.text.split(ENDS)) {
        const said = s.split(' ').length >= 4 && !s.endsWith(':') ? tidy(s, line.code) : null;
        if (said) return said;
      }
    }
  }
  return null;
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** True whatever the AI said: what Git counted. */
export function plainSentence(f: GitFile): string {
  if (f.index === 'D' || f.worktree === 'D') return 'This file was deleted.';
  const added = f.added ?? 0;
  const removed = f.removed ?? 0;
  const from = f.origPath ? `Was called ${baseName(f.origPath)}. ` : '';
  if (f.added === null || f.removed === null)
    return f.untracked ? 'A new file that is not text.' : `${from}A file that is not text. It is different now.`;
  if (f.untracked || f.index === 'A') return added ? `A new file, ${count(added, 'line')}.` : 'A new file.';
  if (added && removed) return `${from}${count(added, 'line')} added, ${removed} removed.`;
  if (added) return `${from}${count(added, 'line')} added.`;
  if (removed) return `${from}${count(removed, 'line')} removed.`;
  return from ? from.trim() : 'Changed.';
}

export type ChangeKind = 'New' | 'Changed' | 'Deleted' | 'Renamed' | 'Needs a choice';
export function changeKind(f: GitFile): ChangeKind {
  if (f.untracked) return 'New';
  const code = f.index !== ' ' ? f.index : f.worktree;
  if (f.index === 'U' || f.worktree === 'U') return 'Needs a choice';
  if (f.worktree === 'D' || code === 'D') return 'Deleted';
  return code === 'A' ? 'New' : code === 'R' ? 'Renamed' : 'Changed';
}

/** A first version of the note kept with the changes, from the answer: short enough for a commit's first line. */
export function noteFrom(sentence: string | null): string {
  if (!sentence || sentence.length > 73) return '';
  return sentence.replace(/\.$/, '');
}
