// The next steps under a finished answer: only ones that fit what it says. A wrong button is worse than none, so
// each rule asks for a clear sign in the text.
import type { HistoryItem } from '../electron/shared/types';
import { ONLY_LOOKS, plainLine } from './changeWords';
import { sentForMe } from './relayed';

export interface NextStep {
  id: 'yes' | 'first';
  label: string;
  /** Sent as my message, word for word. */
  send: string;
  /** What it answers, in the AI's words. */
  question: string;
}

const OFFERS =
  /\b(?:ways?|options?|ideas?|choices?|suggestions?|alternatives?|approaches|fixes|either|which (?:one|of)|pick|choose|could)\b/i;
const YES_NO = /(?:^|[.!?]\s+)((?:do you want|want|would you like|shall|should)\s+(?:me|I)\b[^.?!]*)\?\s*$/i;

/** The list a text ends with (but for a line or two after it), when its numbers run 1, 2, 3. */
function lastNumbered(lines: readonly string[]): { items: string[]; before: string; after: string } | null {
  let best: { from: number; to: number; items: string[] } | null = null;
  let run: { from: number; to: number; items: string[] } | null = null;
  lines.forEach((line, n) => {
    const m = /^(\d{1,2})[.)]\s+(\S.*)$/.exec(line);
    if (m && Number(m[1]) === 1) run = { from: n, to: n, items: [m[2]!] };
    else if (m && run && Number(m[1]) === run.items.length + 1) {
      run.items.push(m[2]!);
      run.to = n;
    } else if (!m && line.trim() && !/^\s/.test(line)) run = null;
    if (run && run.items.length > 1) best = run;
  });
  const found = best as { from: number; to: number; items: string[] } | null;
  if (!found) return null;
  const words = (from: readonly string[]) => from.filter((l) => l.trim());
  const after = words(lines.slice(found.to + 1));
  if (after.length > 2) return null;
  return { items: found.items, before: words(lines.slice(0, found.from)).at(-1) ?? '', after: after.join(' ') };
}

/** What an option is called: its bold start, or its first sentence. */
function optionName(item: string): string {
  const bold = /^\*\*(.+?)\*\*/.exec(item);
  const name = plainLine(bold ? bold[1]! : item.split(/(?<=[.!?])\s/)[0]!).replace(/[.:,;]+$/, '');
  return name.length > 120 ? `${name.slice(0, 120).replace(/\s+\S*$/, '')}...` : name;
}

export interface QuestionChoice {
  label: string;
  detail: string | null;
  send: string;
}

const NOT_A_CHOICE_LIST =
  /\b(?:fixed|changed|updated|completed|finished|done|resolved|implemented|added|removed|steps?\s+to|how\s+to|instructions?)\b/i;
const CHOICE_FOLLOWUP = /\b(?:which\b|what\s+(?:style|look|option|color|one|approach)\b|prefer\b|pick\b|choose\b)/i;
const IMPERATIVE_HOWTO = /^(?:run|open|install|click|press|type|go to|copy|paste|download|restart|create|set)\b/i;

/**
 * When an AI asks a short choice question (e.g. "How should it look?") followed by 2 to 4 clear numbered
 * choices ("1. **Bright and happy** - warm orange\n2. **Calm and simple**"), returns clickable options so
 * the user can pick one in a single press or press "You decide".
 * Lists of finished fixes ending with "Want me to do any of these?", plain numbered how-to steps, and
 * lists containing "?" in the middle return null so they never turn into odd choice buttons.
 */
export function extractQuestionChoices(text: string): { question: string; choices: QuestionChoice[] } | null {
  const lines = text.replace(/^(```|~~~)[\s\S]*?^\1.*$/gm, '').split(/\r?\n/);
  const list = lastNumbered(lines);
  if (!list || list.items.length < 2 || list.items.length > 4) return null;
  // Reject lists that have a question mark inside any item (questions list, or "?" in the middle).
  if (list.items.some((item) => /\?/.test(item))) return null;
  // Reject completed-work summaries or how-to instructions.
  if (NOT_A_CHOICE_LIST.test(list.before)) return null;
  const beforeEndsQuestion = /\?\s*$/.test(list.before.trim());
  const afterIsChoiceQuestion =
    /\?\s*$/.test(list.after.trim()) &&
    !YES_NO.test(list.after.trim()) &&
    !/\bany of these\b/i.test(list.after) &&
    CHOICE_FOLLOWUP.test(list.after);
  if (!beforeEndsQuestion && !afterIsChoiceQuestion) return null;
  const question = (beforeEndsQuestion ? list.before : list.after).trim();
  // Reject yes/no questions ("Want to run it?", "Want me to do any of these?").
  if (YES_NO.test(question) || /^want to\b/i.test(question)) return null;
  const choices: QuestionChoice[] = list.items.map((raw) => {
    const bold = /^\*\*(.+?)\*\*(?:\s*[-:]\s*(.+))?$/.exec(raw.trim());
    if (bold) {
      const label = plainLine(bold[1]!).replace(/[.:,;]+$/, '');
      const detail = bold[2] ? plainLine(bold[2]) : null;
      return { label, detail, send: label };
    }
    const label = optionName(raw);
    return { label, detail: null, send: label };
  });
  // Reject imperative how-to steps ("1. Install Node", "2. Run npm start") and overly long prose items.
  if (choices.every((c) => IMPERATIVE_HOWTO.test(c.label))) return null;
  if (choices.some((c) => !c.label || c.label.length > 60)) return null;
  return { question: plainLine(question), choices };
}

export function nextSteps(text: string): NextStep[] {
  const lines = text.replace(/^(```|~~~)[\s\S]*?^\1.*$/gm, '').split(/\r?\n/);
  const out: NextStep[] = [];
  const list = lastNumbered(lines);
  const offered = list && list.items.length <= 9 && OFFERS.test(`${list.before} ${list.after}`);
  if (offered)
    out.push({
      id: 'first',
      label: 'Do the first one',
      send: `Do the first one: ${optionName(list.items[0]!)}`,
      question: plainLine(list.before || list.after),
    });
  const end = plainLine(lines.filter((l) => l.trim()).at(-1) ?? '');
  const asked = YES_NO.exec(end);
  // "Shall I do this or that?" has no yes, and under a list of options a yes wouldn't say which.
  if (asked && !offered && !/\bor\b|\bwhich\b/i.test(asked[1]!))
    out.push({ id: 'yes', label: 'Yes, do it', send: 'Yes, do it.', question: `${asked[1]!}?` });
  return out;
}

/** An answer to a question further up names it: said on its own, a yes would go to whatever came last. */
export const toEarlier = (send: string, question: string): string =>
  question ? `${send}\n\nThat answers what you asked earlier: "${question}"` : send;

/**
 * From which item on a question still waits for me: after the last message I wrote myself. What other chats, reminders
 * and Nightport send in between answers nothing for me.
 */
export function openFrom(items: readonly HistoryItem[]): number {
  return items.findLastIndex((i) => i.type === 'message' && i.author === 'affluent' && !sentForMe(i.text)) + 1;
}

const LOCAL =
  /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?![\w-]|\.\w)(?::\d{1,5})?(?:\/[^\s"'`<>)\]*\\\u001b]*)?/gi;
/** The addresses on this computer a text names, as they stand there, each once. */
export function localAddresses(text: string): string[] {
  return [...new Set((text.match(LOCAL) ?? []).map((u) => u.replace(/[.,;:!?]+$/, '')))];
}

/** Steps that are there to write a file. */
const WRITES = /^(?:write|edit|multiedit|notebookedit|patch)$/i;

/**
 * What the last answer's run did: whether a step may have changed files, whether one surely wrote some, and whether it
 * names a page here. `messageId`: what it answers.
 */
export function lastRun(items: readonly HistoryItem[]): {
  messageId: number | null;
  changes: boolean;
  wrote: boolean;
  page: boolean;
} {
  const asked = items.findLastIndex((i) => i.type === 'message' && i.author === 'affluent');
  const run = items.slice(asked + 1);
  return {
    messageId: items[asked]?.id ?? null,
    wrote: run.some((i) => i.type === 'tool' && i.ok === true && WRITES.test(i.tool)),
    changes: run.some((i) => i.type === 'tool' && i.ok !== false && !ONLY_LOOKS.test(i.tool)),
    page: run.some((i) => i.type === 'message' && localAddresses(i.text).length > 0),
  };
}
