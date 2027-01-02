// The words of "Try it side by side": what was seen of a version, and why keeping one didn't work.
import type { CompareAttempt, CompareRun } from '../../../electron/shared/compare';
import { clip, plainLine } from './talk-words';

/** "45 seconds", "3 minutes". */
export function tookWords(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 90) return `${s} ${s === 1 ? 'second' : 'seconds'}`;
  return `${Math.round(s / 60)} minutes`;
}

/** Every file any version changed, in order. */
export const filesOf = (run: Pick<CompareRun, 'attempts'>): string[] =>
  [...new Set(run.attempts.flatMap((a) => a.files.map((f) => f.path)))].sort();

const NUMBER: Record<number, string> = { 2: 'two', 3: 'three', 4: 'four' };

/** Under the title, for a run with this many versions. */
export const sideSub = (n: number): string =>
  `Same job, ${NUMBER[n] ?? n} versions. Your project stays as it is until you pick.`;

/** What its tests said, as it is seen: never more than its own commands showed. */
export function testWords(a: Pick<CompareAttempt, 'tests'>): { tone: 'ok' | 'warn' | 'neutral'; words: string } {
  if (!a.tests) return { tone: 'neutral', words: 'No tests run' };
  if (a.tests.changedSince)
    return { tone: 'neutral', words: `Tests ${a.tests.passed ? 'passed' : 'failed'}, then it changed files` };
  return a.tests.passed ? { tone: 'ok', words: 'Its tests passed' } : { tone: 'warn', words: 'Its tests failed' };
}

/** What a version says of itself, in one sentence; null while it has said nothing. */
export function oneLine(reply: string | null): string | null {
  const line = reply?.split(/\r?\n/).map(plainLine).find(Boolean);
  if (!line) return null;
  const first = /^(.+?[.!?])(?:\s+|$)/.exec(line)?.[1] ?? line;
  return clip(first, 200);
}

/** Why it couldn't be kept, in plain words. The project is as it was each time: git refuses before it changes a file. */
export function notKeptWords(reason: string): string {
  if (/uncommitted changes/i.test(reason))
    return 'Not kept yet, and nothing of yours was touched: your project has changes that are not committed. Commit them, or ask a chat to, then press Keep this one again.';
  if (/can't fast-forward/i.test(reason))
    return 'Not kept yet, and nothing of yours was touched: your project moved on since this version was started, or a new file of yours has the same name as one of its files. Open its chat and ask it to bring its copy up to date, then press Keep this one again.';
  return reason;
}
