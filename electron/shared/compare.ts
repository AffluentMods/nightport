// One task given to several models side by side (electron/chat/compare.ts): the shapes both ends share.
import type { ProviderId } from './types';

/** How many attempts one task may have: each is a real chat that uses a plan. */
export const MAX_ATTEMPTS = 4;

/** Who takes part: an AI that can change files, on one of its accounts, with one of its models. */
export interface ComparePick {
  provider: 'claude' | 'codex' | 'gemini';
  claudeAccount?: string | null;
  codexAccount?: string | null;
  /** Null: the AI's default model. */
  model: string | null;
  /** As shown over its column. */
  name: string;
}

export interface CompareFile {
  path: string;
  /** Null for a binary file. */
  added: number | null;
  removed: number | null;
}

/** The last time an attempt ran the project's tests, from its own commands. */
export interface TestRun {
  passed: boolean;
  command: string;
  /** It changed files after it, so what it says may no longer hold. */
  changedSince: boolean;
}

export interface CompareAttempt {
  chatId: number;
  name: string;
  provider: ProviderId;
  branch: string | null;
  /** gone: archived or deleted, so only its name is left. */
  state: 'working' | 'waiting' | 'done' | 'failed' | 'gone';
  /** Why it failed. */
  reason: string | null;
  /** How long its first answer took. */
  ms: number | null;
  /** What it changed since the start, committed or not. */
  files: CompareFile[];
  /** Its last words. */
  reply: string | null;
  /** Null while it works, and when it ran none. */
  tests: TestRun | null;
}

export interface CompareRun {
  id: string;
  task: string;
  projectId: number;
  /** The branch every attempt started from. */
  base: string;
  createdAt: number;
  /** The attempt that was merged. */
  kept: number | null;
  attempts: CompareAttempt[];
}

/** For the list of earlier ones. */
export type CompareSummary = Pick<CompareRun, 'id' | 'task' | 'projectId' | 'createdAt' | 'kept'> & { names: string[] };

export interface CompareStart {
  id: string;
  projectId: number;
  task: string;
  picks: ComparePick[];
  /** Each one is asked to run the project's tests when it is done. */
  tests?: boolean;
}

export const linesOf = (a: Pick<CompareAttempt, 'files'>): number =>
  a.files.reduce((n, f) => n + (f.added ?? 0) + (f.removed ?? 0), 0);

/**
 * Which attempt to look at first, once all have ended: one whose tests passed, and of several the one that changes
 * the fewest lines. Fixed rules, and no pick when nothing was tested: size alone says nothing about which is right.
 */
export function suggested(attempts: readonly CompareAttempt[]): { chatId: number | null; why: string } | null {
  if (attempts.some((a) => a.state === 'working' || a.state === 'waiting')) return null;
  const made = attempts.filter((a) => a.state === 'done' && a.files.length > 0);
  if (made.length < 2) return null;
  const good = made.filter((a) => a.tests?.passed && !a.tests.changedSince);
  if (!good.length)
    return {
      chatId: null,
      why: made.some((a) => a.tests && !a.tests.passed)
        ? 'No suggestion: none of them ended with its tests passing.'
        : 'No suggestion: none of them ran the tests on what it ended with.',
    };
  const best = good.reduce((a, b) => (linesOf(b) < linesOf(a) ? b : a));
  const n = linesOf(best);
  const same = good.filter((a) => linesOf(a) === n).length;
  if (same > 1)
    return {
      chatId: null,
      why: `No suggestion: ${good.length} ended with their tests passing, and ${same === good.length ? 'they change' : `${same} of those change`} the same number of lines, ${n}.`,
    };
  return {
    chatId: best.chatId,
    why:
      good.length === 1
        ? `${best.name} is the only one that ended with its tests passing.`
        : `${good.length} ended with their tests passing. ${best.name} changes the fewest lines of those, ${n}.`,
  };
}
